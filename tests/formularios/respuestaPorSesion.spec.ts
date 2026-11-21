/**
 * HU-25 §C (decisión 2) — la evaluación de la jornada (`feedback`) tiene UNA respuesta por sesión.
 *
 * - `TIPOS_POR_SESION_RESPUESTA = ['feedback']`; `diagnostico_final` sigue siendo de una sola respuesta.
 * - `GET formularios/:id`, `PUT :id/draft` y `POST :id/submit` reciben `?sesionId=` (query). Para un
 *   tipo recurrente es obligatorio: la sesión debe ser del programa de la plantilla, estar ligada a
 *   ella (SesionFormulario) y haber empezado (fechaProgramada <= now). Si no → SESION_REQUERIDA.
 * - La respuesta se busca/crea por (plantillaId, usuario, sesionId). Para tipos no recurrentes
 *   sesionId se ignora y queda null.
 * - `GET formularios/disponibles` da el estado del formulario recurrente POR SESIÓN.
 */

import { describe, it, expect, vi } from 'vitest';

import { EstudianteFormulariosController } from '../../apps/api/src/modules/formularios/interfaces/estudiante-formularios.controller';
import { TIPOS_POR_SESION_RESPUESTA } from '../../apps/api/src/modules/formularios/application/tipos-formulario';

const ACTOR = { sub: 'est1', role: 'estudiante', empresaId: null } as any;

const pasado = new Date(Date.now() - 2 * 86_400_000);
const futuro = new Date(Date.now() + 2 * 86_400_000);

const JORNADA = {
  id: 'fb1',
  programaId: 'prog1',
  tipoFormulario: 'feedback',
  nombre: 'Evaluación de la jornada',
  descripcion: null,
  activa: true,
  videoUrl: null,
};

const CAMPOS = [
  { id: 'c1', tipoCampo: 'texto_largo', dimension: null, esObligatorio: false, campoPadreId: null, configJson: {} },
];

const SESION = { id: 's2', numeroSesion: 2, titulo: 'Sesión 2', fechaProgramada: pasado };

function build(opts: { plantilla?: any; sesion?: any; existente?: any } = {}) {
  const prisma = {
    plantillaFormulario: { findUnique: vi.fn().mockResolvedValue(opts.plantilla ?? JORNADA), findMany: vi.fn() },
    campoFormulario: { findMany: vi.fn().mockResolvedValue(CAMPOS) },
    sesion: { findFirst: vi.fn().mockResolvedValue(opts.sesion === undefined ? SESION : opts.sesion), findMany: vi.fn().mockResolvedValue([]) },
    respuestaFormulario: {
      findFirst: vi.fn().mockResolvedValue(opts.existente ?? null),
      create: vi.fn().mockImplementation(({ data }: any) => Promise.resolve(data)),
      update: vi.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: 'r1', ...data })),
    },
    programa: { findUnique: vi.fn().mockResolvedValue(null) },
  };
  const scope = { assertProgramaAccessible: vi.fn().mockResolvedValue(undefined), assertRequisitosCumplidos: vi.fn().mockResolvedValue(undefined), cargarFlujo: vi.fn().mockResolvedValue(null), programaScope: vi.fn().mockReturnValue({}) };
  const translations = { applyOverlay: vi.fn().mockResolvedValue({}) };
  const controller = new EstudianteFormulariosController(prisma as any, scope as any, translations as any);
  return { controller, prisma };
}

describe('TIPOS_POR_SESION_RESPUESTA (HU-25 §C)', () => {
  it('solo la jornada (feedback) es recurrente; la encuesta de salida no', () => {
    expect([...TIPOS_POR_SESION_RESPUESTA]).toEqual(['feedback']);
  });
});

describe('formulario recurrente sin sesión válida → SESION_REQUERIDA', () => {
  const llamadas = (c: EstudianteFormulariosController, sesionId?: string) => [
    () => c.getFormulario('fb1', ACTOR, undefined, sesionId),
    () => c.saveDraft('fb1', { datos: {} }, ACTOR, sesionId),
    () => c.submit('fb1', { datos: {} }, ACTOR, sesionId),
  ];

  it('sin sesionId (GET, draft y submit) y sin tocar respuestas', async () => {
    const { controller, prisma } = build();
    for (const llamar of llamadas(controller)) {
      await expect(llamar()).rejects.toMatchObject({ code: 'SESION_REQUERIDA' });
    }
    expect(prisma.respuestaFormulario.findFirst).not.toHaveBeenCalled();
    expect(prisma.respuestaFormulario.create).not.toHaveBeenCalled();
  });

  it('sesión de otro programa o no ligada a la plantilla (la consulta no la encuentra)', async () => {
    const { controller, prisma } = build({ sesion: null });
    for (const llamar of llamadas(controller, 'ajena')) {
      await expect(llamar()).rejects.toMatchObject({ code: 'SESION_REQUERIDA' });
    }
    // La consulta exige el programa de la plantilla y el vínculo SesionFormulario.
    expect(prisma.sesion.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'ajena', programaId: 'prog1', formularios: { some: { plantillaId: 'fb1' } } },
      }),
    );
  });

  it('sesión que aún no empieza (fechaProgramada > now): draft y submit se rechazan', async () => {
    const { controller, prisma } = build({ sesion: { ...SESION, fechaProgramada: futuro } });
    for (const llamar of llamadas(controller, 's2').slice(1)) {
      await expect(llamar()).rejects.toMatchObject({ code: 'SESION_REQUERIDA' });
    }
    expect(prisma.respuestaFormulario.create).not.toHaveBeenCalled();
  });

  it('§C: antes de que empiece la sesión, GET devuelve el formulario marcado como no iniciado (se ve deshabilitado)', async () => {
    const { controller } = build({ sesion: { ...SESION, fechaProgramada: futuro } });
    const r: any = await controller.getFormulario('fb1', ACTOR, undefined, 's2');
    expect(r.sesion).toEqual({ id: 's2', numeroSesion: 2, titulo: 'Sesión 2', fechaProgramada: futuro, iniciada: false });
    expect(r.campos).toHaveLength(1);
  });
});

describe('formulario recurrente con sesión válida', () => {
  it('GET busca la respuesta de ESA sesión y devuelve la sesión', async () => {
    const { controller, prisma } = build();
    const r: any = await controller.getFormulario('fb1', ACTOR, undefined, 's2');
    expect(prisma.respuestaFormulario.findFirst.mock.calls[0][0].where).toEqual({
      plantillaId: 'fb1',
      usuarioRespondienteId: 'est1',
      sesionId: 's2',
    });
    expect(r.sesion).toEqual({ id: 's2', numeroSesion: 2, titulo: 'Sesión 2', fechaProgramada: pasado, iniciada: true });
    expect(r.respuesta).toBeNull();
  });

  it('draft crea la respuesta con sesionId', async () => {
    const { controller, prisma } = build();
    await controller.saveDraft('fb1', { datos: { c1: 'bien' } }, ACTOR, 's2');
    expect(prisma.respuestaFormulario.findFirst.mock.calls[0][0].where).toEqual({
      plantillaId: 'fb1',
      usuarioRespondienteId: 'est1',
      sesionId: 's2',
    });
    expect(prisma.respuestaFormulario.create.mock.calls[0][0].data).toMatchObject({
      plantillaId: 'fb1',
      usuarioRespondienteId: 'est1',
      sesionId: 's2',
      estado: 'draft',
    });
  });

  it('submit crea la respuesta enviada de esa sesión', async () => {
    const { controller, prisma } = build();
    const r = await controller.submit('fb1', { datos: { c1: 'bien' } }, ACTOR, 's2');
    expect(r).toMatchObject({ ok: true, estado: 'submitted' });
    expect(prisma.respuestaFormulario.create.mock.calls[0][0].data).toMatchObject({
      sesionId: 's2',
      estado: 'submitted',
    });
  });

  it('la jornada enviada de una sesión no impide la de otra (cada sesión su respuesta)', async () => {
    // findFirst filtra por sesionId: para la sesión 3 no hay respuesta aunque la 2 esté enviada.
    const { controller, prisma } = build({ sesion: { ...SESION, id: 's3', numeroSesion: 3 } });
    prisma.respuestaFormulario.findFirst.mockImplementation(async ({ where }: any) =>
      where.sesionId === 's2' ? { id: 'r2', estado: 'submitted' } : null,
    );
    const r = await controller.submit('fb1', { datos: { c1: 'ok' } }, ACTOR, 's3');
    expect(r).toMatchObject({ estado: 'submitted' });
    expect(prisma.respuestaFormulario.create.mock.calls[0][0].data).toMatchObject({ sesionId: 's3' });
  });

  it('reenvío en la misma sesión → RESPUESTA_YA_ENVIADA', async () => {
    const { controller } = build({ existente: { id: 'r2', estado: 'submitted' } });
    await expect(controller.submit('fb1', { datos: {} }, ACTOR, 's2')).rejects.toMatchObject({
      code: 'RESPUESTA_YA_ENVIADA',
    });
  });
});

describe('formulario NO recurrente: sesionId se ignora', () => {
  const SALIDA = { ...JORNADA, id: 'df1', tipoFormulario: 'diagnostico_final' };

  it('diagnostico_final con sesionId → no consulta la sesión y guarda sesionId null', async () => {
    const { controller, prisma } = build({ plantilla: SALIDA });
    await controller.submit('df1', { datos: { c1: 'x' } }, ACTOR, 's2');
    expect(prisma.sesion.findFirst).not.toHaveBeenCalled();
    expect(prisma.respuestaFormulario.findFirst.mock.calls[0][0].where).toEqual({
      plantillaId: 'df1',
      usuarioRespondienteId: 'est1',
      sesionId: null,
    });
    expect(prisma.respuestaFormulario.create.mock.calls[0][0].data).toMatchObject({ sesionId: null });
  });

  it('GET sin sesionId funciona y no devuelve sesión', async () => {
    const { controller } = build({ plantilla: SALIDA });
    const r: any = await controller.getFormulario('df1', ACTOR);
    expect(r.sesion).toBeNull();
  });
});

describe('GET formularios/disponibles — estado por sesión de la jornada', () => {
  it('la jornada trae el estado de cada sesión ligada; el resto, sin estado por sesión', async () => {
    const { controller, prisma } = build();
    prisma.plantillaFormulario.findMany.mockResolvedValue([
      {
        id: 'fb1',
        programaId: 'prog1',
        programa: { id: 'prog1', nombre: 'P' },
        tipoFormulario: 'feedback',
        nombre: 'Jornada',
        descripcion: null,
        sesiones: [
          { sesion: { id: 's3', numeroSesion: 3, titulo: 'Tres', fechaProgramada: futuro } },
          { sesion: { id: 's2', numeroSesion: 2, titulo: 'Dos', fechaProgramada: pasado } },
          { sesion: { id: 's1', numeroSesion: 1, titulo: 'Uno', fechaProgramada: pasado } },
        ],
        respuestas: [
          { estado: 'submitted', enviadoEn: pasado, updatedAt: pasado, sesionId: 's1' },
          { estado: 'draft', enviadoEn: null, updatedAt: pasado, sesionId: 's2' },
        ],
      },
    ]);
    const [fb]: any[] = await controller.disponibles(ACTOR);
    expect(fb.sesiones).toEqual([
      { id: 's1', numeroSesion: 1, titulo: 'Uno', fechaProgramada: pasado, iniciada: true, estado: 'enviado' },
      { id: 's2', numeroSesion: 2, titulo: 'Dos', fechaProgramada: pasado, iniciada: true, estado: 'en_progreso' },
      { id: 's3', numeroSesion: 3, titulo: 'Tres', fechaProgramada: futuro, iniciada: false, estado: 'pendiente' },
    ]);
    // Estado global: hay una sesión iniciada sin enviar.
    expect(fb.estado).toBe('en_progreso');
    expect(fb.recurrente).toBe(true);
    // La consulta trae el sesionId de cada respuesta.
    expect(prisma.plantillaFormulario.findMany.mock.calls[0][0].select.respuestas.select.sesionId).toBe(true);
  });

  it('jornada con todas las sesiones iniciadas enviadas → enviado', async () => {
    const { controller, prisma } = build();
    prisma.plantillaFormulario.findMany.mockResolvedValue([
      {
        id: 'fb1',
        programaId: 'prog1',
        programa: null,
        tipoFormulario: 'feedback',
        nombre: 'Jornada',
        descripcion: null,
        sesiones: [{ sesion: { id: 's1', numeroSesion: 1, titulo: 'Uno', fechaProgramada: pasado } }],
        respuestas: [{ estado: 'submitted', enviadoEn: pasado, updatedAt: pasado, sesionId: 's1' }],
      },
    ]);
    const [fb]: any[] = await controller.disponibles(ACTOR);
    expect(fb.estado).toBe('enviado');
  });
});

describe('formulario de UNA respuesta ligado a una sesión: se abre cuando empieza esa sesión', () => {
  const SALIDA = { ...JORNADA, id: 'df1', tipoFormulario: 'diagnostico_final', nombre: 'Encuesta de salida' };
  const SESION_7 = { id: 's7', numeroSesion: 7, titulo: 'Cierre', fechaProgramada: futuro };

  function conSesiones(sesiones: any[]) {
    const r = build({ plantilla: SALIDA });
    r.prisma.sesion.findMany.mockResolvedValue(sesiones);
    return r;
  }

  it('sesión futura: GET lo devuelve deshabilitado (iniciada: false) y la respuesta sigue siendo sin sesión', async () => {
    const { controller, prisma } = conSesiones([SESION_7]);
    const r: any = await controller.getFormulario('df1', ACTOR);
    expect(r.sesion).toEqual({ ...SESION_7, iniciada: false });
    expect(prisma.respuestaFormulario.findFirst.mock.calls[0][0].where.sesionId).toBeNull();
  });

  it('sesión futura: draft y submit → SESION_FUTURA sin tocar respuestas', async () => {
    const { controller, prisma } = conSesiones([SESION_7]);
    await expect(controller.saveDraft('df1', { datos: {} }, ACTOR)).rejects.toMatchObject({ code: 'SESION_FUTURA' });
    await expect(controller.submit('df1', { datos: {} }, ACTOR)).rejects.toMatchObject({ code: 'SESION_FUTURA' });
    expect(prisma.respuestaFormulario.create).not.toHaveBeenCalled();
  });

  it('sesión ya iniciada: se responde normalmente', async () => {
    const { controller, prisma } = conSesiones([{ ...SESION_7, fechaProgramada: pasado }]);
    const r: any = await controller.getFormulario('df1', ACTOR);
    expect(r.sesion).toBeNull();
    await controller.saveDraft('df1', { datos: {} }, ACTOR);
    expect(prisma.respuestaFormulario.create).toHaveBeenCalled();
  });

  it('disponibles: disponibleDesde = fecha de la sesión mientras no empiece; null si ya empezó', async () => {
    const { controller, prisma } = build();
    const fila = (fecha: Date) => ({
      id: 'df1',
      programaId: 'prog1',
      programa: null,
      tipoFormulario: 'diagnostico_final',
      nombre: 'Salida',
      descripcion: null,
      sesiones: [{ sesion: { ...SESION_7, fechaProgramada: fecha } }],
      respuestas: [],
    });
    prisma.plantillaFormulario.findMany.mockResolvedValue([fila(futuro)]);
    expect(((await controller.disponibles(ACTOR)) as any[])[0].disponibleDesde).toEqual(futuro);
    prisma.plantillaFormulario.findMany.mockResolvedValue([fila(pasado)]);
    expect(((await controller.disponibles(ACTOR)) as any[])[0].disponibleDesde).toBeNull();
  });
});
