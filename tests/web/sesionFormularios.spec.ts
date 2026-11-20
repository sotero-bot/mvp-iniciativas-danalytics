/**
 * HU-25 decisión 4b — modal de sesión del admin (SesionFormModal): la evaluación de la jornada
 * (feedback) solo se ofrece en sesiones de entrenamiento y se desmarca si el tipo cambia.
 * Lógica pura en apps/web/src/features/admin/sesionFormularios.ts.
 */
import { describe, it, expect } from 'vitest';

import {
  TIPOS_POR_SESION,
  TIPOS_POR_SESION_RESPUESTA,
  formulariosOfrecidos,
  seleccionParaTipo,
} from '../../apps/web/src/features/admin/sesionFormularios';
import { TIPOS_POR_SESION_RESPUESTA as TIPOS_API } from '../../apps/api/src/modules/formularios/application/tipos-formulario';

const OPCIONES = [
  { id: 'fb', nombre: 'Jornada', version: 1, tipoFormulario: 'feedback' },
  { id: 'df', nombre: 'Salida', version: 1, tipoFormulario: 'diagnostico_final' },
];

describe('sesionFormularios (HU-25 decisión 4b)', () => {
  it('los tipos ligables a una sesión siguen siendo feedback y diagnostico_final', () => {
    expect([...TIPOS_POR_SESION].sort()).toEqual(['diagnostico_final', 'feedback']);
  });

  it('los tipos recurrentes coinciden con los del backend', () => {
    expect([...TIPOS_POR_SESION_RESPUESTA]).toEqual([...TIPOS_API]);
  });

  it('entrenamiento ofrece la jornada y la encuesta de salida', () => {
    expect(formulariosOfrecidos(OPCIONES, 'entrenamiento').map((o) => o.id)).toEqual(['fb', 'df']);
  });

  it.each(['entendimiento', 'mentoria'] as const)('%s no ofrece la jornada', (tipo) => {
    expect(formulariosOfrecidos(OPCIONES, tipo).map((o) => o.id)).toEqual(['df']);
  });

  it('al cambiar a un tipo sin jornada, se desmarca la jornada y se conserva el resto', () => {
    const sel = seleccionParaTipo(new Set(['fb', 'df']), OPCIONES, 'mentoria');
    expect([...sel]).toEqual(['df']);
  });

  it('en entrenamiento la selección no cambia (devuelve la misma referencia)', () => {
    const prev = new Set(['fb', 'df']);
    expect(seleccionParaTipo(prev, OPCIONES, 'entrenamiento')).toBe(prev);
  });
});
