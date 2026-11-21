import { Prisma, TipoFormulario } from '@prisma/client';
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
      desbloquea: global.desbloquea, // HU-25 §D: el quiz sigue desbloqueando el mismo recurso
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
 * HU-25 §A: tipos de formulario que todo programa tiene que tener, UNA copia por tipo
 * (la global activa de mayor versión). El descubrimiento se pide siempre (decisión 4b).
 */
export const TIPOS_OBLIGATORIOS_UNICOS = [
  'diagnostico_inicial',
  'descubrimiento',
  'satisfaccion',
  'diagnostico_final',
] as const satisfies readonly TipoFormulario[];

/**
 * HU-25 §A: tipos de los que un programa puede tener VARIAS copias (un quiz por video).
 * No siguen la regla "un formulario por tipo": se copia cada global activa cuyo linaje de
 * versiones el programa aún no tenga (ver `elegirGlobalesACopiar`).
 */
export const TIPOS_MULTIPLES_POR_PROGRAMA: readonly TipoFormulario[] = ['quiz'];

export function esTipoMultiple(tipo: TipoFormulario): boolean {
  return TIPOS_MULTIPLES_POR_PROGRAMA.includes(tipo);
}

/**
 * Orden "vigente primero" entre globales del mismo tipo: mayor versión y, a igual versión, la
 * más reciente (p. ej. la plantilla real recién sembrada frente a una de prueba que sigue
 * activa). Así la elección no depende del orden en que la BD devuelva las filas.
 */
export const ORDEN_VIGENTE = [{ version: 'desc' }, { createdAt: 'desc' }] satisfies Prisma.PlantillaFormularioOrderByWithRelationInput[];

function compararVigente(
  a: { version: number; createdAt?: Date | null },
  b: { version: number; createdAt?: Date | null },
): number {
  if (a.version !== b.version) return b.version - a.version;
  return (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0);
}

/**
 * HU-25: linaje de versiones de las globales de tipo múltiple (quiz). `duplicar` crea la v2 de
 * una global con `snapshotDeId` = v1, así que la raíz del linaje se obtiene subiendo por
 * `snapshotDeId` mientras apunte a otra global del mismo tipo. Devuelve `raiz(id)`; un id
 * desconocido (o null) es su propia raíz.
 */
export async function cargarRaicesLinaje(tx: Tx, tipo: TipoFormulario): Promise<(id: string | null) => string | null> {
  const globales = await tx.plantillaFormulario.findMany({
    where: { programaId: null, tipoFormulario: tipo },
    select: { id: true, snapshotDeId: true },
  });
  const padre = new Map(globales.map(g => [g.id, g.snapshotDeId ?? null]));
  return (id) => {
    if (!id) return null;
    let actual = id;
    const vistos = new Set<string>([actual]);
    for (;;) {
      const sig = padre.get(actual);
      if (!sig || !padre.has(sig) || vistos.has(sig)) return actual;
      vistos.add(sig);
      actual = sig;
    }
  };
}

/**
 * Elige qué globales copiar a un programa (regla común de snapshot, sincronización y
 * obligatorias):
 * - tipos únicos: UNA por tipo y solo si el programa no tiene ya ese tipo ni esa global;
 *   entre varias activas del mismo tipo gana la vigente (`compararVigente`).
 * - tipos múltiples (quiz): una por LINAJE de versiones; no se copia si el programa ya tiene
 *   una copia de cualquier versión de ese linaje (`raiz`).
 */
export function elegirGlobalesACopiar<G extends { id: string; tipoFormulario: TipoFormulario; version: number; createdAt?: Date | null }>(
  globales: G[],
  existentes: { tipoFormulario?: TipoFormulario | null; snapshotDeId: string | null }[],
  raiz: (id: string | null) => string | null = (id) => id,
): G[] {
  const tipos = new Set(existentes.map(e => e.tipoFormulario).filter((t): t is TipoFormulario => !!t));
  const yaCopiados = new Set(existentes.map(e => e.snapshotDeId).filter((id): id is string => !!id));
  const linajes = new Set([...yaCopiados].map(id => raiz(id)));

  const elegidas: G[] = [];
  for (const global of [...globales].sort(compararVigente)) {
    if (yaCopiados.has(global.id)) continue;
    if (esTipoMultiple(global.tipoFormulario)) {
      const r = raiz(global.id);
      if (linajes.has(r)) continue;
      linajes.add(r);
    } else {
      if (tipos.has(global.tipoFormulario)) continue;
      tipos.add(global.tipoFormulario);
    }
    elegidas.push(global);
  }
  return elegidas;
}

/** Raíces de linaje solo si hay algún tipo múltiple entre las candidatas (evita la consulta). */
export async function raicesSiHaceFalta(
  tx: Tx,
  globales: { tipoFormulario: TipoFormulario }[],
): Promise<((id: string | null) => string | null) | undefined> {
  return globales.some(g => esTipoMultiple(g.tipoFormulario)) ? cargarRaicesLinaje(tx, 'quiz') : undefined;
}

/**
 * HU-25 §A (generaliza la antigua `asegurarDiagnosticoInicial`): asegura en el programa las
 * plantillas obligatorias.
 * - `TIPOS_OBLIGATORIOS_UNICOS`: si el programa no tiene NINGUNA de ese tipo, copia la global
 *   activa vigente (mayor versión; a igual versión, la más reciente).
 * - `quiz`: copia cada global activa cuyo LINAJE de versiones el programa aún no tenga (una
 *   nueva versión de un quiz ya copiado no se vuelve a copiar).
 * Idempotente; nunca toca ni sustituye copias existentes (RF-48). Si no hay global activa de
 * un tipo, lo omite. Devuelve el tipo de cada copia creada (vacío si no creó nada).
 */
export async function asegurarPlantillasObligatorias(
  tx: Tx,
  programaId: string,
  creadoPorId: string | null,
): Promise<TipoFormulario[]> {
  const existentes = await tx.plantillaFormulario.findMany({
    where: { programaId },
    select: { tipoFormulario: true, snapshotDeId: true },
  });
  const tiposExistentes = new Set(existentes.map(e => e.tipoFormulario));

  const creados: TipoFormulario[] = [];
  for (const tipo of TIPOS_OBLIGATORIOS_UNICOS) {
    if (tiposExistentes.has(tipo)) continue;
    const global = await tx.plantillaFormulario.findFirst({
      where: { programaId: null, tipoFormulario: tipo, activa: true },
      include: { campos: { orderBy: { orden: 'asc' } } },
      orderBy: ORDEN_VIGENTE,
    });
    if (!global) continue;
    await copiarPlantilla(tx, global, programaId, creadoPorId);
    creados.push(tipo);
  }

  const quizzes = await tx.plantillaFormulario.findMany({
    where: { programaId: null, tipoFormulario: 'quiz', activa: true },
    include: { campos: { orderBy: { orden: 'asc' } } },
    orderBy: { createdAt: 'asc' },
  });
  if (quizzes.length === 0) return creados;
  const raiz = await cargarRaicesLinaje(tx, 'quiz');
  const elegidos = elegirGlobalesACopiar(quizzes, existentes, raiz)
    // Orden estable de creación (el del catálogo), no el de "vigente primero".
    .sort((a, b) => quizzes.indexOf(a) - quizzes.indexOf(b));
  for (const quiz of elegidos) {
    await copiarPlantilla(tx, quiz, programaId, creadoPorId);
    creados.push('quiz');
  }
  return creados;
}
