/**
 * HU-05 — lógica pura de la web de resultados: agrupar las respuestas individuales por sección.
 */
import { describe, it, expect } from 'vitest';

import { agruparPorSeccion, esCampoOpciones } from '../../apps/web/src/components/resultados/resultados.types';

const r = (campoId: string, seccion?: string) => ({ campoId, etiqueta: `E-${campoId}`, seccion, valor: `V-${campoId}` });

describe('agruparPorSeccion', () => {
  it('agrupa por sección conservando el orden de aparición', () => {
    const grupos = agruparPorSeccion([r('1', 'A'), r('2', 'B'), r('3', 'A')]);
    expect(grupos.map(g => g.seccion)).toEqual(['A', 'B']);
    expect(grupos[0].respuestas.map(x => x.campoId)).toEqual(['1', '3']);
  });
  it('las respuestas sin sección van en un grupo null', () => {
    const grupos = agruparPorSeccion([r('1'), r('2', 'A')]);
    expect(grupos).toEqual([
      { seccion: null, respuestas: [r('1')] },
      { seccion: 'A', respuestas: [r('2', 'A')] },
    ]);
  });
  it('sin respuestas no hay grupos', () => {
    expect(agruparPorSeccion([])).toEqual([]);
  });
});

describe('esCampoOpciones', () => {
  it('distingue el agregado de opciones del de texto y promedio', () => {
    expect(esCampoOpciones({ campoId: 'a', etiqueta: 'x', tipoCampo: 'opcion_multiple', opciones: [], n: 0 })).toBe(true);
    expect(esCampoOpciones({ campoId: 'a', etiqueta: 'x', tipoCampo: 'likert', promedio: 3, n: 1 })).toBe(false);
  });
});
