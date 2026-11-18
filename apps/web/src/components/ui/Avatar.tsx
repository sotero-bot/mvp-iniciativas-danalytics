import { useEffect, useState } from 'react';

import { iniciales } from '../../shared/perfilDocente';

export type AvatarSize = 'sm' | 'md' | 'lg';

interface AvatarProps {
  /** Nombre de la persona: es el `alt` de la foto y la fuente de las iniciales. */
  nombre: string;
  /** URL de la foto (firmada). Sin ella, o si la carga falla, se muestran las iniciales. */
  src?: string | null;
  /** sm = 32 px, md = 48 px, lg = 96 px. */
  size?: AvatarSize;
  className?: string;
}

/**
 * Foto de perfil cuadrada con respaldo de iniciales. Esquinas rectas, sin sombra, borde hairline
 * (design system sobrio). Estilos en `.avatar` / `.avatar-*` de index.css.
 */
export function Avatar({ nombre, src, size = 'md', className }: AvatarProps) {
  const [fallo, setFallo] = useState(false);
  // Una URL nueva (p. ej. tras cambiar la foto) merece otro intento de carga.
  useEffect(() => setFallo(false), [src]);

  const clases = `avatar avatar-${size}${className ? ` ${className}` : ''}`;
  if (src && !fallo) {
    return (
      <span className={clases}>
        <img src={src} alt={nombre} onError={() => setFallo(true)} />
      </span>
    );
  }
  return (
    <span className={clases} role="img" aria-label={nombre}>
      {iniciales(nombre)}
    </span>
  );
}
