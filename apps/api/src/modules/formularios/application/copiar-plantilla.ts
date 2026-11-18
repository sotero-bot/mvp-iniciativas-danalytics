import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';

/**
 * Copia de plantillas globales a un programa (snapshot RF-46), sin dependencias de Nest:
 * la usan `SnapshotFormulariosService` y el script de migración
 * `scripts/migrar-encuesta-inicio-por-programa.ts`.
 */

type Tx = Prisma.TransactionClient;

export type PlantillaConCampos = Prisma.PlantillaFormularioGetPayload<{ include: { campos: true } }>;

/** Copia un global (plantilla + campos con jerarquía campoPadreId) al programa. */
export async function copiarPlantilla(
  tx: Tx,
  global: PlantillaConCampos,
  programaId: string,
  creadoPorId: string | null,
): Promise<string> {
  const snapshot = await tx.plantillaFormulario.create({
    data: {
      id: randomUUID(),
      programaId,
      tipoFormulario: global.tipoFormulario,
      nombre: global.nombre,
      descripcion: global.descripcion,
      videoUrl: global.videoUrl, // HU-09: el video guía viaja con la copia por programa
      version: global.version,
      activa: true,
      snapshotDeId: global.id,
      creadoPorId,
    },
  });

  // Copia de campos preservando la jerarquía campoPadreId (grupo_repetible).
  const idMap = new Map<string, string>();
  for (const campo of global.campos) idMap.set(campo.id, randomUUID());
  for (const campo of global.campos) {
    await tx.campoFormulario.create({
      data: {
        id: idMap.get(campo.id)!,
        plantillaId: snapshot.id,
        campoPadreId: campo.campoPadreId ? idMap.get(campo.campoPadreId) ?? null : null,
        tipoCampo: campo.tipoCampo,
        etiqueta: campo.etiqueta,
        descripcion: campo.descripcion,
        dimension: campo.dimension,
        esObligatorio: campo.esObligatorio,
        orden: campo.orden,
        configJson: campo.configJson as Prisma.InputJsonValue,
      },
    });
  }
  return snapshot.id;
}

/**
 * La encuesta de inicio es obligatoria en todo programa: si el programa aún no tiene
 * snapshot `diagnostico_inicial`, copia el global activo de ese tipo (el de mayor
 * versión). Idempotente; no toca un snapshot existente (RF-48). true si creó uno.
 */
export async function asegurarDiagnosticoInicial(
  tx: Tx,
  programaId: string,
  creadoPorId: string | null,
): Promise<boolean> {
  const existente = await tx.plantillaFormulario.findFirst({
    where: { programaId, tipoFormulario: 'diagnostico_inicial' },
    select: { id: true },
  });
  if (existente) return false;
  const global = await tx.plantillaFormulario.findFirst({
    where: { programaId: null, tipoFormulario: 'diagnostico_inicial', activa: true },
    include: { campos: { orderBy: { orden: 'asc' } } },
    orderBy: { version: 'desc' },
  });
  if (!global) return false;
  await copiarPlantilla(tx, global, programaId, creadoPorId);
  return true;
}
