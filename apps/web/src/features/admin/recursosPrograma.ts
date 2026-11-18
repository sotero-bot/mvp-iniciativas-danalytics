import { esUrlHttpValida, normalizarUrlHttp } from '../../shared/urlExterna';

// HU-19: lógica pura del editor de recursos del programa (herramientas y personal de apoyo).
// Espejo de `apps/api/src/modules/programas/application/recursos-programa.ts`; el servidor
// siempre revalida, esto solo da feedback inmediato por tarjeta.

export type TipoRecurso = 'herramienta' | 'persona';

export const MAX_RECURSOS = 30;
const MAX_NOMBRE = 120;
const MAX_TELEFONO = 30;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TELEFONO_RE = /^[0-9+()\-\s]+$/;

/** Estado de una tarjeta del formulario. `clave` solo sirve de `key` de React (no se envía). */
export interface RecursoForm {
  clave: string;
  tipo: TipoRecurso;
  nombre: string;
  rol: string;
  descripcion: string;
  proveedor: string;
  email: string;
  telefono: string;
  url: string;
}

/** Recurso tal como lo devuelve el API. */
export interface RecursoPrograma {
  id: string;
  tipo: TipoRecurso;
  nombre: string;
  rol: string | null;
  descripcion: string | null;
  proveedor: string | null;
  email: string | null;
  telefono: string | null;
  url: string | null;
  orden: number;
}

export type CampoRecurso = 'nombre' | 'rol' | 'descripcion' | 'proveedor' | 'email' | 'telefono' | 'url';
/** Sufijo de la clave i18n `admin:programas.recursos.errores.<clave>`. */
export type ClaveErrorRecurso =
  | 'nombre_requerido'
  | 'nombre_largo'
  | 'email_invalido'
  | 'telefono_invalido'
  | 'url_invalida'
  | 'campo_invalido'
  | 'demasiados';

/** Errores por posición de tarjeta; la clave `_` es el error global de la lista. */
export type ErroresRecursos = Record<string | number, Partial<Record<CampoRecurso | 'lista', ClaveErrorRecurso>>>;

let contador = 0;
const nuevaClave = () => `rec-${Date.now().toString(36)}-${++contador}`;

export function recursoVacio(tipo: TipoRecurso): RecursoForm {
  return { clave: nuevaClave(), tipo, nombre: '', rol: '', descripcion: '', proveedor: '', email: '', telefono: '', url: '' };
}

export function recursoDesdeApi(r: RecursoPrograma): RecursoForm {
  return {
    clave: nuevaClave(),
    tipo: r.tipo,
    nombre: r.nombre,
    rol: r.rol ?? '',
    descripcion: r.descripcion ?? '',
    proveedor: r.proveedor ?? '',
    email: r.email ?? '',
    telefono: r.telefono ?? '',
    url: r.url ?? '',
  };
}

export function validarRecursosForm(recursos: RecursoForm[]): ErroresRecursos {
  const errores: ErroresRecursos = {};
  if (recursos.length > MAX_RECURSOS) errores._ = { lista: 'demasiados' };
  recursos.forEach((r, i) => {
    const e: Partial<Record<CampoRecurso, ClaveErrorRecurso>> = {};
    const nombre = r.nombre.trim();
    if (!nombre) e.nombre = 'nombre_requerido';
    else if (nombre.length > MAX_NOMBRE) e.nombre = 'nombre_largo';
    const email = r.email.trim();
    if (email && !EMAIL_RE.test(email)) e.email = 'email_invalido';
    const tel = r.telefono.trim();
    if (tel && (!TELEFONO_RE.test(tel) || tel.length > MAX_TELEFONO)) e.telefono = 'telefono_invalido';
    if (!esUrlHttpValida(r.url)) e.url = 'url_invalida';
    if (Object.keys(e).length) errores[i] = e;
  });
  return errores;
}

/** Devuelve una copia con la tarjeta `indice` movida una posición (`-1` sube, `1` baja). */
export function moverRecurso<T>(lista: T[], indice: number, delta: -1 | 1): T[] {
  const destino = indice + delta;
  if (indice < 0 || indice >= lista.length || destino < 0 || destino >= lista.length) return lista;
  const copia = [...lista];
  [copia[indice], copia[destino]] = [copia[destino], copia[indice]];
  return copia;
}

const vacioANull = (v: string) => v.trim() || null;

/** Payload para `POST/PATCH admin/programas`: recorta y convierte vacío en `null`. El orden es la posición. */
export function recursosParaEnviar(recursos: RecursoForm[]) {
  return recursos.map(r => ({
    tipo: r.tipo,
    nombre: r.nombre.trim(),
    rol: vacioANull(r.rol),
    descripcion: vacioANull(r.descripcion),
    proveedor: vacioANull(r.proveedor),
    email: vacioANull(r.email),
    telefono: vacioANull(r.telefono),
    url: normalizarUrlHttp(r.url),
  }));
}

export interface ErrorRecursoApi {
  indice: number;
  campo: CampoRecurso;
  clave: ClaveErrorRecurso;
}

const CLAVE_POR_CAMPO: Record<CampoRecurso, ClaveErrorRecurso> = {
  nombre: 'nombre_requerido',
  email: 'email_invalido',
  telefono: 'telefono_invalido',
  url: 'url_invalida',
  rol: 'campo_invalido',
  descripcion: 'campo_invalido',
  proveedor: 'campo_invalido',
};

/**
 * Traduce `details` del error del servidor a la tarjeta/campo que debe marcarse.
 * `VALIDATION_ERROR`: `{ indice, campo }`. `URL_INVALIDA`: `{ campo: 'recursos[i].url' }`.
 * Devuelve `null` si el detalle no corresponde a un recurso.
 */
export function errorDesdeApi(details: unknown, code: string): ErrorRecursoApi | null {
  if (!details || typeof details !== 'object') return null;
  const d = details as { indice?: unknown; campo?: unknown };
  if (typeof d.campo !== 'string') return null;
  if (code === 'URL_INVALIDA') {
    const m = /^recursos\[(\d+)\]\.url$/.exec(d.campo);
    if (!m) return null;
    return { indice: Number(m[1]), campo: 'url', clave: 'url_invalida' };
  }
  if (code === 'VALIDATION_ERROR' && typeof d.indice === 'number' && d.campo in CLAVE_POR_CAMPO) {
    const campo = d.campo as CampoRecurso;
    return { indice: d.indice, campo, clave: CLAVE_POR_CAMPO[campo] };
  }
  return null;
}
