import { AppError } from '../errors/AppError';

/**
 * Normaliza y valida una URL externa (enlaces a Drive, SharePoint, YouTube, etc.).
 *
 * - `''`, espacios, `null` o `undefined` → `null` (campo vacío).
 * - Solo se aceptan esquemas `http:` y `https:` con host; cualquier otro (`javascript:`,
 *   `data:`, `ftp:`, texto suelto…) lanza `AppError('URL_INVALIDA')` con `details.campo`.
 * - Devuelve la URL recortada tal como la escribió el usuario (no la reescribe).
 *
 * Lo reutilizan HU-10 (sesiones), HU-19 (herramientas del programa) y HU-09 (video guía).
 * Espejo en el cliente: `apps/web/src/shared/urlExterna.ts`.
 */
export function validarUrlHttp(valor: string | null | undefined, campo: string): string | null {
  if (valor === null || valor === undefined) return null;
  if (typeof valor !== 'string') throw new AppError('URL_INVALIDA', { details: { campo } });
  const limpio = valor.trim();
  if (!limpio) return null;
  let parsed: URL;
  try {
    parsed = new URL(limpio);
  } catch {
    throw new AppError('URL_INVALIDA', { details: { campo } });
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
    throw new AppError('URL_INVALIDA', { details: { campo } });
  }
  return limpio;
}

export type ProveedorEnlace = 'google_drive' | 'sharepoint' | 'onedrive' | 'otro';

/**
 * Clasifica un enlace por hostname (solo para elegir etiqueta/icono; no restringe dominios):
 * `drive.google.com` | `docs.google.com` → google_drive; `*.sharepoint.com` → sharepoint;
 * `onedrive.live.com` | `1drv.ms` → onedrive; el resto (o una URL ilegible) → otro.
 */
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
