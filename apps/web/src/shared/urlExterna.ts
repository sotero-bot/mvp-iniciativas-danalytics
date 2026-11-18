/**
 * Espejo en el cliente de `apps/api/src/shared/utils/url-externa.ts` (HU-10).
 * El servidor siempre revalida: esto solo da feedback inmediato y elige etiqueta/icono.
 * Lo reutilizan HU-19 y HU-09.
 */

export type ProveedorEnlace = 'google_drive' | 'sharepoint' | 'onedrive' | 'otro';

/** Recorta; `''` → `null`. No valida. */
export function normalizarUrlHttp(valor: string | null | undefined): string | null {
  const limpio = (valor ?? '').trim();
  return limpio || null;
}

/** `true` si está vacío (campo opcional) o es una URL http(s) con host. */
export function esUrlHttpValida(valor: string | null | undefined): boolean {
  const limpio = normalizarUrlHttp(valor);
  if (limpio === null) return true;
  try {
    const u = new URL(limpio);
    return (u.protocol === 'http:' || u.protocol === 'https:') && !!u.hostname;
  } catch {
    return false;
  }
}

export function proveedorEnlace(url: string): ProveedorEnlace {
  let host: string;
  try {
    host = new URL(url.trim()).hostname.toLowerCase();
  } catch {
    return 'otro';
  }
  if (host === 'drive.google.com' || host === 'docs.google.com') return 'google_drive';
  if (host === 'sharepoint.com' || host.endsWith('.sharepoint.com')) return 'sharepoint';
  if (host === 'onedrive.live.com' || host === '1drv.ms') return 'onedrive';
  return 'otro';
}
