import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { fetchWithErrorMapping, translateError } from '../../shared/api/fetchWithErrorMapping';
import { PageHeader, Breadcrumb, Loading, ProgressBar, DataTable, Modal, EmptyState, Button } from '../../components/ui';
import type { DataTableColumn } from '../../components/ui';
import { PorPreguntaPanel } from '../../components/resultados/PorPreguntaPanel';
import { agruparPorSeccion } from '../../components/resultados/resultados.types';
import type { CampoAgregado, RespuestaLegible } from '../../components/resultados/resultados.types';
import { toast } from '../../components/toast-store';
import { formatDimension } from '../../shared/formatDimension';

const API_URL = import.meta.env.VITE_API_URL || '/api';

interface DimensionAgregada {
  dimension: string;
  promedio: number;
  n: number;
  preguntas: number;
}

// Escala (likert/número) y selección (opción múltiple) nunca se mezclan en un
// mismo promedio: son dos secciones separadas.
interface DimensionesPorCategoria {
  escala: DimensionAgregada[];
  seleccion: DimensionAgregada[];
}

interface Diagnostico {
  inicial: { totalRespuestas: number; dimensiones: DimensionesPorCategoria };
  final: { totalRespuestas: number; dimensiones: DimensionesPorCategoria };
}

interface CampoFeedback {
  campoId: string;
  etiqueta: string;
  tipoCampo: string;
  promedio?: number | null;
  opciones?: { valor: string; etiqueta: string; conteo: number }[];
  textos?: string[];
  n: number;
}

interface Feedback {
  totalRespuestas: number;
  campos: CampoFeedback[];
}

// Encuesta de ingreso (HU-05): agregado por pregunta + individuales con nombre.
interface IndividualEncuesta {
  usuario: { id: string; nombre: string; email: string | null };
  enviadoEn: string | null;
  respuestas: RespuestaLegible[];
}

interface EncuestaIngreso {
  totalRespuestas: number;
  porCampo: CampoAgregado[];
  individuales: IndividualEncuesta[];
}

// RF-33/RF-36: el facilitador ve SOLO agregados (sin individuales) del diagnóstico y el
// feedback es anónimo — el backend nunca envía identificadores. HU-05 DEROGA RF-33 solo
// para la encuesta de ingreso: ahí ve también el detalle individual con nombre.
export function FacilitadorResultadosPage() {
  const { id: programaId = '' } = useParams();
  const { t, i18n } = useTranslation(['formularios', 'facilitador', 'common', 'admin']);
  const [encuesta, setEncuesta] = useState<EncuestaIngreso | null>(null);
  const [tab, setTab] = useState<'resumen' | 'individual'>('resumen');
  const [detalle, setDetalle] = useState<IndividualEncuesta | null>(null);
  // Idioma para el "o"/"ou" entre los modelos de IA que arma el servidor.
  const locale = (i18n.language || 'es').slice(0, 2);
  const [diagnostico, setDiagnostico] = useState<Diagnostico | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [loading, setLoading] = useState(false);
  // Nombre del programa para el breadcrumb/eyebrow (dónde está el usuario).
  const [programaNombre, setProgramaNombre] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      fetchWithErrorMapping(`${API_URL}/facilitador/programas/${programaId}/diagnostico/agregado`).then(r => r.json()),
      fetchWithErrorMapping(`${API_URL}/facilitador/programas/${programaId}/feedback/agregado`).then(r => r.json()),
      fetchWithErrorMapping(`${API_URL}/facilitador/programas/${programaId}/encuesta-inicio?locale=${locale}`).then(r => r.json()),
    ])
      .then(([diag, fb, enc]) => {
        if (cancelled) return;
        setEncuesta(enc);
        setDiagnostico(diag);
        setFeedback(fb);
      })
      .catch((err) => { if (!cancelled) toast.error(translateError(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [programaId, locale]);

  useEffect(() => {
    fetchWithErrorMapping(`${API_URL}/programas`)
      .then((res) => res.json())
      .then((data: { id: string; nombre: string }[]) => {
        const p = data.find((x) => x.id === programaId);
        if (p) setProgramaNombre(p.nombre);
      })
      .catch(() => {});
  }, [programaId]);

  return (
    <>
      <Breadcrumb
        items={[
          { label: t('admin:sidebar.home'), to: '/inicio' },
          { label: t('facilitador:programas.title'), to: '/facilitador/programas' },
          { label: programaNombre || '—' },
          { label: t('formularios:resultados.title') },
        ]}
      />
      <PageHeader
        eyebrow={programaNombre || undefined}
        title={t('formularios:resultados.title')}
      />
      {loading && <Loading label={t('common:loading')} />}

      <div className="home-stack">
      {encuesta && (
        <div className="section-card home-panel">
          <div className="section-card-header">
            <span className="section-card-title">{t('formularios:resultados.encuesta_ingreso.titulo')}</span>
            <span className="count-badge">{encuesta.totalRespuestas}</span>
          </div>
          <div className="section-card-body">
            <p style={{ fontSize: '0.8rem', color: 'var(--color-text-secondary)', marginTop: 0 }}>
              {t('formularios:resultados.encuesta_ingreso.hint')}
            </p>
            {encuesta.totalRespuestas === 0 ? (
              <EmptyState title={t('formularios:resultados.encuesta_ingreso.vacio')} />
            ) : (
              <>
                <div className="tabs" role="tablist">
                  {(['resumen', 'individual'] as const).map(key => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      id={`tab-encuesta-${key}`}
                      aria-selected={tab === key}
                      aria-controls="panel-encuesta"
                      className="tab"
                      onClick={() => setTab(key)}
                    >
                      {t(`formularios:resultados.encuesta_ingreso.tab_${key === 'resumen' ? 'resumen' : 'individual'}`)}
                    </button>
                  ))}
                </div>
                <div role="tabpanel" id="panel-encuesta" aria-labelledby={`tab-encuesta-${tab}`}>
                  {tab === 'resumen' ? (
                    <>
                      <div style={{ fontSize: '0.85rem', fontWeight: 600, marginBottom: 'var(--space-3)' }}>
                        {t('formularios:resultados.encuesta_ingreso.total', { n: encuesta.totalRespuestas })}
                      </div>
                      <PorPreguntaPanel campos={encuesta.porCampo} />
                    </>
                  ) : (
                    <DataTable
                      columns={columnasIndividual(t, setDetalle)}
                      rows={encuesta.individuales}
                      rowKey={i => i.usuario.id}
                    />
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {diagnostico && (
        <div className="section-card home-panel">
          <div className="section-card-header">
            <span className="section-card-title">{t('formularios:resultados.diagnostico')}</span>
          </div>
          <div className="section-card-body">
            <div style={{ display: 'grid', gap: 'var(--space-5)', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
              {([['inicial', diagnostico.inicial], ['final', diagnostico.final]] as const).map(([key, bloque]) => (
                <div key={key}>
                  <div style={{ fontWeight: 600, fontSize: '0.9rem', marginBottom: 'var(--space-2)' }}>
                    {t(`formularios:resultados.${key}`)} · {bloque.totalRespuestas} {t('formularios:resultados.n').toLowerCase()}
                  </div>
                  {bloque.dimensiones.escala.length === 0 && bloque.dimensiones.seleccion.length === 0 ? (
                    <p style={{ fontSize: '0.82rem', color: 'var(--color-text-secondary)' }}>{t('formularios:resultados.sin_datos')}</p>
                  ) : (
                    (['escala', 'seleccion'] as const).map(categoria => {
                      const dims = bloque.dimensiones[categoria];
                      if (dims.length === 0) return null;
                      return (
                        <div key={categoria} style={{ marginBottom: 'var(--space-3)' }}>
                          <div style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--color-text-secondary)' }}>
                            {t(`formularios:resultados.categoria_${categoria}`)}
                          </div>
                          <div style={{ fontSize: '0.72rem', color: 'var(--color-text-tertiary)', marginBottom: 'var(--space-1)' }}>
                            {t(`formularios:resultados.categoria_${categoria}_desc`)}
                          </div>
                          <BarrasDimensiones dimensiones={dims} />
                        </div>
                      );
                    })
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {feedback && (
        <div className="section-card home-panel">
          <div className="section-card-header">
            <span className="section-card-title">{t('formularios:resultados.feedback')}</span>
            <span className="count-badge">{feedback.totalRespuestas}</span>
          </div>
          <div className="section-card-body">
            <p style={{ fontSize: '0.8rem', color: 'var(--color-text-secondary)', marginTop: 0 }}>
              {t('formularios:resultados.feedback_hint')}
            </p>
            {feedback.totalRespuestas === 0 && <p>{t('formularios:resultados.sin_datos')}</p>}
            {feedback.campos.map(campo => (
              <div key={campo.campoId} style={{ marginBottom: 'var(--space-4)' }}>
                <div style={{ fontWeight: 600, fontSize: '0.9rem', marginBottom: 'var(--space-2)' }}>{campo.etiqueta}</div>
                {campo.promedio !== undefined && campo.promedio !== null && (
                  <div style={{ fontSize: '0.85rem' }}>
                    {t('formularios:resultados.promedio')}: <strong>{campo.promedio.toFixed(2)}</strong> (n={campo.n})
                  </div>
                )}
                {campo.opciones && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-1)' }}>
                    {campo.opciones.map(op => (
                      <div key={op.valor} style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', fontSize: '0.82rem' }}>
                        <span style={{ minWidth: 160 }}>{op.etiqueta}</span>
                        <div style={{ flex: 1 }}>
                          <ProgressBar value={campo.n ? (op.conteo / campo.n) * 100 : 0} color="var(--color-accent)" label={op.etiqueta} />
                        </div>
                        <span style={{ minWidth: 24, textAlign: 'right' }}>{op.conteo}</span>
                      </div>
                    ))}
                  </div>
                )}
                {campo.textos && campo.textos.length > 0 && (
                  <ul style={{ margin: 'var(--space-2) 0 0', paddingLeft: '1.2rem', fontSize: '0.85rem' }}>
                    {campo.textos.map((texto, i) => (
                      <li key={i} style={{ marginBottom: 'var(--space-1)' }}>{texto}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
      </div>

      <Modal
        isOpen={detalle !== null}
        onClose={() => setDetalle(null)}
        title={detalle?.usuario.nombre}
        maxWidth={640}
        footer={<Button variant="secondary" onClick={() => setDetalle(null)}>{t('common:close')}</Button>}
      >
        {detalle && agruparPorSeccion(detalle.respuestas).map(grupo => (
          <section key={grupo.seccion ?? '_'} style={{ marginBottom: 'var(--space-4)' }}>
            <div style={{ fontSize: '0.75rem', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--color-accent)', marginBottom: 'var(--space-2)' }}>
              {grupo.seccion ?? t('formularios:resultados.encuesta_ingreso.sin_seccion')}
            </div>
            <dl style={{ margin: 0 }}>
              {grupo.respuestas.map(r => (
                <div key={r.campoId} style={{ marginBottom: 'var(--space-2)' }}>
                  <dt style={{ fontSize: '0.8rem', color: 'var(--color-text-secondary)' }}>{r.etiqueta}</dt>
                  <dd style={{ margin: 0, fontSize: '0.88rem', overflowWrap: 'anywhere' }}>{r.valor}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </Modal>
    </>
  );
}

function columnasIndividual(
  t: (k: string) => string,
  abrir: (i: IndividualEncuesta) => void,
): DataTableColumn<IndividualEncuesta>[] {
  return [
    { key: 'nombre', header: t('formularios:resultados.encuesta_ingreso.col_participante'), render: i => i.usuario.nombre },
    { key: 'email', header: t('formularios:resultados.encuesta_ingreso.col_correo'), render: i => i.usuario.email ?? '—' },
    { key: 'enviado', header: t('formularios:resultados.encuesta_ingreso.col_enviado'), render: i => (i.enviadoEn ? new Date(i.enviadoEn).toLocaleDateString() : '—') },
    {
      key: 'acciones',
      header: '',
      align: 'right',
      render: i => (
        <button type="button" className="btn-link" onClick={() => abrir(i)}>
          {t('formularios:resultados.encuesta_ingreso.ver_respuestas')}
        </button>
      ),
    },
  ];
}

export function BarrasDimensiones({ dimensiones }: { dimensiones: DimensionAgregada[] }) {
  const { t } = useTranslation('formularios');
  const max = Math.max(...dimensiones.map(d => d.promedio), 5);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
      {dimensiones.map(d => (
        <div key={d.dimension} style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', fontSize: '0.82rem' }}>
          <span style={{ minWidth: 140 }}>
            {formatDimension(d.dimension)}
            {d.preguntas > 1 && (
              <span style={{ display: 'block', fontSize: '0.7rem', fontWeight: 400, color: 'var(--color-text-tertiary)' }}>
                {t('resultados.n_preguntas', { count: d.preguntas })}
              </span>
            )}
          </span>
          <div style={{ flex: 1 }}>
            <ProgressBar value={(d.promedio / max) * 100} color="var(--color-primary)" label={formatDimension(d.dimension)} />
          </div>
          <span style={{ minWidth: 44, textAlign: 'right', fontWeight: 600 }}>{d.promedio.toFixed(2)}</span>
        </div>
      ))}
    </div>
  );
}
