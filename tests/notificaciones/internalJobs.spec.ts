/**
 * `InternalJobsController.notificarMaterialDisponible` (RF-40/§8 batch).
 */

import 'reflect-metadata';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import { InternalJobsController } from '../../apps/api/src/modules/notificaciones/interfaces/internal-jobs.controller';

const ORIGINAL_SECRET = process.env.CRON_SECRET;

beforeEach(() => {
  process.env.CRON_SECRET = 'test-secret';
});

afterEach(() => {
  process.env.CRON_SECRET = ORIGINAL_SECRET;
});

function buildController(overrides: Record<string, unknown> = {}) {
  const prismaMock = {
    sesion: { findMany: vi.fn().mockResolvedValue([]) },
    notificacionEmail: { findMany: vi.fn().mockResolvedValue([]) },
    ...overrides,
  };
  const emailStub = { sendMaterialDisponible: vi.fn().mockResolvedValue(undefined) };
  return { controller: new InternalJobsController(prismaMock as any, emailStub as any), prismaMock, emailStub };
}

describe('InternalJobsController.notificarMaterialDisponible', () => {
  it('FORBIDDEN sin el secreto correcto', async () => {
    const { controller } = buildController();
    await expect(controller.notificarMaterialDisponible('Bearer wrong')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('FORBIDDEN si CRON_SECRET no está configurado', async () => {
    delete process.env.CRON_SECRET;
    const { controller } = buildController();
    await expect(controller.notificarMaterialDisponible('Bearer test-secret')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('notifica a los participantes activos de sesiones en la ventana', async () => {
    const { controller, emailStub } = buildController({
      sesion: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 's1',
            numeroSesion: 2,
            programaId: 'p1',
            materialDesbloqueoEn: new Date(Date.now() - 60 * 60 * 1000),
            programa: {
              nombre: 'Programa X',
              activo: true,
              participantes: [{ usuarioId: 'u1', usuario: { nombre: 'Ana', email: 'ana@x.com', idioma: null } }],
            },
          },
        ]),
      },
    });
    const result = await controller.notificarMaterialDisponible('Bearer test-secret');
    expect(result).toEqual({ sesionesEnVentana: 1, notificados: 1 });
    expect(emailStub.sendMaterialDisponible).toHaveBeenCalledWith(
      'ana@x.com',
      'es',
      expect.objectContaining({ nombreUsuario: 'Ana', numeroSesion: 2 }),
      { programaId: 'p1', usuarioId: 'u1', sesionId: 's1' },
    );
  });

  it('no duplica el envío si ya existe una NotificacionEmail para ese usuario y esa sesión', async () => {
    const { controller, emailStub } = buildController({
      sesion: { findMany: vi.fn().mockResolvedValue([sesion('s1', 2, [participante('u1', 'Ana')])]) },
      notificacionEmail: { findMany: vi.fn().mockResolvedValue([{ usuarioId: 'u1', sesionId: 's1' }]) },
    });
    const r = await controller.notificarMaterialDisponible('Bearer test-secret');
    expect(emailStub.sendMaterialDisponible).not.toHaveBeenCalled();
    expect(r.notificados).toBe(0);
  });

  it('dos sesiones del mismo programa en la ventana → dos correos por estudiante', async () => {
    const { controller, emailStub } = buildController({
      sesion: {
        findMany: vi.fn().mockResolvedValue([
          sesion('s1', 1, [participante('u1', 'Ana')]),
          sesion('s2', 2, [participante('u1', 'Ana')]),
        ]),
      },
    });
    const r = await controller.notificarMaterialDisponible('Bearer test-secret');
    expect(emailStub.sendMaterialDisponible).toHaveBeenCalledTimes(2);
    expect(r.notificados).toBe(2);
  });

  it('segunda ejecución → cero nuevos (dedupe por sesión)', async () => {
    const enviadas: { usuarioId: string; sesionId: string }[] = [];
    const { controller, emailStub } = buildController({
      sesion: {
        findMany: vi.fn().mockResolvedValue([
          sesion('s1', 1, [participante('u1', 'Ana')]),
          sesion('s2', 2, [participante('u1', 'Ana')]),
        ]),
      },
      notificacionEmail: { findMany: vi.fn().mockImplementation(async () => [...enviadas]) },
    });
    emailStub.sendMaterialDisponible.mockImplementation(async (_to: string, _l: string, _v: any, refs: any) => {
      enviadas.push({ usuarioId: refs.usuarioId, sesionId: refs.sesionId });
    });
    expect((await controller.notificarMaterialDisponible('Bearer test-secret')).notificados).toBe(2);
    expect((await controller.notificarMaterialDisponible('Bearer test-secret')).notificados).toBe(0);
    expect(emailStub.sendMaterialDisponible).toHaveBeenCalledTimes(2);
  });

  it('el dedupe es UNA consulta (sin N+1) filtrada por tipo y sesiones', async () => {
    const { controller, prismaMock } = buildController({
      sesion: {
        findMany: vi.fn().mockResolvedValue([
          sesion('s1', 1, [participante('u1', 'Ana'), participante('u2', 'Luis')]),
          sesion('s2', 2, [participante('u1', 'Ana'), participante('u2', 'Luis')]),
        ]),
      },
    });
    await controller.notificarMaterialDisponible('Bearer test-secret');
    const nf = (prismaMock as any).notificacionEmail.findMany;
    expect(nf).toHaveBeenCalledTimes(1);
    expect(nf.mock.calls[0][0].where).toMatchObject({
      tipo: 'material_disponible',
      sesionId: { in: ['s1', 's2'] },
    });
  });

  it("usa el idioma del usuario: 'pt' → 'pt'; null → 'es'", async () => {
    const { controller, emailStub } = buildController({
      sesion: {
        findMany: vi.fn().mockResolvedValue([
          sesion('s1', 1, [participante('u1', 'Ana', 'pt'), participante('u2', 'Luis', null)]),
        ]),
      },
    });
    await controller.notificarMaterialDisponible('Bearer test-secret');
    const langs = emailStub.sendMaterialDisponible.mock.calls.map((c: any[]) => [c[0], c[1]]);
    expect(langs).toEqual([
      ['ana@x.com', 'pt'],
      ['luis@x.com', 'es'],
    ]);
  });

  it('consulta las sesiones con la ventana de 26 h', async () => {
    const { controller, prismaMock } = buildController();
    await controller.notificarMaterialDisponible('Bearer test-secret');
    const { gte, lte } = (prismaMock as any).sesion.findMany.mock.calls[0][0].where.materialDesbloqueoEn;
    expect(lte.getTime() - gte.getTime()).toBe(26 * 60 * 60 * 1000);
  });
});

function participante(usuarioId: string, nombre: string, idioma: string | null = null) {
  return { usuarioId, usuario: { nombre, email: `${nombre.toLowerCase()}@x.com`, idioma } };
}

function sesion(id: string, numeroSesion: number, participantes: unknown[]) {
  return {
    id,
    numeroSesion,
    programaId: 'p1',
    materialDesbloqueoEn: new Date(Date.now() - 3 * 60 * 60 * 1000),
    programa: { nombre: 'Programa X', activo: true, participantes },
  };
}

describe('InternalJobsController.ejecutarRecordatorios (HU-06)', () => {
  function build() {
    const resumen = { recordatorio_formularios: { candidatos: 2, enviados: 1, omitidosPorDedupe: 1, fallidos: 0 } };
    const recordatorios = { ejecutar: vi.fn().mockResolvedValue(resumen) };
    const controller = new InternalJobsController({} as any, {} as any, recordatorios as any);
    return { controller, recordatorios, resumen };
  }

  it('FORBIDDEN sin cabecera, con secreto incorrecto o sin CRON_SECRET configurado, y no ejecuta nada', async () => {
    const { controller, recordatorios } = build();
    await expect(controller.ejecutarRecordatorios(undefined)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(controller.ejecutarRecordatorios('Bearer wrong')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    delete process.env.CRON_SECRET;
    await expect(controller.ejecutarRecordatorios('Bearer test-secret')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(controller.ejecutarRecordatorios('Bearer undefined')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(recordatorios.ejecutar).not.toHaveBeenCalled();
  });

  it('con el secreto correcto ejecuta el servicio con la hora actual y devuelve su resumen', async () => {
    const { controller, recordatorios, resumen } = build();
    const r = await controller.ejecutarRecordatorios('Bearer test-secret');
    expect(r).toBe(resumen);
    expect(recordatorios.ejecutar).toHaveBeenCalledTimes(1);
    expect(recordatorios.ejecutar.mock.calls[0][0]).toBeInstanceOf(Date);
  });

  it('no lleva JwtAuthGuard (es un job de máquina: usa CRON_SECRET)', () => {
    const guards = Reflect.getMetadata('__guards__', InternalJobsController) ?? [];
    expect(guards).toEqual([]);
  });
});

describe('vercel.json (HU-06)', () => {
  it('programa el cron de recordatorios a las 13:00 UTC (08:00 en Bogotá) y conserva el de material', async () => {
    const { readFileSync } = await import('node:fs');
    const cfg = JSON.parse(readFileSync('vercel.json', 'utf8'));
    expect(cfg.crons).toEqual(
      expect.arrayContaining([
        { path: '/api/internal/jobs/recordatorios', schedule: '0 13 * * *' },
        { path: '/api/internal/jobs/material-disponible', schedule: '0 8 * * *' },
      ]),
    );
  });
});
