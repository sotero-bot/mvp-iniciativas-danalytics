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
    notificacionEmail: { findFirst: vi.fn().mockResolvedValue(null) },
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
            programa: {
              nombre: 'Programa X',
              activo: true,
              participantes: [{ usuarioId: 'u1', usuario: { nombre: 'Ana', email: 'ana@x.com' } }],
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
      { programaId: 'p1', usuarioId: 'u1' },
    );
  });

  it('no duplica el envío si ya existe una NotificacionEmail reciente para ese usuario', async () => {
    const { controller, emailStub } = buildController({
      sesion: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 's1',
            numeroSesion: 2,
            programaId: 'p1',
            programa: {
              nombre: 'Programa X',
              activo: true,
              participantes: [{ usuarioId: 'u1', usuario: { nombre: 'Ana', email: 'ana@x.com' } }],
            },
          },
        ]),
      },
      notificacionEmail: { findFirst: vi.fn().mockResolvedValue({ id: 'existing' }) },
    });
    await controller.notificarMaterialDisponible('Bearer test-secret');
    expect(emailStub.sendMaterialDisponible).not.toHaveBeenCalled();
  });
});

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
