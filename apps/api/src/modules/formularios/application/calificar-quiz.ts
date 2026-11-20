import type { ConfigCampo } from './form-config';

/**
 * HU-25 §B (decisión 1): calificación de un quiz. Aprobar = acertar TODAS las preguntas.
 *
 * - Pregunta = campo `opcion_multiple` de primer nivel (la validación del quiz no admite otros).
 * - Simple (`multiple` false): acierto si el valor elegido es la opción correcta.
 * - Múltiple: acierto solo si el conjunto elegido es EXACTAMENTE el de las correctas.
 * - Sin respuesta = incorrecta.
 *
 * Función pura: la usa el submit del estudiante. El resultado nunca incluye cuál es la opción
 * correcta (decisión abierta 3: se marcan las preguntas falladas, no la respuesta).
 */

export interface CampoParaQuiz {
  id: string;
  tipoCampo: string;
  campoPadreId?: string | null;
  configJson: unknown;
}

export interface ResultadoQuiz {
  total: number;
  correctas: number;
  aprobado: boolean; // total > 0 && correctas === total
  camposIncorrectos: string[]; // campoIds
}

function elegidos(valor: unknown): string[] {
  if (Array.isArray(valor)) return valor.filter((v): v is string => typeof v === 'string' && v !== '');
  if (typeof valor === 'string' && valor !== '') return [valor];
  return [];
}

function opcionesCorrectas(configJson: unknown): Set<string> {
  const c = (configJson && typeof configJson === 'object' && !Array.isArray(configJson) ? configJson : {}) as ConfigCampo;
  return new Set((c.opciones ?? []).filter(op => op?.correcta === true).map(op => op.valor));
}

function esAcierto(campo: CampoParaQuiz, valor: unknown): boolean {
  const elegidas = elegidos(valor);
  if (elegidas.length === 0) return false;
  const correctas = opcionesCorrectas(campo.configJson);
  if (correctas.size === 0) return false;
  const multiple = (campo.configJson as ConfigCampo | null)?.multiple === true;
  if (!multiple) return elegidas.length === 1 && correctas.has(elegidas[0]);
  const conjunto = new Set(elegidas);
  return conjunto.size === correctas.size && [...conjunto].every(v => correctas.has(v));
}

export function calificarQuiz(campos: CampoParaQuiz[], datos: Record<string, unknown>): ResultadoQuiz {
  const preguntas = campos.filter(c => c.tipoCampo === 'opcion_multiple' && !c.campoPadreId);
  const camposIncorrectos = preguntas.filter(c => !esAcierto(c, datos[c.id])).map(c => c.id);
  const total = preguntas.length;
  const correctas = total - camposIncorrectos.length;
  // Un quiz sin preguntas no se aprueba: se crea activo y vacío antes de cargarle preguntas.
  return { total, correctas, aprobado: total > 0 && correctas === total, camposIncorrectos };
}
