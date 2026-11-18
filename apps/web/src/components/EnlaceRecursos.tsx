import { useTranslation } from 'react-i18next';
import { proveedorEnlace } from '../shared/urlExterna';

const CLAVE_POR_PROVEEDOR = {
  google_drive: 'common:recursos.abrir_drive',
  sharepoint: 'common:recursos.abrir_sharepoint',
  onedrive: 'common:recursos.abrir_onedrive',
  otro: 'common:recursos.abrir_recursos',
} as const;

/**
 * HU-10: botón que abre en pestaña nueva la carpeta de recursos de una sesión
 * (Drive / SharePoint / OneDrive u otro). La etiqueta depende del proveedor del enlace.
 * Quien lo usa decide cuándo mostrarlo (el servidor ya envía `urlRecursos: null` si la sesión
 * está bloqueada para el rol).
 */
export function EnlaceRecursos({ url, className = 'btn btn-secondary' }: { url: string; className?: string }) {
  const { t } = useTranslation(['common']);
  return (
    <a className={className} href={url} target="_blank" rel="noopener noreferrer">
      {t(CLAVE_POR_PROVEEDOR[proveedorEnlace(url)])}
    </a>
  );
}
