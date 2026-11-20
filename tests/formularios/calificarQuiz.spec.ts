/**
 * HU-25 §B (decisión 1) — calificación pura de un quiz: aprobar = acertar TODAS las preguntas.
 * Simple: el valor elegido es la opción correcta. Múltiple: el conjunto elegido es EXACTAMENTE
 * el de las correctas. Sin respuesta = incorrecta.
 */

import { describe, it, expect } from 'vitest';

import { calificarQuiz } from '../../apps/api/src/modules/formularios/application/calificar-quiz';

const SIMPLE = {
  id: 'q1',
  tipoCampo: 'opcion_multiple',
  campoPadreId: null,
  configJson: {
    opciones: [
      { valor: 'a', etiqueta: 'A' },
      { valor: 'b', etiqueta: 'B', correcta: true },
      { valor: 'c', etiqueta: 'C' },
    ],
    multiple: false,
  },
};

const MULTIPLE = {
  id: 'q2',
  tipoCampo: 'opcion_multiple',
  campoPadreId: null,
  configJson: {
    opciones: [
      { valor: 'x', etiqueta: 'X', correcta: true },
      { valor: 'y', etiqueta: 'Y' },
      { valor: 'z', etiqueta: 'Z', correcta: true },
    ],
    multiple: true,
  },
};

const CAMPOS = [SIMPLE, MULTIPLE];

describe('calificarQuiz (HU-25 §B)', () => {
  it('todas bien → aprobado, sin campos incorrectos', () => {
    expect(calificarQuiz(CAMPOS, { q1: 'b', q2: ['z', 'x'] })).toEqual({
      total: 2,
      correctas: 2,
      aprobado: true,
      camposIncorrectos: [],
    });
  });

  it('simple: valor distinto de la correcta → incorrecta', () => {
    const r = calificarQuiz(CAMPOS, { q1: 'a', q2: ['x', 'z'] });
    expect(r).toMatchObject({ total: 2, correctas: 1, aprobado: false, camposIncorrectos: ['q1'] });
  });

  it('múltiple: un subconjunto de las correctas NO basta', () => {
    const r = calificarQuiz(CAMPOS, { q1: 'b', q2: ['x'] });
    expect(r).toMatchObject({ correctas: 1, aprobado: false, camposIncorrectos: ['q2'] });
  });

  it('múltiple: las correctas más una incorrecta → incorrecta', () => {
    const r = calificarQuiz(CAMPOS, { q1: 'b', q2: ['x', 'y', 'z'] });
    expect(r.camposIncorrectos).toEqual(['q2']);
  });

  it('sin respuesta (ausente, vacía o array vacío) → incorrecta', () => {
    expect(calificarQuiz(CAMPOS, {}).camposIncorrectos).toEqual(['q1', 'q2']);
    expect(calificarQuiz(CAMPOS, { q1: '', q2: [] })).toMatchObject({
      correctas: 0,
      aprobado: false,
      camposIncorrectos: ['q1', 'q2'],
    });
  });

  it('ignora campos que no son preguntas de opción múltiple de primer nivel', () => {
    const r = calificarQuiz(
      [...CAMPOS, { id: 't', tipoCampo: 'texto_corto', campoPadreId: null, configJson: {} }],
      { q1: 'b', q2: ['x', 'z'] },
    );
    expect(r).toMatchObject({ total: 2, correctas: 2, aprobado: true });
  });

  it('tolera configJson nulo (pregunta sin correctas = siempre incorrecta)', () => {
    const r = calificarQuiz([{ id: 'n', tipoCampo: 'opcion_multiple', campoPadreId: null, configJson: null }], { n: 'a' });
    expect(r).toMatchObject({ total: 1, correctas: 0, aprobado: false, camposIncorrectos: ['n'] });
  });

  it('un quiz sin preguntas no se aprueba', () => {
    expect(calificarQuiz([], {})).toEqual({ total: 0, correctas: 0, aprobado: false, camposIncorrectos: [] });
  });
});
