/**
 * `ActorSesionesController` — gating de sesiones (RF-06/08/09) y URL firmada (RNF-03/08).
 */

import { describe, it, expect, vi } from 'vitest';
import 'reflect-metadata';

import { ActorSesionesController } from '../../apps/api/src/modules/sesiones/interfaces/actor-sesiones.controller';
import { ROLES_KEY } from '../../apps/api/src/modules/auth/guards';
import { PendientesEstudianteService } from '../../apps/api/src/modules/sesiones/application/pendientes-estudiante.service';

const FACILITADOR = { sub: 'f1', userId: 'f1', role: 'facilitador' as const, empresaId: null };
const ESTUDIANTE = { sub: 'e1', userId: 'e1', role: 'estudiante' as const, empresaId: null };

function buildController(sesionOverrides: Record<string, unknown> = {}) {
  const prismaMock = {
    sesion: {
      findUnique: vi.fn().mockResolvedValue({
        id: 's1',
        programaId: 'p1',
        fechaProgramada: new Date('2020-01-01T00:00:00Z'),
        materialDesbloqueoEn: new Date('2020-01-02T00:01:00Z'),
        materialArchivoKey: 'k1',
        urlPresentacion: 'https://slides',
        urlGrabacion: 'https://vid',
        ...sesionOverrides,
      }),
      findMany: vi.fn().mockResolvedValue([]),
    },
    programa: {
      findUnique: vi.fn().mockResolvedValue({
        facilitadores: [{ usuario: { id: 'f1', nombre: 'Faci Uno' } }],
      }),
    },
  };
  const scopeStub = { assertProgramaAccessible: vi.fn().mockResolvedValue(undefined), assertRequisitosCumplidos: vi.fn().mockResolvedValue(undefined), cargarFlujo: vi.fn().mockResolvedValue(null) };
  const s3Stub = { getPresignedGetUrl: vi.fn().mockResolvedValue('https://signed-url') };
  const controller = new ActorSesionesController(prismaMock as any, scopeStub as any, s3Stub as any);
  return { controller, prismaMock, scopeStub, s3Stub };
}

describe('Autorización de ActorSesionesController', () => {
  it('declara @Roles(facilitador, estudiante)', () => {
    expect(Reflect.getMetadata(ROLES_KEY, ActorSesionesController)).toEqual([
      'facilitador',
      'estudiante',
    ]);
  });
});

describe('ActorSesionesController.getMaterial', () => {
  it('SESION_NOT_FOUND si la sesión no existe', async () => {
    const { controller, prismaMock } = buildController();
    prismaMock.sesion.findUnique.mockResolvedValue(null);
    await expect(controller.getMaterial('s1', FACILITADOR)).rejects.toMatchObject({
      code: 'SESION_NOT_FOUND',
    });
  });

  it('C-03: SESION_BLOQUEADA para facilitador si la sesión es a más de 7 días', async () => {
    const { controller } = buildController({ fechaProgramada: new Date(Date.now() + 8 * 86_400_000) });
    await expect(controller.getMaterial('s1', FACILITADOR)).rejects.toMatchObject({
      code: 'SESION_BLOQUEADA',
    });
  });

  it('C-03: el facilitador SÍ ve el material dentro de la ventana de 7 días', async () => {
    const { controller } = buildController({ fechaProgramada: new Date(Date.now() + 3 * 86_400_000) });
    const result = await controller.getMaterial('s1', FACILITADOR);
    expect(result).toMatchObject({ url: 'https://signed-url' });
  });

  it('facilitador accede al material de una sesión pasada (URL firmada ≤1h por default)', async () => {
    const { controller, s3Stub } = buildController();
    const result = await controller.getMaterial('s1', FACILITADOR);
    expect(result).toEqual({
      url: 'https://signed-url',
      urlPresentacion: 'https://slides',
      presentacionArchivoUrl: null, // la sesión del mock no tiene presentacionArchivoKey
      urlGrabacion: 'https://vid',
    });
    expect(s3Stub.getPresignedGetUrl).toHaveBeenCalledWith('k1', 3600);
  });

  it('RF-09: SESION_BLOQUEADA para estudiante si no han pasado 24 h desde la sesión', async () => {
    const { controller } = buildController({ fechaProgramada: new Date(Date.now() - 3_600_000) }); // hace 1 h
    await expect(controller.getMaterial('s1', ESTUDIANTE)).rejects.toMatchObject({
      code: 'SESION_BLOQUEADA',
    });
  });

  it('RF-09: SESION_BLOQUEADA para estudiante si la sesión aún no ocurre', async () => {
    const { controller } = buildController({ fechaProgramada: new Date(Date.now() + 86_400_000) });
    await expect(controller.getMaterial('s1', ESTUDIANTE)).rejects.toMatchObject({
      code: 'SESION_BLOQUEADA',
    });
  });

  it('RF-09: estudiante accede al material 24 h después de la sesión', async () => {
    // fechaProgramada default (2020) → hace mucho más de 24 h → desbloqueada.
    const { controller } = buildController();
    const result = await controller.getMaterial('s1', ESTUDIANTE);
    expect(result.url).toBe('https://signed-url');
  });

  it('devuelve url null si la sesión no tiene materialArchivoKey', async () => {
    const { controller } = buildController({ materialArchivoKey: null });
    const result = await controller.getMaterial('s1', ESTUDIANTE);
    expect(result.url).toBeNull();
  });

  it('devuelve la URL de la presentación junto al material (mismo gating)', async () => {
    const { controller } = buildController();
    const result = await controller.getMaterial('s1', ESTUDIANTE);
    expect(result.urlPresentacion).toBe('https://slides');
  });

  it('propaga el 403 de scoping (programa ajeno o gracia vencida)', async () => {
    const { controller, scopeStub } = buildController();
    scopeStub.assertProgramaAccessible.mockRejectedValue({ code: 'FORBIDDEN' });
    await expect(controller.getMaterial('s1', FACILITADOR)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });
});

describe('ActorSesionesController.listMisProgramas', () => {
  it('usa el fragmento WHERE de ActorScopeService.programaScope', async () => {
    const prismaMock = {
      // HU-02: el select incluye los campos que necesita derivarFasePrograma.
      programa: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ id: 'p1', bitacoraHabilitadaEn: null, presentacionDesdeSesion: null, sesiones: [], grupos: [] }]),
      },
    };
    const scope = { facilitadores: { some: { usuarioId: 'f1' } } };
    const scopeStub = { programaScope: vi.fn().mockReturnValue(scope), graciaVencida: vi.fn().mockReturnValue(false) };
    const controller = new ActorSesionesController(prismaMock as any, scopeStub as any, {} as any);
    const result = await controller.listMisProgramas(FACILITADOR);
    expect(result).toEqual([
      {
        id: 'p1',
        bitacoraHabilitadaEn: null,
        presentacionDesdeSesion: null,
        sesiones: [],
        gruposResumen: { total: 0, listos: 0, finalizados: 0 },
        soloLectura: false,
        fase: { fase: 1, clave: 'entendimiento' },
      },
    ]);
    expect(scopeStub.programaScope).toHaveBeenCalledWith(FACILITADOR);
    expect(prismaMock.programa.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: scope }),
    );
  });
});

describe('ActorSesionesController.listSesiones', () => {
  it('C-03: bloqueada solo para sesiones a más de 7 días (facilitador)', async () => {
    const { controller, prismaMock } = buildController();
    prismaMock.sesion.findMany.mockResolvedValue([
      { id: 's1', fechaProgramada: new Date(Date.now() + 8 * 86_400_000), materialDesbloqueoEn: null }, // >7d → bloqueada
      { id: 's2', fechaProgramada: new Date(Date.now() + 3 * 86_400_000), materialDesbloqueoEn: null }, // dentro de 7d → visible
      { id: 's3', fechaProgramada: new Date(Date.now() - 86_400_000), materialDesbloqueoEn: null }, // pasada → visible
    ]);
    const result = await controller.listSesiones('p1', FACILITADOR);
    expect(result).toEqual([
      expect.objectContaining({ id: 's1', bloqueada: true }),
      expect.objectContaining({ id: 's2', bloqueada: false }),
      expect.objectContaining({ id: 's3', bloqueada: false }),
    ]);
  });

  it('C-01: adjunta los facilitadores del programa a cada sesión (visible aunque esté bloqueada)', async () => {
    const { controller, prismaMock } = buildController();
    prismaMock.sesion.findMany.mockResolvedValue([
      { id: 's1', fechaProgramada: new Date(Date.now() + 8 * 86_400_000), materialDesbloqueoEn: null }, // bloqueada
    ]);
    const result = await controller.listSesiones('p1', ESTUDIANTE);
    expect(result[0]).toMatchObject({
      id: 's1',
      bloqueada: true,
      facilitadores: [{ id: 'f1', nombre: 'Faci Uno' }],
    });
  });

  it('HU-12: el select de facilitadores incluye email (contacto del docente)', async () => {
    const { controller, prismaMock } = buildController();
    await controller.listSesiones('p1', ESTUDIANTE);
    expect(prismaMock.programa.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          // HU-18: suma título y foto; NUNCA teléfono (solo admin).
          facilitadores: {
            select: { usuario: { select: { id: true, nombre: true, email: true, tituloAcademico: true, fotoKey: true } } },
          },
        }),
      }),
    );
  });

  it('oculta presentación y grabación de las sesiones bloqueadas (gating servidor)', async () => {
    const { controller, prismaMock } = buildController();
    prismaMock.sesion.findMany.mockResolvedValue([
      {
        id: 's1', // >7d → bloqueada para facilitador
        fechaProgramada: new Date(Date.now() + 8 * 86_400_000),
        materialDesbloqueoEn: null,
        urlPresentacion: 'https://slides',
        urlGrabacion: 'https://vid',
      },
      {
        id: 's2', // dentro de 7d → visible
        fechaProgramada: new Date(Date.now() + 3 * 86_400_000),
        materialDesbloqueoEn: null,
        urlPresentacion: 'https://slides',
        urlGrabacion: 'https://vid',
      },
    ]);
    const result = await controller.listSesiones('p1', FACILITADOR);
    expect(result[0]).toMatchObject({ id: 's1', bloqueada: true, urlPresentacion: null, urlGrabacion: null });
    expect(result[1]).toMatchObject({
      id: 's2',
      bloqueada: false,
      urlPresentacion: 'https://slides',
      urlGrabacion: 'https://vid',
    });
  });
});

describe('HU-10 — urlRecursos sigue el mismo bloqueo que la presentación', () => {
  const sesion = (fechaProgramada: Date) => ({
    id: 's1',
    fechaProgramada,
    materialDesbloqueoEn: null,
    urlPresentacion: 'https://slides',
    urlGrabacion: 'https://vid',
    urlRecursos: 'https://drive.google.com/drive/folders/abc',
  });

  it('estudiante: urlRecursos null antes de +24 h (sesión futura y sesión de hace 1 h)', async () => {
    const { controller, prismaMock } = buildController();
    prismaMock.sesion.findMany.mockResolvedValue([
      sesion(new Date(Date.now() + 86_400_000)),
      sesion(new Date(Date.now() - 3_600_000)),
    ]);
    const result = await controller.listSesiones('p1', ESTUDIANTE);
    expect(result[0]).toMatchObject({ bloqueada: true, urlRecursos: null });
    expect(result[1]).toMatchObject({ bloqueada: true, urlRecursos: null });
  });

  it('estudiante: urlRecursos visible pasadas 24 h', async () => {
    const { controller, prismaMock } = buildController();
    prismaMock.sesion.findMany.mockResolvedValue([sesion(new Date(Date.now() - 2 * 86_400_000))]);
    const result = await controller.listSesiones('p1', ESTUDIANTE);
    expect(result[0]).toMatchObject({
      bloqueada: false,
      urlRecursos: 'https://drive.google.com/drive/folders/abc',
    });
  });

  it('facilitador: oculta a más de 7 días y visible desde 5 días antes', async () => {
    const { controller, prismaMock } = buildController();
    prismaMock.sesion.findMany.mockResolvedValue([
      sesion(new Date(Date.now() + 8 * 86_400_000)),
      sesion(new Date(Date.now() + 5 * 86_400_000)),
    ]);
    const result = await controller.listSesiones('p1', FACILITADOR);
    expect(result[0]).toMatchObject({ bloqueada: true, urlRecursos: null });
    expect(result[1]).toMatchObject({ bloqueada: false, urlRecursos: 'https://drive.google.com/drive/folders/abc' });
  });

  it('el select de sesiones incluye urlRecursos', async () => {
    const { controller, prismaMock } = buildController();
    await controller.listSesiones('p1', ESTUDIANTE);
    expect(prismaMock.sesion.findMany.mock.calls[0][0].select.urlRecursos).toBe(true);
  });

  it('getMaterial devuelve urlRecursos desbloqueada y lanza SESION_BLOQUEADA si no', async () => {
    const ok = buildController({ urlRecursos: 'https://acme.sharepoint.com/x' });
    expect((await ok.controller.getMaterial('s1', ESTUDIANTE)).urlRecursos).toBe('https://acme.sharepoint.com/x');
    const bloq = buildController({ fechaProgramada: new Date(Date.now() + 86_400_000) });
    await expect(bloq.controller.getMaterial('s1', ESTUDIANTE)).rejects.toMatchObject({ code: 'SESION_BLOQUEADA' });
  });

  it('resumenEstudiante: una sesión solo con urlRecursos cuenta como tieneRecursos', async () => {
    const mk = (urlRecursos: string | null) => ({
      id: 'p1',
      nombre: 'P',
      timezone: 'UTC',
      totalSesionesEsperadas: null,
      bitacoraHabilitadaEn: null,
      presentacionDesdeSesion: null,
      empresa: { id: 'e', nombre: 'E' },
      sesiones: [
        {
          numeroSesion: 1,
          titulo: 'S1',
          fechaProgramada: new Date(Date.now() + 86_400_000),
          urlPresentacion: null,
          presentacionArchivoKey: null,
          urlGrabacion: null,
          urlRecursos,
        },
      ],
      grupos: [],
    });
    const run = async (url: string | null) => {
      const prismaMock = {
        programa: { findMany: vi.fn().mockResolvedValue([mk(url)]) },
        plantillaFormulario: { findMany: vi.fn().mockResolvedValue([]) },
        participantePrograma: { findMany: vi.fn().mockResolvedValue([]) },
      };
      const scopeStub = { programaScope: vi.fn().mockReturnValue({}), graciaVencida: vi.fn().mockReturnValue(false), cargarFlujo: vi.fn().mockResolvedValue(null) };
      const pendientes = new PendientesEstudianteService(prismaMock as any, scopeStub as any);
      const c = new ActorSesionesController(prismaMock as any, scopeStub as any, {} as any, pendientes);
      return { r: await c.resumenEstudiante(ESTUDIANTE), prismaMock };
    };
    const con = await run('https://1drv.ms/f/abc');
    expect(con.r.proximaSesion?.tieneRecursos).toBe(true);
    expect(con.prismaMock.programa.findMany.mock.calls[0][0].select.sesiones.select.urlRecursos).toBe(true);
    expect((await run(null)).r.proximaSesion?.tieneRecursos).toBe(false);
  });
});

describe('HU-10 — PATCH facilitador/sesiones/:id/grabacion valida la URL', () => {
  function build() {
    const prismaMock = {
      sesion: {
        findUnique: vi.fn().mockResolvedValue({ id: 's1', programaId: 'p1', fechaProgramada: new Date('2020-01-01') }),
        update: vi.fn().mockResolvedValue({}),
      },
    };
    const scopeStub = { assertProgramaEditable: vi.fn().mockResolvedValue(undefined) };
    return { controller: new ActorSesionesController(prismaMock as any, scopeStub as any, {} as any), prismaMock };
  }

  it('rechaza javascript: con URL_INVALIDA y no escribe', async () => {
    const { controller, prismaMock } = build();
    await expect(controller.subirGrabacion('s1', { urlGrabacion: 'javascript:alert(1)' }, FACILITADOR)).rejects.toMatchObject({
      code: 'URL_INVALIDA',
      details: { campo: 'urlGrabacion' },
    });
    expect(prismaMock.sesion.update).not.toHaveBeenCalled();
  });

  it('guarda https recortada y vacío como null', async () => {
    const { controller, prismaMock } = build();
    await controller.subirGrabacion('s1', { urlGrabacion: ' https://youtu.be/x ' }, FACILITADOR);
    expect(prismaMock.sesion.update).toHaveBeenLastCalledWith({ where: { id: 's1' }, data: { urlGrabacion: 'https://youtu.be/x' } });
    await controller.subirGrabacion('s1', { urlGrabacion: '  ' }, FACILITADOR);
    expect(prismaMock.sesion.update).toHaveBeenLastCalledWith({ where: { id: 's1' }, data: { urlGrabacion: null } });
  });
});
