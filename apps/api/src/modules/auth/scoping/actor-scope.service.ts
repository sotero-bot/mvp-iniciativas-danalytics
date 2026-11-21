import { Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

import { AppError } from '../../../shared/errors/AppError';
import { addBusinessDays } from '../../../shared/utils/businessDays';
import { faltanRecurso, type FlujoEstudiante, type RecursoBloqueable } from '../../../shared/catalogos/flujo-formularios';
import { TIPOS_INDIVIDUALES } from '../../formularios/application/tipos-formulario';
import { AuthUser } from '../guards/auth-user';

type FlujoPrisma = Pick<PrismaClient, 'plantillaFormulario' | 'sesion'>;

type ProgramaAccesoRow = {
  id: string;
  estado: string;
  fechaFin: Date | null;
  diasGracia: number;
};

/**
 * Scoping por actor (Plan 2 §0.1, RNF-02 / RN-09).
 *
 * Primitivo transversal: traduce el `AuthUser` del JWT en fragmentos `WHERE`
 * de Prisma que los servicios de cada fase combinan con sus propias consultas.
 * Centraliza la regla de visibilidad para que ningún endpoint dependa del
 * frontend y para que la lógica viva en un único sitio auditable.
 *
 *   - `danalytics_admin` → sin filtro.
 *   - `facilitador`      → solo programas donde está asignado (N:M ProgramaFacilitador, C-01).
 *   - `estudiante`       → solo programas con `ParticipantePrograma` activo del actor.
 *   - `cliente_admin`    → `empresaId = jwt.empresaId` (RN-09, ve todos los de su empresa).
 *   - `usuario_cliente`  → `empresaId` + solo programas asignados (N:M UsuarioClientePrograma, C-07).
 *
 * La ENFORCEMENT en cada endpoint (Fase 1+) hace `WHERE: { ...scope, ...filtros }`.
 */
@Injectable()
export class ActorScopeService {
  /**
   * Fragmento `WHERE` para la tabla `Programa` según el actor.
   * Combinar con `AND`/spread en la consulta del servicio.
   */
  programaScope(actor: AuthUser): Prisma.ProgramaWhereInput {
    switch (actor.role) {
      case 'danalytics_admin':
        return {};
      case 'facilitador':
        // C-01: N:M — el facilitador ve los programas donde está asignado.
        return { facilitadores: { some: { usuarioId: actor.sub } } };
      case 'estudiante':
        // El estudiante solo ve programas cuya matrícula ya confirmó en la plataforma
        // (confirmadoEn != null). Sin confirmar no ve sesiones, material ni nada del programa.
        return {
          participantes: { some: { usuarioId: actor.sub, activo: true, confirmadoEn: { not: null } } },
        };
      case 'cliente_admin':
        return { empresaId: this.requireEmpresa(actor) };
      case 'usuario_cliente':
        // C-07: además de su empresa, solo los programas explícitamente asignados.
        return {
          empresaId: this.requireEmpresa(actor),
          asignacionesCliente: { some: { usuarioId: actor.sub } },
        };
      default:
        // Rol desconocido o ausente: no ve nada.
        throw new AppError('FORBIDDEN');
    }
  }

  /**
   * Fragmento `WHERE` para tablas con columna `empresaId` (portal cliente, RN-09).
   * `danalytics_admin` no se filtra; el resto queda acotado a su empresa.
   */
  empresaScope(actor: AuthUser): { empresaId?: string } {
    if (actor.role === 'danalytics_admin') return {};
    return { empresaId: this.requireEmpresa(actor) };
  }

  /**
   * Verifica que el actor puede acceder (SOLO LECTURA) a un `Programa` concreto;
   * si no, 403. Resuelve el scope contra la BD (una sola query por `id` + filtro
   * de actor). No aplica la regla de gracia (RF-03/RN-03): un facilitador con la
   * gracia vencida sigue viendo sesiones/asistencia/grupos — para bloquear
   * escritura usa `assertProgramaEditable`.
   */
  async assertProgramaAccessible(
    prisma: { programa: { findFirst: (args: unknown) => Promise<ProgramaAccesoRow | null> } },
    actor: AuthUser,
    programaId: string,
  ): Promise<void> {
    await this.findProgramaScoped(prisma, actor, programaId);
  }

  /**
   * Verifica que el actor puede ESCRIBIR (crear/editar/registrar) sobre un
   * `Programa` concreto; si no, 403.
   *
   * RF-03/RN-03: si el actor es `facilitador` y el programa está `finalizado` con
   * el plazo de gracia (días hábiles) ya vencido, pierde la escritura (pero no la
   * lectura, ver `assertProgramaAccessible`) — así se revoca sin necesitar un cron.
   */
  async assertProgramaEditable(
    prisma: { programa: { findFirst: (args: unknown) => Promise<ProgramaAccesoRow | null> } },
    actor: AuthUser,
    programaId: string,
  ): Promise<void> {
    const found = await this.findProgramaScoped(prisma, actor, programaId);
    if (this.graciaVencida(actor, found)) {
      throw new AppError('PROGRAMA_GRACIA_VENCIDA');
    }
  }

  /**
   * ¿Perdió el facilitador la ventana de escritura de este programa? Expuesto
   * para que los endpoints de lectura informen al frontend (modo solo-lectura)
   * sin necesitar una query aparte.
   */
  graciaVencida(actor: AuthUser, programa: ProgramaAccesoRow): boolean {
    if (actor.role !== 'facilitador' || programa.estado !== 'finalizado' || !programa.fechaFin) {
      return false;
    }
    const vigenteHasta = addBusinessDays(programa.fechaFin, programa.diasGracia);
    return vigenteHasta.getTime() < Date.now();
  }

  /**
   * HU-25 §D: estado del flujo de formularios del ESTUDIANTE en un programa (plantillas activas
   * individuales con SUS respuestas, y las sesiones con sus formularios ligados). `null` para
   * cualquier otro rol: el motor de bloqueos solo aplica al estudiante. No comprueba el acceso al
   * programa: el llamador ya lo hizo.
   */
  async cargarFlujo(prisma: FlujoPrisma, actor: AuthUser, programaId: string): Promise<FlujoEstudiante | null> {
    if (actor.role !== 'estudiante') return null;
    const [plantillas, sesiones] = await Promise.all([
      prisma.plantillaFormulario.findMany({
        // Un quiz sin preguntas no se puede aprobar: no se exige (no bloquea a nadie).
        where: {
          programaId,
          activa: true,
          tipoFormulario: { in: [...TIPOS_INDIVIDUALES] },
          NOT: { tipoFormulario: 'quiz', campos: { none: {} } },
        },
        select: {
          id: true,
          tipoFormulario: true,
          desbloquea: true,
          respuestas: { where: { usuarioRespondienteId: actor.sub }, select: { estado: true, sesionId: true } },
        },
      }),
      prisma.sesion.findMany({
        where: { programaId },
        select: { id: true, numeroSesion: true, tipo: true, fechaProgramada: true, formularios: { select: { plantillaId: true } } },
      }),
    ]);
    return {
      plantillas,
      sesiones: sesiones.map(({ formularios, ...s }) => ({ ...s, plantillaIds: formularios.map((f) => f.plantillaId) })),
    };
  }

  /**
   * HU-25 §D: si al ESTUDIANTE le falta un formulario requerido para el recurso, lanza
   * `FORMULARIO_REQUERIDO_PENDIENTE` (403) con `details: { plantillaIds, faltan }` para que la web
   * enlace al formulario (`faltan[].sesionId` en la jornada). Facilitador/admin nunca se bloquean.
   */
  async assertRequisitosCumplidos(
    prisma: FlujoPrisma,
    actor: AuthUser,
    programaId: string,
    recurso: RecursoBloqueable,
    opts: { sesionId?: string | null; plantillaId?: string | null } = {},
  ): Promise<void> {
    const flujo = await this.cargarFlujo(prisma, actor, programaId);
    if (!flujo) return;
    const faltan = faltanRecurso(flujo, recurso, opts, Date.now());
    if (faltan.length > 0) {
      throw new AppError('FORMULARIO_REQUERIDO_PENDIENTE', {
        details: { plantillaIds: [...new Set(faltan.map((f) => f.plantillaId))], faltan },
      });
    }
  }

  private async findProgramaScoped(
    prisma: { programa: { findFirst: (args: unknown) => Promise<ProgramaAccesoRow | null> } },
    actor: AuthUser,
    programaId: string,
  ): Promise<ProgramaAccesoRow> {
    const found = await prisma.programa.findFirst({
      where: { AND: [{ id: programaId }, this.programaScope(actor)] },
      select: { id: true, estado: true, fechaFin: true, diasGracia: true },
    });
    if (!found) throw new AppError('FORBIDDEN');
    return found;
  }

  private requireEmpresa(actor: AuthUser): string {
    if (!actor.empresaId) throw new AppError('FORBIDDEN');
    return actor.empresaId;
  }
}
