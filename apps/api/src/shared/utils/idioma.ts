/** Idiomas soportados para los correos (mismo conjunto que `SUPPORTED_LANGUAGES` de la web). */
export const IDIOMAS_SOPORTADOS = ['es', 'pt'] as const;
export type Idioma = (typeof IDIOMAS_SOPORTADOS)[number];

export function esIdioma(valor: unknown): valor is Idioma {
  return typeof valor === 'string' && (IDIOMAS_SOPORTADOS as readonly string[]).includes(valor);
}
