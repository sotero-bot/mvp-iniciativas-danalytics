import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Field, Button, EmptyState } from '../../components/ui';
import {
  MAX_RECURSOS,
  moverRecurso,
  recursoVacio,
  type CampoRecurso,
  type ErroresRecursos,
  type RecursoForm,
  type TipoRecurso,
} from './recursosPrograma';

// HU-19: editor de la lista de recursos del programa (herramientas externas y personal de apoyo).
// Sección colapsable del formulario de programa. Es un componente controlado: el estado vive
// en `FormState.recursos`; los errores llegan ya calculados (validación local o del servidor).

interface Props {
  recursos: RecursoForm[];
  onChange: (recursos: RecursoForm[]) => void;
  errores: ErroresRecursos;
}

export function RecursosProgramaEditor({ recursos, onChange, errores }: Props) {
  const { t } = useTranslation('admin');
  const hayErrores = Object.keys(errores).length > 0;
  const [abierto, setAbierto] = useState(recursos.length > 0);
  // Si el guardado falla por un recurso, la sección debe verse abierta para mostrar la tarjeta.
  useEffect(() => { if (hayErrores) setAbierto(true); }, [hayErrores]);

  const alTope = recursos.length >= MAX_RECURSOS;
  const err = (i: number, campo: CampoRecurso) => {
    const clave = errores[i]?.[campo];
    return clave ? t(`programas.recursos.errores.${clave}`) : undefined;
  };

  const anadir = (tipo: TipoRecurso) => {
    if (alTope) return;
    onChange([...recursos, recursoVacio(tipo)]);
    setAbierto(true);
  };
  const editar = (i: number, cambio: Partial<RecursoForm>) =>
    onChange(recursos.map((r, idx) => (idx === i ? { ...r, ...cambio } : r)));
  const quitar = (i: number) => onChange(recursos.filter((_, idx) => idx !== i));

  return (
    <section className="recursos-editor" aria-labelledby="recursos-editor-titulo">
      <button
        type="button"
        className="recursos-editor-toggle"
        aria-expanded={abierto}
        aria-controls="recursos-editor-cuerpo"
        onClick={() => setAbierto(a => !a)}
      >
        <span id="recursos-editor-titulo" className="recursos-editor-titulo">{t('programas.recursos.titulo')}</span>
        <span className="count-badge">{recursos.length}</span>
        <span aria-hidden="true" className="recursos-editor-chevron">{abierto ? '−' : '+'}</span>
      </button>

      {abierto && (
        <div id="recursos-editor-cuerpo" className="recursos-editor-cuerpo">
          <p className="field-hint" style={{ margin: 0 }}>{t('programas.recursos.hint')}</p>
          {errores._?.lista && (
            <p className="field-error" role="alert">{t(`programas.recursos.errores.${errores._.lista}`)}</p>
          )}

          {recursos.length === 0 && <EmptyState title={t('programas.recursos.vacio')} />}

          {recursos.map((r, i) => {
            const esPersona = r.tipo === 'persona';
            const tieneError = !!errores[i];
            return (
              <div
                key={r.clave}
                className={`recurso-card${tieneError ? ' recurso-card-error' : ''}`}
                data-testid={`recurso-card-${i}`}
              >
                <div className="recurso-card-header">
                  <span className="chip">{t(`programas.recursos.tipo.${r.tipo}`)}</span>
                  <span className="recurso-card-pos">{t('programas.recursos.tarjeta', { n: i + 1, total: recursos.length })}</span>
                  <span className="recurso-card-acciones">
                    <Button type="button" variant="secondary" size="sm" disabled={i === 0} onClick={() => onChange(moverRecurso(recursos, i, -1))}>
                      {t('programas.recursos.subir')}
                    </Button>
                    <Button type="button" variant="secondary" size="sm" disabled={i === recursos.length - 1} onClick={() => onChange(moverRecurso(recursos, i, 1))}>
                      {t('programas.recursos.bajar')}
                    </Button>
                    <Button type="button" variant="danger" size="sm" onClick={() => quitar(i)}>
                      {t('programas.recursos.quitar')}
                    </Button>
                  </span>
                </div>

                <div className="form-grid">
                  <Field label={t('programas.recursos.campos.nombre')} required error={err(i, 'nombre')}>
                    <input className="input" value={r.nombre} maxLength={200} onChange={e => editar(i, { nombre: e.target.value })} />
                  </Field>
                  <Field label={`${t('programas.recursos.campos.rol')} ${t('programas.recursos.opcional')}`} error={err(i, 'rol')}>
                    <input className="input" value={r.rol} onChange={e => editar(i, { rol: e.target.value })} />
                  </Field>
                  {esPersona && (
                    <>
                      <Field label={`${t('programas.recursos.campos.email')} ${t('programas.recursos.opcional')}`} error={err(i, 'email')}>
                        <input type="email" className="input" value={r.email} onChange={e => editar(i, { email: e.target.value })} />
                      </Field>
                      <Field label={`${t('programas.recursos.campos.telefono')} ${t('programas.recursos.opcional')}`} error={err(i, 'telefono')}>
                        <input type="tel" className="input" value={r.telefono} onChange={e => editar(i, { telefono: e.target.value })} />
                      </Field>
                    </>
                  )}
                  <Field label={`${t('programas.recursos.campos.proveedor')} ${t('programas.recursos.opcional')}`} error={err(i, 'proveedor')}>
                    <input className="input" value={r.proveedor} onChange={e => editar(i, { proveedor: e.target.value })} />
                  </Field>
                  {!esPersona && (
                    <Field label={`${t('programas.recursos.campos.url')} ${t('programas.recursos.opcional')}`} error={err(i, 'url')}>
                      {/* type="text": la validación http(s) es nuestra, para mostrar el error en la tarjeta. */}
                      <input className="input" inputMode="url" placeholder="https://" value={r.url} onChange={e => editar(i, { url: e.target.value })} />
                    </Field>
                  )}
                </div>
                <Field label={`${t('programas.recursos.campos.descripcion')} ${t('programas.recursos.opcional')}`} error={err(i, 'descripcion')}>
                  <textarea className="input" rows={2} value={r.descripcion} onChange={e => editar(i, { descripcion: e.target.value })} />
                </Field>
              </div>
            );
          })}

          <div className="recursos-editor-pie">
            <Button type="button" variant="secondary" size="sm" disabled={alTope} onClick={() => anadir('herramienta')}>
              + {t('programas.recursos.add_herramienta')}
            </Button>
            <Button type="button" variant="secondary" size="sm" disabled={alTope} onClick={() => anadir('persona')}>
              + {t('programas.recursos.add_persona')}
            </Button>
            <span className="field-hint">
              {alTope
                ? t('programas.recursos.tope', { max: MAX_RECURSOS })
                : t('programas.recursos.contador', { n: recursos.length, max: MAX_RECURSOS })}
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
