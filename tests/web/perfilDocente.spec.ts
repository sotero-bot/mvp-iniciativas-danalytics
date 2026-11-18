/**
 * HU-18 — lógica pura del perfil del docente (web): iniciales del avatar y validación de la
 * foto en el cliente (mismas reglas que el servidor: jpg/png/webp, ≤ 2 MB).
 */
import { describe, it, expect } from 'vitest';

import { FOTO_MAX_BYTES, iniciales, validarFoto } from '../../apps/web/src/shared/perfilDocente';

describe('iniciales', () => {
  it('toma la primera letra de las dos primeras palabras, en mayúscula', () => {
    expect(iniciales('ana maría pérez')).toBe('AM');
    expect(iniciales('Faci Uno')).toBe('FU');
  });
  it('una sola palabra → una letra; vacío → ?', () => {
    expect(iniciales('Madonna')).toBe('M');
    expect(iniciales('   ')).toBe('?');
    expect(iniciales('')).toBe('?');
  });
  it('ignora espacios repetidos', () => {
    expect(iniciales('  Luis    Gómez ')).toBe('LG');
  });
});

describe('validarFoto', () => {
  const ok = { name: 'a.jpg', type: 'image/jpeg', size: 500 * 1024 };
  it('límite de 2 MB', () => {
    expect(FOTO_MAX_BYTES).toBe(2 * 1024 * 1024);
  });
  it('jpg/png/webp dentro del límite → null', () => {
    expect(validarFoto(ok)).toBeNull();
    expect(validarFoto({ name: 'a.PNG', type: 'image/png', size: 1 })).toBeNull();
    expect(validarFoto({ name: 'a.webp', type: 'image/webp', size: FOTO_MAX_BYTES })).toBeNull();
  });
  it('PDF o tipo no permitido → FOTO_FORMATO_INVALIDO', () => {
    expect(validarFoto({ name: 'cv.pdf', type: 'application/pdf', size: 10 })).toBe('FOTO_FORMATO_INVALIDO');
    expect(validarFoto({ name: 'a.gif', type: 'image/gif', size: 10 })).toBe('FOTO_FORMATO_INVALIDO');
  });
  it('extensión incoherente con el tipo → FOTO_FORMATO_INVALIDO', () => {
    expect(validarFoto({ name: 'a.pdf', type: 'image/jpeg', size: 10 })).toBe('FOTO_FORMATO_INVALIDO');
  });
  it('más de 2 MB → FOTO_DEMASIADO_GRANDE', () => {
    expect(validarFoto({ name: 'a.png', type: 'image/png', size: 3 * 1024 * 1024 })).toBe('FOTO_DEMASIADO_GRANDE');
  });
});
