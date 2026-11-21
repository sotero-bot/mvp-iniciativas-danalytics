/**
 * HU-25 §B (decisión 1) — envío de un quiz con reintentos ilimitados:
 * - se califica EN EL SERVIDOR;
 * - si falla, la respuesta queda en draft con lo enviado, intentos++ y la API responde
 *   200 { ok, estado: 'draft', aprobado: false, correctas, total, camposIncorrectos } sin revelar
 *   la opción correcta;
 * - si aprueba, pasa a submitted (intentos++ también) y queda cerrada (RESPUESTA_YA_ENVIADA);
 * - en un quiz no se calculan scores por dimensión (scoresPorDimensionJson = null).
 */

import { describe, it, expect, vi } from 'vitest';
import { Prisma } from '@prisma/client';

import { EstudianteFormulariosController } from '../../apps/api/src/modules/formularios/interfaces/estudiante-formularios.controller';

const ACTOR = { sub: 'est1', role: 'estudiante', empresaId: null } as any;

const QUIZ = {
  id: 'qz1',
  programaId: 'prog1',
  tipoFormulario: 'quiz',
  nombre: 'Quiz bitácora',
  descripcion: null,
  activa: true,
  videoUrl: null,
};

const CAMPOS = [
  {
    id: 'q1',
    tipoCampo: 'opcion_multiple',
    dimension: 'conocimiento',
    esObligatorio: true,
    campoPadreId: null,
    configJson: {
      opciones: [
        { valor: 'a', etiqueta: 'A', score: 1 },
        { valor: 'b', etiqueta: 'B', score: 1, correcta: true },
      ],
      multiple: false,
    },
  },
  {
    id: 'q2',
    tipoCampo: 'opcion_multiple',
    dimension: null,
    esObligatorio: true,
    campoPadreId: null,
    configJson: {
      opciones: [
        { valor: 'x', etiqueta: 'X', correcta: true },
        { valor: 'y', etiqueta: 'Y' },
        { valor: 'z', etiqueta: 'Z', correcta: true },
      ],
      multiple: true,
    },
  },
];

function build(existente: any = null) {
  const prisma = {
    sesion: { findMany: vi.fn().mockResolvedValue([]) },
    plantillaFormulario: { findUnique: vi.fn().mockResolvedValue(QUIZ) },
    campoFormulario: { findMany: vi.fn().mockResolvedValue(CAMPOS) },
    respuestaFormulario: {
      findFirst: vi.fn().mockResolvedValue(existente),
      create: vi.fn().mockImplementation(({ data }: any) => Promise.resolve(data)),
      update: vi.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: 'r1', ...data })),
    },
  };
  const scope = { assertProgramaAccessible: vi.fn().mockResolvedValue(undefined), assertRequisitosCumplidos: vi.fn().mockResolvedValue(undefined), cargarFlujo: vi.fn().mockResolvedValue(null) };
  const controller = new EstudianteFormulariosController(prisma as any, scope as any, { applyOverlay: vi.fn() } as any);
  return { controller, prisma };
}

describe('EstudianteFormulariosController.submit — quiz (HU-25 §B)', () => {
  it('primer envío fallido → crea la respuesta en draft con los datos, intentos = 1, sin scores', async () => {
    const { controller, prisma } = build();
    const datos = { q1: 'a', q2: ['x', 'z'] };
    const res = await controller.submit('qz1', { datos }, ACTOR);

    expect(res).toEqual({
      ok: true,
      estado: 'draft',
      aprobado: false,
      correctas: 1,
      total: 2,
      camposIncorrectos: ['q1'],
    });
    // Nunca revela cuál es la opción correcta.
    expect(JSON.stringify(res)).not.toContain('correcta"');
    expect(JSON.stringify(res)).not.toMatch(/"b"|"x"|"z"/);

    const creado = prisma.respuestaFormulario.create.mock.calls[0][0].data;
    expect(creado).toMatchObject({
      plantillaId: 'qz1',
      programaId: 'prog1',
      usuarioRespondienteId: 'est1',
      estado: 'draft',
      intentos: 1,
      datosRespuestaJson: datos,
      enviadoEn: null,
    });
    expect(creado.scoresPorDimensionJson).toBe(Prisma.DbNull);
  });

  it('reintento tras un fallo (draft con intentos) → si vuelve a fallar sigue en draft e incrementa intentos', async () => {
    const { controller, prisma } = build({ id: 'r1', estado: 'draft', intentos: 1, datosRespuestaJson: {} });
    const res = await controller.submit('qz1', { datos: { q1: 'b', q2: ['x'] } }, ACTOR);

    expect(res).toMatchObject({ estado: 'draft', aprobado: false, correctas: 1, total: 2, camposIncorrectos: ['q2'] });
    const call = prisma.respuestaFormulario.update.mock.calls[0][0];
    expect(call.where).toEqual({ id: 'r1' });
    expect(call.data).toMatchObject({ estado: 'draft', intentos: { increment: 1 }, datosRespuestaJson: { q1: 'b', q2: ['x'] } });
    expect(prisma.respuestaFormulario.create).not.toHaveBeenCalled();
  });

  it('reintento que aprueba → submitted, intentos++, aprobado: true, sin scores por dimensión', async () => {
    const { controller, prisma } = build({ id: 'r1', estado: 'draft', intentos: 2, datosRespuestaJson: {} });
    const res = await controller.submit('qz1', { datos: { q1: 'b', q2: ['z', 'x'] } }, ACTOR);

    expect(res).toEqual({
      ok: true,
      estado: 'submitted',
      enviadoEn: expect.any(Date),
      aprobado: true,
      correctas: 2,
      total: 2,
    });
    const data = prisma.respuestaFormulario.update.mock.calls[0][0].data;
    expect(data).toMatchObject({ estado: 'submitted', intentos: { increment: 1 }, enviadoEn: expect.any(Date) });
    expect(data.scoresPorDimensionJson).toBe(Prisma.DbNull);
  });

  it('aprobado al primer intento → crea la respuesta submitted con intentos = 1', async () => {
    const { controller, prisma } = build();
    const res = await controller.submit('qz1', { datos: { q1: 'b', q2: ['x', 'z'] } }, ACTOR);
    expect(res).toMatchObject({ estado: 'submitted', aprobado: true });
    expect(prisma.respuestaFormulario.create.mock.calls[0][0].data).toMatchObject({ estado: 'submitted', intentos: 1 });
  });

  it('quiz ya aprobado → RESPUESTA_YA_ENVIADA (queda cerrado)', async () => {
    const { controller, prisma } = build({ id: 'r1', estado: 'submitted', intentos: 3 });
    await expect(controller.submit('qz1', { datos: { q1: 'b', q2: ['x', 'z'] } }, ACTOR)).rejects.toMatchObject({
      code: 'RESPUESTA_YA_ENVIADA',
    });
    expect(prisma.respuestaFormulario.update).not.toHaveBeenCalled();
  });

  it('tras un fallo el estudiante puede seguir guardando el draft (no queda bloqueado)', async () => {
    const { controller, prisma } = build({ id: 'r1', estado: 'draft', intentos: 1 });
    await controller.saveDraft('qz1', { datos: { q1: 'b' } }, ACTOR);
    expect(prisma.respuestaFormulario.update).toHaveBeenCalled();
  });
});
