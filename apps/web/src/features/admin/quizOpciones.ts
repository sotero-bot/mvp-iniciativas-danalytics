// HU-25 §B: editor de las opciones de una pregunta de quiz en el form builder. Trabaja sobre el
// texto JSON de `configJson` (el mismo que guarda el builder) para no duplicar el estado: se
// parsea, se edita y se vuelve a serializar. En un quiz no hay score ni dimensión: se descartan.
// La regla que valida el servidor (form-config.ts) es la de `errorConfigQuiz`; lo vigila
// tests/web/quizOpciones.spec.ts.

export interface OpcionQuiz {
  valor: string;
  etiqueta: string;
  correcta: boolean;
}

export interface ConfigQuiz {
  opciones: OpcionQuiz[];
  multiple: boolean;
  // Claves ajenas al editor (p. ej. `seccion`) que se conservan tal cual.
  resto: Record<string, unknown>;
}

export type ErrorConfigQuiz = 'sin_opciones' | 'opcion_vacia' | 'sin_correcta' | 'varias_correctas';

export function parseConfigQuiz(configText: string): ConfigQuiz {
  let raw: unknown;
  try {
    raw = configText.trim() ? JSON.parse(configText) : {};
  } catch {
    raw = {};
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) raw = {};
  const { opciones, multiple, ...resto } = raw as Record<string, unknown>;
  const lista = Array.isArray(opciones) ? opciones : [];
  return {
    opciones: lista
      .filter((op): op is Record<string, unknown> => !!op && typeof op === 'object')
      .map(op => ({
        valor: String(op.valor ?? ''),
        etiqueta: String(op.etiqueta ?? ''),
        correcta: op.correcta === true,
      })),
    multiple: multiple === true,
    resto,
  };
}

export function serializarConfigQuiz(c: ConfigQuiz): string {
  return JSON.stringify(
    {
      ...c.resto,
      opciones: c.opciones.map(op => ({ valor: op.valor, etiqueta: op.etiqueta, ...(op.correcta ? { correcta: true } : {}) })),
      multiple: c.multiple,
    },
    null,
    2,
  );
}

// Radio (selección única): marcar una desmarca las demás. Checkbox (múltiple): alterna esa.
export function marcarCorrecta(c: ConfigQuiz, index: number, marcada: boolean): ConfigQuiz {
  return {
    ...c,
    opciones: c.opciones.map((op, i) => {
      if (i === index) return { ...op, correcta: marcada };
      return c.multiple || !marcada ? op : { ...op, correcta: false };
    }),
  };
}

// Al pasar a selección única se conserva solo la primera correcta.
export function setMultiple(c: ConfigQuiz, multiple: boolean): ConfigQuiz {
  if (multiple) return { ...c, multiple };
  const primera = c.opciones.findIndex(op => op.correcta);
  return { ...c, multiple, opciones: c.opciones.map((op, i) => ({ ...op, correcta: i === primera })) };
}

export function agregarOpcion(c: ConfigQuiz): ConfigQuiz {
  const usados = new Set(c.opciones.map(op => op.valor));
  let n = c.opciones.length + 1;
  while (usados.has(`op${n}`)) n += 1;
  return { ...c, opciones: [...c.opciones, { valor: `op${n}`, etiqueta: '', correcta: false }] };
}

export function quitarOpcion(c: ConfigQuiz, index: number): ConfigQuiz {
  return { ...c, opciones: c.opciones.filter((_, i) => i !== index) };
}

export function setEtiquetaOpcion(c: ConfigQuiz, index: number, etiqueta: string): ConfigQuiz {
  return { ...c, opciones: c.opciones.map((op, i) => (i === index ? { ...op, etiqueta } : op)) };
}

export function errorConfigQuiz(c: ConfigQuiz): ErrorConfigQuiz | null {
  if (c.opciones.length === 0) return 'sin_opciones';
  if (c.opciones.some(op => !op.etiqueta.trim())) return 'opcion_vacia';
  const correctas = c.opciones.filter(op => op.correcta).length;
  if (correctas === 0) return 'sin_correcta';
  if (!c.multiple && correctas > 1) return 'varias_correctas';
  return null;
}
