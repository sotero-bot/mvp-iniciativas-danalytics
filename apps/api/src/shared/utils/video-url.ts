import { AppError } from '../errors/AppError';
import { validarUrlHttp } from './url-externa';

/** HU-09. Espejo en el cliente: `apps/web/src/shared/videoUrl.ts`. */
export type VideoParseado =
  | { tipo: 'youtube'; id: string; embedUrl: string } // https://www.youtube-nocookie.com/embed/<id>
  | { tipo: 'enlace'; url: string };

const ID_YOUTUBE = /^[A-Za-z0-9_-]{11}$/;
const HOSTS_YOUTUBE = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

function idDeYoutube(u: URL): string | null {
  const host = u.hostname.toLowerCase();
  const segmentos = u.pathname.split('/').filter(Boolean);
  let candidato: string | undefined;
  if (host === 'youtu.be') {
    candidato = segmentos[0];
  } else if (HOSTS_YOUTUBE.has(host)) {
    if (segmentos[0] === 'watch') candidato = u.searchParams.get('v') ?? undefined;
    else if (segmentos[0] === 'embed' || segmentos[0] === 'shorts') candidato = segmentos[1];
  }
  return candidato && ID_YOUTUBE.test(candidato) ? candidato : null;
}

/**
 * Interpreta la URL del video guía.
 * - No es http(s) (`javascript:`, `ftp:`, texto suelto, vacío) → `null`.
 * - YouTube con ID válido (watch?v=, youtu.be/, /embed/, /shorts/; `m.`, nocookie; parámetros
 *   extra ignorados) → `{ tipo: 'youtube', id, embedUrl }` con `youtube-nocookie.com`.
 * - Cualquier otra URL http(s) (Drive, SharePoint, host engañoso, ID inválido) → `{ tipo: 'enlace' }`.
 * El host se compara por igualdad exacta (nunca `includes`) para que `youtube.com.evil.com` no cuele.
 */
export function parseVideoUrl(valor: string | null | undefined): VideoParseado | null {
  let limpio: string | null;
  try {
    // La validación http(s) es la de HU-10; aquí un error de URL equivale a "no es un video".
    limpio = validarUrlHttp(valor, 'videoUrl');
  } catch (e) {
    if (e instanceof AppError) return null;
    throw e;
  }
  if (limpio === null) return null;
  let u: URL;
  try {
    u = new URL(limpio);
  } catch {
    return null;
  }
  const id = idDeYoutube(u);
  return id
    ? { tipo: 'youtube', id, embedUrl: `https://www.youtube-nocookie.com/embed/${id}` }
    : { tipo: 'enlace', url: limpio };
}
