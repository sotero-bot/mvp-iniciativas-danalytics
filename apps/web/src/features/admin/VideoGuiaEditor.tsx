import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Field } from '../../components/ui';
import { VideoEmbed } from '../../components/VideoEmbed';
import { toast } from '../../components/toast-store';
import { fetchWithErrorMapping, translateError } from '../../shared/api/fetchWithErrorMapping';
import { esUrlHttpValida, normalizarUrlHttp } from '../../shared/urlExterna';

const API_URL = import.meta.env.VITE_API_URL || '/api';

interface Props {
  plantillaId: string;
  /** Valor guardado actualmente (null si no hay video). */
  videoUrl: string | null;
  /** Se invoca con el valor guardado por el servidor, tras un PATCH correcto. */
  onSaved: (videoUrl: string | null) => void;
}

/**
 * HU-09: edita el video guía de una plantilla (global o copia por programa) con vista previa
 * en vivo. Funciona aunque la plantilla tenga respuestas: `videoUrl` es la excepción a RF-23
 * (el PATCH no lo trata como contenido). El servidor revalida (`URL_INVALIDA`).
 */
export function VideoGuiaEditor({ plantillaId, videoUrl, onSaved }: Props) {
  const { t } = useTranslation(['formularios', 'common']);
  const [valor, setValor] = useState(videoUrl ?? '');
  const [saving, setSaving] = useState(false);

  // Al cambiar de plantilla o recargar, vuelve al valor guardado.
  useEffect(() => {
    setValor(videoUrl ?? '');
  }, [plantillaId, videoUrl]);

  const valida = esUrlHttpValida(valor);
  const sinCambios = normalizarUrlHttp(valor) === normalizarUrlHttp(videoUrl);

  const guardar = async () => {
    if (!valida) return;
    setSaving(true);
    try {
      const res = await fetchWithErrorMapping(`${API_URL}/admin/plantillas-formulario/${plantillaId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoUrl: normalizarUrlHttp(valor) }),
      });
      const p: { videoUrl: string | null } = await res.json();
      onSaved(p.videoUrl ?? null);
      toast.success(t('formularios:builder.toast.video_guardado'));
    } catch (err) {
      toast.error(translateError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <Field
        label={t('formularios:builder.video_url')}
        hint={valida ? `${t('formularios:builder.video_url_hint')} ${t('formularios:builder.video_quitar_hint')}` : undefined}
        error={valida ? undefined : t('formularios:builder.video_url_invalida')}
      >
        <input
          type="url"
          className="input"
          inputMode="url"
          placeholder="https://www.youtube.com/watch?v=…"
          value={valor}
          onChange={e => setValor(e.target.value)}
        />
      </Field>
      <div className="form-footer">
        <Button variant="primary" size="sm" disabled={saving || !valida || sinCambios} onClick={guardar}>
          {t('formularios:builder.video_guardar')}
        </Button>
      </div>
      {valida && normalizarUrlHttp(valor) && (
        <div style={{ marginTop: 'var(--space-3)', maxWidth: 640 }}>
          <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', marginBottom: 'var(--space-2)' }}>
            {t('formularios:builder.video_vista_previa')}
          </div>
          <VideoEmbed url={valor} />
        </div>
      )}
    </div>
  );
}
