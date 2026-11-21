import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Field } from '../../components/ui';
import { toast } from '../../components/toast-store';
import { fetchWithErrorMapping, translateError } from '../../shared/api/fetchWithErrorMapping';

const API_URL = import.meta.env.VITE_API_URL || '/api';

/** Recursos del reto que un quiz puede desbloquear (espejo de RECURSOS_QUIZ en el API). */
export const RECURSOS_QUIZ = ['bitacora', 'plantilla_proyecto'] as const;
export type RecursoQuiz = (typeof RECURSOS_QUIZ)[number];

interface Props {
  plantillaId: string;
  /** Valor guardado actualmente (null = el quiz no bloquea nada). */
  desbloquea: string | null;
  /** Se invoca con el valor guardado por el servidor, tras un PATCH correcto. */
  onSaved: (desbloquea: string | null) => void;
}

/**
 * HU-25 §D: elige qué recurso del grupo (bitácora o plantilla del proyecto) abre un quiz al
 * aprobarlo. Como el video guía, se edita aunque el quiz ya tenga respuestas: no cambia lo que se
 * respondió, solo qué desbloquea. El servidor revalida.
 */
export function QuizDesbloqueaEditor({ plantillaId, desbloquea, onSaved }: Props) {
  const { t } = useTranslation(['formularios', 'common']);
  const [valor, setValor] = useState(desbloquea ?? '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setValor(desbloquea ?? '');
  }, [plantillaId, desbloquea]);

  const guardar = async () => {
    setSaving(true);
    try {
      const res = await fetchWithErrorMapping(`${API_URL}/admin/plantillas-formulario/${plantillaId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ desbloquea: valor || null }),
      });
      const p: { desbloquea: string | null } = await res.json();
      onSaved(p.desbloquea ?? null);
      toast.success(t('formularios:builder.toast.desbloquea_guardado'));
    } catch (err) {
      toast.error(translateError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <Field label={t('formularios:builder.desbloquea_label')} hint={t('formularios:builder.desbloquea_hint')}>
        <select className="input" value={valor} onChange={(e) => setValor(e.target.value)}>
          <option value="">{t('formularios:builder.desbloquea_ninguno')}</option>
          {RECURSOS_QUIZ.map((r) => (
            <option key={r} value={r}>{t(`formularios:tipos.${r}`)}</option>
          ))}
        </select>
      </Field>
      <div className="form-footer">
        <Button variant="primary" size="sm" disabled={saving || valor === (desbloquea ?? '')} onClick={guardar}>
          {t('formularios:builder.desbloquea_guardar')}
        </Button>
      </div>
    </div>
  );
}
