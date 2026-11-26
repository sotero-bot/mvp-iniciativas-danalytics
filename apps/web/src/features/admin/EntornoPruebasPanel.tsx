import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchWithErrorMapping, translateError } from '../../shared/api/fetchWithErrorMapping';
import { Alert, Button, DataTable, Field, Modal } from '../../components/ui';
import type { DataTableColumn } from '../../components/ui';
import { toast } from '../../components/toast-store';

const API_URL = import.meta.env.VITE_API_URL || '/api';

/** Palabra que el backend exige en `confirmacion`. Es parte del contrato, no se traduce. */
const PALABRA_CONFIRMACION = 'RESETEAR';

interface EstadoEntorno {
  habilitado: boolean;
  appEnv: string | null;
}

type RolEscenario = 'facilitador' | 'cliente_admin' | 'estudiante';

interface UsuarioEscenario {
  email: string;
  nombre: string;
  rol: RolEscenario;
  caso: string;
  /** Programa al que pertenece el estudiante; null para cliente_admin y facilitadores (están en ambos). */
  programa?: string | null;
}

interface ResultadoReset {
  borrados: { usuarios: number; empresas: number; programas: number };
  escenario: {
    empresa: string;
    /** Programa "en curso" (se conserva por compatibilidad; también va en `programas`). */
    programa: { id: string; nombre: string };
    /** Todos los programas del escenario ("en curso" y "en cierre"). */
    programas?: { id: string; nombre: string }[];
    password: string;
    usuarios: UsuarioEscenario[];
  };
}

/**
 * Panel del inicio del administrador para resetear el entorno de pruebas.
 * Solo se renderiza si el servidor dice que el entorno lo permite
 * (APP_ENV=development|test); el backend también lo impone.
 */
export function EntornoPruebasPanel() {
  const { t } = useTranslation(['admin', 'common']);
  const [estado, setEstado] = useState<EstadoEntorno | null>(null);
  const [paso, setPaso] = useState<0 | 1 | 2>(0);
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<ResultadoReset | null>(null);
  const enviandoRef = useRef(false);

  useEffect(() => {
    let vivo = true;
    fetchWithErrorMapping(`${API_URL}/admin/entorno-pruebas`)
      .then(res => res.json())
      .then((data: EstadoEntorno) => { if (vivo) setEstado(data); })
      .catch(() => { if (vivo) setEstado({ habilitado: false, appEnv: null }); });
    return () => { vivo = false; };
  }, []);

  if (!estado?.habilitado) return null;

  const cerrar = () => {
    if (enviandoRef.current) return;
    setPaso(0);
    setTexto('');
  };

  const resetear = async () => {
    if (enviandoRef.current || texto !== PALABRA_CONFIRMACION) return;
    enviandoRef.current = true;
    setEnviando(true);
    try {
      const res = await fetchWithErrorMapping(`${API_URL}/admin/entorno-pruebas/reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmacion: texto }),
      });
      const data: ResultadoReset = await res.json();
      setResultado(data);
      toast.success(t('admin:entorno_pruebas.toast_ok'));
      enviandoRef.current = false;
      setPaso(0);
      setTexto('');
    } catch (err) {
      toast.error(translateError(err));
      enviandoRef.current = false;
    } finally {
      setEnviando(false);
    }
  };

  const columnas: DataTableColumn<UsuarioEscenario>[] = [
    { key: 'nombre', header: t('admin:entorno_pruebas.col_nombre'), render: u => u.nombre },
    { key: 'email', header: t('admin:entorno_pruebas.col_email'), render: u => u.email },
    { key: 'rol', header: t('admin:entorno_pruebas.col_rol'), render: u => t(`common:roles.${u.rol}`) },
    { key: 'programa', header: t('admin:entorno_pruebas.col_programa'), render: u => u.programa || '—' },
    {
      key: 'caso',
      header: t('admin:entorno_pruebas.col_caso'),
      render: u => t(`admin:entorno_pruebas.casos.${u.caso}`, { defaultValue: u.caso }),
    },
  ];

  const coincide = texto === PALABRA_CONFIRMACION;

  return (
    <div className="section-card home-panel">
      <div className="section-card-header">
        <span className="section-card-title">{t('admin:entorno_pruebas.title')}</span>
        {estado.appEnv && (
          <span className="home-section-note">{t('admin:entorno_pruebas.env_note', { env: estado.appEnv })}</span>
        )}
      </div>
      <div className="section-card-body">
        <p style={{ margin: 0, color: 'var(--color-text-secondary)' }}>
          {t('admin:entorno_pruebas.description')}
        </p>
        <div className="actions-end" style={{ marginTop: 'var(--space-4)' }}>
          <Button variant="danger" onClick={() => setPaso(1)} disabled={enviando}>
            {enviando ? t('admin:entorno_pruebas.resetting') : t('admin:entorno_pruebas.button')}
          </Button>
        </div>

        {resultado && (
          <div style={{ marginTop: 'var(--space-5)', display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
            <Alert variant="success" title={t('admin:entorno_pruebas.result_title')}>
              <p style={{ margin: 0 }}>
                {t('admin:entorno_pruebas.result_borrados', {
                  usuarios: resultado.borrados.usuarios,
                  empresas: resultado.borrados.empresas,
                  programas: resultado.borrados.programas,
                })}
              </p>
              <p style={{ margin: 'var(--space-1) 0 0' }}>
                {t('admin:entorno_pruebas.result_empresa')}: <strong>{resultado.escenario.empresa}</strong>
              </p>
              <p style={{ margin: 'var(--space-1) 0 0' }}>
                {t('admin:entorno_pruebas.result_programas')}:{' '}
                {(resultado.escenario.programas?.length ? resultado.escenario.programas : [resultado.escenario.programa])
                  .map((p, i) => (
                    <span key={p.id}>
                      {i > 0 && ' · '}
                      <strong>{p.nombre}</strong>
                    </span>
                  ))}
              </p>
              <p style={{ margin: 'var(--space-1) 0 0' }}>
                {t('admin:entorno_pruebas.result_password')}: <code>{resultado.escenario.password}</code>
              </p>
            </Alert>
            <DataTable
              columns={columnas}
              rows={resultado.escenario.usuarios}
              rowKey={u => u.email}
              emptyMessage={t('admin:entorno_pruebas.result_empty')}
            />
          </div>
        )}
      </div>

      {/* Confirmación 1: explica exactamente qué se borra y qué se conserva. */}
      <Modal
        isOpen={paso === 1}
        onClose={cerrar}
        title={t('admin:entorno_pruebas.modal1_title')}
        maxWidth={520}
        footer={
          <>
            <Button variant="secondary" onClick={cerrar}>{t('common:buttons.cancel')}</Button>
            <Button variant="danger" onClick={() => setPaso(2)}>{t('admin:entorno_pruebas.modal1_continue')}</Button>
          </>
        }
      >
        <p style={{ margin: 0, color: 'var(--color-text-secondary)' }}>{t('admin:entorno_pruebas.modal1_intro')}</p>
        <ul style={{ margin: 'var(--space-2) 0 0', paddingLeft: 'var(--space-5)', color: 'var(--color-text-secondary)' }}>
          <li>{t('admin:entorno_pruebas.modal1_borra')}</li>
          <li>{t('admin:entorno_pruebas.modal1_conserva')}</li>
          <li>{t('admin:entorno_pruebas.modal1_crea')}</li>
        </ul>
        <p style={{ margin: 'var(--space-3) 0 0', fontWeight: 600 }}>{t('admin:entorno_pruebas.modal1_irreversible')}</p>
      </Modal>

      {/* Confirmación 2: hay que escribir la palabra exacta. */}
      <Modal
        isOpen={paso === 2}
        onClose={cerrar}
        title={t('admin:entorno_pruebas.modal2_title')}
        maxWidth={480}
        closeOnOverlay={!enviando}
        showClose={!enviando}
        footer={
          <>
            <Button variant="secondary" onClick={cerrar} disabled={enviando}>{t('common:buttons.cancel')}</Button>
            <Button variant="danger" onClick={resetear} disabled={!coincide || enviando} aria-busy={enviando}>
              {enviando ? t('admin:entorno_pruebas.resetting') : t('admin:entorno_pruebas.modal2_confirm')}
            </Button>
          </>
        }
      >
        <form onSubmit={e => { e.preventDefault(); void resetear(); }}>
          <Field
            label={t('admin:entorno_pruebas.modal2_label', { palabra: PALABRA_CONFIRMACION })}
            hint={enviando ? t('admin:entorno_pruebas.modal2_wait') : undefined}
          >
            <input
              className="input"
              value={texto}
              onChange={e => setTexto(e.target.value)}
              disabled={enviando}
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
        </form>
      </Modal>
    </div>
  );
}
