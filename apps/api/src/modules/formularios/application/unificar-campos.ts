/**
 * Emparejar campos de formulario ENTRE plantillas distintas.
 *
 * La encuesta de inicio es un snapshot por programa: cada copia tiene ids de campo
 * propios, y además hay varias versiones del global. Para agregar respuestas de varias
 * copias (resultados globales) o para mover una respuesta de una plantilla a otra
 * (migración global → programa) los campos se identifican por su CONTENIDO:
 * `tipoCampo + etiqueta normalizada` (y la del padre, para hijos de grupo_repetible).
 * No se usa `orden`: entre versiones se insertan/quitan preguntas y el orden se corre.
 */

export interface CampoEmparejable {
  id: string;
  campoPadreId?: string | null;
  tipoCampo: string;
  etiqueta: string;
  orden?: number;
}

function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Clave de contenido de cada campo (id → clave). Los hijos incluyen la clave del padre. */
export function clavesDeCampos(campos: readonly CampoEmparejable[]): Map<string, string> {
  const porId = new Map(campos.map(c => [c.id, c]));
  const claves = new Map<string, string>();
  const clave = (c: CampoEmparejable): string => {
    const cached = claves.get(c.id);
    if (cached) return cached;
    const propia = `${c.tipoCampo}|${normalizar(c.etiqueta)}`;
    const padre = c.campoPadreId ? porId.get(c.campoPadreId) : undefined;
    const k = padre ? `${clave(padre)}>${propia}` : propia;
    claves.set(c.id, k);
    return k;
  };
  for (const c of campos) clave(c);
  return claves;
}

/**
 * Mapa id de campo de `origen` → id del campo equivalente en `destino`. Los campos de
 * origen sin equivalente no aparecen en el mapa. Si el destino repite una clave, gana
 * el primero (por `orden`).
 */
export function mapaEntrePlantillas(
  origen: readonly CampoEmparejable[],
  destino: readonly CampoEmparejable[],
): Map<string, string> {
  const clavesDestino = clavesDeCampos(destino);
  const idPorClave = new Map<string, string>();
  for (const c of [...destino].sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0))) {
    const k = clavesDestino.get(c.id)!;
    if (!idPorClave.has(k)) idPorClave.set(k, c.id);
  }
  const clavesOrigen = clavesDeCampos(origen);
  const mapa = new Map<string, string>();
  for (const c of origen) {
    const destinoId = idPorClave.get(clavesOrigen.get(c.id)!);
    if (destinoId) mapa.set(c.id, destinoId);
  }
  return mapa;
}

/**
 * Unifica campos de varias plantillas: un campo canónico por clave (el primero por
 * `orden`) y el mapa id → id canónico para TODOS los campos de entrada.
 */
export function unificarCampos<C extends CampoEmparejable>(campos: readonly C[]): {
  canonicos: C[];
  idCanonico: Map<string, string>;
} {
  const claves = clavesDeCampos(campos);
  const canonicoPorClave = new Map<string, C>();
  for (const c of [...campos].sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0))) {
    const k = claves.get(c.id)!;
    if (!canonicoPorClave.has(k)) canonicoPorClave.set(k, c);
  }
  const idCanonico = new Map<string, string>();
  for (const c of campos) idCanonico.set(c.id, canonicoPorClave.get(claves.get(c.id)!)!.id);
  // Los hijos canónicos deben apuntar al padre canónico.
  const canonicos = [...canonicoPorClave.values()].map(c =>
    c.campoPadreId ? { ...c, campoPadreId: idCanonico.get(c.campoPadreId) ?? c.campoPadreId } : c,
  );
  return { canonicos, idCanonico };
}

/**
 * Reescribe las claves de `datos` (ids de campo) con `mapa`. Las iteraciones de un
 * grupo_repetible (arrays de objetos con ids de campos hijo) también se remapean;
 * claves que no son ids de campo (p. ej. columnas de tabla, `__creadaEn`) se conservan.
 * Con `soloMapeados`, descarta las claves de primer nivel sin equivalente.
 */
export function remapearDatos(
  datos: Record<string, unknown>,
  mapa: Map<string, string>,
  opciones: { soloMapeados?: boolean } = {},
): { datos: Record<string, unknown>; descartados: string[] } {
  const resultado: Record<string, unknown> = {};
  const descartados: string[] = [];
  for (const [k, v] of Object.entries(datos ?? {})) {
    const nuevo = mapa.get(k);
    if (!nuevo && opciones.soloMapeados) {
      descartados.push(k);
      continue;
    }
    resultado[nuevo ?? k] = remapearIteraciones(v, mapa);
  }
  return { datos: resultado, descartados };
}

function remapearIteraciones(valor: unknown, mapa: Map<string, string>): unknown {
  if (!Array.isArray(valor)) return valor;
  return valor.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    const obj: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(item as Record<string, unknown>)) obj[mapa.get(k) ?? k] = v;
    return obj;
  });
}
