import { AppError } from '../../../shared/errors/AppError';

/** HU-18: límites del perfil del docente. */
export const TITULO_MAX = 120;
export const TELEFONO_MAX = 30;
export const FOTO_MAX_BYTES = 2 * 1024 * 1024;

/** Tipo MIME → extensiones aceptadas (en minúscula, con punto). */
export const FOTO_TIPOS: Record<string, string[]> = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
};

const TELEFONO_REGEX = /^[0-9+()\-\s]+$/;

/** `trim`; vacío → `null`. Lanza VALIDATION_ERROR si no es texto o se pasa de `max`. */
function textoOpcional(valor: unknown, campo: string, max: number): string | null {
  if (valor === null) return null;
  if (typeof valor !== 'string') {
    throw new AppError('VALIDATION_ERROR', { message: `${campo} debe ser texto`, details: { campo } });
  }
  const v = valor.trim();
  if (!v) return null;
  if (v.length > max) {
    throw new AppError('VALIDATION_ERROR', { message: `${campo}: máximo ${max} caracteres`, details: { campo } });
  }
  return v;
}

export function normalizarTituloAcademico(valor: unknown): string | null {
  return textoOpcional(valor, 'tituloAcademico', TITULO_MAX);
}

export function normalizarTelefono(valor: unknown): string | null {
  const v = textoOpcional(valor, 'telefono', TELEFONO_MAX);
  if (v !== null && !TELEFONO_REGEX.test(v)) {
    throw new AppError('VALIDATION_ERROR', {
      message: 'telefono: solo dígitos, +, paréntesis, guiones y espacios',
      details: { campo: 'telefono' },
    });
  }
  return v;
}

/** ¿El nombre de archivo es coherente con el tipo MIME declarado? */
export function formatoFotoValido(filename: string, contentType: string): boolean {
  const exts = FOTO_TIPOS[contentType];
  if (!exts) return false;
  const i = filename.lastIndexOf('.');
  const ext = i >= 0 ? filename.slice(i).toLowerCase() : '';
  return exts.includes(ext);
}
