import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../../prisma.service';
import { ActorScopeService } from '../../auth/scoping/actor-scope.service';
import type { AuthUser } from '../../auth/guards';
import { ESTADOS_CON_ENCUESTA_INICIO } from '../../formularios/application/encuesta-inicio';
import { TIPOS_INDIVIDUALES, esRecurrentePorSesion } from '../../formularios/application/tipos-formulario';
import { esBloqueante, sesionQueAbre, bloqueosPrograma, type BloqueoRecurso } from '../../../shared/catalogos/flujo-formularios';

// Pendientes ITEMIZADOS y atribuidos a su programa (la encuesta de inicio también es
// por programa) para que el frontend enlace a la acción real de cada uno, no a un listado
// genérico. `tipo` gobierna el destino; `plantillaId`/`programaId` lo parametrizan.
// HU-13: `sesiones` son las sesiones del programa a las que está ligado el formulario (N:M);
// vacío si no pertenece a ninguna.
// HU-25 §C: la jornada (tipo recurrente) genera un pendiente POR SESIÓN; `sesionId` es esa sesión
// (el formulario se abre con `?sesionId=`) y `sesiones` contiene solo esa. null en el resto.
export type Pendiente = {
  tipo: 'encuesta_inicio' | 'matricula' | 'entregable' | 'formulario';
  plantillaId: string | null;
  sesionId: string | null;
  programaId: string | null;
  programaNombre: string | null;
  nombre: string | null;
  sesiones: { numeroSesion: number; titulo: string; fechaProgramada: Date }[];
  // HU-25 §D: el servidor dice si completar este pendiente desbloquea algo (encuesta de ingreso,
  // matrícula, descubrimiento, jornada, quizzes). La web ya no lo deduce del tipo.
  bloqueante: boolean;
};

export interface PendientesAgrupados {
  total: number;
  porSesion: {
    numeroSesion: number;
    titulo: string;
    fechaProgramada: Date;
    realizada: boolean;
    items: Pendiente[];
  }[];
  generales: Pendiente[];
  // HU-25 §D: recursos del programa bloqueados para el estudiante y lo que falta en cada uno.
  bloqueos: BloqueoRecurso[];
}

const enviado = (rs: { estado: string }[]) => rs.some((r) => r.estado === 'submitted');

@Injectable()
export class PendientesEstudianteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ActorScopeService,
  ) {}

  /** Lista plana de pendientes del estudiante, en todos sus programas (`/estudiante/resumen`). */
  async listar(actor: AuthUser): Promise<Pendiente[]> {
    const [programas, plantillas, matriculasPendientes] = await Promise.all([
      this.prisma.programa.findMany({
        where: this.scope.programaScope(actor),
        select: {
          id: true,
          nombre: true,
          bitacoraHabilitadaEn: true,
          grupos: {
            where: { miembros: { some: { usuarioId: actor.sub } } },
            select: { presentacionFinal: { select: { entregadoEn: true } }, finalizadoEn: true },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      // Formularios individuales del estudiante (misma lógica que /formularios/disponibles):
      // snapshots de sus programas activos, incluida la encuesta de inicio de cada uno.
      this.prisma.plantillaFormulario.findMany({
        where: {
          activa: true,
          tipoFormulario: { in: [...TIPOS_INDIVIDUALES] }, // HU-25 §A: incluye descubrimiento, quiz, reto_ia, satisfaccion
          OR: [
            { programa: { is: { AND: [{ estado: 'activo' }, this.scope.programaScope(actor)] } } },
            // La encuesta de inicio, en todo programa que el estudiante ve (también borrador).
            {
              tipoFormulario: 'diagnostico_inicial',
              programa: {
                is: { AND: [{ estado: { in: ESTADOS_CON_ENCUESTA_INICIO } }, this.scope.programaScope(actor)] },
              },
            },
          ],
        },
        select: {
          id: true,
          nombre: true,
          programaId: true,
          tipoFormulario: true,
          desbloquea: true,
          sesiones: {
            select: { sesion: { select: { id: true, numeroSesion: true, titulo: true, fechaProgramada: true } } },
          },
          programa: { select: { id: true, nombre: true } },
          respuestas: { where: { usuarioRespondienteId: actor.sub }, select: { estado: true, sesionId: true } },
        },
      }),
      this.prisma.participantePrograma.findMany({
        where: { usuarioId: actor.sub, activo: true, confirmadoEn: null },
        select: { programa: { select: { id: true, nombre: true } } },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    const pendientes: Pendiente[] = [];

    // 1) Encuesta de inicio: una por programa (gate de ese programa). Deep-link al formulario.
    for (const encuesta of plantillas) {
      if (encuesta.tipoFormulario !== 'diagnostico_inicial' || enviado(encuesta.respuestas)) continue;
      pendientes.push({
        tipo: 'encuesta_inicio',
        plantillaId: encuesta.id,
        sesionId: null,
        programaId: encuesta.programaId,
        programaNombre: encuesta.programa?.nombre ?? null,
        nombre: encuesta.nombre,
        sesiones: [],
        bloqueante: true,
      });
    }

    // 2) Matrículas por confirmar (programas fuera de scope hasta confirmar).
    for (const m of matriculasPendientes) {
      pendientes.push({
        tipo: 'matricula',
        plantillaId: null,
        sesionId: null,
        programaId: m.programa.id,
        programaNombre: m.programa.nombre,
        nombre: null,
        sesiones: [],
        bloqueante: true, // sin confirmar, el programa queda fuera de scope (lo hace cumplir el servidor)
      });
    }

    // 3) Entregables del reto: un grupo con el reto habilitado (bitácora habilitada) y sin
    // presentación final entregada ni cierre (HU-23) aporta un entregable atribuido al programa.
    for (const p of programas) {
      const grupo = p.grupos[0] ?? null;
      if (grupo && p.bitacoraHabilitadaEn && !grupo.presentacionFinal && !grupo.finalizadoEn) {
        pendientes.push({
          tipo: 'entregable',
          plantillaId: null,
          sesionId: null,
          programaId: p.id,
          programaNombre: p.nombre,
          nombre: null,
          sesiones: [],
          bloqueante: false,
        });
      }
    }

    // 4) Formularios individuales del programa pendientes (descubrimiento, jornada, quizzes, reto
    // IA, encuesta de salida, satisfacción). Deep-link
    // al formulario, con `?from` a la vista del programa correspondiente. El diagnóstico
    // inicial ya salió arriba como `encuesta_inicio`.
    // HU-25 §C: la jornada (recurrente) aporta un pendiente por cada sesión ligada YA iniciada sin
    // respuesta enviada CON ese sesionId; las sesiones futuras aún no se pueden responder.
    const ahora = Date.now();
    const sinId = ({ numeroSesion, titulo, fechaProgramada }: { numeroSesion: number; titulo: string; fechaProgramada: Date }) =>
      ({ numeroSesion, titulo, fechaProgramada });
    for (const pl of plantillas) {
      if (pl.tipoFormulario === 'diagnostico_inicial') continue;
      const base = {
        tipo: 'formulario' as const,
        plantillaId: pl.id,
        programaId: pl.programaId,
        programaNombre: pl.programa?.nombre ?? null,
        nombre: pl.nombre,
        bloqueante: esBloqueante(pl),
      };
      const sesiones = pl.sesiones.map((v) => v.sesion).sort((a, b) => a.numeroSesion - b.numeroSesion);
      if (esRecurrentePorSesion(pl.tipoFormulario)) {
        for (const ses of sesiones) {
          if (ses.fechaProgramada.getTime() > ahora) continue;
          if (enviado(pl.respuestas.filter((r) => r.sesionId === ses.id))) continue;
          pendientes.push({ ...base, sesionId: ses.id, sesiones: [sinId(ses)] });
        }
      } else if (!enviado(pl.respuestas)) {
        // Ligado a una sesión que aún no empieza (p. ej. encuestas de cierre): todavía no se puede
        // responder, así que no es un pendiente (igual que la jornada de una sesión futura).
        if (sesionQueAbre(pl.tipoFormulario, sesiones, ahora)) continue;
        pendientes.push({ ...base, sesionId: null, sesiones: sesiones.map(sinId) });
      }
    }

    return pendientes;
  }

  /**
   * Pendientes de UN programa divididos por sesión (HU-13). El llamador ya verificó el acceso.
   * Las matrículas por confirmar (ámbito estudiante) van siempre a `generales`; el resto
   * (encuesta de inicio, entregable, formulario) solo si son de `programaId`.
   */
  async agrupar(actor: AuthUser, programaId: string): Promise<PendientesAgrupados> {
    const todos = await this.listar(actor);
    const delPrograma = todos.filter((p) => p.tipo === 'matricula' || p.programaId === programaId);

    const sesiones = new Map<number, PendientesAgrupados['porSesion'][number]>();
    const generales: Pendiente[] = [];
    const now = Date.now();
    for (const p of delPrograma) {
      // N:M: un formulario de una sola respuesta ligado a varias sesiones aparece en cada una y
      // cuenta una vez en total. La jornada (HU-25 §C) ya llega como un pendiente por sesión, con
      // una sola sesión cada uno: cae en la suya y cada sesión cuenta aparte.
      if (p.tipo === 'formulario' && p.sesiones.length > 0) {
        for (const ses of p.sesiones) {
          let grupo = sesiones.get(ses.numeroSesion);
          if (!grupo) {
            grupo = {
              numeroSesion: ses.numeroSesion,
              titulo: ses.titulo,
              fechaProgramada: ses.fechaProgramada,
              realizada: ses.fechaProgramada.getTime() < now,
              items: [],
            };
            sesiones.set(grupo.numeroSesion, grupo);
          }
          grupo.items.push(p);
        }
      } else {
        generales.push(p);
      }
    }

    const porSesion = [...sesiones.values()].sort((a, b) => a.numeroSesion - b.numeroSesion);
    const flujo = await this.scope.cargarFlujo(this.prisma, actor, programaId);
    const bloqueos = flujo ? bloqueosPrograma(flujo, now) : [];
    return { total: delPrograma.length, porSesion, generales, bloqueos };
  }
}
