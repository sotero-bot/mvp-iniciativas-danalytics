import type { PrismaService } from '../../../prisma.service';
import type { S3Service } from '../../storage/S3Service';

/**
 * Los archivos de metodología (prompts, ejemplos, plantillas descargables) se
 * COMPARTEN por referencia: InstanciarPlantillaUseCase copia la misma key S3 de
 * la plantilla a cada actividad, y el versionado de plantillas copia las keys a
 * la nueva versión. Borrar el objeto desde un registro rompe a todos los demás.
 *
 * Reglas:
 *  1. Los archivos de una plantilla (segmento `plantillas/` en la key) NUNCA se
 *     borran: son material general del que dependen actividades y versiones.
 *  2. Cualquier otro archivo solo se borra si ya ningún registro lo referencia.
 *     Llamar DESPUÉS de quitar la referencia propia en BD.
 *  3. Paths estáticos (`/templates/...`) no viven en S3: se ignoran.
 *
 * Nunca lanza: un fallo al borrar deja un huérfano, que es inofensivo.
 */
export async function borrarArchivoMetodologiaSiHuerfano(
  prisma: PrismaService,
  s3: S3Service,
  key: string | null | undefined,
  logTag: string,
): Promise<'borrado' | 'conservado'> {
  if (!key || key.startsWith('/')) return 'conservado';

  if (/(^|\/)plantillas\//.test(key)) {
    console.warn(`[${logTag}] Archivo de plantilla conservado (nunca se borra): ${key}`);
    return 'conservado';
  }

  try {
    const referencias = await contarReferencias(prisma, key);
    if (referencias > 0) {
      console.warn(`[${logTag}] Archivo conservado, aún tiene ${referencias} referencia(s): ${key}`);
      return 'conservado';
    }
    await s3.deleteObject(key);
    return 'borrado';
  } catch (err) {
    console.error(`[${logTag}] Error eliminando objeto S3 ${key}:`, err);
    return 'conservado';
  }
}

async function contarReferencias(prisma: PrismaService, key: string): Promise<number> {
  const porKey = { OR: [{ urlPromptTemplate: key }, { urlPlantilla: key }] };
  const porKeyPaso = { OR: [{ ejemploKey: key }, { urlPlantilla: key }] };
  const conteos = await Promise.all([
    prisma.preguntaPlantilla.count({ where: porKey }),
    prisma.preguntaActividad.count({ where: porKey }),
    prisma.pasoPlantilla.count({ where: porKeyPaso }),
    prisma.pasoActividad.count({ where: porKeyPaso }),
  ]);
  return conteos.reduce((a, b) => a + b, 0);
}
