import { Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'crypto';

import { asegurarPlantillasObligatorias } from './copiar-plantilla';
import { calcularScoresPorDimension, CampoParaScoring } from './scoring';
import { mapaEntrePlantillas, remapearDatos } from './unificar-campos';

/**
 * Migración: la encuesta de inicio pasa de GLOBAL (respondida una vez, programaId=null)
 * a POR PROGRAMA (snapshot `diagnostico_inicial` de cada programa).
 *
 * 1. Todo programa activo o finalizado sin snapshot `diagnostico_inicial` recibe el global
 *    vigente (los finalizados, para no perder su comparativo inicial vs. final; los
 *    borradores lo reciben al activarse).
 * 2. Cada respuesta global ENVIADA se copia a la encuesta de los programas que el
 *    estudiante ya tenía al responderla (matrícula activa con createdAt <= enviadoEn).
 *    Los campos se emparejan por contenido (tipo + etiqueta): las versiones del global
 *    tienen campos distintos. Los scores se recalculan sobre los campos del snapshot.
 *
 * 3. HU-25 §A (decisión 4b): todo programa ACTIVO que ya tenía su encuesta recibe el resto de
 *    plantillas obligatorias que le falten (descubrimiento, satisfacción, encuesta de salida y
 *    quizzes), con `asegurarPlantillasObligatorias`. Los finalizados no reciben formularios
 *    nuevos; los borradores los reciben al activarse.
 *
 * SOLO INSERTA: no modifica ni borra respuestas globales (quedan como respaldo).
 * Idempotente: si el estudiante ya tiene respuesta en el snapshot, se salta (además lo
 * garantiza el índice único `resp_form_usuario_sesion`). Corre en cada deploy de Vercel.
 */

export interface ResumenMigracion {
  snapshotsCreados: number;
  respuestasGlobales: number;
  copiadas: number;
  yaExistian: number;
  sinProgramaDestino: number;
  programasSinEncuesta: number;
  camposSinPareja: number;
  /** HU-25 §A: copias de obligatorias distintas de la encuesta de inicio creadas (pasos 1 y 3). */
  obligatoriasCreadas: number;
}

export interface OpcionesMigracion {
  dryRun?: boolean;
  log?: (msg: string) => void;
}

type Db = Pick<
  PrismaClient,
  '$transaction' | 'programa' | 'plantillaFormulario' | 'campoFormulario' | 'respuestaFormulario' | 'participantePrograma'
>;

const CAMPO_SELECT = {
  id: true,
  campoPadreId: true,
  tipoCampo: true,
  etiqueta: true,
  orden: true,
  dimension: true,
  configJson: true,
} satisfies Prisma.CampoFormularioSelect;

export async function migrarEncuestaInicioPorPrograma(
  db: Db,
  { dryRun = false, log = () => {} }: OpcionesMigracion = {},
): Promise<ResumenMigracion> {
  const resumen: ResumenMigracion = {
    snapshotsCreados: 0,
    respuestasGlobales: 0,
    copiadas: 0,
    yaExistian: 0,
    sinProgramaDestino: 0,
    programasSinEncuesta: 0,
    camposSinPareja: 0,
    obligatoriasCreadas: 0,
  };

  // 1) Programas activos o finalizados sin encuesta de inicio propia.
  const sinSnapshot = await db.programa.findMany({
    where: {
      estado: { in: ['activo', 'finalizado'] },
      plantillasFormulario: { none: { tipoFormulario: 'diagnostico_inicial' } },
    },
    select: { id: true, nombre: true },
  });
  for (const p of sinSnapshot) {
    if (dryRun) {
      log(`[dry-run] crearía la encuesta de inicio del programa "${p.nombre}"`);
      resumen.snapshotsCreados++;
      continue;
    }
    // HU-25 §A: junto con la encuesta de inicio se aseguran el resto de obligatorias.
    const creados = await db.$transaction(tx => asegurarPlantillasObligatorias(tx, p.id, null));
    if (creados.includes('diagnostico_inicial')) resumen.snapshotsCreados++;
    resumen.obligatoriasCreadas += creados.filter(t => t !== 'diagnostico_inicial').length;
  }

  // 3) HU-25 §A: programas activos que YA tenían encuesta → el resto de obligatorias que falten.
  //    Va antes del paso 2 porque ese termina pronto si no hay respuestas globales.
  const conEncuesta = await db.programa.findMany({
    where: {
      estado: 'activo',
      plantillasFormulario: { some: { tipoFormulario: 'diagnostico_inicial' } },
    },
    select: { id: true, nombre: true },
  });
  for (const p of conEncuesta) {
    if (dryRun) {
      log(`[dry-run] aseguraría las plantillas obligatorias del programa "${p.nombre}"`);
      continue;
    }
    const creados = await db.$transaction(tx => asegurarPlantillasObligatorias(tx, p.id, null));
    if (creados.length > 0) log(`programa "${p.nombre}": añadidas ${creados.join(', ')}`);
    resumen.obligatoriasCreadas += creados.length;
  }

  // 2) Respuestas globales enviadas → encuesta de cada programa que ya tenía.
  const globales = await db.respuestaFormulario.findMany({
    where: {
      programaId: null,
      estado: 'submitted',
      usuarioRespondienteId: { not: null },
      plantilla: { is: { programaId: null, tipoFormulario: 'diagnostico_inicial' } },
    },
    select: {
      id: true,
      plantillaId: true,
      usuarioRespondienteId: true,
      datosRespuestaJson: true,
      enviadoEn: true,
      ultimaEdicionEn: true,
      updatedAt: true,
    },
    orderBy: { enviadoEn: 'asc' },
  });
  resumen.respuestasGlobales = globales.length;
  if (globales.length === 0) return resumen;

  const camposCache = new Map<string, Prisma.CampoFormularioGetPayload<{ select: typeof CAMPO_SELECT }>[]>();
  const camposDe = async (plantillaId: string) => {
    let campos = camposCache.get(plantillaId);
    if (!campos) {
      campos = await db.campoFormulario.findMany({ where: { plantillaId }, select: CAMPO_SELECT });
      camposCache.set(plantillaId, campos);
    }
    return campos;
  };

  for (const g of globales) {
    const usuarioId = g.usuarioRespondienteId!;
    const momento = g.enviadoEn ?? g.updatedAt;
    const matriculas = await db.participantePrograma.findMany({
      where: { usuarioId, activo: true, createdAt: { lte: momento } },
      select: {
        programaId: true,
        programa: {
          select: {
            nombre: true,
            plantillasFormulario: {
              where: { tipoFormulario: 'diagnostico_inicial' },
              select: { id: true },
              orderBy: { createdAt: 'asc' },
              take: 1,
            },
          },
        },
      },
    });
    if (matriculas.length === 0) {
      resumen.sinProgramaDestino++;
      log(`respuesta ${g.id}: el estudiante no tenía programas al responder; se deja solo la global`);
      continue;
    }

    for (const m of matriculas) {
      const snapshot = m.programa.plantillasFormulario[0];
      if (!snapshot) {
        // Borrador o cancelado (activos y finalizados se completaron en el paso 1). Si un
        // borrador se activa después, recibe su encuesta y el siguiente deploy copia la respuesta.
        resumen.programasSinEncuesta++;
        log(`programa "${m.programa.nombre}" sin encuesta de inicio; no se copia la respuesta ${g.id}`);
        continue;
      }
      const existente = await db.respuestaFormulario.findFirst({
        where: { plantillaId: snapshot.id, usuarioRespondienteId: usuarioId },
        select: { id: true },
      });
      if (existente) {
        resumen.yaExistian++;
        continue;
      }

      const [origen, destino] = await Promise.all([camposDe(g.plantillaId), camposDe(snapshot.id)]);
      const mapa = mapaEntrePlantillas(origen, destino);
      const { datos, descartados } = remapearDatos(
        (g.datosRespuestaJson ?? {}) as Record<string, unknown>,
        mapa,
        { soloMapeados: true },
      );
      resumen.camposSinPareja += descartados.length;
      const scores = calcularScoresPorDimension(destino as CampoParaScoring[], datos);

      if (dryRun) {
        log(`[dry-run] copiaría la respuesta ${g.id} al programa "${m.programa.nombre}" (${descartados.length} campo(s) sin pareja)`);
        resumen.copiadas++;
        continue;
      }
      try {
        await db.respuestaFormulario.create({
          data: {
            id: randomUUID(),
            plantillaId: snapshot.id,
            programaId: m.programaId,
            usuarioRespondienteId: usuarioId,
            datosRespuestaJson: datos as Prisma.InputJsonValue,
            scoresPorDimensionJson: scores as unknown as Prisma.InputJsonValue,
            estado: 'submitted',
            enviadoEn: g.enviadoEn,
            ultimoEditorId: usuarioId,
            ultimaEdicionEn: g.ultimaEdicionEn ?? g.enviadoEn,
          },
        });
        resumen.copiadas++;
      } catch (e) {
        // Carrera con otra ejecución (dos deploys a la vez): el índice único la frena.
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
          resumen.yaExistian++;
          continue;
        }
        throw e;
      }
    }
  }
  return resumen;
}
