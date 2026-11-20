/**
 * HU-25 §B — editor de opciones de un quiz en el form builder
 * (apps/web/src/features/admin/quizOpciones.ts): marca la respuesta correcta (radio si
 * multiple=false, checkbox si multiple=true), oculta el score y produce un configJson que el
 * servidor acepta para una plantilla quiz. También vigila las claves i18n del quiz en es/pt.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

import {
  agregarOpcion,
  errorConfigQuiz,
  marcarCorrecta,
  parseConfigQuiz,
  quitarOpcion,
  serializarConfigQuiz,
  setEtiquetaOpcion,
  setMultiple,
} from '../../apps/web/src/features/admin/quizOpciones';
import { validarConfigCampo } from '../../apps/api/src/modules/formularios/application/form-config';

describe('quizOpciones (HU-25 §B)', () => {
  it('parsea la config existente y conserva claves ajenas (seccion) pero descarta score', () => {
    const c = parseConfigQuiz(
      JSON.stringify({
        seccion: 'Bitácora',
        multiple: false,
        opciones: [
          { valor: 'a', etiqueta: 'A', score: 3 },
          { valor: 'b', etiqueta: 'B', correcta: true },
        ],
      }),
    );
    expect(c.multiple).toBe(false);
    expect(c.opciones).toEqual([
      { valor: 'a', etiqueta: 'A', correcta: false },
      { valor: 'b', etiqueta: 'B', correcta: true },
    ]);
    const out = JSON.parse(serializarConfigQuiz(c));
    expect(out.seccion).toBe('Bitácora');
    expect(JSON.stringify(out)).not.toContain('score');
  });

  it('JSON inválido o vacío → config vacía de selección simple', () => {
    expect(parseConfigQuiz('no json')).toEqual({ opciones: [], multiple: false, resto: {} });
    expect(parseConfigQuiz('')).toEqual({ opciones: [], multiple: false, resto: {} });
  });

  it('simple: marcar una opción como correcta desmarca las demás (radio)', () => {
    let c = parseConfigQuiz(JSON.stringify({ opciones: [{ valor: 'a', etiqueta: 'A', correcta: true }, { valor: 'b', etiqueta: 'B' }] }));
    c = marcarCorrecta(c, 1, true);
    expect(c.opciones.map(o => o.correcta)).toEqual([false, true]);
  });

  it('múltiple: marcar/desmarcar alterna solo esa opción (checkbox)', () => {
    let c = parseConfigQuiz(JSON.stringify({ multiple: true, opciones: [{ valor: 'a', etiqueta: 'A', correcta: true }, { valor: 'b', etiqueta: 'B' }] }));
    c = marcarCorrecta(c, 1, true);
    expect(c.opciones.map(o => o.correcta)).toEqual([true, true]);
    c = marcarCorrecta(c, 0, false);
    expect(c.opciones.map(o => o.correcta)).toEqual([false, true]);
  });

  it('pasar de múltiple a simple deja una sola correcta (la primera)', () => {
    let c = parseConfigQuiz(JSON.stringify({ multiple: true, opciones: [{ valor: 'a', etiqueta: 'A' }, { valor: 'b', etiqueta: 'B', correcta: true }, { valor: 'c', etiqueta: 'C', correcta: true }] }));
    c = setMultiple(c, false);
    expect(c.multiple).toBe(false);
    expect(c.opciones.map(o => o.correcta)).toEqual([false, true, false]);
  });

  it('agregar opciones genera valores únicos; quitar y renombrar funcionan', () => {
    let c = parseConfigQuiz(JSON.stringify({ opciones: [{ valor: 'op2', etiqueta: 'X' }] }));
    c = agregarOpcion(c);
    c = agregarOpcion(c);
    const valores = c.opciones.map(o => o.valor);
    expect(new Set(valores).size).toBe(3);
    c = setEtiquetaOpcion(c, 1, 'Nueva');
    expect(c.opciones[1].etiqueta).toBe('Nueva');
    c = quitarOpcion(c, 0);
    expect(c.opciones).toHaveLength(2);
  });

  it('errorConfigQuiz detecta lo que el servidor rechazaría', () => {
    expect(errorConfigQuiz(parseConfigQuiz('{}'))).toBe('sin_opciones');
    expect(errorConfigQuiz(parseConfigQuiz(JSON.stringify({ opciones: [{ valor: 'a', etiqueta: 'A' }] })))).toBe('sin_correcta');
    expect(errorConfigQuiz(parseConfigQuiz(JSON.stringify({ opciones: [{ valor: 'a', etiqueta: ' ', correcta: true }] })))).toBe('opcion_vacia');
  });

  it('una config sin errores pasa la validación del servidor para una plantilla quiz', () => {
    let c = parseConfigQuiz('{}');
    c = agregarOpcion(c);
    c = agregarOpcion(c);
    c = setEtiquetaOpcion(c, 0, 'Sí');
    c = setEtiquetaOpcion(c, 1, 'No');
    c = marcarCorrecta(c, 0, true);
    expect(errorConfigQuiz(c)).toBeNull();
    expect(() => validarConfigCampo('opcion_multiple', JSON.parse(serializarConfigQuiz(c)), 'quiz')).not.toThrow();
  });
});

describe('i18n del quiz (HU-25 §B, paridad es/pt)', () => {
  const LOCALES = join(__dirname, '../../apps/web/src/i18n/locales');
  const leer = (lng: string) => JSON.parse(readFileSync(join(LOCALES, lng, 'formularios.json'), 'utf8'));
  const CLAVES = [
    'quiz.resultado',
    'quiz.reintentar',
    'quiz.aprobado',
    'quiz.pregunta_incorrecta',
    'builder.respuesta_correcta',
    'builder.quiz.opciones',
    'builder.quiz.agregar_opcion',
    'builder.quiz.quitar_opcion',
    'builder.quiz.multiple',
    'builder.quiz.hint',
    'builder.quiz.opcion_etiqueta',
    'builder.quiz.error.sin_opciones',
    'builder.quiz.error.sin_correcta',
    'builder.quiz.error.opcion_vacia',
  ];
  const get = (obj: any, path: string) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);

  for (const lng of ['es', 'pt']) {
    it(`${lng}: todas las claves del quiz existen y no están vacías`, () => {
      const d = leer(lng);
      for (const k of CLAVES) expect(typeof get(d, k) === 'string' && get(d, k).length > 0, `${lng}:${k}`).toBe(true);
    });
  }

  it('quiz.resultado interpola correctas y total', () => {
    for (const lng of ['es', 'pt']) {
      const s = get(leer(lng), 'quiz.resultado') as string;
      expect(s).toContain('{{correctas}}');
      expect(s).toContain('{{total}}');
    }
  });
});
