import type { TipoFormulario } from '@prisma/client';

import { etiquetasModelosIa } from '../../../shared/catalogos/modelos-ia';

/**
 * Encuesta de inicio (plantilla global `diagnostico_inicial`): su texto en BD nombra a
 * "Gemini" porque replica el Google Form original. Al servirla al estudiante, "Gemini"
 * se reemplaza por los modelos de IA del programa (Programa.modelosIa) SOLO en los
 * enunciados (etiqueta, descripción y título de sección), nunca en las opciones de
 * respuesta. La BD no se modifica: es un replace en memoria.
 */

const PALABRA_GEMINI = /\bGemini\b/g;

/**
 * Formularios cuyo texto nombra la herramienta del programa (HU-25 §F): encuesta de ingreso,
 * encuesta de salida y evaluación de la jornada.
 */
export const TIPOS_CON_MODELOS_IA: ReadonlySet<TipoFormulario> = new Set<TipoFormulario>([
  'diagnostico_inicial',
  'diagnostico_final',
  'feedback',
]);

/**
 * Lista legible y localizada de los modelos, en el orden del catálogo: "Gemini",
 * "Gemini o ChatGPT", "Gemini, ChatGPT o Copilot" (pt: "ou"). Devuelve null si no hay modelos válidos,
 * en cuyo caso el texto se deja tal cual.
 */
export function formatearModelos(valores: readonly string[], locale?: string): string | null {
  const etiquetas = etiquetasModelosIa(valores);
  if (etiquetas.length === 0) return null;
  if (etiquetas.length === 1) return etiquetas[0];
  const ultimo = etiquetas[etiquetas.length - 1];
  const resto = etiquetas.slice(0, -1).join(', ');
  return `${resto} ${conjuncionDisyuntiva(locale, ultimo)} ${ultimo}`;
}

// "o"/"ou" según idioma (Intl.ListFormat no está en el lib es2017 del build de la API).
// En español "o" pasa a "u" ante palabra que empieza por sonido /o/ (o-, ho-).
function conjuncionDisyuntiva(locale: string | undefined, siguiente: string): string {
  const idioma = (locale || 'es').toLowerCase().split('-')[0];
  if (idioma === 'pt') return 'ou';
  if (idioma === 'en') return 'or';
  return /^h?o/i.test(siguiente) ? 'u' : 'o';
}

/** Reemplaza la palabra "Gemini" por los modelos. Sin modelos, devuelve el texto intacto. */
export function sustituirModelos<T extends string | null | undefined>(texto: T, modelos: string | null): T {
  if (!texto || !modelos) return texto;
  return texto.replace(PALABRA_GEMINI, modelos) as T;
}

interface CampoConEnunciado {
  etiqueta: string;
  descripcion: string | null;
  configPublica: Record<string, unknown>;
}

/**
 * Aplica la sustitución a los enunciados de un campo (etiqueta, descripción y título de
 * sección). Las opciones de respuesta (`configPublica.opciones`) NO se tocan.
 */
export function sustituirModelosEnCampo<C extends CampoConEnunciado>(campo: C, modelos: string | null): C {
  if (!modelos) return campo;
  const seccion = campo.configPublica?.seccion;
  return {
    ...campo,
    etiqueta: sustituirModelos(campo.etiqueta, modelos),
    descripcion: sustituirModelos(campo.descripcion, modelos),
    configPublica: typeof seccion === 'string' && seccion
      ? { ...campo.configPublica, seccion: sustituirModelos(seccion, modelos) }
      : campo.configPublica,
  };
}
