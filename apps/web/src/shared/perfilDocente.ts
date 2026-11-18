/** HU-18: lógica pura del perfil del docente (iniciales del avatar y validación de la foto). */

export const FOTO_MAX_BYTES = 2 * 1024 * 1024;

const FOTO_TIPOS: Record<string, string[]> = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
};

/** Primera letra de las dos primeras palabras, en mayúscula; `?` si no hay nombre. */
export function iniciales(nombre: string): string {
  const palabras = (nombre ?? '').trim().split(/\s+/).filter(Boolean);
  if (palabras.length === 0) return '?';
  return palabras
    .slice(0, 2)
    .map((p) => p.charAt(0).toLocaleUpperCase())
    .join('');
}

/**
 * Mismas reglas que el servidor (jpg/png/webp, ≤ 2 MB). Devuelve el código de error
 * (traducible con `t('errors:CODE')`) o `null` si la foto es válida.
 */
export function validarFoto(f: { name: string; type: string; size: number }): 'FOTO_FORMATO_INVALIDO' | 'FOTO_DEMASIADO_GRANDE' | null {
  const exts = FOTO_TIPOS[f.type];
  const i = f.name.lastIndexOf('.');
  const ext = i >= 0 ? f.name.slice(i).toLowerCase() : '';
  if (!exts || !exts.includes(ext)) return 'FOTO_FORMATO_INVALIDO';
  if (f.size > FOTO_MAX_BYTES) return 'FOTO_DEMASIADO_GRANDE';
  return null;
}
