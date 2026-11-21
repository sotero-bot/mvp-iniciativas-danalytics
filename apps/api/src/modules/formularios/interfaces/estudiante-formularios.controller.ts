import { Body, Controller, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { Prisma, TipoFormulario } from '@prisma/client';
import { randomUUID } from 'crypto';

import { PrismaService } from '../../../prisma.service';
import { ActorScopeService } from '../../auth/scoping/actor-scope.service';
import { JwtAuthGuard, RolesGuard, Roles, CurrentUser } from '../../auth/guards';
import type { AuthUser } from '../../auth/guards';
import { AppError } from '../../../shared/errors/AppError';
import { TranslationService } from '../../translation/translation.service';
import {
  CAMPO_FORM_TRANS_FIELDS,
  PLANTILLA_FORM_TRANS_FIELDS,
} from '../../../shared/i18n/translatable-locales';
import { derivarConfigPublica } from '../application/form-config';
import { calcularScoresPorDimension, CampoParaScoring } from '../application/scoring';
import { calificarQuiz } from '../application/calificar-quiz';
import { formatearModelos, sustituirModelos, sustituirModelosEnCampo } from '../application/sustituir-modelos';
import { ESTADOS_CON_ENCUESTA_INICIO } from '../application/encuesta-inicio';
import { TIPOS_INDIVIDUALES, esRecurrentePorSesion } from '../application/tipos-formulario';
import { sesionQueAbre } from '../../../shared/catalogos/flujo-formularios';

// Fase 2: formularios individuales (usuarioRespondienteId). Los grupales
// (bitacora / plantilla_proyecto) llegan con la Fase 3 vía recursos de grupo.
// HU-25 §A: el catálogo (con descubrimiento, quiz, reto_ia y satisfaccion) vive en tipos-formulario.ts.

// La encuesta de inicio (diagnostico_inicial) es POR PROGRAMA: el estudiante responde
// el snapshot de cada programa en el que participa (su respuesta queda con ese
// programaId). Las plantillas globales (programaId=null) son solo el catálogo del que
// se copian los snapshots; ningún estudiante las responde directamente.

interface DraftDto {
  datos: Record<string, unknown>;
}

// HU-25 §C (decisión 2): la evaluación de la jornada (tipo recurrente, ver
// TIPOS_POR_SESION_RESPUESTA) tiene UNA respuesta por sesión. GET, PUT draft y POST submit
// reciben la sesión como query `?sesionId=` (igual en los tres, también en los que llevan body).
// Para un tipo recurrente es obligatoria; para el resto se ignora y la respuesta queda con
// sesionId = null.
type EstadoFormulario = 'pendiente' | 'en_progreso' | 'enviado';

const estadoDe = (r: { estado: string } | null | undefined): EstadoFormulario =>
  !r ? 'pendiente' : r.estado === 'submitted' ? 'enviado' : 'en_progreso';

// RNF-04/RN-02: select SIN configJson — lo público viaja en configPublica derivada.
const CAMPO_PUBLICO_SELECT = {
  id: true,
  campoPadreId: true,
  tipoCampo: true,
  etiqueta: true,
  descripcion: true,
  esObligatorio: true,
  orden: true,
} satisfies Prisma.CampoFormularioSelect;

// Autorización (Plan 2 §0.1, RF-28/RF-29/RNF-09): respondiente estudiante.
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('estudiante')
@Controller('formularios')
export class EstudianteFormulariosController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ActorScopeService,
    private readonly translations: TranslationService,
  ) {}

  // RF-28: dashboard de formularios del estudiante con su estado
  // (pendiente / en_progreso / enviado).
  @Get('disponibles')
  async disponibles(@CurrentUser() actor: AuthUser) {
    const plantillas = await this.prisma.plantillaFormulario.findMany({
      where: {
        activa: true,
        tipoFormulario: { in: [...TIPOS_INDIVIDUALES] },
        // Snapshots de los programas del estudiante: los formularios, solo de programas
        // activos; la encuesta de inicio, de todo programa que el estudiante ve.
        OR: [
          { programa: { is: { AND: [{ estado: 'activo' }, this.scope.programaScope(actor)] } } },
          {
            tipoFormulario: 'diagnostico_inicial',
            programa: { is: { AND: [{ estado: { in: ESTADOS_CON_ENCUESTA_INICIO } }, this.scope.programaScope(actor)] } },
          },
        ],
      },
      select: {
        id: true,
        programaId: true,
        tipoFormulario: true,
        nombre: true,
        descripcion: true,
        programa: { select: { id: true, nombre: true } },
        // HU-13: sesiones del programa a las que está ligado (N:M).
        sesiones: { select: { sesion: { select: { id: true, numeroSesion: true, titulo: true, fechaProgramada: true } } } },
        respuestas: {
          where: { usuarioRespondienteId: actor.sub },
          select: { estado: true, enviadoEn: true, updatedAt: true, sesionId: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    const ahora = Date.now();
    return plantillas.map(p => {
      const recurrente = esRecurrentePorSesion(p.tipoFormulario);
      // Recurrente: cada sesión tiene su respuesta. Resto: una respuesta (sesionId null) para todo.
      const respuesta = recurrente ? null : p.respuestas.find(r => r.sesionId === null) ?? p.respuestas[0] ?? null;
      const estadoUnico = estadoDe(respuesta);
      const sesiones = p.sesiones
        .map(({ sesion }) => ({
          id: sesion.id,
          numeroSesion: sesion.numeroSesion,
          titulo: sesion.titulo,
          fechaProgramada: sesion.fechaProgramada,
          // Solo se responde desde que empieza la sesión (antes se ve deshabilitado).
          iniciada: sesion.fechaProgramada.getTime() <= ahora,
          estado: recurrente ? estadoDe(p.respuestas.find(r => r.sesionId === sesion.id)) : estadoUnico,
        }))
        .sort((a, b) => a.numeroSesion - b.numeroSesion);
      // De UNA respuesta ligado a sesiones: se abre al empezar la primera (null = ya se responde).
      const espera = sesionQueAbre(p.tipoFormulario, sesiones, ahora);
      return {
        id: p.id,
        programaId: p.programaId,
        programa: p.programa,
        tipoFormulario: p.tipoFormulario,
        nombre: p.nombre,
        descripcion: p.descripcion,
        recurrente,
        estado: recurrente ? estadoRecurrente(sesiones) : estadoUnico,
        enviadoEn: respuesta?.enviadoEn ?? null,
        disponibleDesde: espera?.fechaProgramada ?? null,
        sesiones,
      };
    });
  }

  // RF-28/RNF-04: formulario para responder — campos SIN configJson, con
  // configPublica sanitizada + el draft propio para retomar (RNF-09).
  @Get(':plantillaId')
  async getFormulario(
    @Param('plantillaId') plantillaId: string,
    @CurrentUser() actor: AuthUser,
    @Query('locale') locale?: string,
    @Query('sesionId') sesionIdParam?: string,
  ) {
    const plantilla = await this.assertRespondible(plantillaId, actor);
    // §C: la jornada de una sesión que aún no empieza se puede VER (deshabilitada), no responder.
    const sesion = await this.resolverSesion(plantilla, sesionIdParam, { permitirNoIniciada: true });
    await this.assertFlujo(plantilla, actor, sesion?.id ?? null);
    // Formulario de una respuesta ligado a una sesión que aún no empieza: se VE deshabilitado.
    const espera = sesion ? null : await this.sesionQueLoAbre(plantilla);

    const campos = await this.prisma.campoFormulario.findMany({
      where: { plantillaId },
      select: { ...CAMPO_PUBLICO_SELECT, configJson: true },
      orderBy: { orden: 'asc' },
    });

    const respuesta = await this.prisma.respuestaFormulario.findFirst({
      where: { plantillaId, usuarioRespondienteId: actor.sub, sesionId: sesion?.id ?? null },
      select: { estado: true, datosRespuestaJson: true, enviadoEn: true },
    });

    // Contenido dinámico: overlay vía TranslationService (Plan 2 §0.4), no t().
    const [plantillaOverlay, campoOverlay] =
      locale && locale !== 'es'
        ? await Promise.all([
            this.translations.applyOverlay('PlantillaFormulario', [plantilla.id], locale, PLANTILLA_FORM_TRANS_FIELDS),
            this.translations.applyOverlay('CampoFormulario', campos.map(c => c.id), locale, CAMPO_FORM_TRANS_FIELDS),
          ])
        : [{}, {}];

    // "Gemini" en los enunciados → modelos del programa (las opciones no se tocan).
    const modelos = await this.modelosDelPrograma(plantilla, locale);

    const pt = plantillaOverlay[plantilla.id] ?? {};
    return {
      id: plantilla.id,
      programaId: plantilla.programaId,
      tipoFormulario: plantilla.tipoFormulario,
      nombre: sustituirModelos(pt.nombre ?? plantilla.nombre, modelos),
      descripcion: sustituirModelos(pt.descripcion ?? plantilla.descripcion, modelos),
      videoUrl: plantilla.videoUrl, // HU-09: video guía (no se traduce por idioma)
      // HU-25 §C: sesión a la que corresponde la respuesta (solo formularios recurrentes).
      // `iniciada: false` → la web lo muestra deshabilitado hasta `fechaProgramada`.
      // En uno de UNA respuesta ligado a sesiones, mientras la primera no empiece, llega esa sesión
      // con `iniciada: false` (la respuesta sigue siendo sin sesión).
      sesion: sesion
        ? {
            id: sesion.id,
            numeroSesion: sesion.numeroSesion,
            titulo: sesion.titulo,
            fechaProgramada: sesion.fechaProgramada,
            iniciada: sesion.iniciada,
          }
        : espera
          ? { ...espera, iniciada: false }
          : null,
      campos: campos.map(({ configJson, ...campo }) => {
        const ct = campoOverlay[campo.id] ?? {};
        return sustituirModelosEnCampo(
          {
            ...campo,
            etiqueta: ct.etiqueta ?? campo.etiqueta,
            descripcion: ct.descripcion ?? campo.descripcion,
            // RNF-04/RN-02: nunca configJson (contiene score); solo la config pública.
            configPublica: derivarConfigPublica(campo.tipoCampo, configJson),
          },
          modelos,
        );
      }),
      respuesta: respuesta
        ? { estado: respuesta.estado, datos: respuesta.datosRespuestaJson, enviadoEn: respuesta.enviadoEn }
        : null,
    };
  }

  // RNF-09: autosave del draft (el front lo llama cada 30 s).
  @Put(':plantillaId/draft')
  async saveDraft(
    @Param('plantillaId') plantillaId: string,
    @Body() body: DraftDto,
    @CurrentUser() actor: AuthUser,
    @Query('sesionId') sesionIdParam?: string,
  ) {
    const plantilla = await this.assertRespondible(plantillaId, actor);
    const sesionId = (await this.resolverSesion(plantilla, sesionIdParam))?.id ?? null;
    await this.assertFlujo(plantilla, actor, sesionId);
    await this.assertAbierto(plantilla);
    const datos = (body?.datos ?? {}) as Prisma.InputJsonValue;

    const existente = await this.prisma.respuestaFormulario.findFirst({
      where: { plantillaId, usuarioRespondienteId: actor.sub, sesionId },
    });
    if (existente?.estado === 'submitted') throw new AppError('RESPUESTA_YA_ENVIADA');

    if (existente) {
      const actualizada = await this.prisma.respuestaFormulario.update({
        where: { id: existente.id },
        data: {
          datosRespuestaJson: datos,
          ultimoEditorId: actor.sub,
          ultimaEdicionEn: new Date(),
        },
        select: { id: true, estado: true, updatedAt: true },
      });
      return actualizada;
    }

    try {
      return await this.prisma.respuestaFormulario.create({
        data: {
          id: randomUUID(),
          plantillaId,
          programaId: plantilla.programaId,
          usuarioRespondienteId: actor.sub,
          sesionId,
          datosRespuestaJson: datos,
          estado: 'draft',
          ultimoEditorId: actor.sub,
          ultimaEdicionEn: new Date(),
        },
        select: { id: true, estado: true, updatedAt: true },
      });
    } catch (e) {
      // Índice único parcial resp_form_usuario_sesion: carrera concurrente (StrictMode/reintentos).
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new AppError('RESPUESTA_DUPLICADA');
      }
      throw e;
    }
  }

  // RF-29: submit. El SERVIDOR calcula scoresPorDimensionJson; el estudiante
  // solo recibe confirmación — nunca desglose ni puntaje (RNF-04/RN-02).
  @Post(':plantillaId/submit')
  async submit(
    @Param('plantillaId') plantillaId: string,
    @Body() body: Partial<DraftDto>,
    @CurrentUser() actor: AuthUser,
    @Query('sesionId') sesionIdParam?: string,
  ) {
    const plantilla = await this.assertRespondible(plantillaId, actor);
    const sesionId = (await this.resolverSesion(plantilla, sesionIdParam))?.id ?? null;
    await this.assertFlujo(plantilla, actor, sesionId);
    await this.assertAbierto(plantilla);

    const existente = await this.prisma.respuestaFormulario.findFirst({
      where: { plantillaId, usuarioRespondienteId: actor.sub, sesionId },
    });
    if (existente?.estado === 'submitted') throw new AppError('RESPUESTA_YA_ENVIADA');

    const datos = (body?.datos ?? existente?.datosRespuestaJson ?? {}) as Record<string, unknown>;

    const campos = await this.prisma.campoFormulario.findMany({
      where: { plantillaId },
      select: { id: true, tipoCampo: true, dimension: true, esObligatorio: true, campoPadreId: true, configJson: true },
    });

    // RF-25: obligatorios de primer nivel deben venir respondidos.
    const faltantes = campos.filter(
      c =>
        c.esObligatorio &&
        !c.campoPadreId &&
        c.tipoCampo !== 'grupo_repetible' &&
        (datos[c.id] === undefined || datos[c.id] === null || datos[c.id] === ''),
    );
    if (faltantes.length > 0) {
      throw new AppError('VALIDATION_ERROR', {
        message: 'Faltan campos obligatorios',
        details: { camposFaltantes: faltantes.map(c => c.id) },
      });
    }

    const ahora = new Date();
    const nueva = {
      id: randomUUID(),
      plantillaId,
      programaId: plantilla.programaId,
      usuarioRespondienteId: actor.sub,
      sesionId,
    };

    // HU-25 §B (decisión 1): el quiz se califica EN EL SERVIDOR y se aprueba acertando todas.
    // Si falla, la respuesta sigue en draft con lo enviado (reintentos ilimitados); al aprobar
    // pasa a submitted y queda cerrada. Sin scores por dimensión. La respuesta marca las
    // preguntas falladas pero nunca revela la opción correcta.
    if (plantilla.tipoFormulario === 'quiz') {
      const { total, correctas, aprobado, camposIncorrectos } = calificarQuiz(campos, datos);
      const comun = {
        datosRespuestaJson: datos as Prisma.InputJsonValue,
        scoresPorDimensionJson: Prisma.DbNull,
        estado: aprobado ? ('submitted' as const) : ('draft' as const),
        enviadoEn: aprobado ? ahora : null,
        ultimoEditorId: actor.sub,
        ultimaEdicionEn: ahora,
      };
      await this.persistirRespuesta(
        existente?.id ?? null,
        { ...comun, intentos: { increment: 1 } },
        { ...nueva, ...comun, intentos: 1 },
      );
      if (aprobado) return { ok: true, estado: 'submitted', enviadoEn: ahora, aprobado: true, correctas, total };
      return { ok: true, estado: 'draft', aprobado: false, correctas, total, camposIncorrectos };
    }

    const scores = calcularScoresPorDimension(campos as CampoParaScoring[], datos);
    const data = {
      datosRespuestaJson: datos as Prisma.InputJsonValue,
      scoresPorDimensionJson: scores as unknown as Prisma.InputJsonValue,
      estado: 'submitted' as const,
      enviadoEn: ahora,
      ultimoEditorId: actor.sub,
      ultimaEdicionEn: ahora,
    };
    await this.persistirRespuesta(existente?.id ?? null, data, { ...nueva, ...data });

    // Solo confirmación: sin scores, sin desglose (RF-29).
    return { ok: true, estado: 'submitted', enviadoEn: ahora };
  }

  // Actualiza la respuesta existente o crea una nueva. P2002 (índice único parcial de
  // respondiente): carrera concurrente → RESPUESTA_DUPLICADA.
  private async persistirRespuesta(
    existenteId: string | null,
    update: Prisma.RespuestaFormularioUncheckedUpdateInput,
    create: Prisma.RespuestaFormularioUncheckedCreateInput,
  ): Promise<void> {
    try {
      if (existenteId) {
        await this.prisma.respuestaFormulario.update({ where: { id: existenteId }, data: update });
      } else {
        await this.prisma.respuestaFormulario.create({ data: create });
      }
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new AppError('RESPUESTA_DUPLICADA');
      }
      throw e;
    }
  }

  // Modelos de IA con los que se personaliza el formulario: los del programa dueño del
  // snapshot. null (texto intacto) sin programa o sin modelos.
  private async modelosDelPrograma(
    plantilla: { programaId: string | null },
    locale: string | undefined,
  ): Promise<string | null> {
    if (!plantilla.programaId) return null;
    const programa = await this.prisma.programa.findUnique({
      where: { id: plantilla.programaId },
      select: { modelosIa: true },
    });
    return programa ? formatearModelos(programa.modelosIa, locale) : null;
  }

  // Formulario de UNA respuesta ligado a sesiones (encuesta de salida, satisfacción…): se abre
  // cuando empieza la primera sesión ligada (`sesionQueAbre`). Devuelve esa sesión mientras no
  // haya empezado; null si ya se puede responder.
  private async sesionQueLoAbre(
    plantilla: { id: string; programaId: string | null; tipoFormulario: TipoFormulario },
  ): Promise<{ id: string; numeroSesion: number; titulo: string; fechaProgramada: Date } | null> {
    if (esRecurrentePorSesion(plantilla.tipoFormulario) || !plantilla.programaId) return null;
    const sesiones = await this.prisma.sesion.findMany({
      where: { programaId: plantilla.programaId, formularios: { some: { plantillaId: plantilla.id } } },
      select: { id: true, numeroSesion: true, titulo: true, fechaProgramada: true },
    });
    return sesionQueAbre(plantilla.tipoFormulario, sesiones, Date.now());
  }

  // Draft/submit de un formulario cuya sesión aún no empieza → SESION_FUTURA.
  private async assertAbierto(plantilla: { id: string; programaId: string | null; tipoFormulario: TipoFormulario }): Promise<void> {
    if (await this.sesionQueLoAbre(plantilla)) throw new AppError('SESION_FUTURA');
  }

  // HU-25 §C: sesión de la respuesta. Para un tipo recurrente (jornada) es obligatoria: debe ser
  // del programa de la plantilla, estar ligada a ella (SesionFormulario) y haber empezado
  // (fechaProgramada <= now); si no, SESION_REQUERIDA. Para el resto se ignora (null).
  // `permitirNoIniciada` (solo GET): una sesión ligada que aún no empieza se devuelve con
  // `iniciada: false` para que el formulario se vea deshabilitado; draft/submit la rechazan.
  private async resolverSesion(
    plantilla: { id: string; programaId: string | null; tipoFormulario: TipoFormulario },
    sesionId: string | undefined,
    { permitirNoIniciada = false }: { permitirNoIniciada?: boolean } = {},
  ): Promise<{ id: string; numeroSesion: number; titulo: string; fechaProgramada: Date; iniciada: boolean } | null> {
    if (!esRecurrentePorSesion(plantilla.tipoFormulario)) return null;
    if (!sesionId || !plantilla.programaId) throw new AppError('SESION_REQUERIDA');
    const sesion = await this.prisma.sesion.findFirst({
      where: { id: sesionId, programaId: plantilla.programaId, formularios: { some: { plantillaId: plantilla.id } } },
      select: { id: true, numeroSesion: true, titulo: true, fechaProgramada: true },
    });
    if (!sesion) throw new AppError('SESION_REQUERIDA');
    const iniciada = sesion.fechaProgramada.getTime() <= Date.now();
    if (!iniciada && !permitirNoIniciada) throw new AppError('SESION_REQUERIDA');
    return { ...sesion, iniciada };
  }

  // HU-25 §D: motor de bloqueos (solo estudiante). La encuesta de ingreso (diagnostico_inicial)
  // nunca se bloquea; el resto exige tenerla enviada ('formularios') y la jornada, además, el
  // descubrimiento y el acceso a su sesión ('jornada'). Si falta → FORMULARIO_REQUERIDO_PENDIENTE.
  private async assertFlujo(
    plantilla: { id: string; programaId: string | null; tipoFormulario: TipoFormulario },
    actor: AuthUser,
    sesionId: string | null,
  ): Promise<void> {
    if (plantilla.tipoFormulario === 'diagnostico_inicial' || !plantilla.programaId) return;
    const recurso = esRecurrentePorSesion(plantilla.tipoFormulario) ? 'jornada' : 'formularios';
    await this.scope.assertRequisitosCumplidos(this.prisma, actor, plantilla.programaId, recurso, {
      sesionId,
      plantillaId: plantilla.id,
    });
  }

  // El formulario debe ser un snapshot activo de tipo individual, de un programa
  // accesible para el actor (scoping §0.1 vía ActorScopeService).
  private async assertRespondible(plantillaId: string, actor: AuthUser) {
    const plantilla = await this.prisma.plantillaFormulario.findUnique({
      where: { id: plantillaId },
      select: { id: true, programaId: true, tipoFormulario: true, nombre: true, descripcion: true, activa: true, videoUrl: true },
    });
    if (!plantilla || !plantilla.activa) {
      throw new AppError('PLANTILLA_NOT_FOUND');
    }
    if (!TIPOS_INDIVIDUALES.includes(plantilla.tipoFormulario)) {
      throw new AppError('FORBIDDEN');
    }
    if (!plantilla.programaId) {
      // Plantilla global (catálogo): no es respondible directamente; se responde su
      // snapshot en cada programa (incluida la encuesta de inicio).
      throw new AppError('PLANTILLA_NOT_FOUND');
    }
    // Snapshot de programa: exige acceso por matrícula/scoping (§0.1).
    await this.scope.assertProgramaAccessible(this.prisma, actor, plantilla.programaId);
    return plantilla;
  }
}

// Estado global de un formulario recurrente: el peor entre las sesiones ya iniciadas
// (pendiente > en_progreso > enviado). Sin sesiones iniciadas, pendiente.
function estadoRecurrente(sesiones: { iniciada: boolean; estado: EstadoFormulario }[]): EstadoFormulario {
  const iniciadas = sesiones.filter(s => s.iniciada).map(s => s.estado);
  if (iniciadas.length === 0 || iniciadas.includes('pendiente')) return 'pendiente';
  return iniciadas.includes('en_progreso') ? 'en_progreso' : 'enviado';
}
