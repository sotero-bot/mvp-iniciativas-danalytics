import { esUrlHttpValida, normalizarUrlHttp } from './urlExterna';

/** HU-09. Espejo de `apps/api/src/shared/utils/video-url.ts`; el servidor siempre revalida. */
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
  const limpio = normalizarUrlHttp(valor);
  if (limpio === null || !esUrlHttpValida(limpio)) return null;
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
