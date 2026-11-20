/**
 * HU-25 — `Sesion.tipo` (entendimiento | entrenamiento | mentoria): createSesion lo persiste
 * (por defecto entrenamiento) y createSesion/updateSesion rechazan valores fuera del catálogo.
 */

import { describe, it, expect, vi } from 'vitest';

import { AdminProgramasController } from '../../apps/api/src/modules/programas/interfaces/admin-programas.controller';

const PROGRAMA = {
  id: 'p1',
  timezone: 'America/Bogota',
  fechaInicio: new Date('2026-08-01'),
  fechaFin: new Date('2026-08-31'),
  totalSesionesEsperadas: null,
};

function build() {
  const prismaMock = {
    programa: { findUnique: vi.fn().mockResolvedValue(PROGRAMA) },
    sesion: {
      create: vi.fn().mockImplementation(({ data }: any) => Promise.resolve(data)),
      update: vi.fn().mockImplementation(({ data }: any) => Promise.resolve(data)),
      findUnique: vi.fn().mockResolvedValue({ id: 's1', programaId: 'p1' }),
      findMany: vi.fn().mockResolvedValue([]),
    },
    // HU-25 decisión 4b: jornadas (feedback) ligadas a la sesión.
    sesionFormulario: { count: vi.fn().mockResolvedValue(0) },
  };
  return { controller: new AdminProgramasController(prismaMock as any, {} as any, {} as any, {} as any), prismaMock };
}

const base = { numeroSesion: 1, titulo: 'S', fechaProgramada: '2026-08-10T15:00:00Z' };

describe('createSesion — tipo de sesión', () => {
  it('sin tipo → entrenamiento', async () => {
    const { controller } = build();
    const r: any = await controller.createSesion('p1', base as any);
    expect(r.tipo).toBe('entrenamiento');
  });

  it.each(['entendimiento', 'entrenamiento', 'mentoria'])('persiste %s', async (tipo) => {
    const { controller } = build();
    const r: any = await controller.createSesion('p1', { ...base, tipo } as any);
    expect(r.tipo).toBe(tipo);
  });

  it.each(['taller', '', null, 3])('rechaza %j sin tocar la BD', async (tipo) => {
    const { controller, prismaMock } = build();
    await expect(controller.createSesion('p1', { ...base, tipo } as any)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { campo: 'tipo' },
    });
    expect(prismaMock.sesion.create).not.toHaveBeenCalled();
  });
});

describe('updateSesion — tipo de sesión', () => {
  it('cambia el tipo', async () => {
    const { controller, prismaMock } = build();
    await controller.updateSesion('s1', { tipo: 'mentoria' } as any);
    expect(prismaMock.sesion.update.mock.calls[0][0].data).toEqual({ tipo: 'mentoria' });
  });

  it('no toca el tipo si no viene', async () => {
    const { controller, prismaMock } = build();
    await controller.updateSesion('s1', { titulo: 'Nuevo' } as any);
    expect(prismaMock.sesion.update.mock.calls[0][0].data).not.toHaveProperty('tipo');
  });

  it('rechaza un tipo inválido sin tocar la BD', async () => {
    const { controller, prismaMock } = build();
    await expect(controller.updateSesion('s1', { tipo: 'clase' } as any)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { campo: 'tipo' },
    });
    expect(prismaMock.sesion.update).not.toHaveBeenCalled();
  });
});

describe('updateSesion — la jornada solo en sesiones de entrenamiento (HU-25 decisión 4b)', () => {
  it.each(['entendimiento', 'mentoria'])('con una jornada ligada, cambiar a %s → JORNADA_SOLO_ENTRENAMIENTO sin tocar la BD', async (tipo) => {
    const { controller, prismaMock } = build();
    prismaMock.sesionFormulario.count.mockResolvedValue(1);
    await expect(controller.updateSesion('s1', { tipo } as any)).rejects.toMatchObject({
      code: 'JORNADA_SOLO_ENTRENAMIENTO',
      details: { campo: 'tipo' },
    });
    expect(prismaMock.sesionFormulario.count).toHaveBeenCalledWith({
      where: { sesionId: 's1', plantilla: { tipoFormulario: 'feedback' } },
    });
    expect(prismaMock.sesion.update).not.toHaveBeenCalled();
  });

  it('sin jornada ligada, cambiar a mentoría se permite', async () => {
    const { controller, prismaMock } = build();
    await controller.updateSesion('s1', { tipo: 'mentoria' } as any);
    expect(prismaMock.sesion.update).toHaveBeenCalled();
  });

  it('cambiar a entrenamiento no consulta las jornadas', async () => {
    const { controller, prismaMock } = build();
    await controller.updateSesion('s1', { tipo: 'entrenamiento' } as any);
    expect(prismaMock.sesionFormulario.count).not.toHaveBeenCalled();
  });
});
