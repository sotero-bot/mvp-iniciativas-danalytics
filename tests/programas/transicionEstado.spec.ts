/**
 * RF-02: máquina de estados de `Programa` en `AdminProgramasController.updatePrograma`.
 * RF-46 (Fase 2): la transición borrador→activo dispara el snapshot de formularios.
 */

import { describe, it, expect, vi } from 'vitest';

import { AdminProgramasController } from '../../apps/api/src/modules/programas/interfaces/admin-programas.controller';

function buildController(estadoActual: string) {
  const prismaMock = {
    programa: {
      findUnique: vi.fn().mockResolvedValue({ id: 'p1', estado: estadoActual }),
      update: vi.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: 'p1', ...data })),
    },
    plantillaFormulario: { count: vi.fn().mockResolvedValue(0) },
    grupo: {
      findMany: vi.fn().mockResolvedValue([]),
    },
  };
  const snapshotsMock = {
    snapshotPrograma: vi.fn().mockResolvedValue(0),
    snapshotDesdeSeleccion: vi.fn().mockResolvedValue(0),
    asegurarPlantillasObligatorias: vi.fn().mockResolvedValue([]),
  };
  const controller = new AdminProgramasController(
    prismaMock as any,
    {} as any,
    {} as any,
    snapshotsMock as any,
  );
  return { controller, snapshotsMock };
}

describe('AdminProgramasController.updatePrograma — transición de estado (RF-02)', () => {
  it('borrador → activo es válida y dispara el snapshot de formularios (RF-46)', async () => {
    const { controller, snapshotsMock } = buildController('borrador');
    const result = await controller.updatePrograma('p1', { estado: 'activo' as any });
    expect((result as any).estado).toBe('activo');
    expect(snapshotsMock.snapshotPrograma).toHaveBeenCalledWith('p1');
    // Las plantillas obligatorias (HU-25 §A) se aseguran en todo programa activo.
    expect(snapshotsMock.asegurarPlantillasObligatorias).toHaveBeenCalledWith('p1');
  });

  it('activo → finalizado es válida y NO dispara snapshot', async () => {
    const { controller, snapshotsMock } = buildController('activo');
    const result = await controller.updatePrograma('p1', { estado: 'finalizado' as any });
    expect((result as any).estado).toBe('finalizado');
    expect(snapshotsMock.snapshotPrograma).not.toHaveBeenCalled();
  });

  it('cualquier estado → cancelado es válido', async () => {
    const { controller } = buildController('activo');
    const result = await controller.updatePrograma('p1', { estado: 'cancelado' as any });
    expect((result as any).estado).toBe('cancelado');
  });

  it('borrador → finalizado es inválida (PROGRAMA_TRANSICION_INVALIDA)', async () => {
    const { controller } = buildController('borrador');
    await expect(
      controller.updatePrograma('p1', { estado: 'finalizado' as any }),
    ).rejects.toMatchObject({ code: 'PROGRAMA_TRANSICION_INVALIDA' });
  });

  it('finalizado → activo es inválida', async () => {
    const { controller } = buildController('finalizado');
    await expect(
      controller.updatePrograma('p1', { estado: 'activo' as any }),
    ).rejects.toMatchObject({ code: 'PROGRAMA_TRANSICION_INVALIDA' });
  });

  it('activo → borrador es inválida', async () => {
    const { controller } = buildController('activo');
    await expect(
      controller.updatePrograma('p1', { estado: 'borrador' as any }),
    ).rejects.toMatchObject({ code: 'PROGRAMA_TRANSICION_INVALIDA' });
  });

  it('reenviar el mismo estado no lanza (no-op) y no dispara snapshot', async () => {
    const { controller, snapshotsMock } = buildController('activo');
    const result = await controller.updatePrograma('p1', { estado: 'activo' as any });
    expect((result as any).estado).toBe('activo');
    expect(snapshotsMock.snapshotPrograma).not.toHaveBeenCalled();
  });

  it('no valida transición si el body no toca estado', async () => {
    const { controller } = buildController('finalizado');
    const result = await controller.updatePrograma('p1', { nombre: 'Nuevo nombre' } as any);
    expect((result as any).nombre).toBe('Nuevo nombre');
  });

  it('crear un programa DIRECTAMENTE en activo también dispara el snapshot (RF-46)', async () => {
    const { controller, snapshotsMock } = buildController('borrador');
    (controller as any).prisma.usuario = {
      findUnique: vi.fn().mockResolvedValue({ id: 'f1', role: { slug: 'facilitador' } }),
    };
    (controller as any).prisma.programa.create = vi
      .fn()
      .mockImplementation(({ data }: any) => Promise.resolve({ id: data.id, estado: data.estado }));

    await controller.createPrograma({
      nombre: 'P',
      empresaId: 'e1',
      facilitadorIds: ['f1'],
      estado: 'activo' as any,
      modelosIa: ['gemini'],
    });
    expect(snapshotsMock.snapshotPrograma).toHaveBeenCalledTimes(1);

    snapshotsMock.snapshotPrograma.mockClear();
    await controller.createPrograma({ nombre: 'P2', empresaId: 'e1', facilitadorIds: ['f1'], modelosIa: ['gemini'] });
    expect(snapshotsMock.snapshotPrograma).not.toHaveBeenCalled();
  });

  it('modelosIa: crear sin modelos → PROGRAMA_SIN_MODELOS_IA; valor fuera de catálogo → VALIDATION_ERROR', async () => {
    const { controller } = buildController('borrador');
    const create = vi.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: data.id, ...data }));
    (controller as any).prisma.programa.create = create;

    await expect(
      controller.createPrograma({ nombre: 'P', empresaId: 'e1', modelosIa: [] }),
    ).rejects.toMatchObject({ code: 'PROGRAMA_SIN_MODELOS_IA', statusCode: 400 });
    await expect(
      controller.createPrograma({ nombre: 'P', empresaId: 'e1' } as any),
    ).rejects.toMatchObject({ code: 'PROGRAMA_SIN_MODELOS_IA' });
    await expect(
      controller.createPrograma({ nombre: 'P', empresaId: 'e1', modelosIa: ['gemini', 'inventado'] }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(create).not.toHaveBeenCalled();

    await controller.createPrograma({ nombre: 'P', empresaId: 'e1', modelosIa: ['chatgpt', 'gemini', 'chatgpt'] });
    expect(create.mock.calls[0][0].data.modelosIa).toEqual(['chatgpt', 'gemini']);
  });

  it('modelosIa: editar con lista vacía → PROGRAMA_SIN_MODELOS_IA; sin el campo no la toca', async () => {
    const { controller } = buildController('borrador');
    await expect(
      controller.updatePrograma('p1', { modelosIa: [] }),
    ).rejects.toMatchObject({ code: 'PROGRAMA_SIN_MODELOS_IA' });

    const update = vi.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: 'p1', ...data }));
    (controller as any).prisma.programa.update = update;
    await controller.updatePrograma('p1', { nombre: 'X' });
    expect(update.mock.calls[0][0].data).not.toHaveProperty('modelosIa');
    await controller.updatePrograma('p1', { modelosIa: ['copilot'] });
    expect(update.mock.calls[1][0].data.modelosIa).toEqual(['copilot']);
  });

  it('HU-21/22: se activa aunque haya grupos de menos de 2 miembros (ya no hay mínimo)', async () => {
    const { controller, snapshotsMock } = buildController('borrador');
    const findMany = vi.fn().mockResolvedValue([{ _count: { miembros: 1 } }, { _count: { miembros: 0 } }]);
    (controller as any).prisma.grupo.findMany = findMany;
    await expect(controller.updatePrograma('p1', { estado: 'activo' as any })).resolves.toBeDefined();
    expect(snapshotsMock.snapshotPrograma).toHaveBeenCalledTimes(1);
    expect(findMany).not.toHaveBeenCalled();
  });
});
