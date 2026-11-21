/**
 * HU-25 §D — motor de bloqueos aplicado en los endpoints (con el ActorScopeService REAL; solo se
 * simula el scoping por programa). Casos permitido/bloqueado de cada regla y facilitador sin bloqueo.
 */

import { describe, it, expect, vi } from 'vitest';
import 'reflect-metadata';

import { ActorScopeService } from '../../apps/api/src/modules/auth/scoping/actor-scope.service';
import { EstudianteFormulariosController } from '../../apps/api/src/modules/formularios/interfaces/estudiante-formularios.controller';
import { ActorSesionesController } from '../../apps/api/src/modules/sesiones/interfaces/actor-sesiones.controller';
import { GrupoRecursosController } from '../../apps/api/src/modules/reto/interfaces/grupo-recursos.controller';
import { PendientesEstudianteService } from '../../apps/api/src/modules/sesiones/application/pendientes-estudiante.service';

const ESTUDIANTE = { sub: 'e1', userId: 'e1', role: 'estudiante' as const, empresaId: null };
const FACILITADOR = { sub: 'f1', userId: 'f1', role: 'facilitador' as const, empresaId: null };

const DIA = 86_400_000;
const hace = (dias: number) => new Date(Date.now() - dias * DIA);
const en = (dias: number) => new Date(Date.now() + dias * DIA);

const enviada = (sesionId: string | null = null) => ({ estado: 'submitted', sesionId });

type PlantillaRow = { id: string; tipoFormulario: string; desbloquea?: string | null; respuestas: { estado: string; sesionId: string | null }[] };
type SesionRow = { id: string; numeroSesion: number; tipo: string; fechaProgramada: Date; plantillaIds?: string[] };

const pl = (id: string, tipoFormulario: string, respuestas: PlantillaRow['respuestas'] = []): PlantillaRow => ({ id, tipoFormulario, respuestas });
const quiz = (id: string, desbloquea: string | null, respuestas: PlantillaRow['respuestas'] = []): PlantillaRow => ({ id, tipoFormulario: 'quiz', desbloquea, respuestas });

/** Respuestas de prisma.sesion.findMany del cargador del flujo (select con `formularios`). */
const sesionesFlujo = (sesiones: SesionRow[]) =>
  sesiones.map(({ plantillaIds = [], ...s }) => ({ ...s, formularios: plantillaIds.map((plantillaId) => ({ plantillaId })) }));

function scopeReal() {
  const scope = new ActorScopeService();
  vi.spyOn(scope, 'assertProgramaAccessible').mockResolvedValue(undefined);
  vi.spyOn(scope, 'programaScope').mockReturnValue({});
  return scope;
}

// ── Formularios del estudiante ─────────────────────────────────────────────

function buildFormularios(opts: { plantilla: Record<string, unknown>; flujo: PlantillaRow[]; sesiones?: SesionRow[] }) {
  const plantilla = { programaId: 'p1', nombre: 'F', descripcion: null, activa: true, videoUrl: null, ...opts.plantilla };
  const prisma = {
    plantillaFormulario: {
      findUnique: vi.fn().mockResolvedValue(plantilla),
      findMany: vi.fn().mockResolvedValue(opts.flujo),
    },
    sesion: {
      findFirst: vi.fn().mockImplementation(({ where }: any) => {
        const s = (opts.sesiones ?? []).find((x) => x.id === where.id);
        return Promise.resolve(s ? { id: s.id, numeroSesion: s.numeroSesion, titulo: 'S', fechaProgramada: s.fechaProgramada } : null);
      }),
      findMany: vi.fn().mockResolvedValue(sesionesFlujo(opts.sesiones ?? [])),
    },
    campoFormulario: { findMany: vi.fn().mockResolvedValue([]) },
    respuestaFormulario: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockImplementation(({ data }: any) => Promise.resolve(data)),
      update: vi.fn(),
    },
    programa: { findUnique: vi.fn().mockResolvedValue(null) },
  };
  const controller = new EstudianteFormulariosController(prisma as any, scopeReal() as any, { applyOverlay: vi.fn() } as any);
  return { controller, prisma };
}

describe('formularios — sin la encuesta de ingreso no se abre ningún otro formulario', () => {
  const QUIZ = { id: 'q1', tipoFormulario: 'quiz' };

  it('bloqueado: GET, draft y submit lanzan FORMULARIO_REQUERIDO_PENDIENTE y no escriben', async () => {
    const { controller, prisma } = buildFormularios({ plantilla: QUIZ, flujo: [pl('ini', 'diagnostico_inicial'), pl('q1', 'quiz')] });
    for (const llamar of [
      () => controller.getFormulario('q1', ESTUDIANTE),
      () => controller.saveDraft('q1', { datos: {} }, ESTUDIANTE),
      () => controller.submit('q1', { datos: {} }, ESTUDIANTE),
    ]) {
      await expect(llamar()).rejects.toMatchObject({
        code: 'FORMULARIO_REQUERIDO_PENDIENTE',
        details: { plantillaIds: ['ini'] },
      });
    }
    expect(prisma.respuestaFormulario.create).not.toHaveBeenCalled();
    expect(prisma.respuestaFormulario.update).not.toHaveBeenCalled();
  });

  it('permitido con la encuesta de ingreso enviada', async () => {
    const { controller } = buildFormularios({
      plantilla: QUIZ,
      flujo: [pl('ini', 'diagnostico_inicial', [enviada()]), pl('q1', 'quiz')],
    });
    await expect(controller.getFormulario('q1', ESTUDIANTE)).resolves.toMatchObject({ id: 'q1' });
  });

  it('la propia encuesta de ingreso nunca se bloquea', async () => {
    const { controller, prisma } = buildFormularios({
      plantilla: { id: 'ini', tipoFormulario: 'diagnostico_inicial' },
      flujo: [pl('ini', 'diagnostico_inicial')],
    });
    await expect(controller.saveDraft('ini', { datos: {} }, ESTUDIANTE)).resolves.toBeDefined();
    expect(prisma.plantillaFormulario.findMany).not.toHaveBeenCalled();
  });
});

describe('jornada — exige ingreso + descubrimiento (decisión 4b) y acceso a su sesión', () => {
  const JORNADA = { id: 'jor', tipoFormulario: 'feedback' };
  const sesiones: SesionRow[] = [
    { id: 's1', numeroSesion: 1, tipo: 'entrenamiento', fechaProgramada: hace(8), plantillaIds: ['jor'] },
    { id: 's2', numeroSesion: 2, tipo: 'entrenamiento', fechaProgramada: hace(1), plantillaIds: ['jor'] },
  ];

  it('bloqueada sin descubrimiento', async () => {
    const { controller } = buildFormularios({
      plantilla: JORNADA,
      flujo: [pl('ini', 'diagnostico_inicial', [enviada()]), pl('desc', 'descubrimiento'), pl('jor', 'feedback')],
      sesiones,
    });
    await expect(controller.submit('jor', { datos: {} }, ESTUDIANTE, 's1')).rejects.toMatchObject({
      code: 'FORMULARIO_REQUERIDO_PENDIENTE',
      details: { plantillaIds: ['desc'] },
    });
  });

  it('permitida con ingreso y descubrimiento (primera sesión de entrenamiento)', async () => {
    const { controller } = buildFormularios({
      plantilla: JORNADA,
      flujo: [pl('ini', 'diagnostico_inicial', [enviada()]), pl('desc', 'descubrimiento', [enviada()]), pl('jor', 'feedback')],
      sesiones,
    });
    await expect(controller.submit('jor', { datos: {} }, ESTUDIANTE, 's1')).resolves.toMatchObject({ estado: 'submitted' });
  });

  it('la jornada de la sesión 2 exige antes la de la sesión 1 (cadena)', async () => {
    const { controller } = buildFormularios({
      plantilla: JORNADA,
      flujo: [pl('ini', 'diagnostico_inicial', [enviada()]), pl('desc', 'descubrimiento', [enviada()]), pl('jor', 'feedback')],
      sesiones,
    });
    await expect(controller.getFormulario('jor', ESTUDIANTE, undefined, 's2')).rejects.toMatchObject({
      code: 'FORMULARIO_REQUERIDO_PENDIENTE',
      details: { faltan: [{ plantillaId: 'jor', tipoFormulario: 'feedback', sesionId: 's1' }] },
    });
  });
});

// ── Sesiones ───────────────────────────────────────────────────────────────

const SESION_BASE = {
  programaId: 'p1',
  titulo: 'S',
  descripcion: null,
  materialArchivoKey: 'k1',
  urlPresentacion: 'https://slides',
  presentacionArchivoKey: null,
  urlGrabacion: 'https://vid',
  urlRecursos: 'https://drive/x',
  materialDesbloqueoEn: null,
  estado: 'programada',
};

function buildSesiones(opts: { flujo: PlantillaRow[]; sesiones: SesionRow[] }) {
  const prisma = {
    sesion: {
      findMany: vi.fn().mockImplementation(({ select }: any) =>
        Promise.resolve(
          select.formularios
            ? sesionesFlujo(opts.sesiones)
            : opts.sesiones.map(({ plantillaIds: _p, ...s }) => ({ ...SESION_BASE, ...s })),
        ),
      ),
      findUnique: vi.fn().mockImplementation(({ where }: any) => {
        const s = opts.sesiones.find((x) => x.id === where.id);
        if (!s) return Promise.resolve(null);
        const { plantillaIds: _p, ...rest } = s;
        return Promise.resolve({ ...SESION_BASE, ...rest });
      }),
    },
    plantillaFormulario: { findMany: vi.fn().mockResolvedValue(opts.flujo) },
    programa: { findUnique: vi.fn().mockResolvedValue({ timezone: 'UTC', facilitadores: [] }) },
  };
  const s3 = { getPresignedGetUrl: vi.fn().mockResolvedValue('https://signed') };
  const controller = new ActorSesionesController(prisma as any, scopeReal() as any, s3 as any, {} as any);
  return { controller, prisma };
}

describe('GET programas/:id/sesiones — sesión bloqueada por formulario', () => {
  it('sin encuesta de ingreso: todas bloqueadas (motivo formulario), sin URLs y con lo que falta', async () => {
    const { controller } = buildSesiones({
      flujo: [pl('ini', 'diagnostico_inicial')],
      sesiones: [
        { id: 's1', numeroSesion: 1, tipo: 'mentoria', fechaProgramada: hace(5) },
        { id: 's2', numeroSesion: 2, tipo: 'entrenamiento', fechaProgramada: hace(3) },
      ],
    });
    const r = await controller.listSesiones('p1', ESTUDIANTE);
    for (const s of r) {
      expect(s).toMatchObject({
        bloqueada: true,
        motivoBloqueo: 'formulario',
        accesoBloqueado: true,
        urlPresentacion: null,
        presentacionArchivoUrl: null,
        urlGrabacion: null,
        urlRecursos: null,
        faltan: [{ plantillaId: 'ini', tipoFormulario: 'diagnostico_inicial', sesionId: null }],
      });
    }
  });

  it('entendimiento sin descubrimiento → bloqueada; entrenamiento y mentoría no', async () => {
    const { controller } = buildSesiones({
      flujo: [pl('ini', 'diagnostico_inicial', [enviada()]), pl('desc', 'descubrimiento')],
      sesiones: [
        { id: 's1', numeroSesion: 1, tipo: 'entendimiento', fechaProgramada: hace(5) },
        { id: 's2', numeroSesion: 2, tipo: 'entrenamiento', fechaProgramada: hace(3) },
        { id: 's3', numeroSesion: 3, tipo: 'mentoria', fechaProgramada: hace(2) },
      ],
    });
    const [s1, s2, s3] = await controller.listSesiones('p1', ESTUDIANTE);
    expect(s1).toMatchObject({ bloqueada: true, motivoBloqueo: 'formulario', accesoBloqueado: true });
    expect(s2).toMatchObject({ bloqueada: false, motivoBloqueo: null, faltan: [], urlPresentacion: 'https://slides' });
    expect(s3).toMatchObject({ bloqueada: false, motivoBloqueo: null });
  });

  it('entrenamiento: la sesión N exige la jornada de la N-1; el material de N exige la suya (sin ocultar sus formularios)', async () => {
    const { controller } = buildSesiones({
      flujo: [pl('ini', 'diagnostico_inicial', [enviada()]), pl('jor', 'feedback', [enviada('s1')])],
      sesiones: [
        { id: 's1', numeroSesion: 1, tipo: 'entrenamiento', fechaProgramada: hace(10), plantillaIds: ['jor'] },
        { id: 's2', numeroSesion: 2, tipo: 'entrenamiento', fechaProgramada: hace(5), plantillaIds: ['jor'] },
        { id: 's3', numeroSesion: 3, tipo: 'entrenamiento', fechaProgramada: hace(2), plantillaIds: ['jor'] },
      ],
    });
    const [s1, s2, s3] = await controller.listSesiones('p1', ESTUDIANTE);
    expect(s1).toMatchObject({ bloqueada: false, accesoBloqueado: false });
    // s2: acceso OK (jornada de s1 enviada) pero su material espera su propia jornada.
    expect(s2).toMatchObject({
      bloqueada: true,
      motivoBloqueo: 'formulario',
      accesoBloqueado: false,
      urlGrabacion: null,
      faltan: [{ plantillaId: 'jor', sesionId: 's2' }],
    });
    // s3: sin la jornada de s2 no hay acceso.
    expect(s3).toMatchObject({ bloqueada: true, accesoBloqueado: true, faltan: expect.arrayContaining([{ plantillaId: 'jor', tipoFormulario: 'feedback', sesionId: 's2' }]) });
  });

  it('se suma al bloqueo de 24 h: sin faltantes, una sesión de hace 1 h sigue bloqueada por tiempo', async () => {
    const { controller } = buildSesiones({
      flujo: [pl('ini', 'diagnostico_inicial', [enviada()])],
      sesiones: [
        { id: 's1', numeroSesion: 1, tipo: 'mentoria', fechaProgramada: new Date(Date.now() - 3_600_000) },
        { id: 's2', numeroSesion: 2, tipo: 'mentoria', fechaProgramada: en(3) },
      ],
    });
    const r = await controller.listSesiones('p1', ESTUDIANTE);
    expect(r.map((s) => s.motivoBloqueo)).toEqual(['tiempo', 'tiempo']);
    expect(r.every((s) => s.bloqueada && s.urlPresentacion === null)).toBe(true);
  });

  it('facilitador: sin bloqueo por formulario y sin consultar el flujo', async () => {
    const { controller, prisma } = buildSesiones({
      flujo: [pl('ini', 'diagnostico_inicial')],
      sesiones: [{ id: 's1', numeroSesion: 1, tipo: 'entendimiento', fechaProgramada: hace(5) }],
    });
    const [s1] = await controller.listSesiones('p1', FACILITADOR);
    expect(s1).toMatchObject({ bloqueada: false, motivoBloqueo: null, accesoBloqueado: false, faltan: [] });
    expect(prisma.plantillaFormulario.findMany).not.toHaveBeenCalled();
  });
});

describe('GET sesiones/:id/material — FORMULARIO_REQUERIDO_PENDIENTE', () => {
  const sesiones: SesionRow[] = [{ id: 's1', numeroSesion: 1, tipo: 'entrenamiento', fechaProgramada: hace(3), plantillaIds: ['jor'] }];

  it('estudiante sin su jornada → bloqueado', async () => {
    const { controller } = buildSesiones({ flujo: [pl('ini', 'diagnostico_inicial', [enviada()]), pl('jor', 'feedback')], sesiones });
    await expect(controller.getMaterial('s1', ESTUDIANTE)).rejects.toMatchObject({
      code: 'FORMULARIO_REQUERIDO_PENDIENTE',
      details: { plantillaIds: ['jor'] },
    });
  });

  it('estudiante con su jornada enviada → permitido', async () => {
    const { controller } = buildSesiones({
      flujo: [pl('ini', 'diagnostico_inicial', [enviada()]), pl('jor', 'feedback', [enviada('s1')])],
      sesiones,
    });
    await expect(controller.getMaterial('s1', ESTUDIANTE)).resolves.toMatchObject({ url: 'https://signed' });
  });

  it('facilitador → permitido aunque falten formularios', async () => {
    const { controller } = buildSesiones({ flujo: [pl('ini', 'diagnostico_inicial')], sesiones });
    await expect(controller.getMaterial('s1', FACILITADOR)).resolves.toMatchObject({ url: 'https://signed' });
  });
});

// ── Plantillas del grupo ───────────────────────────────────────────────────

function buildGrupo(flujo: PlantillaRow[]) {
  const grupo = {
    id: 'g1',
    programaId: 'p1',
    nombre: 'G1',
    orden: 1,
    finalizadoEn: null,
    programa: { id: 'p1', nombre: 'P', estado: 'activo', presentacionDesdeSesion: null, bitacoraHabilitadaEn: new Date('2026-07-01'), empresa: { nombre: 'E' }, sesiones: [] },
  };
  const prisma: any = {
    grupo: { findUnique: vi.fn().mockResolvedValue(grupo) },
    miembroGrupo: { findFirst: vi.fn().mockResolvedValue({ id: 'm1' }) },
    plantillaFormulario: {
      findFirst: vi.fn().mockResolvedValue({ id: 'bit', programaId: 'p1', tipoFormulario: 'bitacora', nombre: 'B', descripcion: null }),
      findMany: vi.fn().mockResolvedValue(flujo),
    },
    sesion: { findMany: vi.fn().mockResolvedValue([]) },
    campoFormulario: { findMany: vi.fn().mockResolvedValue([]) },
    respuestaFormulario: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 'r1' }),
    },
    presentacionFinal: { findUnique: vi.fn().mockResolvedValue(null) },
  };
  const controller = new GrupoRecursosController(prisma, scopeReal() as any, { applyOverlay: vi.fn() } as any, {} as any);
  return { controller, prisma };
}

describe('bitácora y plantilla del proyecto — cada una exige SUS quizzes aprobados por el actor', () => {
  const ini = pl('ini', 'diagnostico_inicial', [enviada()]);
  const draft = [{ estado: 'draft', sesionId: null }];

  it('quiz de la bitácora aprobado y el de la plantilla no: abre la bitácora, bloquea la plantilla', async () => {
    const { controller, prisma } = buildGrupo([ini, quiz('qb', 'bitacora', [enviada()]), quiz('qp', 'plantilla_proyecto', draft)]);
    await expect(controller.getBitacora('g1', ESTUDIANTE)).resolves.toMatchObject({ tipoFormulario: 'bitacora' });
    await expect(controller.saveBitacoraDraft('g1', { datos: {} }, ESTUDIANTE)).resolves.toBeDefined();
    for (const llamar of [
      () => controller.getPlantillaProyecto('g1', ESTUDIANTE),
      () => controller.savePlantillaProyectoDraft('g1', { datos: {} }, ESTUDIANTE),
    ]) {
      await expect(llamar()).rejects.toMatchObject({ code: 'FORMULARIO_REQUERIDO_PENDIENTE', details: { plantillaIds: ['qp'] } });
    }
    expect(prisma.respuestaFormulario.create).toHaveBeenCalledTimes(1);
  });

  it('quiz de la bitácora sin aprobar: bloquea la bitácora', async () => {
    const { controller } = buildGrupo([ini, quiz('qb', 'bitacora', draft), quiz('qp', 'plantilla_proyecto', [enviada()])]);
    await expect(controller.getBitacora('g1', ESTUDIANTE)).rejects.toMatchObject({ code: 'FORMULARIO_REQUERIDO_PENDIENTE', details: { plantillaIds: ['qb'] } });
    await expect(controller.getPlantillaProyecto('g1', ESTUDIANTE)).resolves.toBeDefined();
  });

  it('se evalúa por el ACTOR: las respuestas que cuentan son las suyas', async () => {
    const { controller, prisma } = buildGrupo([ini, quiz('q1', 'bitacora', [enviada()])]);
    await controller.getBitacora('g1', ESTUDIANTE);
    expect(prisma.plantillaFormulario.findMany.mock.calls[0][0].select.respuestas.where).toEqual({ usuarioRespondienteId: 'e1' });
  });

  it('permitido con todos los quizzes aprobados', async () => {
    const { controller } = buildGrupo([ini, quiz('q1', 'bitacora', [enviada()]), quiz('q2', 'plantilla_proyecto', [enviada()])]);
    await expect(controller.getBitacora('g1', ESTUDIANTE)).resolves.toMatchObject({ tipoFormulario: 'bitacora' });
    await expect(controller.savePlantillaProyectoDraft('g1', { datos: {} }, ESTUDIANTE)).resolves.toBeDefined();
  });
});

// ── Pendientes: el servidor dice qué bloquea ───────────────────────────────

describe('GET estudiante/programas/:id/pendientes — bloqueos y pendientes bloqueantes', () => {
  function build(flujo: PlantillaRow[], plantillasPendientes: unknown[]) {
    const prisma = {
      programa: { findMany: vi.fn().mockResolvedValue([{ id: 'p1', nombre: 'P', bitacoraHabilitadaEn: null, grupos: [] }]) },
      plantillaFormulario: {
        findMany: vi.fn().mockImplementation(({ where }: any) =>
          Promise.resolve(where.programaId ? flujo : plantillasPendientes),
        ),
      },
      sesion: { findMany: vi.fn().mockResolvedValue([]) },
      participantePrograma: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const scope = scopeReal();
    const service = new PendientesEstudianteService(prisma as any, scope);
    return new ActorSesionesController(prisma as any, scope as any, {} as any, service);
  }

  const pendiente = (id: string, tipoFormulario: string, desbloquea: string | null = null) => ({
    id,
    nombre: id,
    programaId: 'p1',
    tipoFormulario,
    desbloquea,
    sesiones: [],
    programa: { id: 'p1', nombre: 'P' },
    respuestas: [],
  });

  it('devuelve los bloqueos del programa y marca como bloqueantes los pendientes que gatean algo', async () => {
    const controller = build(
      [pl('ini', 'diagnostico_inicial'), quiz('q1', 'bitacora'), quiz('q2', null), pl('reto', 'reto_ia')],
      [pendiente('ini', 'diagnostico_inicial'), pendiente('q1', 'quiz', 'bitacora'), pendiente('q2', 'quiz'), pendiente('reto', 'reto_ia')],
    );
    const r = await controller.pendientesPrograma('p1', ESTUDIANTE);
    expect(r.bloqueos.map((b) => b.recurso)).toEqual(['formularios', 'bitacora']);
    const porId = Object.fromEntries(r.generales.map((p) => [p.plantillaId, p.bloqueante]));
    expect(porId).toEqual({ ini: true, q1: true, q2: false, reto: false });
  });

  it('sin nada pendiente → bloqueos vacío', async () => {
    const controller = build([pl('ini', 'diagnostico_inicial', [enviada()])], []);
    const r = await controller.pendientesPrograma('p1', ESTUDIANTE);
    expect(r.bloqueos).toEqual([]);
  });
});
