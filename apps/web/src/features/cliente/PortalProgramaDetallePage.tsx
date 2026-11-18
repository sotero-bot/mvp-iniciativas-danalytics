import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { fetchWithErrorMapping, translateError } from '../../shared/api/fetchWithErrorMapping';
import { BarrasDimensiones } from '../facilitador/ResultadosPage';
import { Breadcrumb, PageHeader, Loading, StatCard, ProgressBar, Alert, Button, DataTable, FilterToolbar, EmptyState } from '../../components/ui';
import type { DataTableColumn } from '../../components/ui';
import { DocenteInline } from '../../components/DocenteInline';

const API_URL = import.meta.env.VITE_API_URL || '/api';

interface DimensionAgregada { dimension: string; promedio: number; n: number; preguntas: number }
// Escala (likert/número) y selección (opción múltiple) nunca se mezclan en un
// mismo promedio: son dos secciones separadas.
interface DimensionesPorCategoria { escala: DimensionAgregada[]; seleccion: DimensionAgregada[] }
interface BloqueDiagnostico { totalRespuestas: number; dimensiones: DimensionesPorCategoria; ocultoPorAnonimato?: boolean }

interface Detalle {
  programa: {
    id: string; nombre: string; descripcion: string | null;
    estado: string; fechaInicio: string | null; fechaFin: string | null;
    facilitadores: { nombre: string; tituloAcademico: string | null; fotoUrl: string | null }[]; // HU-18
  };
  // HU-14: areaId/nombre null = participantes sin área.
  participantesPorArea: { areaId: string | null; nombre: string | null; participantes: number }[];
  avance: { sesionesCompletadas: number; sesionesTotales: number; participantesActivos: number };
  sesiones: { id: string; numeroSesion: number; titulo: string; fechaProgramada: string; estado: string }[];
  asistencia: { registros: number; porcentajePromedio: number | null };
  proyecto: {
    id: string; nombre: string; orden: number; miembros: number;
    presentacion: { entregada: boolean; entregadoEn?: string | null; urlPresentacion?: string | null; conArchivo?: boolean };
  }[];
  minimoAnonimato?: number;
  diagnostico: { inicial: BloqueDiagnostico; final: BloqueDiagnostico };
  feedback: {
    totalRespuestas: number;
    ocultoPorAnonimato?: boolean;
    campos: {
      campoId: string; etiqueta: string; tipoCampo: string; n: number;
      promedio?: number | null;
      opciones?: { valor: string; etiqueta: string; conteo: number }[];
      textos?: string[];
    }[];
  };
}

interface AreaCatalogo { id: string; nombre: string }

interface ResumenAsistencia {
  sesiones: { id: string; numeroSesion: number }[];
  filas: { usuarioId: string; nombre: string; email: string; area: string | null; porSesion: Record<string, boolean>; porcentaje: number }[];
}

const SIN_AREA = 'sin_area'; // mismo valor que espera el backend en ?areaId=

// RF-43: detalle del programa para el cliente — avance, asistencia, diagnóstico
// agregado, proyecto y feedback. Todo SOLO lectura, sin export (RN-07).
export function PortalProgramaDetallePage() {
  const { id: programaId = '' } = useParams();
  const { t } = useTranslation(['portal', 'common', 'admin', 'formularios', 'participantes']);
  const [detalle, setDetalle] = useState<Detalle | null>(null);
  const [asistencia, setAsistencia] = useState<ResumenAsistencia | null>(null);
  const [areas, setAreas] = useState<AreaCatalogo[]>([]);
  const [filtroArea, setFiltroArea] = useState(''); // '' = todas · SIN_AREA · id de área
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // HU-14: el filtro de área se aplica a TODA la página (el servidor filtra).
  const query = filtroArea ? `?areaId=${encodeURIComponent(filtroArea)}` : '';

  const cargarDatos = () => {
    let cancelled = false;
    setLoading(true);
    setError('');
    Promise.all([
      fetchWithErrorMapping(`${API_URL}/portal/programas/${programaId}${query}`).then(r => r.json()),
      // RF-20: la matriz detallada la sirve el endpoint de resumen (admite roles cliente).
      fetchWithErrorMapping(`${API_URL}/admin/programas/${programaId}/asistencia/resumen${query}`)
        .then(r => r.json())
        .catch(() => null),
      // HU-14: catálogo para el filtro; si falla, el panel sigue funcionando sin él.
      fetchWithErrorMapping(`${API_URL}/portal/areas`).then(r => r.json()).catch(() => []),
    ])
      .then(([det, res, catalogo]) => {
        if (cancelled) return;
        setDetalle(det);
        setAsistencia(res);
        setAreas(catalogo);
      })
      .catch(err => { if (!cancelled) setError(translateError(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  };

  useEffect(cargarDatos, [programaId, filtroArea]);

  const filasPorArea = detalle?.participantesPorArea ?? [];
  const columnasArea: DataTableColumn<Detalle['participantesPorArea'][number]>[] = [
    {
      key: 'area',
      header: t('portal:detalle.col_area'),
      render: f => f.nombre ?? t('portal:areas.sin_area'),
    },
    {
      key: 'participantes',
      header: t('portal:detalle.col_participantes'),
      align: 'right',
      render: f => f.participantes,
    },
  ];

  const fecha = (v: string | null | undefined) => (v ? new Date(v).toLocaleDateString() : '—');

  return (
    <div className="page">
      <Breadcrumb
        items={[
          { label: t('admin:sidebar.home'), to: '/inicio' },
          { label: t('portal:programas.title'), to: '/portal/programas' },
          { label: detalle?.programa.nombre || '—' },
        ]}
      />
      <PageHeader
        eyebrow={t('portal:programas.title')}
        title={detalle?.programa.nombre || '—'}
        actions={
          <Link className="btn btn-secondary btn-sm" to={`/portal/programas/${programaId}/participantes`}>
            {t('participantes:ver_participantes')}
          </Link>
        }
        description={
          detalle ? (
            <>
              {t(`portal:programas.estado.${detalle.programa.estado}`)} · {fecha(detalle.programa.fechaInicio)} – {fecha(detalle.programa.fechaFin)}
              {detalle.programa.facilitadores.length > 0 && (
                <> · {t('portal:programas.facilitador')}: {detalle.programa.facilitadores.map(f => f.nombre).join(', ')}</>
              )}
            </>
          ) : undefined
        }
      />

      {/* Spinner solo en la primera carga: al cambiar el filtro se conserva la página para que no parpadee. */}
      {loading && !detalle && <Loading label={t('common:loading')} />}

      {!loading && error && (
        <Alert variant="danger" title={error}>
          <Button variant="secondary" size="sm" onClick={cargarDatos}>{t('common:retry')}</Button>
        </Alert>
      )}

      {!error && detalle && (
        <>
          {/* HU-18: docentes del programa (nombre, título y foto; sin correo ni teléfono). */}
          {detalle.programa.facilitadores.length > 0 && (
            <div className="docentes-fila" style={{ marginBottom: 'var(--space-5)' }}>
              {detalle.programa.facilitadores.map((f, i) => (
                <DocenteInline key={`${f.nombre}-${i}`} nombre={f.nombre} tituloAcademico={f.tituloAcademico} fotoUrl={f.fotoUrl} size="md" />
              ))}
            </div>
          )}

          {/* Avance */}
          <div className="stat-grid" style={{ marginBottom: 'var(--space-5)' }}>
            {[
              { label: t('portal:detalle.sesiones_completadas'), valor: `${detalle.avance.sesionesCompletadas}/${detalle.avance.sesionesTotales}` },
              { label: t('portal:detalle.participantes_activos'), valor: String(detalle.avance.participantesActivos) },
              {
                label: t('portal:detalle.asistencia_promedio'),
                valor: detalle.asistencia.porcentajePromedio == null ? '—' : `${Math.round(detalle.asistencia.porcentajePromedio * 100)}%`,
              },
            ].map(kpi => (
              <StatCard key={kpi.label} label={kpi.label} value={kpi.valor} />
            ))}
          </div>

          {/* HU-14: participantes por área (+ filtro por área del catálogo) */}
          <div className="section-card home-panel" style={{ marginBottom: 'var(--space-5)' }}>
            <div className="section-card-header">
              <span className="section-card-title">{t('portal:detalle.por_area_title')}</span>
              <span className="count-badge">{filasPorArea.length}</span>
            </div>
            <div className="home-filter-strip" style={{ paddingBottom: 'var(--space-5)' }}>
              <FilterToolbar>
                <select
                  className="input"
                  aria-label={t('portal:areas.filtro')}
                  title={t('portal:areas.filtro_hint')}
                  value={filtroArea}
                  onChange={e => setFiltroArea(e.target.value)}
                >
                  <option value="">{t('portal:areas.todas')}</option>
                  {areas.map(a => <option key={a.id} value={a.id}>{a.nombre}</option>)}
                  <option value={SIN_AREA}>{t('portal:areas.sin_area')}</option>
                </select>
              </FilterToolbar>
            </div>
            {filasPorArea.length === 0 ? (
              <EmptyState title={t('portal:detalle.sin_datos')} />
            ) : (
              <DataTable columns={columnasArea} rows={filasPorArea} rowKey={f => f.areaId ?? SIN_AREA} />
            )}
          </div>

          {/* Asistencia (matriz sesión × participante, RF-20) */}
          {asistencia && asistencia.filas.length > 0 && (
            <div className="section-card" style={{ marginBottom: 'var(--space-5)' }}>
              <div className="section-card-header">
                <span className="section-card-title">{t('portal:detalle.asistencia')}</span>
              </div>
              <div className="section-card-body">
                <div className="table-container">
                  <table className="table-compact">
                    <thead>
                      <tr>
                        <th>{t('portal:detalle.participante')}</th>
                        <th>{t('portal:detalle.col_area')}</th>
                        {asistencia.sesiones.map(s => (
                          <th key={s.id} style={{ textAlign: 'center' }}>S{s.numeroSesion}</th>
                        ))}
                        <th style={{ textAlign: 'right' }}>%</th>
                      </tr>
                    </thead>
                    <tbody>
                      {asistencia.filas.map(f => (
                        <tr key={f.usuarioId}>
                          <td>{f.nombre}</td>
                          <td>{f.area ?? t('portal:areas.sin_area')}</td>
                          {asistencia.sesiones.map(s => (
                            <td key={s.id} style={{ textAlign: 'center' }}>
                              {f.porSesion[s.id] ? '✓' : f.porSesion[s.id] === false ? '✗' : '—'}
                            </td>
                          ))}
                          <td style={{ textAlign: 'right', fontWeight: 600 }}>{Math.round(f.porcentaje * 100)}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Diagnóstico agregado (RF-35) */}
          <div className="section-card" style={{ marginBottom: 'var(--space-5)' }}>
            <div className="section-card-header">
              <span className="section-card-title">{t('portal:detalle.diagnostico')}</span>
            </div>
            <div className="section-card-body">
              <div style={{ display: 'grid', gap: 'var(--space-4)', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
                {([['inicial', detalle.diagnostico.inicial], ['final', detalle.diagnostico.final]] as const).map(([key, bloque]) => (
                  <div key={key}>
                    <div style={{ fontWeight: 600, fontSize: '0.9rem', marginBottom: 'var(--space-2)' }}>
                      {t(`portal:detalle.${key}`)} · n={bloque.totalRespuestas}
                    </div>
                    {bloque.ocultoPorAnonimato ? (
                      <p style={{ fontSize: '0.82rem', color: 'var(--color-text-secondary)' }}>
                        {t('portal:detalle.anonimato_oculto', { min: detalle.minimoAnonimato })}
                      </p>
                    ) : bloque.dimensiones.escala.length === 0 && bloque.dimensiones.seleccion.length === 0 ? (
                      <p style={{ fontSize: '0.82rem', color: 'var(--color-text-secondary)' }}>{t('portal:detalle.sin_datos')}</p>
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

          {/* Proyecto por grupo (estado de la presentación final) */}
          <div className="section-card" style={{ marginBottom: 'var(--space-5)' }}>
            <div className="section-card-header">
              <span className="section-card-title">{t('portal:detalle.proyecto')}</span>
              <span className="count-badge">{detalle.proyecto.length}</span>
            </div>
            <div className="section-card-body">
              {/* HU-03: contador sobre el proyecto[] existente (sin cambios de backend). */}
              {detalle.proyecto.length > 0 && (() => {
                const entregados = detalle.proyecto.filter(g => g.presentacion.entregada).length;
                return (
                  <div style={{ marginBottom: 'var(--space-3)' }}>
                    <div style={{ fontSize: '0.85rem', marginBottom: 'var(--space-2)' }}>
                      {t('portal:detalle.retos_contador', { entregados, total: detalle.proyecto.length })}
                    </div>
                    <ProgressBar value={(entregados / detalle.proyecto.length) * 100} label={t('portal:detalle.proyecto')} />
                  </div>
                );
              })()}
              {detalle.proyecto.length === 0 && (
                <p style={{ fontSize: '0.85rem', color: 'var(--color-text-secondary)' }}>{t('portal:detalle.sin_datos')}</p>
              )}
              {detalle.proyecto.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                  {detalle.proyecto.map(g => (
                    <div key={g.id} style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center', border: '1px solid var(--color-border)', padding: 'var(--space-2) var(--space-3)', fontSize: '0.85rem' }}>
                      <span style={{ fontWeight: 600, minWidth: 160 }}>{g.nombre}</span>
                      <span style={{ color: 'var(--color-text-secondary)' }}>{g.miembros} {t('portal:detalle.integrantes')}</span>
                      <span style={{ marginLeft: 'auto' }}>
                        {g.presentacion.entregada ? (
                          <span style={{ color: 'var(--color-success-strong)', fontWeight: 600 }}>
                            ✓ {t('portal:detalle.presentacion_entregada')}{g.presentacion.entregadoEn ? ` · ${fecha(g.presentacion.entregadoEn)}` : ''}
                          </span>
                        ) : (
                          <span style={{ color: 'var(--color-text-secondary)' }}>{t('portal:detalle.presentacion_pendiente')}</span>
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Feedback anónimo agregado */}
          <div className="section-card">
            <div className="section-card-header">
              <span className="section-card-title">{t('portal:detalle.feedback')}</span>
            </div>
            <div className="section-card-body">
              <p style={{ fontSize: '0.8rem', color: 'var(--color-text-secondary)' }}>{t('portal:detalle.feedback_hint')}</p>
              {detalle.feedback.ocultoPorAnonimato && (
                <p style={{ fontSize: '0.85rem' }}>{t('portal:detalle.anonimato_oculto', { min: detalle.minimoAnonimato })}</p>
              )}
              {!detalle.feedback.ocultoPorAnonimato && detalle.feedback.totalRespuestas === 0 && <p style={{ fontSize: '0.85rem' }}>{t('portal:detalle.sin_datos')}</p>}
              {detalle.feedback.campos.map(campo => (
                <div key={campo.campoId} style={{ marginBottom: 'var(--space-4)' }}>
                  <div style={{ fontWeight: 600, fontSize: '0.9rem', marginBottom: 'var(--space-1)' }}>{campo.etiqueta}</div>
                  {campo.promedio !== undefined && campo.promedio !== null && (
                    <div style={{ fontSize: '0.85rem' }}>{t('portal:detalle.promedio')}: <strong>{campo.promedio.toFixed(2)}</strong> (n={campo.n})</div>
                  )}
                  {campo.opciones?.map(op => (
                    <div key={op.valor} style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', fontSize: '0.82rem', marginTop: 'var(--space-1)' }}>
                      <span style={{ minWidth: 160 }}>{op.etiqueta}</span>
                      <div style={{ flex: 1 }}>
                        <ProgressBar value={campo.n ? (op.conteo / campo.n) * 100 : 0} label={op.etiqueta} />
                      </div>
                      <span style={{ minWidth: 24, textAlign: 'right' }}>{op.conteo}</span>
                    </div>
                  ))}
                  {campo.textos && campo.textos.length > 0 && (
                    <ul style={{ margin: 'var(--space-1) 0 0', paddingLeft: 18, fontSize: '0.85rem' }}>
                      {campo.textos.map((texto, i) => <li key={i} style={{ marginBottom: 'var(--space-1)' }}>{texto}</li>)}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
