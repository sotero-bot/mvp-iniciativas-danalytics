import { AppError } from '../../../shared/errors/AppError';
import { validarUrlHttp } from '../../../shared/utils/url-externa';

// HU-19: recursos externos del programa (herramientas y personal de apoyo).

export const TIPOS_RECURSO = ['herramienta', 'persona'] as const;
export type TipoRecurso = (typeof TIPOS_RECURSO)[number];

export const MAX_RECURSOS = 30;
const MAX_NOMBRE = 120;
const MAX_TELEFONO = 30;
const MAX_TEXTO = 200; // rol / proveedor / correo
const MAX_DESCRIPCION = 2000;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TELEFONO_RE = /^[0-9+()\-\s]+$/;

export interface RecursoProgramaDto {
  tipo: TipoRecurso;
  nombre: string;
  rol?: string | null;
  descripcion?: string | null;
  proveedor?: string | null;
  email?: string | null;
  telefono?: string | null;
  url?: string | null;
}

export interface RecursoProgramaNormalizado {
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

function invalido(indice: number | null, campo: string): AppError {
  return new AppError('VALIDATION_ERROR', { details: indice === null ? { campo } : { indice, campo } });
}

/** Recorta; vacío o ausente → null. Un valor que no es texto es inválido. */
function textoOpcional(valor: unknown, indice: number, campo: string, max: number): string | null {
  if (valor === undefined || valor === null) return null;
  if (typeof valor !== 'string') throw invalido(indice, campo);
  const limpio = valor.trim();
  if (!limpio) return null;
  if (limpio.length > max) throw invalido(indice, campo);
  return limpio;
}

/**
 * Valida y normaliza la lista de recursos recibida en el alta/edición del programa.
 * - `undefined`/`null` → `[]` (quien llama decide si "no viene" significa "no tocar").
 * - Asigna `orden` según la posición.
 * - Errores: `VALIDATION_ERROR` con `details: { indice, campo }`; la URL lanza `URL_INVALIDA`
 *   con `details: { campo: 'recursos[i].url', indice }`.
 */
export function normalizarRecursos(recursos: unknown): RecursoProgramaNormalizado[] {
  if (recursos === undefined || recursos === null) return [];
  if (!Array.isArray(recursos)) throw invalido(null, 'recursos');
  if (recursos.length > MAX_RECURSOS) throw invalido(null, 'recursos');

  return recursos.map((raw, indice) => {
    if (!raw || typeof raw !== 'object') throw invalido(indice, 'tipo');
    const r = raw as Record<string, unknown>;

    if (!(TIPOS_RECURSO as readonly string[]).includes(r.tipo as string)) throw invalido(indice, 'tipo');

    const nombre = typeof r.nombre === 'string' ? r.nombre.trim() : '';
    if (!nombre || nombre.length > MAX_NOMBRE) throw invalido(indice, 'nombre');

    const rol = textoOpcional(r.rol, indice, 'rol', MAX_TEXTO);
    const descripcion = textoOpcional(r.descripcion, indice, 'descripcion', MAX_DESCRIPCION);
    const proveedor = textoOpcional(r.proveedor, indice, 'proveedor', MAX_TEXTO);

    const email = textoOpcional(r.email, indice, 'email', MAX_TEXTO);
    if (email !== null && !EMAIL_RE.test(email)) throw invalido(indice, 'email');

    const telefono = textoOpcional(r.telefono, indice, 'telefono', MAX_TELEFONO);
    if (telefono !== null && !TELEFONO_RE.test(telefono)) throw invalido(indice, 'telefono');

    let url: string | null;
    try {
      url = validarUrlHttp(r.url as string | null | undefined, `recursos[${indice}].url`);
    } catch (e) {
      if (e instanceof AppError && e.code === 'URL_INVALIDA') {
        throw new AppError('URL_INVALIDA', {
          details: { ...(e.details as object), indice },
        });
      }
      throw e;
    }

    return { tipo: r.tipo as TipoRecurso, nombre, rol, descripcion, proveedor, email, telefono, url, orden: indice };
  });
}
