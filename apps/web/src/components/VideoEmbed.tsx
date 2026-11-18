import { useTranslation } from 'react-i18next';
import { parseVideoUrl } from '../shared/videoUrl';

/**
 * HU-09: video guía de un formulario.
 * - YouTube → iframe de `youtube-nocookie.com` (sin cookies de seguimiento hasta reproducir) en
 *   un contenedor 16:9 responsive.
 * - Otro enlace http(s) (Drive, SharePoint…) → botón "Ver video" que abre una pestaña nueva.
 * - Vacío o no http(s) → no renderiza nada.
 * El servidor ya valida la URL; `parseVideoUrl` solo deja pasar http(s), así que nunca se inyecta
 * un esquema peligroso en `src`/`href`.
 */
export function VideoEmbed({ url }: { url: string | null | undefined }) {
  const { t } = useTranslation(['formularios']);
  const video = parseVideoUrl(url);
  if (!video) return null;

  if (video.tipo === 'youtube') {
    return (
      <div className="video-embed">
        <iframe
          src={video.embedUrl}
          title={t('formularios:video.titulo')}
          allow="accelerometer; encrypted-media; picture-in-picture"
          allowFullScreen
          loading="lazy"
          referrerPolicy="strict-origin-when-cross-origin"
        />
      </div>
    );
  }

  return (
    <a className="btn btn-secondary" href={video.url} target="_blank" rel="noopener noreferrer">
      {t('formularios:video.ver')}
    </a>
  );
}
