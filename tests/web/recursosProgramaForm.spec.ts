/**
 * HU-19 — lógica pura del editor de recursos del programa (web):
 * validación por tarjeta, reordenar, payload y mapeo del error del servidor.
 */
import { describe, it, expect } from 'vitest';

import {
  recursoVacio,
  validarRecursosForm,
  moverRecurso,
  recursosParaEnviar,
  errorDesdeApi,
  MAX_RECURSOS,
} from '../../apps/web/src/features/admin/recursosPrograma';

describe('recursoVacio', () => {
  it('crea una tarjeta del tipo pedido con campos vacíos y una clave de lista única', () => {
    const a = recursoVacio('persona');
    const b = recursoVacio('herramienta');
    expect(a).toMatchObject({ tipo: 'persona', nombre: '', rol: '', email: '', telefono: '', url: '' });
    expect(b.tipo).toBe('herramienta');
    expect(a.clave).not.toBe(b.clave);
  });
});

describe('validarRecursosForm', () => {
  const ok = { ...recursoVacio('persona'), nombre: 'María' };

  it('lista válida → sin errores', () => {
    expect(validarRecursosForm([ok, { ...recursoVacio('herramienta'), nombre: 'X', url: 'https://a.co' }])).toEqual({});
  });

  it('nombre vacío, correo malo, teléfono con letras, javascript: → error en la tarjeta correcta', () => {
    const errores = validarRecursosForm([
      ok,
      { ...ok, clave: 'k2', nombre: '  ', email: 'malo', telefono: '30a', url: 'javascript:alert(1)' },
    ]);
    expect(errores[0]).toBeUndefined();
    expect(errores[1]).toEqual({
      nombre: 'nombre_requerido',
      email: 'email_invalido',
      telefono: 'telefono_invalido',
      url: 'url_invalida',
    });
  });

  it('nombre de más de 120 caracteres → nombre_largo', () => {
    expect(validarRecursosForm([{ ...ok, nombre: 'a'.repeat(121) }])[0]).toEqual({ nombre: 'nombre_largo' });
  });

  it('más de 30 recursos → error global en la clave "_"', () => {
    const lista = Array.from({ length: 31 }, (_, i) => ({ ...ok, clave: `k${i}` }));
    expect(MAX_RECURSOS).toBe(30);
    expect(validarRecursosForm(lista)._).toEqual({ lista: 'demasiados' });
  });
});

describe('moverRecurso', () => {
  const l = ['a', 'b', 'c'].map(n => ({ ...recursoVacio('persona'), nombre: n }));
  it('sube y baja una posición sin mutar el original', () => {
    expect(moverRecurso(l, 1, -1).map(r => r.nombre)).toEqual(['b', 'a', 'c']);
    expect(moverRecurso(l, 1, 1).map(r => r.nombre)).toEqual(['a', 'c', 'b']);
    expect(l.map(r => r.nombre)).toEqual(['a', 'b', 'c']);
  });
  it('en los extremos no hace nada', () => {
    expect(moverRecurso(l, 0, -1).map(r => r.nombre)).toEqual(['a', 'b', 'c']);
    expect(moverRecurso(l, 2, 1).map(r => r.nombre)).toEqual(['a', 'b', 'c']);
  });
});

describe('recursosParaEnviar', () => {
  it('recorta, vacío → null y no envía la clave de lista', () => {
    const [r] = recursosParaEnviar([
      { ...recursoVacio('herramienta'), nombre: ' Copilot ', rol: '  ', url: ' https://x.co ' },
    ]);
    expect(r).toEqual({
      tipo: 'herramienta', nombre: 'Copilot', rol: null, descripcion: null,
      proveedor: null, email: null, telefono: null, url: 'https://x.co',
    });
    expect(r).not.toHaveProperty('clave');
  });
});

describe('errorDesdeApi', () => {
  it('VALIDATION_ERROR con indice/campo → { indice, campo }', () => {
    expect(errorDesdeApi({ indice: 2, campo: 'email' }, 'VALIDATION_ERROR')).toEqual({ indice: 2, campo: 'email', clave: 'email_invalido' });
  });
  it('URL_INVALIDA con campo recursos[1].url → indice 1, campo url', () => {
    expect(errorDesdeApi({ campo: 'recursos[1].url', indice: 1 }, 'URL_INVALIDA')).toEqual({ indice: 1, campo: 'url', clave: 'url_invalida' });
    expect(errorDesdeApi({ campo: 'recursos[3].url' }, 'URL_INVALIDA')).toEqual({ indice: 3, campo: 'url', clave: 'url_invalida' });
  });
  it('detalles ajenos o ausentes → null', () => {
    expect(errorDesdeApi(undefined, 'VALIDATION_ERROR')).toBeNull();
    expect(errorDesdeApi({ campo: 'urlGrabacion' }, 'URL_INVALIDA')).toBeNull();
  });
});
