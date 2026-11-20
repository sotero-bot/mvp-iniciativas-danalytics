import { useTranslation } from 'react-i18next';
import { Button, Field } from '../../components/ui';
import {
  agregarOpcion,
  errorConfigQuiz,
  marcarCorrecta,
  parseConfigQuiz,
  quitarOpcion,
  serializarConfigQuiz,
  setEtiquetaOpcion,
  setMultiple,
} from './quizOpciones';

interface Props {
  campoKey: string; // nombre del grupo de radios (único por campo editado)
  configText: string;
  onChange: (configText: string) => void;
  mostrarError: boolean;
}

// HU-25 §B: opciones de una pregunta de quiz con su control "Respuesta correcta" (radio si es de
// selección única, checkbox si es múltiple). Sustituye al JSON de configuración: en un quiz no
// hay score ni dimensión.
export function QuizOpcionesEditor({ campoKey, configText, onChange, mostrarError }: Props) {
  const { t } = useTranslation(['formularios']);
  const config = parseConfigQuiz(configText);
  const set = (c: typeof config) => onChange(serializarConfigQuiz(c));
  const error = errorConfigQuiz(config);

  return (
    <fieldset style={{ border: 'none', padding: 0, margin: '0 0 var(--space-4)' }}>
      <legend className="field-label">{t('formularios:builder.quiz.opciones')}</legend>
      <p className="field-hint" style={{ marginTop: 0 }}>{t('formularios:builder.quiz.hint')}</p>

      <label style={{ fontSize: '0.82rem', display: 'flex', alignItems: 'center', gap: 'var(--space-2)', margin: 'var(--space-2) 0 var(--space-3)' }}>
        <input type="checkbox" checked={config.multiple} onChange={e => set(setMultiple(config, e.target.checked))} />
        {t('formularios:builder.quiz.multiple')}
      </label>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
        {config.opciones.map((op, i) => (
          <div
            key={op.valor}
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'flex-end',
              gap: 'var(--space-3)',
              padding: 'var(--space-2) var(--space-3)',
              border: '1px solid var(--color-border)',
              background: op.correcta ? 'var(--color-success-bg)' : 'var(--color-bg-card)',
            }}
          >
            <div style={{ flex: '1 1 220px', minWidth: 0 }}>
              <Field label={t('formularios:builder.quiz.opcion_etiqueta', { n: i + 1 })}>
                <input
                  className="input"
                  value={op.etiqueta}
                  onChange={e => set(setEtiquetaOpcion(config, i, e.target.value))}
                />
              </Field>
            </div>
            <label style={{ fontSize: '0.82rem', display: 'flex', alignItems: 'center', gap: 'var(--space-2)', paddingBottom: 'var(--space-3)' }}>
              <input
                type={config.multiple ? 'checkbox' : 'radio'}
                name={`correcta-${campoKey}`}
                checked={op.correcta}
                onChange={e => set(marcarCorrecta(config, i, config.multiple ? e.target.checked : true))}
              />
              {t('formularios:builder.respuesta_correcta')}
            </label>
            <div style={{ paddingBottom: 'var(--space-3)' }}>
              <Button variant="link" size="sm" onClick={() => set(quitarOpcion(config, i))}>
                {t('formularios:builder.quiz.quitar_opcion')}
              </Button>
            </div>
          </div>
        ))}
      </div>

      <div style={{ marginTop: 'var(--space-2)' }}>
        <Button variant="secondary" size="sm" onClick={() => set(agregarOpcion(config))}>
          + {t('formularios:builder.quiz.agregar_opcion')}
        </Button>
      </div>

      {mostrarError && error && <p className="field-error">{t(`formularios:builder.quiz.error.${error}`)}</p>}
    </fieldset>
  );
}
