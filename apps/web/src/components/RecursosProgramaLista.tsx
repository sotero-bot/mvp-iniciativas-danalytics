import type { RecursoPrograma } from '../features/admin/recursosPrograma';

// HU-19: lista de solo lectura de los recursos del programa, agrupada en Herramientas / Personal
// de apoyo. La comparten el drawer del admin y el panel del facilitador. Los títulos de grupo y
// la etiqueta vacía llegan por props (cada vista usa su namespace). El contenido (nombre,
// descripción…) es dato escrito por el admin: no se traduce.

interface Props {
  recursos: RecursoPrograma[];
  tituloHerramientas: string;
  tituloPersonal: string;
}

function Fila({ r }: { r: RecursoPrograma }) {
  const sub = [r.rol, r.proveedor].filter(Boolean).join(' · ');
  return (
    <li className="recurso-item">
      <div className="recurso-item-nombre">{r.nombre}</div>
      {sub && <div className="recurso-item-sub">{sub}</div>}
      {r.descripcion && <div className="recurso-item-desc">{r.descripcion}</div>}
      {(r.email || r.telefono || r.url) && (
        <div className="recurso-item-contacto">
          {r.email && <a className="recurso-item-contacto-chip" href={`mailto:${r.email}`}>{r.email}</a>}
          {r.telefono && <a className="recurso-item-contacto-chip" href={`tel:${r.telefono.replace(/[^0-9+]/g, '')}`}>{r.telefono}</a>}
          {r.url && (
            <a href={r.url} target="_blank" rel="noopener noreferrer" className="recurso-item-contacto-chip recurso-item-url">{r.url}</a>
          )}
        </div>
      )}
    </li>
  );
}

export function RecursosProgramaLista({ recursos, tituloHerramientas, tituloPersonal }: Props) {
  const herramientas = recursos.filter(r => r.tipo === 'herramienta');
  const personas = recursos.filter(r => r.tipo === 'persona');
  return (
    <div className="recursos-lista">
      {herramientas.length > 0 && (
        <div>
          <h4 className="recursos-lista-grupo">
            {tituloHerramientas}
            <span className="count-badge">{herramientas.length}</span>
          </h4>
          <ul className="recursos-lista-ul">{herramientas.map(r => <Fila key={r.id} r={r} />)}</ul>
        </div>
      )}
      {personas.length > 0 && (
        <div>
          <h4 className="recursos-lista-grupo">
            {tituloPersonal}
            <span className="count-badge">{personas.length}</span>
          </h4>
          <ul className="recursos-lista-ul">{personas.map(r => <Fila key={r.id} r={r} />)}</ul>
        </div>
      )}
    </div>
  );
}
