import { useTranslation } from 'react-i18next';

import { ProgressBar } from '../ui';
import { esCampoOpciones } from './resultados.types';
import type { CampoAgregado } from './resultados.types';

interface PorPreguntaPanelProps {
  campos: CampoAgregado[];
  /** Solo preguntas de opción (las vistas admin: el texto libre no encaja en la cuadrícula). */
  soloOpciones?: boolean;
  /** Muestra la explicación del desglose sobre la cuadrícula (por defecto sí). */
  mostrarHint?: boolean;
}

/**
 * Desglose "Por pregunta" del agregado de un formulario: conteo por opción (barras),
 * promedio (likert/número) o lista de respuestas de texto sin autor. Compartido por las
 * vistas de resultados de admin y facilitador.
 */
export function PorPreguntaPanel({ campos, soloOpciones = false, mostrarHint = true }: PorPreguntaPanelProps) {
  const { t } = useTranslation('formularios');
  const visibles = soloOpciones ? campos.filter(esCampoOpciones) : campos;
  if (visibles.length === 0) return null;

  return (
    <>
      {mostrarHint && (
        <p style={{ fontSize: '0.78rem', color: 'var(--color-text-secondary)', marginTop: 0, marginBottom: 'var(--space-3)' }}>
          {t('resultados.por_pregunta_hint')}
        </p>
      )}
      <div className="campo-grid">
        {visibles.map(campo => (
          <div key={campo.campoId} style={{ border: '1px solid var(--color-border)', padding: 'var(--space-3)', minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: '0.85rem' }}>{campo.etiqueta}</div>
            <div style={{ fontSize: '0.7rem', color: 'var(--color-text-tertiary)', marginBottom: 'var(--space-2)' }}>
              {t(`tipos_campo.${campo.tipoCampo}`)} · {t('builder.respuestas', { count: campo.n })}
            </div>
            {esCampoOpciones(campo) && (
              <div style={{ display: 'grid', gap: 'var(--space-1)' }}>
                {campo.opciones.map(op => {
                  const pct = campo.n > 0 ? Math.round((op.conteo / campo.n) * 100) : 0;
                  return (
                    <div key={op.valor} style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', fontSize: '0.78rem' }}>
                      <span
                        title={op.etiqueta}
                        style={{ minWidth: 0, flexBasis: '38%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                      >
                        {op.etiqueta}
                      </span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <ProgressBar value={pct} label={op.etiqueta} />
                      </div>
                      <span style={{ minWidth: 52, textAlign: 'right', flexShrink: 0 }}>{op.conteo} ({pct}%)</span>
                    </div>
                  );
                })}
              </div>
            )}
            {'promedio' in campo && (
              <div style={{ fontSize: '0.85rem' }}>
                {campo.promedio === null ? '—' : (
                  <>{t('resultados.promedio')}: <strong>{campo.promedio.toFixed(2)}</strong></>
                )}
              </div>
            )}
            {'textos' in campo && campo.textos.length > 0 && (
              <ul style={{ margin: 0, paddingLeft: '1.2rem', fontSize: '0.82rem', overflowWrap: 'anywhere' }}>
                {campo.textos.map((texto, i) => (
                  <li key={i} style={{ marginBottom: 'var(--space-1)' }}>{texto}</li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
