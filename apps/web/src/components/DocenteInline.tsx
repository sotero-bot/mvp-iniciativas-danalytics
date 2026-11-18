import type { ReactNode } from 'react';

import { Avatar } from './ui';
import type { AvatarSize } from './ui';

interface DocenteInlineProps {
  nombre: string;
  tituloAcademico?: string | null;
  fotoUrl?: string | null;
  size?: AvatarSize;
  /** Líneas extra bajo el título (correo, teléfono…). Cada vista decide qué mostrar. */
  children?: ReactNode;
}

/** HU-18: avatar + nombre + título del docente en una fila compacta. */
export function DocenteInline({ nombre, tituloAcademico, fotoUrl, size = 'sm', children }: DocenteInlineProps) {
  return (
    <div className="docente">
      <Avatar nombre={nombre} src={fotoUrl} size={size} />
      <div className="docente-info">
        <span className="docente-nombre">{nombre}</span>
        {tituloAcademico && <span className="docente-titulo">{tituloAcademico}</span>}
        {children}
      </div>
    </div>
  );
}
