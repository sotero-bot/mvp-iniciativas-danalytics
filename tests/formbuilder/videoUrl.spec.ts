/**
 * HU-09 — video guía de la plantilla (`PlantillaFormulario.videoUrl`).
 * - El PATCH lo acepta AUNQUE la plantilla tenga respuestas (excepción a RF-23).
 * - Rechaza lo que no es http(s) con URL_INVALIDA; vacío → null.
 * - La copia por programa (snapshot) y el duplicado lo conservan.
 * - El estudiante lo recibe en GET formularios/:plantillaId.
 */
import { describe, it, expect, vi } from 'vitest';

import { AdminFormulariosController } from '../../apps/api/src/modules/formularios/interfaces/admin-formularios.controller';
import { EstudianteFormulariosController } from '../../apps/api/src/modules/formularios/interfaces/estudiante-formularios.controller';
import { SnapshotFormulariosService } from '../../apps/api/src/modules/formularios/application/snapshot-formularios.service';

const ACTOR = { sub: 'admin1', role: 'danalytics_admin', empresaId: null } as any;
const YT = 'https://youtu.be/dQw4w9WgXcQ';

function buildAdmin(respuestas = 0, original: Record<string, unknown> = {}) {
  const prisma: any = {
    plantillaFormulario: {
      findUnique: vi.fn().mockResolvedValue({
        id: 'pl1',
        programaId: null,
        tipoFormulario: 'feedback',
        nombre: 'N',
        descripcion: null,
        version: 1,
        activa: true,
        videoUrl: null,
        campos: [],
        _count: { respuestas },
        ...original,
      }),
      create: vi.fn().mockImplementation(({ data }: any) => Promise.resolve(data)),
      update: vi.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: 'pl1', ...data })),
    },
    campoFormulario: { create: vi.fn() },
    $transaction: vi.fn().mockImplementation(async (fn: any) => fn(prisma)),
  };
  return { controller: new AdminFormulariosController(prisma, {} as any), prisma };
}

describe('PATCH plantillas-formulario/:id — videoUrl (HU-09)', () => {
  it('guarda videoUrl recortado en una plantilla sin respuestas', async () => {
    const { controller, prisma } = buildAdmin(0);
    await controller.updatePlantilla('pl1', { videoUrl: `  ${YT}  ` });
    expect(prisma.plantillaFormulario.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ videoUrl: YT }) }),
    );
  });

  it('es editable AUNQUE haya respuestas (excepción a RF-23)', async () => {
    const { controller, prisma } = buildAdmin(7);
    await controller.updatePlantilla('pl1', { videoUrl: YT });
    expect(prisma.plantillaFormulario.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ videoUrl: YT }) }),
    );
  });

  it('con respuestas, cambiar el nombre sigue dando PLANTILLA_INMUTABLE', async () => {
    const { controller, prisma } = buildAdmin(7);
    await expect(controller.updatePlantilla('pl1', { nombre: 'Otro' })).rejects.toMatchObject({
      code: 'PLANTILLA_INMUTABLE',
    });
    expect(prisma.plantillaFormulario.update).not.toHaveBeenCalled();
  });

  it('con respuestas, nombre + videoUrl juntos → PLANTILLA_INMUTABLE (nada se guarda)', async () => {
    const { controller, prisma } = buildAdmin(7);
    await expect(controller.updatePlantilla('pl1', { nombre: 'Otro', videoUrl: YT })).rejects.toMatchObject({
      code: 'PLANTILLA_INMUTABLE',
    });
    expect(prisma.plantillaFormulario.update).not.toHaveBeenCalled();
  });

  it.each(['javascript:alert(1)', 'ftp://host/v.mp4', 'texto suelto'])('rechaza %s con URL_INVALIDA', async valor => {
    const { controller, prisma } = buildAdmin(0);
    await expect(controller.updatePlantilla('pl1', { videoUrl: valor })).rejects.toMatchObject({
      code: 'URL_INVALIDA',
      details: { campo: 'videoUrl' },
    });
    expect(prisma.plantillaFormulario.update).not.toHaveBeenCalled();
  });

  it("'' y null limpian el video (→ null)", async () => {
    for (const vacio of ['', '   ', null]) {
      const { controller, prisma } = buildAdmin(0);
      await controller.updatePlantilla('pl1', { videoUrl: vacio });
      expect(prisma.plantillaFormulario.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ videoUrl: null }) }),
      );
    }
  });

  it('sin videoUrl en el body no lo toca', async () => {
    const { controller, prisma } = buildAdmin(0);
    await controller.updatePlantilla('pl1', { activa: false });
    expect((prisma.plantillaFormulario.update as any).mock.calls[0][0].data).not.toHaveProperty('videoUrl');
  });
});

describe('POST plantillas-formulario — videoUrl (HU-09)', () => {
  it('lo valida y guarda al crear', async () => {
    const { controller, prisma } = buildAdmin();
    await controller.createPlantilla({ tipoFormulario: 'feedback' as any, nombre: 'X', videoUrl: YT }, ACTOR);
    expect(prisma.plantillaFormulario.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ videoUrl: YT }) }),
    );
  });

  it('sin videoUrl guarda null', async () => {
    const { controller, prisma } = buildAdmin();
    await controller.createPlantilla({ tipoFormulario: 'feedback' as any, nombre: 'X' }, ACTOR);
    expect(prisma.plantillaFormulario.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ videoUrl: null }) }),
    );
  });

  it('javascript: → URL_INVALIDA', async () => {
    const { controller } = buildAdmin();
    await expect(
      controller.createPlantilla({ tipoFormulario: 'feedback' as any, nombre: 'X', videoUrl: 'javascript:alert(1)' }, ACTOR),
    ).rejects.toMatchObject({ code: 'URL_INVALIDA' });
  });
});

describe('duplicar plantilla conserva videoUrl (HU-09)', () => {
  it('la nueva versión hereda el video', async () => {
    const { controller, prisma } = buildAdmin(0, { videoUrl: YT });
    await controller.duplicarPlantilla('pl1', ACTOR);
    expect(prisma.plantillaFormulario.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ videoUrl: YT }) }),
    );
  });
});

describe('copia por programa conserva videoUrl (HU-09)', () => {
  it('snapshotPrograma copia videoUrl del global', async () => {
    const global = {
      id: 'g1',
      programaId: null,
      tipoFormulario: 'feedback',
      nombre: 'G',
      descripcion: null,
      version: 1,
      activa: true,
      videoUrl: YT,
      campos: [],
    };
    const tx: any = {
      plantillaFormulario: {
        findMany: vi.fn().mockResolvedValueOnce([global]).mockResolvedValueOnce([]),
        create: vi.fn().mockImplementation(({ data }: any) => Promise.resolve(data)),
      },
      campoFormulario: { create: vi.fn() },
    };
    const prisma: any = { $transaction: vi.fn().mockImplementation(async (fn: any) => fn(tx)) };
    await new SnapshotFormulariosService(prisma).snapshotPrograma('prog1', 'admin1');
    expect(tx.plantillaFormulario.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ videoUrl: YT, programaId: 'prog1' }) }),
    );
  });
});

describe('GET formularios/:plantillaId entrega videoUrl al estudiante (HU-09)', () => {
  function buildEstudiante(videoUrl: string | null) {
    const prisma: any = {
      sesion: { findMany: vi.fn().mockResolvedValue([]) },
      plantillaFormulario: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'pl1',
          programaId: 'prog1',
          // Quiz (HU-25): el formulario con video; no es recurrente, así que no exige sesionId.
          tipoFormulario: 'quiz',
          nombre: 'F',
          descripcion: null,
          activa: true,
          videoUrl,
        }),
      },
      campoFormulario: { findMany: vi.fn().mockResolvedValue([]) },
      respuestaFormulario: { findFirst: vi.fn().mockResolvedValue(null) },
      programa: { findUnique: vi.fn().mockResolvedValue(null) },
    };
    const scope: any = { assertProgramaAccessible: vi.fn().mockResolvedValue(undefined), assertRequisitosCumplidos: vi.fn().mockResolvedValue(undefined), cargarFlujo: vi.fn().mockResolvedValue(null), programaScope: vi.fn() };
    const translations: any = { applyOverlay: vi.fn().mockResolvedValue({}) };
    return new EstudianteFormulariosController(prisma, scope, translations);
  }

  it('lo incluye en la respuesta', async () => {
    const res = await buildEstudiante(YT).getFormulario('pl1', { sub: 'est1', role: 'estudiante' } as any);
    expect(res.videoUrl).toBe(YT);
  });

  it('sin video → null', async () => {
    const res = await buildEstudiante(null).getFormulario('pl1', { sub: 'est1', role: 'estudiante' } as any);
    expect(res.videoUrl).toBeNull();
  });
});

describe('estadoSnapshot expone videoUrl de la copia (HU-09)', () => {
  it('cada copia del programa trae su videoUrl para poder editarlo', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        id: 's1',
        tipoFormulario: 'feedback',
        nombre: 'F',
        version: 1,
        videoUrl: YT,
        createdAt: new Date('2026-07-01T00:00:00Z'),
        snapshotDeId: 'g1',
        snapshotDe: { id: 'g1', updatedAt: new Date('2026-06-01T00:00:00Z'), activa: true },
        _count: { respuestas: 0 },
      },
    ]);
    const service = new SnapshotFormulariosService({ plantillaFormulario: { findMany } } as any);
    const estado = await service.estadoSnapshot('prog1');
    expect(estado[0]).toMatchObject({ id: 's1', videoUrl: YT });
    // El select debe pedir el campo (si no, Prisma no lo devolvería).
    expect(findMany.mock.calls[0][0].select).toMatchObject({ videoUrl: true });
  });
});
