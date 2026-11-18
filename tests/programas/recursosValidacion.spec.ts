/**
 * HU-19 — `normalizarRecursos`: validación pura de los recursos del programa
 * (herramientas externas y personal de apoyo).
 */

import { describe, it, expect } from 'vitest';

import { normalizarRecursos, MAX_RECURSOS } from '../../apps/api/src/modules/programas/application/recursos-programa';

function captura(fn: () => unknown): any {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error('no lanzó');
}

describe('normalizarRecursos (HU-19)', () => {
  it('undefined / null / [] → []', () => {
    expect(normalizarRecursos(undefined)).toEqual([]);
    expect(normalizarRecursos(null)).toEqual([]);
    expect(normalizarRecursos([])).toEqual([]);
  });

  it('un valor que no es arreglo → VALIDATION_ERROR', () => {
    expect(captura(() => normalizarRecursos('x' as any))).toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('asigna orden según la posición y recorta textos', () => {
    const r = normalizarRecursos([
      { tipo: 'persona', nombre: '  María Souza ', rol: ' Traductora es-pt ', email: 'maria@x.co', telefono: '+57 (300) 123-4567' },
      { tipo: 'herramienta', nombre: 'Copilot Studio', url: ' https://copilotstudio.microsoft.com ' },
    ]);
    expect(r).toEqual([
      {
        tipo: 'persona',
        nombre: 'María Souza',
        rol: 'Traductora es-pt',
        descripcion: null,
        proveedor: null,
        email: 'maria@x.co',
        telefono: '+57 (300) 123-4567',
        url: null,
        orden: 0,
      },
      {
        tipo: 'herramienta',
        nombre: 'Copilot Studio',
        rol: null,
        descripcion: null,
        proveedor: null,
        email: null,
        telefono: null,
        url: 'https://copilotstudio.microsoft.com',
        orden: 1,
      },
    ]);
  });

  it('cadenas vacías de campos opcionales → null', () => {
    const [r] = normalizarRecursos([{ tipo: 'herramienta', nombre: 'X', rol: '  ', descripcion: '', email: '', url: '' }]);
    expect(r).toMatchObject({ rol: null, descripcion: null, email: null, url: null });
  });

  it('tipo inválido → VALIDATION_ERROR con indice y campo', () => {
    const e = captura(() => normalizarRecursos([{ tipo: 'persona', nombre: 'A' }, { tipo: 'robot' as any, nombre: 'B' }]));
    expect(e).toMatchObject({ code: 'VALIDATION_ERROR', details: { indice: 1, campo: 'tipo' } });
  });

  it('nombre vacío o solo espacios → VALIDATION_ERROR (indice, campo nombre)', () => {
    for (const nombre of ['', '   ', undefined as any]) {
      const e = captura(() => normalizarRecursos([{ tipo: 'persona', nombre }]));
      expect(e).toMatchObject({ code: 'VALIDATION_ERROR', details: { indice: 0, campo: 'nombre' } });
    }
  });

  it('nombre de más de 120 caracteres → VALIDATION_ERROR; 120 exactos pasa', () => {
    expect(normalizarRecursos([{ tipo: 'persona', nombre: 'a'.repeat(120) }])).toHaveLength(1);
    const e = captura(() => normalizarRecursos([{ tipo: 'persona', nombre: 'a'.repeat(121) }]));
    expect(e).toMatchObject({ code: 'VALIDATION_ERROR', details: { indice: 0, campo: 'nombre' } });
  });

  it('email con formato malo → VALIDATION_ERROR (campo email)', () => {
    const e = captura(() => normalizarRecursos([{ tipo: 'persona', nombre: 'A', email: 'no-es-correo' }]));
    expect(e).toMatchObject({ code: 'VALIDATION_ERROR', details: { indice: 0, campo: 'email' } });
  });

  it('javascript: en url → URL_INVALIDA con el índice en el campo', () => {
    const e = captura(() =>
      normalizarRecursos([
        { tipo: 'persona', nombre: 'A' },
        { tipo: 'herramienta', nombre: 'B' },
        { tipo: 'herramienta', nombre: 'C', url: 'javascript:alert(1)' },
      ]),
    );
    expect(e).toMatchObject({ code: 'URL_INVALIDA', details: { campo: 'recursos[2].url', indice: 2 } });
  });

  it('teléfono con letras → VALIDATION_ERROR; más de 30 caracteres también', () => {
    const e = captura(() => normalizarRecursos([{ tipo: 'persona', nombre: 'A', telefono: '300abc' }]));
    expect(e).toMatchObject({ code: 'VALIDATION_ERROR', details: { indice: 0, campo: 'telefono' } });
    const largo = captura(() => normalizarRecursos([{ tipo: 'persona', nombre: 'A', telefono: '1'.repeat(31) }]));
    expect(largo).toMatchObject({ code: 'VALIDATION_ERROR', details: { campo: 'telefono' } });
  });

  it('tope de 30 recursos: 30 pasa, 31 → VALIDATION_ERROR', () => {
    const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ tipo: 'herramienta' as const, nombre: `H${i}` }));
    expect(MAX_RECURSOS).toBe(30);
    expect(normalizarRecursos(mk(30))).toHaveLength(30);
    expect(captura(() => normalizarRecursos(mk(31)))).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { campo: 'recursos' },
    });
  });
});
