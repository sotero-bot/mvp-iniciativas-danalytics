/**
 * HU-13 — pendientes del estudiante divididos por sesión.
 * `GET estudiante/programas/:id/pendientes` agrupa los mismos pendientes que `/estudiante/resumen`.
 */

import { describe, it, expect, vi } from 'vitest';
import 'reflect-metadata';

import { ActorSesionesController } from '../../apps/api/src/modules/sesiones/interfaces/actor-sesiones.controller';
import { PendientesEstudianteService } from '../../apps/api/src/modules/sesiones/application/pendientes-estudiante.service';
import { ROLES_KEY } from '../../apps/api/src/modules/auth/guards';

const ESTUDIANTE = { sub: 'e1', userId: 'e1', role: 'estudiante' as const, empresaId: null };

const pasado = new Date(Date.now() - 30 * 86_400_000);
const futuro = new Date(Date.now() + 30 * 86_400_000);

function sesion(numeroSesion: number, fechaProgramada = futuro) {
  return {
    numeroSesion,
    titulo: `Sesión ${numeroSesion}`,
    fechaProgramada,
    urlPresentacion: null,
    presentacionArchivoKey: null,
    urlGrabacion: null,
  };
}

function programa(overrides: Record<string, unknown> = {}) {
  return {
    id: 'p1',
    nombre: 'Programa 1',
    timezone: 'America/Bogota',
    totalSesionesEsperadas: null,
    bitacoraHabilitadaEn: null,
    presentacionDesdeSesion: null,
    empresa: { id: 'emp1', nombre: 'Acme' },
    sesiones: [sesion(1, pasado), sesion(2), sesion(3)],
    grupos: [],
    ...overrides,
  };
}

// Vínculos N:M SesionFormulario tal como los devuelve el select anidado del servicio.
function enSesiones(...numeros: number[]) {
  return numeros.map((n) => ({
    sesion: { id: `s${n}`, numeroSesion: n, titulo: `Sesión ${n}`, fechaProgramada: n === 1 ? pasado : futuro },
  }));
}

// Formulario genérico NO recurrente (una respuesta en total): la jornada (feedback), que se
// responde por sesión (HU-25 §C), tiene su propio bloque de tests al final.
function plantilla(overrides: Record<string, unknown> = {}) {
  return {
    id: 'pl-fb',
    nombre: 'Encuesta de salida',
    programaId: 'p1',
    tipoFormulario: 'diagnostico_final',
    sesiones: [],
    programa: { id: 'p1', nombre: 'Programa 1' },
    respuestas: [],
    ...overrides,
  };
}

// De una respuesta que se pide ANTES de su sesión (descubrimiento): sigue siendo pendiente aunque
// la sesión ligada sea futura. Sirve para probar la agrupación por sesión sin depender de fechas.
function previo(overrides: Record<string, unknown> = {}) {
  return plantilla({ nombre: 'Descubrimiento', tipoFormulario: 'descubrimiento', ...overrides });
}

function build(opts: { programas?: unknown[]; plantillas?: unknown[]; matriculas?: unknown[]; accesoDenegado?: boolean } = {}) {
  const prisma = {
    programa: { findMany: vi.fn().mockResolvedValue(opts.programas ?? [programa()]), findFirst: vi.fn() },
    plantillaFormulario: { findMany: vi.fn().mockResolvedValue(opts.plantillas ?? []) },
    participantePrograma: { findMany: vi.fn().mockResolvedValue(opts.matriculas ?? []) },
  };
  const scope = {
    programaScope: vi.fn().mockReturnValue({}),
    // HU-25 §D: el flujo (bloqueos) tiene su propio spec en tests/flujo; aquí, sin bloqueos.
    cargarFlujo: vi.fn().mockResolvedValue(null),
    assertProgramaAccessible: opts.accesoDenegado
      ? vi.fn().mockRejectedValue({ code: 'FORBIDDEN' })
      : vi.fn().mockResolvedValue(undefined),
  };
  const service = new PendientesEstudianteService(prisma as any, scope as any);
  const controller = new ActorSesionesController(prisma as any, scope as any, {} as any, service);
  return { controller, prisma, scope };
}

describe('GET estudiante/programas/:id/pendientes — agrupación (HU-13)', () => {
  it('la encuesta de inicio es la del programa (encuesta_inicio con su programa), no un formulario más', async () => {
    const encuesta = plantilla({ id: 'pl-enc', nombre: 'Encuesta', tipoFormulario: 'diagnostico_inicial' });
    const feedback = plantilla({ id: 'pl-fb' });
    const { controller } = build({ plantillas: [encuesta, feedback] });

    const r = await controller.pendientesPrograma('p1', ESTUDIANTE);
    expect(r.generales).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ tipo: 'encuesta_inicio', plantillaId: 'pl-enc', programaId: 'p1', programaNombre: 'Programa 1' }),
        expect.objectContaining({ tipo: 'formulario', plantillaId: 'pl-fb' }),
      ]),
    );
    expect(r.total).toBe(2);
  });

  it('con dos programas: una encuesta_inicio por programa; cada vista ve solo la suya', async () => {
    const encP1 = plantilla({ id: 'enc-p1', tipoFormulario: 'diagnostico_inicial' });
    const encP2 = plantilla({
      id: 'enc-p2',
      tipoFormulario: 'diagnostico_inicial',
      programaId: 'p2',
      programa: { id: 'p2', nombre: 'Programa 2' },
    });
    const { controller } = build({ plantillas: [encP1, encP2] });

    const r = await controller.pendientesPrograma('p1', ESTUDIANTE);
    expect(r.generales.map((p: any) => p.plantillaId)).toEqual(['enc-p1']);
    expect(r.total).toBe(1);
  });

  it('la consulta trae la encuesta de inicio también de programas en borrador; el resto solo de activos', async () => {
    const { controller, prisma } = build({ plantillas: [] });
    await controller.pendientesPrograma('p1', ESTUDIANTE);
    const where = prisma.plantillaFormulario.findMany.mock.calls[0][0].where;
    const [activos, encuesta] = where.OR;
    expect(activos.programa.is.AND[0]).toEqual({ estado: 'activo' });
    expect(encuesta.tipoFormulario).toBe('diagnostico_inicial');
    expect(encuesta.programa.is.AND[0]).toEqual({ estado: { in: ['borrador', 'activo'] } });
  });

  it('encuesta de inicio ya enviada en un programa no es pendiente', async () => {
    const enc = plantilla({ id: 'enc-p1', tipoFormulario: 'diagnostico_inicial', respuestas: [{ estado: 'submitted' }] });
    const { controller } = build({ plantillas: [enc] });
    const r = await controller.pendientesPrograma('p1', ESTUDIANTE);
    expect(r.total).toBe(0);
  });

  it('formulario ligado a la sesión 2 → porSesion', async () => {
    const { controller } = build({ plantillas: [previo({ sesiones: enSesiones(2) })] });
    const r = await controller.pendientesPrograma('p1', ESTUDIANTE);
    expect(r.generales).toEqual([]);
    expect(r.porSesion).toHaveLength(1);
    expect(r.porSesion[0]).toMatchObject({ numeroSesion: 2, titulo: 'Sesión 2', realizada: false });
    expect(r.porSesion[0].items[0]).toMatchObject({ plantillaId: 'pl-fb', sesiones: [{ numeroSesion: 2 }] });
  });

  it('formulario sin sesiones → generales', async () => {
    const { controller } = build({ plantillas: [plantilla()] });
    const r = await controller.pendientesPrograma('p1', ESTUDIANTE);
    expect(r.porSesion).toEqual([]);
    expect(r.generales).toHaveLength(1);
  });

  it('encuesta_inicio → siempre generales', async () => {
    const encuesta = plantilla({ id: 'pl-enc', tipoFormulario: 'diagnostico_inicial', sesiones: enSesiones(2) });
    const { controller } = build({ plantillas: [encuesta] });
    const r = await controller.pendientesPrograma('p1', ESTUDIANTE);
    expect(r.porSesion).toEqual([]);
    expect(r.generales).toMatchObject([{ tipo: 'encuesta_inicio', programaId: 'p1', sesiones: [] }]);
  });

  it('matricula → siempre generales', async () => {
    const { controller } = build({ matriculas: [{ programa: { id: 'p2', nombre: 'Otro' } }] });
    const r = await controller.pendientesPrograma('p1', ESTUDIANTE);
    expect(r.porSesion).toEqual([]);
    expect(r.generales).toMatchObject([{ tipo: 'matricula', programaId: 'p2', sesiones: [] }]);
  });

  it('entregable → siempre generales', async () => {
    const grupo = { nombre: 'G1', _count: { miembros: 3 }, respuestasFormulario: [], presentacionFinal: null, finalizadoEn: null };
    const { controller } = build({ programas: [programa({ bitacoraHabilitadaEn: new Date('2026-07-01'), grupos: [grupo] })] });
    const r = await controller.pendientesPrograma('p1', ESTUDIANTE);
    expect(r.porSesion).toEqual([]);
    expect(r.generales).toMatchObject([{ tipo: 'entregable', programaId: 'p1', sesiones: [] }]);
  });

  it('una sesión sin pendientes no aparece en porSesion', async () => {
    const { controller } = build({ plantillas: [previo({ sesiones: enSesiones(2) })] });
    const r = await controller.pendientesPrograma('p1', ESTUDIANTE);
    expect(r.porSesion.map((s: any) => s.numeroSesion)).toEqual([2]);
  });

  it('porSesion va ordenado por numeroSesion ascendente y marca realizada', async () => {
    const { controller } = build({
      plantillas: [
        previo({ id: 'a', sesiones: enSesiones(3) }),
        previo({ id: 'b', sesiones: enSesiones(1) }),
        previo({ id: 'c', sesiones: enSesiones(2) }),
      ],
    });
    const r = await controller.pendientesPrograma('p1', ESTUDIANTE);
    expect(r.porSesion.map((s: any) => s.numeroSesion)).toEqual([1, 2, 3]);
    expect(r.porSesion[0].realizada).toBe(true); // sesión 1 en el pasado
    expect(r.porSesion[1].realizada).toBe(false);
  });

  it('N:M: un formulario ligado a varias sesiones aparece en cada una', async () => {
    const { controller } = build({ plantillas: [previo({ sesiones: enSesiones(3, 2) })] });
    const r = await controller.pendientesPrograma('p1', ESTUDIANTE);
    expect(r.porSesion.map((s: any) => s.numeroSesion)).toEqual([2, 3]);
    expect(r.porSesion.every((s: any) => s.items[0].plantillaId === 'pl-fb')).toBe(true);
    expect(r.generales).toEqual([]);
  });

  it('total cuenta cada pendiente UNA vez aunque salga en varias sesiones', async () => {
    const encuesta = plantilla({ id: 'pl-enc', tipoFormulario: 'diagnostico_inicial' });
    const { controller } = build({
      plantillas: [
        encuesta,
        previo({ id: 'a', sesiones: enSesiones(2, 3) }),
        previo({ id: 'b', sesiones: enSesiones(2) }),
        plantilla({ id: 'c' }),
      ],
    });
    const r = await controller.pendientesPrograma('p1', ESTUDIANTE);
    expect(r.porSesion.find((s: any) => s.numeroSesion === 2).items).toHaveLength(2);
    expect(r.generales).toHaveLength(2); // encuesta + c
    expect(r.total).toBe(4); // enc, a, b, c — no 5
  });

  it('encuesta de salida ligada a una sesión que aún no empieza: todavía no es pendiente', async () => {
    const { controller } = build({ plantillas: [plantilla({ sesiones: enSesiones(3) })] });
    const r = await controller.pendientesPrograma('p1', ESTUDIANTE);
    expect(r.total).toBe(0);
  });

  it('encuesta de salida ligada a una sesión que ya empezó: es pendiente de esa sesión', async () => {
    const { controller } = build({ plantillas: [plantilla({ sesiones: enSesiones(1) })] });
    const r = await controller.pendientesPrograma('p1', ESTUDIANTE);
    expect(r.porSesion.map((x: any) => x.numeroSesion)).toEqual([1]);
  });

  it('un formulario ya enviado no es pendiente', async () => {
    const enviado = plantilla({ sesiones: enSesiones(2), respuestas: [{ estado: 'submitted' }] });
    const { controller } = build({ plantillas: [enviado] });
    const r = await controller.pendientesPrograma('p1', ESTUDIANTE);
    expect(r.total).toBe(0);
  });

  it('metadata de roles: solo estudiante', () => {
    expect(Reflect.getMetadata(ROLES_KEY, ActorSesionesController.prototype.pendientesPrograma)).toEqual(['estudiante']);
  });

  it('programa ajeno → 403 (FORBIDDEN) y no consulta pendientes', async () => {
    const { controller, prisma } = build({ accesoDenegado: true });
    await expect(controller.pendientesPrograma('ajeno', ESTUDIANTE)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(prisma.plantillaFormulario.findMany).not.toHaveBeenCalled();
  });
});

describe('HU-25 §C — la jornada (feedback) es un pendiente POR SESIÓN', () => {
  const hace = (dias: number) => new Date(Date.now() - dias * 86_400_000);
  const ligada = (n: number, fechaProgramada: Date) => ({
    sesion: { id: `s${n}`, numeroSesion: n, titulo: `Sesión ${n}`, fechaProgramada },
  });
  const jornada = (overrides: Record<string, unknown> = {}) =>
    plantilla({ id: 'pl-jor', nombre: 'Jornada', tipoFormulario: 'feedback', ...overrides });

  it('un pendiente por cada sesión ligada YA iniciada sin respuesta; las futuras no cuentan', async () => {
    const { controller } = build({
      plantillas: [jornada({ sesiones: [ligada(3, futuro), ligada(2, hace(1)), ligada(1, hace(8))] })],
    });
    const r = await controller.pendientesPrograma('p1', ESTUDIANTE);
    expect(r.total).toBe(2);
    expect(r.generales).toEqual([]);
    expect(r.porSesion.map((s: any) => s.numeroSesion)).toEqual([1, 2]);
    expect(r.porSesion[0].items).toEqual([
      expect.objectContaining({ tipo: 'formulario', plantillaId: 'pl-jor', sesionId: 's1', sesiones: [expect.objectContaining({ numeroSesion: 1 })] }),
    ]);
    expect(r.porSesion[1].items).toEqual([
      expect.objectContaining({ plantillaId: 'pl-jor', sesionId: 's2', sesiones: [expect.objectContaining({ numeroSesion: 2 })] }),
    ]);
  });

  it('la respuesta ENVIADA de una sesión solo resuelve esa sesión; un draft no resuelve nada', async () => {
    const { controller } = build({
      plantillas: [
        jornada({
          sesiones: [ligada(1, hace(8)), ligada(2, hace(1)), ligada(4, hace(2))],
          respuestas: [
            { estado: 'submitted', sesionId: 's1' },
            { estado: 'draft', sesionId: 's2' },
            { estado: 'submitted', sesionId: null }, // heredada (antes de HU-25): no es de ninguna sesión
          ],
        }),
      ],
    });
    const r = await controller.pendientesPrograma('p1', ESTUDIANTE);
    expect(r.porSesion.map((s: any) => s.numeroSesion)).toEqual([2, 4]);
    expect(r.total).toBe(2);
  });

  it('jornada sin sesiones ligadas → ningún pendiente', async () => {
    const { controller } = build({ plantillas: [jornada()] });
    const r = await controller.pendientesPrograma('p1', ESTUDIANTE);
    expect(r.total).toBe(0);
  });

  it('el resto de formularios no lleva sesionId', async () => {
    const { controller } = build({ plantillas: [plantilla({ sesiones: enSesiones(1) })] });
    const r = await controller.pendientesPrograma('p1', ESTUDIANTE);
    expect(r.porSesion[0].items[0].sesionId).toBeNull();
  });

  it('la consulta pide el id de las sesiones ligadas y el sesionId de las respuestas', async () => {
    const { controller, prisma } = build();
    await controller.pendientesPrograma('p1', ESTUDIANTE);
    const select = prisma.plantillaFormulario.findMany.mock.calls[0][0].select;
    expect(select.sesiones.select.sesion.select.id).toBe(true);
    expect(select.respuestas.select.sesionId).toBe(true);
  });
});
