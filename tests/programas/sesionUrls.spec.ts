/**
 * HU-10 — `createSesion` / `updateSesion` validan urlPresentacion, urlGrabacion y urlRecursos
 * (solo http/https) y persisten urlRecursos.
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
  };
  return { controller: new AdminProgramasController(prismaMock as any, {} as any, {} as any, {} as any), prismaMock };
}

const base = { numeroSesion: 1, titulo: 'S', fechaProgramada: '2026-08-10T15:00:00Z' };
const CAMPOS = ['urlPresentacion', 'urlGrabacion', 'urlRecursos'] as const;

describe('createSesion — validación de enlaces', () => {
  it.each(CAMPOS)('rechaza javascript: en %s', async (campo) => {
    const { controller, prismaMock } = build();
    await expect(controller.createSesion('p1', { ...base, [campo]: 'javascript:alert(1)' } as any)).rejects.toMatchObject({
      code: 'URL_INVALIDA',
      details: { campo },
    });
    expect(prismaMock.sesion.create).not.toHaveBeenCalled();
  });

  it('guarda los enlaces recortados y urlRecursos; vacío → null', async () => {
    const { controller } = build();
    const r: any = await controller.createSesion('p1', {
      ...base,
      urlPresentacion: ' https://slides.com/x ',
      urlRecursos: 'https://acme.sharepoint.com/sites/x',
      urlGrabacion: '',
    } as any);
    expect(r.urlPresentacion).toBe('https://slides.com/x');
    expect(r.urlRecursos).toBe('https://acme.sharepoint.com/sites/x');
    expect(r.urlGrabacion).toBeNull();
  });

  it('sin enlaces → todos null', async () => {
    const { controller } = build();
    const r: any = await controller.createSesion('p1', base as any);
    expect([r.urlPresentacion, r.urlGrabacion, r.urlRecursos]).toEqual([null, null, null]);
  });
});

describe('updateSesion — validación de enlaces', () => {
  it.each(CAMPOS)('rechaza ftp: en %s', async (campo) => {
    const { controller, prismaMock } = build();
    await expect(controller.updateSesion('s1', { [campo]: 'ftp://x.com/a' } as any)).rejects.toMatchObject({
      code: 'URL_INVALIDA',
      details: { campo },
    });
    expect(prismaMock.sesion.update).not.toHaveBeenCalled();
  });

  it('actualiza urlRecursos, la limpia con null y no toca lo que no viene', async () => {
    const { controller, prismaMock } = build();
    await controller.updateSesion('s1', { urlRecursos: 'https://drive.google.com/drive/folders/a' } as any);
    expect(prismaMock.sesion.update.mock.calls[0][0].data).toEqual({ urlRecursos: 'https://drive.google.com/drive/folders/a' });
    await controller.updateSesion('s1', { urlRecursos: null } as any);
    expect(prismaMock.sesion.update.mock.calls[1][0].data).toEqual({ urlRecursos: null });
  });
});
