// Catálogo web de tipos de formulario (HU-25 §A). Espejo del enum `TipoFormulario` de Prisma
// y de la copia por programa del backend (`copiar-plantilla.ts`); lo vigila
// `tests/web/tiposFormulario.spec.ts`. Orden = orden del flujo del programa.

export const TIPOS_FORMULARIO = [
  'diagnostico_inicial',
  'descubrimiento',
  'feedback',
  'quiz',
  'reto_ia',
  'diagnostico_final',
  'satisfaccion',
  'bitacora',
  'plantilla_proyecto',
] as const;

export type TipoFormulario = (typeof TIPOS_FORMULARIO)[number];

// Tipos de formulario que se congelan en el snapshot del programa (RF-46), en orden.
export const TIPOS_SNAPSHOT: readonly string[] = TIPOS_FORMULARIO;

// Todo programa tiene una copia de estos tipos (el servidor la asegura aunque no se elija):
// en la selección del snapshot no se ofrece «Ninguna».
export const TIPOS_SNAPSHOT_OBLIGATORIOS: readonly string[] = [
  'diagnostico_inicial',
  'descubrimiento',
  'diagnostico_final',
  'satisfaccion',
];

// Varios por programa (un quiz por video): el servidor copia TODAS las globales activas, así
// que no se eligen una a una.
export const TIPOS_SNAPSHOT_MULTIPLES: readonly string[] = ['quiz'];

export interface PlantillaGlobalSeleccionable {
  id: string;
  tipoFormulario: string;
  activa: boolean;
}

// Selección por defecto al crear un programa: la versión vigente (activa, o la más reciente) de
// cada tipo de elección única. `globs` viene ordenado por version desc del backend.
export function defaultPlantillaSeleccion(globs: PlantillaGlobalSeleccionable[]): Record<string, string> {
  const sel: Record<string, string> = {};
  for (const tipo of TIPOS_SNAPSHOT) {
    if (TIPOS_SNAPSHOT_MULTIPLES.includes(tipo)) continue;
    const delTipo = globs.filter(g => g.tipoFormulario === tipo);
    if (delTipo.length === 0) continue;
    sel[tipo] = (delTipo.find(g => g.activa) ?? delTipo[0]).id;
  }
  return sel;
}
