// Catálogo de modelos de IA asignables a un programa (Programa.modelosIa).
// Nombres de producto: no pasan por i18n.
// Mantener sincronizado con apps/api/src/shared/catalogos/modelos-ia.ts.
export const MODELOS_IA = [
  { valor: 'gemini', etiqueta: 'Gemini' },
  { valor: 'chatgpt', etiqueta: 'ChatGPT' },
  { valor: 'copilot', etiqueta: 'Microsoft Copilot' },
  { valor: 'claude', etiqueta: 'Claude' },
  { valor: 'notebooklm', etiqueta: 'NotebookLM' },
  { valor: 'perplexity', etiqueta: 'Perplexity' },
] as const;
