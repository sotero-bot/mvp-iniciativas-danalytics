/**
 * HU-19 — Recursos del programa (herramientas externas y personal de apoyo).
 *  - Alta/edición anidadas en `POST/PATCH admin/programas` (mismo patrón que los facilitadores).
 *  - `GET programas/:id/recursos`: SOLO facilitador del programa.
 *  - El estudiante y el portal del cliente NO reciben recursos (decisión del usuario).
 */

import 'reflect-metadata';
import { describe, it, expect, vi } from 'vitest';
import { Reflector } from '@nestjs/core';

import { AdminProgramasController } from '../../apps/api/src/modules/programas/interfaces/admin-programas.controller';
import { ActorSesionesController } from '../../apps/api/src/modules/sesiones/interfaces/actor-sesiones.controller';
import { PortalProgramasController } from '../../apps/api/src/modules/portal/interfaces/portal-programas.controller';
import { ROLES_KEY, RolesGuard } from '../../apps/api/src/modules/auth/guards';
import { AppError } from '../../apps/api/src/shared/errors/AppError';

const FACILITADOR = { sub: 'f1', userId: 'f1', role: 'facilitador' as const, empresaId: null };
const ESTUDIANTE = { sub: 'e1', userId: 'e1', role: 'estudiante' as const, empresaId: null };

const PROGRAMA_DEVUELTO = { id: 'p1', nombre: 'P', estado: 'borrador', facilitadores: [], recursos: [] };

function buildAdmin() {
  const prisma: any = {
    programa: {
      findUnique: vi.fn().mockResolvedValue({ id: 'p1', estado: 'borrador', totalSesionesEsperadas: null, presentacionDesdeSesion: null }),
      create: vi.fn().mockResolvedValue(PROGRAMA_DEVUELTO),
      update: vi.fn().mockResolvedValue(PROGRAMA_DEVUELTO),
    },
    sesion: { count: vi.fn().mockResolvedValue(0) },
    plantillaFormulario: { count: vi.fn().mockResolvedValue(0) },
  };
  const controller = new AdminProgramasController(prisma, {} as any, {} as any, {} as any);
  return { controller, prisma };
}

const DOS_RECURSOS = [
  { tipo: 'persona' as const, nombre: 'María Souza', rol: 'Traductora es-pt', email: 'maria@x.co', telefono: '+57 300 123' },
  { tipo: 'herramienta' as const, nombre: 'Copilot Studio', url: 'https://copilotstudio.microsoft.com' },
];

describe('HU-19 · POST admin/programas con recursos', () => {
  it('2 recursos → create anidado con orden 0 y 1', async () => {
    const { controller, prisma } = buildAdmin();
    await controller.createPrograma({ nombre: 'P', empresaId: 'e1', modelosIa: ['gemini'], recursos: DOS_RECURSOS } as any);
    const data = prisma.programa.create.mock.calls[0][0].data;
    expect(data.recursos.create).toHaveLength(2);
    expect(data.recursos.create[0]).toMatchObject({ tipo: 'persona', nombre: 'María Souza', orden: 0 });
    expect(data.recursos.create[1]).toMatchObject({ tipo: 'herramienta', nombre: 'Copilot Studio', orden: 1 });
  });

  it('sin recursos → no envía la relación', async () => {
    const { controller, prisma } = buildAdmin();
    await controller.createPrograma({ nombre: 'P', empresaId: 'e1', modelosIa: ['gemini'] } as any);
    expect(prisma.programa.create.mock.calls[0][0].data.recursos).toBeUndefined();
  });

  it('un recurso inválido (javascript:) → URL_INVALIDA y no crea el programa', async () => {
    const { controller, prisma } = buildAdmin();
    await expect(
      controller.createPrograma({
        nombre: 'P', empresaId: 'e1', modelosIa: ['gemini'],
        recursos: [{ tipo: 'herramienta', nombre: 'X', url: 'javascript:alert(1)' }],
      } as any),
    ).rejects.toMatchObject({ code: 'URL_INVALIDA', details: { campo: 'recursos[0].url' } });
    expect(prisma.programa.create).not.toHaveBeenCalled();
  });

  it('el select del admin devuelve los recursos ordenados', async () => {
    const { controller, prisma } = buildAdmin();
    await controller.createPrograma({ nombre: 'P', empresaId: 'e1', modelosIa: ['gemini'] } as any);
    expect(prisma.programa.create.mock.calls[0][0].select.recursos).toEqual({ orderBy: { orden: 'asc' } });
  });
});

describe('HU-19 · PATCH admin/programas/:id con recursos', () => {
  it('recursos: [] → deleteMany sin create (los quita todos)', async () => {
    const { controller, prisma } = buildAdmin();
    await controller.updatePrograma('p1', { recursos: [] } as any);
    const data = prisma.programa.update.mock.calls[0][0].data;
    expect(data.recursos).toEqual({ deleteMany: {}, create: [] });
  });

  it('recursos con filas → deleteMany + create con orden', async () => {
    const { controller, prisma } = buildAdmin();
    await controller.updatePrograma('p1', { recursos: DOS_RECURSOS } as any);
    const rec = prisma.programa.update.mock.calls[0][0].data.recursos;
    expect(rec.deleteMany).toEqual({});
    expect(rec.create.map((r: any) => r.orden)).toEqual([0, 1]);
  });

  it('sin recursos en el body → no toca la relación', async () => {
    const { controller, prisma } = buildAdmin();
    await controller.updatePrograma('p1', { nombre: 'Nuevo' } as any);
    expect(prisma.programa.update.mock.calls[0][0].data).not.toHaveProperty('recursos');
  });

  it('recurso inválido → error y no actualiza', async () => {
    const { controller, prisma } = buildAdmin();
    await expect(
      controller.updatePrograma('p1', { recursos: [{ tipo: 'persona', nombre: '' }] } as any),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', details: { indice: 0, campo: 'nombre' } });
    expect(prisma.programa.update).not.toHaveBeenCalled();
  });
});

describe('HU-19 · GET programas/:id/recursos (facilitador)', () => {
  function buildActor(recursos: unknown[] = []) {
    const prisma: any = { recursoPrograma: { findMany: vi.fn().mockResolvedValue(recursos) } };
    const scope = { assertProgramaAccessible: vi.fn().mockResolvedValue(undefined) };
    const controller = new ActorSesionesController(prisma, scope as any, {} as any, {} as any);
    return { controller, prisma, scope };
  }

  it('facilitador del programa → lista ordenada por orden', async () => {
    const filas = [{ id: 'r1', tipo: 'persona', nombre: 'A', orden: 0 }];
    const { controller, prisma, scope } = buildActor(filas);
    const res = await controller.recursosPrograma('p1', FACILITADOR);
    expect(scope.assertProgramaAccessible).toHaveBeenCalledWith(expect.anything(), FACILITADOR, 'p1');
    expect(prisma.recursoPrograma.findMany.mock.calls[0][0]).toMatchObject({
      where: { programaId: 'p1' },
      orderBy: { orden: 'asc' },
    });
    expect(res).toEqual(filas);
  });

  it('facilitador de otro programa → FORBIDDEN y no consulta recursos', async () => {
    const { controller, prisma, scope } = buildActor();
    scope.assertProgramaAccessible.mockRejectedValue(new AppError('FORBIDDEN'));
    await expect(controller.recursosPrograma('ajeno', FACILITADOR)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(prisma.recursoPrograma.findMany).not.toHaveBeenCalled();
  });

  it('metadata: @Roles(facilitador) a nivel de método (la clase admite también estudiante)', () => {
    expect(Reflect.getMetadata(ROLES_KEY, ActorSesionesController)).toEqual(['facilitador', 'estudiante']);
    expect(Reflect.getMetadata(ROLES_KEY, ActorSesionesController.prototype.recursosPrograma)).toEqual(['facilitador']);
  });

  it('RolesGuard: el estudiante recibe 403 (FORBIDDEN) y el facilitador pasa', () => {
    const guard = new RolesGuard(new Reflector());
    const ctx = (user: unknown) =>
      ({
        getHandler: () => ActorSesionesController.prototype.recursosPrograma,
        getClass: () => ActorSesionesController,
        switchToHttp: () => ({ getRequest: () => ({ user }) }),
      }) as any;
    expect(guard.canActivate(ctx(FACILITADOR))).toBe(true);
    let err: any;
    try {
      guard.canActivate(ctx(ESTUDIANTE));
    } catch (e) {
      err = e;
    }
    expect(err).toMatchObject({ code: 'FORBIDDEN', statusCode: 403 });
  });
});

describe('HU-19 · estudiante y portal NO reciben recursos', () => {
  it('GET programas/:id/resumen (estudiante): ni consulta ni devuelve recursos', async () => {
    const prisma: any = {
      programa: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'p1', nombre: 'P', descripcion: null, estado: 'activo', timezone: 'America/Bogota',
          fechaInicio: null, fechaFin: null, totalSesionesEsperadas: null, bitacoraHabilitadaEn: null,
          presentacionDesdeSesion: null, empresa: { id: 'e', nombre: 'E' }, facilitadores: [], sesiones: [],
          // Aunque la BD (o un select futuro mal hecho) los trajera, no deben salir.
          recursos: [{ nombre: 'Traductora' }],
        }),
      },
      grupo: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const scope = { assertProgramaAccessible: vi.fn().mockResolvedValue(undefined) };
    const controller = new ActorSesionesController(prisma, scope as any, {} as any, {} as any);
    const res: any = await controller.resumenPrograma('p1', ESTUDIANTE);
    expect(res).not.toHaveProperty('recursos');
    expect(JSON.stringify(res)).not.toContain('Traductora');
    expect(prisma.programa.findUnique.mock.calls[0][0].select).not.toHaveProperty('recursos');
  });

  it('GET portal/programas/:id: el select no pide recursos y la respuesta no los contiene', async () => {
    const prisma: any = {
      programa: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'prog1', nombre: 'P', descripcion: null, estado: 'activo', fechaInicio: null, fechaFin: null,
          totalSesionesEsperadas: null, facilitadores: [],
        }),
      },
      sesion: { findMany: vi.fn().mockResolvedValue([]) },
      participantePrograma: { count: vi.fn().mockResolvedValue(0), findMany: vi.fn().mockResolvedValue([]) },
      asistencia: { findMany: vi.fn().mockResolvedValue([]) },
      grupo: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const resultados = { diagnosticoAgregado: vi.fn().mockResolvedValue({}), feedbackAgregado: vi.fn().mockResolvedValue({}) };
    const controller = new PortalProgramasController(prisma, resultados as any);
    const actor = { sub: 'c1', role: 'cliente_admin', empresaId: 'emp1' } as any;
    const res: any = await controller.detalle('prog1', actor);
    expect(prisma.programa.findFirst.mock.calls[0][0].select).not.toHaveProperty('recursos');
    expect(JSON.stringify(res)).not.toContain('recursos');
  });

  it('GET portal/programas (listado): el select no pide recursos', async () => {
    const prisma: any = {
      programa: { findMany: vi.fn().mockResolvedValue([]) },
      iniciativa: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const controller = new PortalProgramasController(prisma, {} as any);
    await controller.listPrograms({ sub: 'c1', role: 'cliente_admin', empresaId: 'emp1' } as any);
    expect(prisma.programa.findMany.mock.calls[0][0].select).not.toHaveProperty('recursos');
  });
});

describe('HU-19 · GET admin/programas/:id — coordinador del cliente (G20)', () => {
  function build(coordinador: unknown) {
    const prisma: any = {
      programa: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'p1', empresaId: 'emp1', nombre: 'P', facilitadores: [], recursos: [], sesiones: [], participantes: [],
        }),
      },
      usuarioCliente: { findFirst: vi.fn().mockResolvedValue(coordinador) },
    };
    return { controller: new AdminProgramasController(prisma, {} as any, {} as any, {} as any), prisma };
  }

  it('devuelve el cliente_admin activo de la empresa del programa', async () => {
    const { controller, prisma } = build({ usuario: { id: 'u9', nombre: 'Coord', email: 'coord@acme.co' } });
    const res: any = await controller.getPrograma('p1');
    expect(res.coordinadorCliente).toEqual({ id: 'u9', nombre: 'Coord', email: 'coord@acme.co' });
    expect(prisma.usuarioCliente.findFirst.mock.calls[0][0].where).toMatchObject({
      empresaId: 'emp1',
      activo: true,
      usuario: { role: { slug: 'cliente_admin' } },
    });
  });

  it('sin coordinador activo → null', async () => {
    const { controller } = build(null);
    const res: any = await controller.getPrograma('p1');
    expect(res.coordinadorCliente).toBeNull();
  });
});
