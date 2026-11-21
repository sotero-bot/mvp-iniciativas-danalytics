/**
 * HU-25 §D — la web lee los bloqueos del servidor (`GET estudiante/programas/:id/pendientes`).
 * Lógica pura en features/estudiante/pendientes.ts.
 */
import { describe, it, expect } from 'vitest';

import {
  bloqueoDe,
  faltanteEfectivo,
  faltanteTo,
  gateFormulariosActivo,
  ordenarPendientes,
  quizzesPendientesReto,
  tieneBloqueos,
} from '../../apps/web/src/features/estudiante/pendientes';
import type { Bloqueo, Pendiente } from '../../apps/web/src/features/estudiante/pendientes';

const BLOQUEOS: Bloqueo[] = [
  { recurso: 'formularios', faltan: [{ plantillaId: 'ini', tipoFormulario: 'diagnostico_inicial', sesionId: null }] },
  { recurso: 'bitacora', faltan: [{ plantillaId: 'q1', tipoFormulario: 'quiz', sesionId: null }] },
  { recurso: 'sesion', sesionId: 's2', faltan: [{ plantillaId: 'jor', tipoFormulario: 'feedback', sesionId: 's1' }] },
];

describe('gateFormulariosActivo', () => {
  it('activo solo si el servidor devuelve el bloqueo `formularios`', () => {
    expect(gateFormulariosActivo(BLOQUEOS)).toBe(true);
    expect(gateFormulariosActivo(BLOQUEOS.slice(1))).toBe(false);
    expect(gateFormulariosActivo([])).toBe(false);
    expect(gateFormulariosActivo(undefined)).toBe(false);
  });
});

describe('tieneBloqueos (inicio del estudiante, GET estudiante/resumen → programas[].bloqueos)', () => {
  it('true si algún recurso del programa tiene formularios que faltan', () => {
    expect(tieneBloqueos(BLOQUEOS)).toBe(true);
    expect(tieneBloqueos([{ recurso: 'formularios', faltan: [] }])).toBe(false);
    expect(tieneBloqueos([])).toBe(false);
    expect(tieneBloqueos(undefined)).toBe(false);
  });
});

describe('bloqueoDe', () => {
  it('devuelve el bloqueo del recurso (y de la sesión si se indica) o null', () => {
    expect(bloqueoDe(BLOQUEOS, 'bitacora')?.faltan[0].plantillaId).toBe('q1');
    expect(bloqueoDe(BLOQUEOS, 'sesion', 's2')?.faltan[0].sesionId).toBe('s1');
    expect(bloqueoDe(BLOQUEOS, 'sesion', 's9')).toBeNull();
    expect(bloqueoDe(undefined, 'formularios')).toBeNull();
  });
});

describe('quizzesPendientesReto', () => {
  it('separa los quizzes que faltan por recurso: uno aprobado no bloquea el otro', () => {
    expect(quizzesPendientesReto(BLOQUEOS)).toEqual({
      bitacora: [{ plantillaId: 'q1', tipoFormulario: 'quiz', sesionId: null }],
      plantilla_proyecto: [],
    });
    expect(quizzesPendientesReto(undefined)).toEqual({ bitacora: [], plantilla_proyecto: [] });
  });
});

describe('faltanteTo', () => {
  it('enlaza al formulario que falta, con ?sesionId= en la jornada y vuelta a la vista', () => {
    expect(faltanteTo({ plantillaId: 'jor', sesionId: 's1' }, '/estudiante/programas/p1/sesiones')).toBe(
      '/estudiante/formularios/jor?sesionId=s1&from=%2Festudiante%2Fprogramas%2Fp1%2Fsesiones',
    );
    expect(faltanteTo({ plantillaId: 'q1', sesionId: null }, '/x')).toBe('/estudiante/formularios/q1?from=%2Fx');
  });
});

describe('ordenarPendientes — lo bloqueante primero', () => {
  const mk = (tipo: Pendiente['tipo'], nombre: string, bloqueante: boolean): Pendiente => ({
    tipo,
    plantillaId: nombre,
    programaId: 'p1',
    programaNombre: 'P',
    nombre,
    sesiones: [],
    bloqueante,
  });

  it('un quiz bloqueante va antes que un entregable no bloqueante', () => {
    const r = ordenarPendientes([mk('entregable', 'e', false), mk('formulario', 'q', true), mk('encuesta_inicio', 'i', true)]);
    expect(r.map((p) => p.nombre)).toEqual(['i', 'q', 'e']);
  });
});

describe('faltanteEfectivo', () => {
  const jornada = { plantillaId: 'jor', tipoFormulario: 'feedback', sesionId: 's2' };
  const descubrimiento = { plantillaId: 'desc', tipoFormulario: 'descubrimiento', sesionId: null };

  it('jornada bloqueada → devuelve lo que la desbloquea (el descubrimiento)', () => {
    const bloqueos: Bloqueo[] = [{ recurso: 'jornada', faltan: [descubrimiento] }];
    expect(faltanteEfectivo(jornada, bloqueos)).toEqual(descubrimiento);
  });

  it('jornada no bloqueada → devuelve el mismo faltante', () => {
    expect(faltanteEfectivo(jornada, [])).toBe(jornada);
    expect(faltanteEfectivo(jornada, [{ recurso: 'jornada', faltan: [] }])).toBe(jornada);
    expect(faltanteEfectivo(jornada, undefined)).toBe(jornada);
  });

  it('faltante que no es jornada → devuelve el mismo', () => {
    const bloqueos: Bloqueo[] = [{ recurso: 'jornada', faltan: [descubrimiento] }];
    expect(faltanteEfectivo(descubrimiento, bloqueos)).toBe(descubrimiento);
  });
});
