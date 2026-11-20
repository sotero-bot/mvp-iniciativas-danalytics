/**
 * HU-18: contrato de los facilitadores en cada vista.
 *   - admin:      id, nombre, email, tituloAcademico, telefono, fotoUrl
 *   - estudiante/facilitador: id, nombre, email, tituloAcademico, fotoUrl  (SIN teléfono)
 *   - portal:     nombre, tituloAcademico, fotoUrl                          (SIN teléfono ni correo)
 *   - `fotoKey` NUNCA sale en estas vistas (solo en admin/usuarios).
 */

import 'reflect-metadata';
import { describe, it, expect, vi } from 'vitest';

import { AdminProgramasController } from '../../apps/api/src/modules/programas/interfaces/admin-programas.controller';
import { ActorSesionesController } from '../../apps/api/src/modules/sesiones/interfaces/actor-sesiones.controller';
import { PortalProgramasController } from '../../apps/api/src/modules/portal/interfaces/portal-programas.controller';

const s3 = () => ({ getPresignedGetUrl: vi.fn(async (k: string) => `https://s3.test/${k}`) });

const FAC_DB = {
  id: 'f1',
  nombre: 'Faci Uno',
  email: 'faci@x.co',
  tituloAcademico: 'MSc. Datos',
  telefono: '+57 300 1',
  fotoKey: 'dev/usuarios/f1/foto_perfil/a-1.jpg',
};
const FAC_SIN_FOTO = { id: 'f2', nombre: 'Sin Foto', email: null, tituloAcademico: null, telefono: null, fotoKey: null };

describe('admin: GET admin/programas y /:id', () => {
  function build() {
    const base = { id: 'p1', empresaId: 'e1', nombre: 'P', facilitadores: [{ usuario: FAC_DB }, { usuario: FAC_SIN_FOTO }], recursos: [], sesiones: [], participantes: [] };
    const prisma: any = {
      programa: {
        findMany: vi.fn().mockResolvedValue([base, { ...base, id: 'p2', facilitadores: [{ usuario: FAC_DB }] }]),
        findUnique: vi.fn().mockResolvedValue(base),
      },
      usuarioCliente: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const s = s3();
    return { controller: new AdminProgramasController(prisma, {} as any, {} as any, {} as any, s as any), prisma, s };
  }

  it('el select pide tituloAcademico, telefono y fotoKey del facilitador', async () => {
    const { controller, prisma } = build();
    await controller.listProgramas();
    const sel = prisma.programa.findMany.mock.calls[0][0].select.facilitadores.select.usuario.select;
    expect(sel).toMatchObject({ id: true, nombre: true, email: true, tituloAcademico: true, telefono: true, fotoKey: true });
  });

  it('listado: devuelve teléfono y fotoUrl firmada, sin fotoKey; firma una vez por facilitador', async () => {
    const { controller, s } = build();
    const r: any[] = await controller.listProgramas();
    expect(r[0].facilitadores[0]).toEqual({
      id: 'f1', nombre: 'Faci Uno', email: 'faci@x.co', tituloAcademico: 'MSc. Datos', telefono: '+57 300 1',
      fotoUrl: 'https://s3.test/dev/usuarios/f1/foto_perfil/a-1.jpg',
    });
    expect(r[0].facilitadores[1].fotoUrl).toBeNull();
    expect(JSON.stringify(r)).not.toContain('fotoKey');
    expect(s.getPresignedGetUrl).toHaveBeenCalledTimes(1); // f1 está en 2 programas
  });

  it('detalle: igual contrato', async () => {
    const { controller } = build();
    const r: any = await controller.getPrograma('p1');
    expect(r.facilitadores[0]).toMatchObject({ telefono: '+57 300 1', fotoUrl: expect.stringContaining('a-1.jpg') });
    expect(JSON.stringify(r)).not.toContain('fotoKey');
  });
});

describe('estudiante / facilitador: resumen y sesiones', () => {
  function build() {
    const prisma: any = {
      programa: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'p1', nombre: 'P', descripcion: null, estado: 'activo', timezone: 'UTC', fechaInicio: null, fechaFin: null,
          totalSesionesEsperadas: null, bitacoraHabilitadaEn: null, presentacionDesdeSesion: null, empresa: { id: 'e', nombre: 'E' },
          facilitadores: [{ usuario: { id: 'f1', nombre: 'Faci Uno', email: 'faci@x.co', tituloAcademico: 'MSc. Datos', fotoKey: FAC_DB.fotoKey } }],
          sesiones: [],
        }),
      },
      sesion: { findMany: vi.fn().mockResolvedValue([{ id: 's1', fechaProgramada: new Date(Date.now() + 86_400_000 * 20), materialDesbloqueoEn: null }]) },
      grupo: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const scope = { assertProgramaAccessible: vi.fn().mockResolvedValue(undefined), assertRequisitosCumplidos: vi.fn().mockResolvedValue(undefined), cargarFlujo: vi.fn().mockResolvedValue(null) };
    const s = s3();
    return { controller: new ActorSesionesController(prisma, scope as any, s as any, {} as any), prisma, s };
  }
  const EST = { sub: 'e1', role: 'estudiante', empresaId: null } as any;

  it('resumen: el select NO pide telefono ni devuelve fotoKey; trae tituloAcademico y fotoUrl', async () => {
    const { controller, prisma } = build();
    const r: any = await controller.resumenPrograma('p1', EST);
    const sel = prisma.programa.findUnique.mock.calls[0][0].select.facilitadores.select.usuario.select;
    expect(sel).toEqual({ id: true, nombre: true, email: true, tituloAcademico: true, fotoKey: true });
    expect(r.facilitadores).toEqual([
      { id: 'f1', nombre: 'Faci Uno', email: 'faci@x.co', tituloAcademico: 'MSc. Datos', fotoUrl: 'https://s3.test/dev/usuarios/f1/foto_perfil/a-1.jpg' },
    ]);
    expect(JSON.stringify(r)).not.toMatch(/fotoKey|telefono/);
  });

  it('sesiones: mismo contrato, y firma la foto una sola vez aunque haya varias sesiones', async () => {
    const { controller, prisma, s } = build();
    prisma.sesion.findMany.mockResolvedValue([
      { id: 's1', fechaProgramada: new Date(Date.now() + 86_400_000 * 20), materialDesbloqueoEn: null },
      { id: 's2', fechaProgramada: new Date(Date.now() + 86_400_000 * 30), materialDesbloqueoEn: null },
    ]);
    const r: any[] = await controller.listSesiones('p1', EST);
    const sel = prisma.programa.findUnique.mock.calls[0][0].select.facilitadores.select.usuario.select;
    expect(sel).toEqual({ id: true, nombre: true, email: true, tituloAcademico: true, fotoKey: true });
    expect(r[0].facilitadores[0]).toMatchObject({ tituloAcademico: 'MSc. Datos', fotoUrl: expect.stringContaining('a-1.jpg') });
    expect(JSON.stringify(r)).not.toMatch(/fotoKey|telefono/);
    expect(s.getPresignedGetUrl).toHaveBeenCalledTimes(1);
  });
});

describe('portal del cliente', () => {
  const ACTOR = { sub: 'c1', role: 'cliente_admin', empresaId: 'emp1' } as any;
  const USUARIO = { nombre: 'Facilitadora', tituloAcademico: 'PhD', fotoKey: 'dev/usuarios/f1/foto_perfil/a-1.jpg' };

  function build() {
    const prisma: any = {
      programa: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'p1', nombre: 'P', descripcion: null, estado: 'activo', fechaInicio: null, fechaFin: null, facilitadores: [{ usuario: USUARIO }], _count: { participantes: 0, sesiones: 0 } },
        ]),
        findFirst: vi.fn().mockResolvedValue({
          id: 'p1', nombre: 'P', descripcion: null, estado: 'activo', fechaInicio: null, fechaFin: null, totalSesionesEsperadas: null,
          facilitadores: [{ usuario: USUARIO }],
        }),
      },
      iniciativa: { findMany: vi.fn().mockResolvedValue([]) },
      sesion: { findMany: vi.fn().mockResolvedValue([]) },
      participantePrograma: { count: vi.fn().mockResolvedValue(0), findMany: vi.fn().mockResolvedValue([]) },
      asistencia: { findMany: vi.fn().mockResolvedValue([]) },
      grupo: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const resultados = { diagnosticoAgregado: vi.fn().mockResolvedValue({}), feedbackAgregado: vi.fn().mockResolvedValue({}) };
    const s = s3();
    return { controller: new PortalProgramasController(prisma, resultados as any, s as any), prisma };
  }

  it('listado: facilitadores pasa de string[] a { nombre, tituloAcademico, fotoUrl }[]', async () => {
    const { controller, prisma } = build();
    const r: any = await controller.listPrograms(ACTOR);
    const sel = prisma.programa.findMany.mock.calls[0][0].select.facilitadores.select.usuario.select;
    expect(sel).toEqual({ nombre: true, tituloAcademico: true, fotoKey: true });
    expect(r.iaEnAccion[0].facilitadores).toEqual([
      { nombre: 'Facilitadora', tituloAcademico: 'PhD', fotoUrl: 'https://s3.test/dev/usuarios/f1/foto_perfil/a-1.jpg' },
    ]);
    expect(JSON.stringify(r)).not.toMatch(/fotoKey|telefono|email/);
  });

  it('detalle: mismo contrato', async () => {
    const { controller, prisma } = build();
    const r: any = await controller.detalle('p1', ACTOR);
    const sel = prisma.programa.findFirst.mock.calls[0][0].select.facilitadores.select.usuario.select;
    expect(sel).toEqual({ nombre: true, tituloAcademico: true, fotoKey: true });
    expect(r.programa.facilitadores[0]).toMatchObject({ nombre: 'Facilitadora', tituloAcademico: 'PhD', fotoUrl: expect.stringContaining('a-1.jpg') });
    expect(JSON.stringify(r)).not.toMatch(/fotoKey|telefono|email/);
  });
});
