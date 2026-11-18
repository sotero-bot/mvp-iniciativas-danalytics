/**
 * HU-14 (Nov 2026) — Regla de negocio G15 (17 Nov 2026):
 *   "El admin-cliente («Coordinador del cliente») no tiene por qué ver la lista de las
 *    empresas o clientes con los que trabajamos."
 *
 * Red de regresión: (1) todo controller que lista/expone empresas admite SOLO
 * `danalytics_admin`; (2) los endpoints `portal/*` filtran por el `empresaId` del JWT
 * y nunca por un valor del request.
 */

import 'reflect-metadata';
import { describe, it, expect, vi } from 'vitest';

import { ROLES_KEY } from '../../apps/api/src/modules/auth/guards';
import { CLIENTE_ROLE_SLUGS } from '../../apps/api/src/modules/auth/guards/auth-user';
import { EmpresasController } from '../../apps/api/src/modules/organization/interfaces/empresas.controller';
import { UsuariosController } from '../../apps/api/src/modules/organization/interfaces/usuarios.controller';
import { IniciativasController } from '../../apps/api/src/modules/organization/interfaces/iniciativas.controller';
import { AdminAreasController } from '../../apps/api/src/modules/organization/interfaces/admin-areas.controller';
import { AdminImportController } from '../../apps/api/src/modules/organization/interfaces/admin-import.controller';
import { AdminUsersController } from '../../apps/api/src/modules/users/interfaces/admin-users.controller';
import { AdminProgramasController } from '../../apps/api/src/modules/programas/interfaces/admin-programas.controller';
import { PortalProgramasController } from '../../apps/api/src/modules/portal/interfaces/portal-programas.controller';
import { PortalAreasController } from '../../apps/api/src/modules/portal/interfaces/portal-areas.controller';

const CONTROLLERS_CON_EMPRESAS = [
  ['EmpresasController (organization/empresas)', EmpresasController],
  ['UsuariosController (organization/usuarios)', UsuariosController],
  ['IniciativasController (organization/iniciativas)', IniciativasController],
  ['AdminAreasController (organization/empresas/:id/areas)', AdminAreasController],
  ['AdminImportController (admin/import)', AdminImportController],
  ['AdminUsersController (admin/usuarios)', AdminUsersController],
  ['AdminProgramasController (admin/programas)', AdminProgramasController],
] as const;

describe('G15 (17 Nov 2026): los roles cliente no ven el listado de empresas', () => {
  for (const [nombre, controller] of CONTROLLERS_CON_EMPRESAS) {
    it(`${nombre}: solo admite danalytics_admin a nivel de clase`, () => {
      expect(Reflect.getMetadata(ROLES_KEY, controller)).toEqual(['danalytics_admin']);
    });

    it(`${nombre}: ningún handler reabre el acceso a roles cliente`, () => {
      const proto = (controller as any).prototype;
      for (const name of Object.getOwnPropertyNames(proto)) {
        if (name === 'constructor') continue;
        const roles: string[] | undefined = Reflect.getMetadata(ROLES_KEY, proto[name]);
        for (const r of CLIENTE_ROLE_SLUGS) expect(roles ?? []).not.toContain(r);
      }
    });
  }

  it('los roles cliente no incluyen danalytics_admin (el filtro anterior es significativo)', () => {
    expect([...CLIENTE_ROLE_SLUGS]).not.toContain('danalytics_admin');
  });
});

describe('G15: portal/* acota por el empresaId del JWT, nunca por el request', () => {
  const actor = { sub: 'cli1', role: 'cliente_admin', empresaId: 'emp-propia' } as any;

  it('GET portal/programas filtra por empresaId del actor aunque el request traiga otro', async () => {
    const prisma = {
      programa: { findMany: vi.fn().mockResolvedValue([]) },
      iniciativa: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const controller = new PortalProgramasController(prisma as any, {} as any);

    // Un request forjado (?empresaId=otra) no llega al handler: la firma solo recibe al actor.
    expect(PortalProgramasController.prototype.listPrograms.length).toBe(1);
    await (controller as any).listPrograms(actor, { empresaId: 'emp-ajena' });

    expect(prisma.programa.findMany.mock.calls[0][0].where).toEqual({ empresaId: 'emp-propia' });
    expect(prisma.iniciativa.findMany.mock.calls[0][0].where).toMatchObject({ empresaId: 'emp-propia' });
    expect(JSON.stringify(prisma.programa.findMany.mock.calls)).not.toContain('emp-ajena');
  });

  it('GET portal/areas filtra por empresaId del actor y sin empresa responde 403', async () => {
    const prisma = { areaEmpresa: { findMany: vi.fn().mockResolvedValue([]) } };
    const controller = new PortalAreasController(prisma as any);

    await controller.list(actor);
    expect(prisma.areaEmpresa.findMany.mock.calls[0][0].where).toMatchObject({ empresaId: 'emp-propia' });

    await expect(controller.list({ sub: 'x', role: 'cliente_admin', empresaId: null } as any)).rejects.toMatchObject({
      code: 'PORTAL_ACCESO_DENEGADO',
    });
  });

  it('el listado del portal no devuelve el campo empresa', async () => {
    const prisma = {
      programa: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'p', nombre: 'P', descripcion: null, estado: 'activo', fechaInicio: new Date(), fechaFin: new Date(), facilitadores: [], _count: { participantes: 0, sesiones: 0 } },
        ]),
      },
      iniciativa: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const res = await new PortalProgramasController(prisma as any, {} as any).listPrograms(actor);
    expect(JSON.stringify(res)).not.toContain('empresa');
    expect(prisma.programa.findMany.mock.calls[0][0].select).not.toHaveProperty('empresa');
  });
});
