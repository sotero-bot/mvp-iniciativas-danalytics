import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';

import { PrismaService } from '../../../prisma.service';
import { conFotoUrlEnProgramas } from '../../storage/foto-usuario';
import { S3Service } from '../../storage/S3Service';
import { ActorScopeService } from '../../auth/scoping/actor-scope.service';
import { JwtAuthGuard, RolesGuard, Roles, CurrentUser } from '../../auth/guards';
import type { AuthUser } from '../../auth/guards';
import { AppError } from '../../../shared/errors/AppError';
import { validarUrlHttp } from '../../../shared/utils/url-externa';
import { ENTREGA_SELECT, entregaCompleta } from '../../grupos/application/entrega-grupo';
import { derivarFasePrograma } from '../../programas/application/fase-programa';
import { retosGrupoSelect, retosParaEstudiante, retosParaFacilitador } from '../../grupos/application/retos-entregados';
import { PendientesEstudianteService } from '../application/pendientes-estudiante.service';
import { bloqueoSesion, bloqueosPrograma, type FlujoEstudiante } from '../../../shared/catalogos/flujo-formularios';

// C-03: el facilitador ve la presentación desde 7 días calendario antes de la sesión.
const FACILITADOR_ANTELACION_MS = 7 * 24 * 60 * 60 * 1000;
// RF-09 (aclaración 2026-07-17): el estudiante ve los recursos 24 h DESPUÉS de la sesión.
const ESTUDIANTE_ESPERA_MS = 24 * 60 * 60 * 1000;

const SESION_SELECT = {
  id: true,
  programaId: true,
  numeroSesion: true,
  tipo: true,
  titulo: true,
  descripcion: true,
  fechaProgramada: true,
  materialArchivoKey: true,
  urlPresentacion: true,
  presentacionArchivoKey: true,
  urlGrabacion: true,
  urlRecursos: true,
  materialDesbloqueoEn: true,
  estado: true,
};

// RF-06/RF-08/RF-09/RNF-03/RNF-08: gating de sesiones para facilitador/estudiante
// y URL firmada de corta duración para el material.
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('facilitador', 'estudiante')
@Controller()
export class ActorSesionesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ActorScopeService,
    private readonly s3: S3Service,
    private readonly pendientesService: PendientesEstudianteService,
  ) {}

  // Glue mínimo para que la UI pueda listar "mis programas" antes de poder pedir
  // sesiones/material de uno concreto (los endpoints de Fase 1 asumen programaId
  // conocido). Reutiliza el mismo fragmento WHERE que assertProgramaAccessible.
  @Get('programas')
  async listMisProgramas(@CurrentUser() actor: AuthUser) {
    const programas = await this.prisma.programa.findMany({
      where: this.scope.programaScope(actor),
      select: {
        id: true,
        nombre: true,
        estado: true,
        fechaInicio: true,
        fechaFin: true,
        diasGracia: true,
        bitacoraHabilitadaEn: true,
        presentacionDesdeSesion: true,
        sesiones: { select: { numeroSesion: true, fechaProgramada: true } },
        // HU-23: solo para contar (revisión por programa del facilitador/admin).
        grupos: { select: { finalizadoEn: true, ...ENTREGA_SELECT } },
        empresa: { select: { id: true, nombre: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    const now = new Date();
    // RF-03/RN-03: el facilitador con la gracia vencida sigue viendo el programa
    // (lectura), pero el frontend usa este flag para ocultar las acciones de escritura.
    return programas.map(({ grupos, ...p }) => ({
      ...p,
      // HU-23: el estudiante no ve el estado de los demás grupos. "Listo para revisar" = entregó
      // todo en la fase 3 (presentación + bitácora + plantilla) y aún no se finalizó.
      ...(actor.role === 'estudiante'
        ? {}
        : {
            gruposResumen: {
              total: grupos.length,
              listos: grupos.filter((g) => !g.finalizadoEn && entregaCompleta(g)).length,
              finalizados: grupos.filter((g) => g.finalizadoEn).length,
            },
          }),
      soloLectura: this.scope.graciaVencida(actor, p),
      // Vista de PROGRAMA (la consumen facilitador y estudiante): hayPresentacionEntregada
      // es false a propósito. La fase sale del gate del programa, no de la entrega de un
      // grupo. La vista de grupo del estudiante está en /estudiante/resumen.
      fase: derivarFasePrograma(
        {
          bitacoraHabilitadaEn: p.bitacoraHabilitadaEn,
          presentacionDesdeSesion: p.presentacionDesdeSesion,
          sesiones: p.sesiones,
          hayPresentacionEntregada: false,
        },
        now,
      ),
    }));
  }

  // Confirmación de matrícula (RN nueva): el estudiante debe aceptar en la plataforma su
  // registro al programa. Mientras no confirme, el programa no aparece en `programaScope`
  // (ver actor-scope.service), así que este endpoint consulta la matrícula directamente
  // para que la UI pueda mostrarle los programas pendientes de confirmar.
  @Get('programas/pendientes')
  @Roles('estudiante')
  async listProgramasPendientes(@CurrentUser() actor: AuthUser) {
    const pendientes = await this.prisma.participantePrograma.findMany({
      where: { usuarioId: actor.sub, activo: true, confirmadoEn: null },
      select: {
        programa: {
          select: {
            id: true,
            nombre: true,
            empresa: { select: { id: true, nombre: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    return pendientes.map((p) => p.programa);
  }

  // El estudiante confirma su registro al programa. Idempotente: si ya estaba confirmado
  // no cambia la fecha original (solo marca las que aún no tienen confirmadoEn).
  @Post('programas/:id/confirmar')
  @Roles('estudiante')
  async confirmarPrograma(@Param('id') programaId: string, @CurrentUser() actor: AuthUser) {
    const existe = await this.prisma.participantePrograma.findFirst({
      where: { programaId, usuarioId: actor.sub, activo: true },
      select: { id: true, confirmadoEn: true },
    });
    if (!existe) throw new AppError('PARTICIPANTE_NOT_FOUND');
    if (!existe.confirmadoEn) {
      await this.prisma.participantePrograma.update({
        where: { id: existe.id },
        data: { confirmadoEn: new Date() },
      });
    }
    return { programaId, confirmado: true };
  }

  // HU-12: resumen del programa para la vista "Programa" (nombre, fase, docentes con correo).
  // Es lectura: assertProgramaAccessible (no Editable) para que el facilitador con la gracia
  // vencida siga viendo el programa. El bloque `retos` (HU-03) se recorta por rol.
  @Get('programas/:id/resumen')
  async resumenPrograma(@Param('id') programaId: string, @CurrentUser() actor: AuthUser) {
    await this.scope.assertProgramaAccessible(this.prisma, actor, programaId);
    const programa = await this.prisma.programa.findUnique({
      where: { id: programaId },
      select: {
        id: true,
        nombre: true,
        descripcion: true,
        estado: true,
        timezone: true,
        fechaInicio: true,
        fechaFin: true,
        totalSesionesEsperadas: true,
        bitacoraHabilitadaEn: true,
        presentacionDesdeSesion: true,
        empresa: { select: { id: true, nombre: true } },
        // Usuario.email es nullable: el frontend debe tratarlo como tal.
        // HU-18: sin teléfono (solo el admin lo ve); la foto sale como `fotoUrl` firmada.
        facilitadores: { select: { usuario: { select: { id: true, nombre: true, email: true, tituloAcademico: true, fotoKey: true } } } },
        sesiones: {
          select: { numeroSesion: true, titulo: true, fechaProgramada: true },
          orderBy: { numeroSesion: 'asc' },
        },
      },
    });
    if (!programa) throw new AppError('PROGRAMA_NOT_FOUND');

    // HU-03: contador de retos entregados; el recorte por rol vive en el shaper (RN-07).
    const grupos = await this.prisma.grupo.findMany({
      where: { programaId },
      select: retosGrupoSelect(actor.sub),
      orderBy: { orden: 'asc' },
    });
    const retos = actor.role === 'facilitador' ? retosParaFacilitador(grupos) : retosParaEstudiante(grupos);

    const now = new Date();
    const futuras = programa.sesiones.filter((s) => s.fechaProgramada.getTime() >= now.getTime());
    const proxima = futuras.reduce<(typeof futuras)[number] | null>(
      (min, s) => (!min || s.fechaProgramada.getTime() < min.fechaProgramada.getTime() ? s : min),
      null,
    );

    return {
      id: programa.id,
      nombre: programa.nombre,
      descripcion: programa.descripcion,
      empresa: programa.empresa,
      estado: programa.estado,
      timezone: programa.timezone,
      fechaInicio: programa.fechaInicio,
      fechaFin: programa.fechaFin,
      // Vista de programa: hayPresentacionEntregada es false a propósito (ver listMisProgramas).
      fase: derivarFasePrograma(
        {
          bitacoraHabilitadaEn: programa.bitacoraHabilitadaEn,
          presentacionDesdeSesion: programa.presentacionDesdeSesion,
          sesiones: programa.sesiones,
          hayPresentacionEntregada: false,
        },
        now,
      ),
      facilitadores: (await conFotoUrlEnProgramas(this.s3, [programa]))[0].facilitadores.map((f) => f.usuario),
      // Mismo criterio que resumenEstudiante, para que los números no se contradigan.
      sesionesTotal: programa.totalSesionesEsperadas ?? programa.sesiones.length,
      sesionesRealizadas: programa.sesiones.length - futuras.length,
      proximaSesion: proxima
        ? { numeroSesion: proxima.numeroSesion, titulo: proxima.titulo, fechaProgramada: proxima.fechaProgramada }
        : null,
      retos,
    };
  }

  // HU-19: herramientas externas y personal de apoyo del programa. SOLO facilitador (decisión del
  // usuario): el `@Roles` de clase admite también al estudiante, por eso se sobrescribe aquí.
  // Lectura → assertProgramaAccessible; un facilitador ajeno recibe FORBIDDEN.
  @Get('programas/:id/recursos')
  @Roles('facilitador')
  async recursosPrograma(@Param('id') programaId: string, @CurrentUser() actor: AuthUser) {
    await this.scope.assertProgramaAccessible(this.prisma, actor, programaId);
    return this.prisma.recursoPrograma.findMany({
      where: { programaId },
      select: {
        id: true,
        tipo: true,
        nombre: true,
        rol: true,
        descripcion: true,
        proveedor: true,
        email: true,
        telefono: true,
        url: true,
        orden: true,
      },
      orderBy: { orden: 'asc' },
    });
  }

  @Get('programas/:id/sesiones')
  async listSesiones(@Param('id') programaId: string, @CurrentUser() actor: AuthUser) {
    await this.scope.assertProgramaAccessible(this.prisma, actor, programaId);
    const [sesiones, programa] = await Promise.all([
      this.prisma.sesion.findMany({
        where: { programaId },
        select: SESION_SELECT,
        orderBy: { numeroSesion: 'asc' },
      }),
      // C-01: los facilitadores son del programa (N:M), no de la sesión; se
      // adjuntan a cada sesión para que el estudiante vea de quién es. Siempre
      // visibles (el nombre no es material, no se gatea).
      this.prisma.programa.findUnique({
        where: { id: programaId },
        select: {
          timezone: true,
          // HU-18: sin teléfono (solo el admin lo ve); la foto sale como `fotoUrl` firmada.
        facilitadores: { select: { usuario: { select: { id: true, nombre: true, email: true, tituloAcademico: true, fotoKey: true } } } },
        },
      }),
    ]);
    const facilitadores = programa
      ? (await conFotoUrlEnProgramas(this.s3, [programa]))[0].facilitadores.map((f) => f.usuario)
      : [];
    const timezone = programa?.timezone ?? 'UTC';
    const now = Date.now();
    // HU-25 §D: bloqueo por formulario (solo estudiante; se suma al de tiempo, no lo reemplaza).
    // - accesoBloqueado: falta el ingreso, el descubrimiento (entendimiento) o la jornada del
    //   entrenamiento anterior → la sesión se ve con candado y sin material, URLs ni formularios ligados.
    // - faltan: lo que bloquea el material (acceso + la jornada de la propia sesión). La jornada propia
    //   no oculta los formularios ligados: es uno de ellos y hay que poder responderla.
    const flujo = actor.role === 'estudiante' ? await this.scope.cargarFlujo(this.prisma, actor, programaId) : null;
    return Promise.all(
      sesiones.map(async (s) => {
        const porFormulario = flujo ? bloqueoSesion(flujo, s.id, now) : { acceso: [], material: [] };
        const porTiempo = this.estaBloqueada(s, actor.role, now);
        const bloqueada = porTiempo || porFormulario.material.length > 0;
        // No filtrar los recursos (presentación/grabación) mientras la sesión siga
        // bloqueada para el rol: el gating es servidor, no solo cosmético en la UI.
        // La presentación puede ser un enlace (urlPresentacion) o un archivo subido a
        // S3 (presentacionArchivoKey), servido con una URL firmada de corta duración.
        const presentacionArchivoUrl =
          bloqueada || !s.presentacionArchivoKey
            ? null
            : await this.s3.getPresignedGetUrl(s.presentacionArchivoKey, 3600);
        return {
          ...s,
          facilitadores,
          timezone,
          urlPresentacion: bloqueada ? null : s.urlPresentacion,
          presentacionArchivoUrl,
          urlGrabacion: bloqueada ? null : s.urlGrabacion,
          // HU-10: la carpeta de recursos sigue el mismo bloqueo que la presentación.
          urlRecursos: bloqueada ? null : s.urlRecursos,
          bloqueada,
          // 'formulario' manda sobre 'tiempo': es lo que el estudiante puede resolver ya.
          motivoBloqueo: porFormulario.material.length > 0 ? ('formulario' as const) : porTiempo ? ('tiempo' as const) : null,
          accesoBloqueado: porFormulario.acceso.length > 0,
          faltan: porFormulario.material,
          desbloqueaEn: this.desbloqueoEn(s, actor.role).toISOString(),
        };
      }),
    );
  }

  // Dashboard de inicio del estudiante: agrega en una sola llamada la próxima
  // sesión, los pendientes de acción y un resumen por programa. Evita que el home
  // haga N peticiones (una de sesiones por programa) y centraliza el gating de
  // sesiones (mismos helpers que listSesiones) en el servidor.
  @Get('estudiante/resumen')
  @Roles('estudiante')
  async resumenEstudiante(@CurrentUser() actor: AuthUser) {
    const now = Date.now();

    const [programas, pendientes] = await Promise.all([
      this.prisma.programa.findMany({
        where: this.scope.programaScope(actor),
        select: {
          id: true,
          nombre: true,
          timezone: true,
          totalSesionesEsperadas: true,
          bitacoraHabilitadaEn: true,
          presentacionDesdeSesion: true,
          empresa: { select: { id: true, nombre: true } },
          sesiones: {
            select: {
              id: true, // HU-25 §D: para cruzar la próxima sesión con su bloqueo por formulario
              numeroSesion: true,
              titulo: true,
              fechaProgramada: true,
              urlPresentacion: true,
              presentacionArchivoKey: true,
              urlGrabacion: true,
              urlRecursos: true,
            },
            orderBy: { numeroSesion: 'asc' },
          },
          grupos: {
            where: { miembros: { some: { usuarioId: actor.sub } } },
            select: {
              nombre: true,
              _count: { select: { miembros: true } },
              respuestasFormulario: {
                where: { plantilla: { is: { tipoFormulario: { in: ['bitacora', 'plantilla_proyecto'] }, activa: true } } },
                select: { id: true },
              },
              presentacionFinal: { select: { entregadoEn: true } },
              finalizadoEn: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      // HU-13: los pendientes viven en un servicio compartido con GET programas/:id/pendientes.
      this.pendientesService.listar(actor),
    ]);

    // HU-25 §D: estado del flujo de formularios de cada programa (el servidor es la autoridad de
    // los bloqueos; mismo cálculo que GET estudiante/programas/:id/pendientes).
    const flujos = new Map<string, FlujoEstudiante | null>(
      await Promise.all(
        programas.map(async (p) => [p.id, await this.scope.cargarFlujo(this.prisma, actor, p.id)] as const),
      ),
    );

    // Resumen por programa.
    const resumenProgramas = programas.map((p) => {
      const flujo = flujos.get(p.id) ?? null;
      const sesionesRealizadas = p.sesiones.filter((s) => s.fechaProgramada.getTime() < now).length;
      const sesionesTotal = p.totalSesionesEsperadas ?? p.sesiones.length;
      const grupo = p.grupos[0] ?? null;

      let reto: 'sin_grupo' | 'bloqueado' | 'entregado' | 'finalizado' | 'en_progreso' | 'sin_iniciar';
      if (!grupo) reto = 'sin_grupo';
      else if (grupo.finalizadoEn) reto = 'finalizado'; // HU-23: cerrado por el revisor
      else if (grupo.presentacionFinal) reto = 'entregado';
      else if (!p.bitacoraHabilitadaEn) reto = 'bloqueado';
      else if (grupo.respuestasFormulario.length > 0) reto = 'en_progreso';
      else reto = 'sin_iniciar';

      return {
        id: p.id,
        nombre: p.nombre,
        empresa: p.empresa,
        sesionesTotal,
        sesionesRealizadas,
        grupo: grupo ? { nombre: grupo.nombre, miembros: grupo._count.miembros } : null,
        reto,
        // Vista de GRUPO: aquí hayPresentacionEntregada refleja la entrega del grupo del
        // estudiante, no del programa entero. Para el estudiante el programa está en fase 3
        // en cuanto SU grupo entregó. Facilitador/cliente (HU-12, HU-15) pasan false y la
        // fase sale del gate del programa, que es la lectura correcta al mirar todos los grupos.
        fase: derivarFasePrograma(
          {
            bitacoraHabilitadaEn: p.bitacoraHabilitadaEn,
            presentacionDesdeSesion: p.presentacionDesdeSesion,
            sesiones: p.sesiones,
            hayPresentacionEntregada: !!grupo?.presentacionFinal,
            grupoFinalizado: !!grupo?.finalizadoEn,
          },
          new Date(now),
        ),
        bloqueos: flujo ? bloqueosPrograma(flujo, now) : [],
      };
    });

    // Próxima sesión: la más cercana en el futuro entre TODOS los programas.
    let proxima: {
      sesionId: string;
      programaId: string;
      programaNombre: string;
      timezone: string;
      numeroSesion: number;
      titulo: string;
      fechaProgramada: Date;
      tieneRecursos: boolean;
    } | null = null;
    for (const p of programas) {
      for (const s of p.sesiones) {
        if (s.fechaProgramada.getTime() < now) continue;
        if (!proxima || s.fechaProgramada.getTime() < proxima.fechaProgramada.getTime()) {
          proxima = {
            sesionId: s.id,
            programaId: p.id,
            programaNombre: p.nombre,
            timezone: p.timezone,
            numeroSesion: s.numeroSesion,
            titulo: s.titulo,
            fechaProgramada: s.fechaProgramada,
            tieneRecursos: !!(s.urlPresentacion || s.presentacionArchivoKey || s.urlGrabacion || s.urlRecursos),
          };
        }
      }
    }

    // HU-25 §D: mismo criterio que listSesiones: el bloqueo por formulario se suma al de tiempo
    // y, si existe, es el motivo que se muestra (es lo que el estudiante puede resolver ya).
    const proximaSesion = proxima
      ? (() => {
          const flujo = flujos.get(proxima.programaId) ?? null;
          const faltan = flujo ? bloqueoSesion(flujo, proxima.sesionId, now).material : [];
          const porTiempo = this.estaBloqueada(
            { fechaProgramada: proxima.fechaProgramada, materialDesbloqueoEn: null },
            actor.role,
            now,
          );
          return {
            programaId: proxima.programaId,
            programaNombre: proxima.programaNombre,
            numeroSesion: proxima.numeroSesion,
            titulo: proxima.titulo,
            fechaProgramada: proxima.fechaProgramada.toISOString(),
            timezone: proxima.timezone,
            bloqueada: porTiempo || faltan.length > 0,
            motivoBloqueo: faltan.length > 0 ? ('formulario' as const) : porTiempo ? ('tiempo' as const) : null,
            faltan,
            desbloqueaEn: this.desbloqueoEn({ fechaProgramada: proxima.fechaProgramada }, actor.role).toISOString(),
            tieneRecursos: proxima.tieneRecursos,
          };
        })()
      : null;

    return {
      proximaSesion,
      pendientes,
      programas: resumenProgramas,
    };
  }

  // HU-13: pendientes del estudiante en un programa, divididos por sesión + generales.
  @Get('estudiante/programas/:id/pendientes')
  @Roles('estudiante')
  async pendientesPrograma(@Param('id') programaId: string, @CurrentUser() actor: AuthUser) {
    await this.scope.assertProgramaAccessible(this.prisma, actor, programaId);
    return this.pendientesService.agrupar(actor, programaId);
  }

  @Get('sesiones/:id/material')
  async getMaterial(@Param('id') sesionId: string, @CurrentUser() actor: AuthUser) {
    const sesion = await this.prisma.sesion.findUnique({ where: { id: sesionId }, select: SESION_SELECT });
    if (!sesion) throw new AppError('SESION_NOT_FOUND');
    await this.scope.assertProgramaAccessible(this.prisma, actor, sesion.programaId);
    // HU-25 §D: el material exige el acceso a la sesión y su propia jornada (solo estudiante),
    // ADEMÁS de las 24 h. El formulario va primero: es lo que el estudiante puede resolver.
    if (actor.role === 'estudiante') {
      await this.scope.assertRequisitosCumplidos(this.prisma, actor, sesion.programaId, 'material_sesion', {
        sesionId: sesion.id,
      });
    }

    if (this.estaBloqueada(sesion, actor.role, Date.now())) {
      throw new AppError('SESION_BLOQUEADA');
    }

    // RNF-03: URL firmada de expiración corta (≤ 1 h), generada on-demand; sin
    // downloadFilename para que quede "inline" y el visor de PDF.js pueda
    // renderizarla en <canvas> en vez de forzar descarga.
    const url = sesion.materialArchivoKey ? await this.s3.getPresignedGetUrl(sesion.materialArchivoKey, 3600) : null;
    // La presentación se entrega junto al material (mismo gating de arriba): puede ser un
    // enlace (urlPresentacion) o un archivo subido a S3, servido con URL firmada.
    const presentacionArchivoUrl = sesion.presentacionArchivoKey
      ? await this.s3.getPresignedGetUrl(sesion.presentacionArchivoKey, 3600)
      : null;
    return {
      url,
      urlPresentacion: sesion.urlPresentacion,
      presentacionArchivoUrl,
      urlGrabacion: sesion.urlGrabacion,
      urlRecursos: sesion.urlRecursos,
    };
  }

  // C-04 (aclaración 2026-07-14): el facilitador sube el enlace de grabación de una
  // sesión suya. El admin sube la presentación/material; la grabación la pone el
  // facilitador tras dar la sesión. Solo sesión actual o pasada (SESION_FUTURA si no).
  @Patch('facilitador/sesiones/:id/grabacion')
  @Roles('facilitador')
  async subirGrabacion(
    @Param('id') sesionId: string,
    @Body() body: { urlGrabacion: string | null },
    @CurrentUser() actor: AuthUser,
  ) {
    const sesion = await this.prisma.sesion.findUnique({
      where: { id: sesionId },
      select: { id: true, programaId: true, fechaProgramada: true },
    });
    if (!sesion) throw new AppError('SESION_NOT_FOUND');
    await this.scope.assertProgramaEditable(this.prisma, actor, sesion.programaId);
    if (sesion.fechaProgramada.getTime() > Date.now()) throw new AppError('SESION_FUTURA');
    const url = validarUrlHttp(body?.urlGrabacion, 'urlGrabacion'); // HU-10
    await this.prisma.sesion.update({ where: { id: sesionId }, data: { urlGrabacion: url } });
    return { id: sesionId, urlGrabacion: url };
  }

  private estaBloqueada(
    sesion: { fechaProgramada: Date; materialDesbloqueoEn: Date | null },
    role: AuthUser['role'],
    now: number,
  ): boolean {
    return this.desbloqueoEn(sesion, role).getTime() > now;
  }

  // Momento en que los recursos de la sesión quedan disponibles para el rol.
  private desbloqueoEn(
    sesion: { fechaProgramada: Date },
    role: AuthUser['role'],
  ): Date {
    if (role === 'facilitador') {
      // C-03 (aclaración 2026-07-14): el facilitador ve la presentación desde 7 días
      // calendario antes de la fecha de la sesión.
      return new Date(sesion.fechaProgramada.getTime() - FACILITADOR_ANTELACION_MS);
    }
    // RF-09 (aclaración 2026-07-17): el estudiante ve los recursos (presentación /
    // grabación) 24 h DESPUÉS de que la sesión ocurrió; antes, bloqueada.
    return new Date(sesion.fechaProgramada.getTime() + ESTUDIANTE_ESPERA_MS);
  }
}
