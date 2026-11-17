// Catálogo de modelos/herramientas de IA que el admin puede asignar a un programa
// (Programa.modelosIa). Son nombres de producto: no pasan por i18n.
// Mantener sincronizado con apps/web/src/shared/modelosIa.ts.
export const MODELOS_IA = [
  { valor: 'gemini', etiqueta: 'Gemini' },
  { valor: 'chatgpt', etiqueta: 'ChatGPT' },
  { valor: 'copilot', etiqueta: 'Microsoft Copilot' },
  { valor: 'claude', etiqueta: 'Claude' },
  { valor: 'notebooklm', etiqueta: 'NotebookLM' },
  { valor: 'perplexity', etiqueta: 'Perplexity' },
] as const;

export type ModeloIa = (typeof MODELOS_IA)[number]['valor'];

const VALORES = new Set<string>(MODELOS_IA.map(m => m.valor));

export function esModeloIaValido(valor: string): valor is ModeloIa {
  return VALORES.has(valor);
}

/** Etiquetas legibles de los valores, en el orden del catálogo; ignora desconocidos. */
export function etiquetasModelosIa(valores: readonly string[]): string[] {
  const elegidos = new Set(valores);
  return MODELOS_IA.filter(m => elegidos.has(m.valor)).map(m => m.etiqueta);
}
