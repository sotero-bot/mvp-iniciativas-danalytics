import i18n, { SUPPORTED_LANGUAGES, type SupportedLanguage } from '../../i18n';
import { fetchWithErrorMapping } from './fetchWithErrorMapping';

const API_URL = import.meta.env.VITE_API_URL || '/api';

/** Normaliza un código de idioma de i18next ('pt-BR', 'es-CO'…) a un idioma soportado, o null. */
export function normalizarIdioma(lng: string | undefined | null): SupportedLanguage | null {
  const base = (lng ?? '').toLowerCase().split('-')[0];
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(base) ? (base as SupportedLanguage) : null;
}

/**
 * HU-24 B.3: guarda el idioma de la UI en el usuario (`PATCH auth/idioma`) para que los correos
 * le lleguen en ese idioma. Es "best effort": un fallo no debe romper el login ni el selector.
 * Sin sesión no hace nada. `lng` por defecto es el idioma actual de i18next.
 */
export async function guardarIdiomaUsuario(lng?: string | null): Promise<void> {
  try {
    if (typeof localStorage === 'undefined' || !localStorage.getItem('admin_token')) return;
    const idioma = normalizarIdioma(lng ?? i18n.resolvedLanguage ?? i18n.language);
    if (!idioma) return;
    await fetchWithErrorMapping(`${API_URL}/auth/idioma`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idioma }),
    });
  } catch (err) {
    console.error('[idioma] no se pudo guardar el idioma del usuario:', err);
  }
}
