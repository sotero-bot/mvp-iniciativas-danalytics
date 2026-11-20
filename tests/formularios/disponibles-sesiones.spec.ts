/**
 * HU-13: `GET /formularios/disponibles` indica a qué sesiones está ligado cada formulario,
 * para que el estudiante lo vea y lo responda también desde la sesión.
 */
import { describe, it, expect, vi } from 'vitest';
import 'reflect-metadata';

import { EstudianteFormulariosController } from '../../apps/api/src/modules/formularios/interfaces/estudiante-formularios.controller';

const PASADO = new Date(Date.now() - 86_400_000);
const FUTURO = new Date(Date.now() + 86_400_000);

const ESTUDIANTE = { sub: 'e1', userId: 'e1', role: 'estudiante' as const, empresaId: null };

function build(plantillas: unknown[]) {
  const prisma = { plantillaFormulario: { findMany: vi.fn().mockResolvedValue(plantillas) } };
  const scope = { programaScope: vi.fn().mockReturnValue({}) };
  return {
    controller: new EstudianteFormulariosController(prisma as any, scope as any, {} as any),
    prisma,
  };
}

// Formulario no recurrente (la jornada, por sesión, se prueba en respuestaPorSesion.spec.ts).
const base = {
  id: 'pl1',
  programaId: 'p1',
  programa: { id: 'p1', nombre: 'P1' },
  tipoFormulario: 'diagnostico_final',
  nombre: 'Encuesta de salida',
  descripcion: null,
  respuestas: [],
};

describe('GET formularios/disponibles — sesiones (HU-13)', () => {
  it('cada formulario trae sus sesiones ordenadas por número', async () => {
    const { controller } = build([
      {
        ...base,
        sesiones: [
          { sesion: { id: 's3', numeroSesion: 3, titulo: 'Tres', fechaProgramada: FUTURO } },
          { sesion: { id: 's2', numeroSesion: 2, titulo: 'Dos', fechaProgramada: PASADO } },
        ],
      },
    ]);
    const r = await controller.disponibles(ESTUDIANTE);
    // HU-25 §C: id, fecha e `iniciada` de cada sesión; el estado es el del formulario (una respuesta).
    expect(r[0].sesiones).toEqual([
      { id: 's2', numeroSesion: 2, titulo: 'Dos', fechaProgramada: PASADO, iniciada: true, estado: 'pendiente' },
      { id: 's3', numeroSesion: 3, titulo: 'Tres', fechaProgramada: FUTURO, iniciada: false, estado: 'pendiente' },
    ]);
    expect(r[0].recurrente).toBe(false);
  });

  it('sin vínculos → sesiones vacío', async () => {
    const { controller } = build([{ ...base, sesiones: [] }]);
    const r = await controller.disponibles(ESTUDIANTE);
    expect(r[0].sesiones).toEqual([]);
  });

  it('el select pide las sesiones ligadas', async () => {
    const { controller, prisma } = build([]);
    await controller.disponibles(ESTUDIANTE);
    const arg = prisma.plantillaFormulario.findMany.mock.calls[0][0];
    expect(arg.select.sesiones).toBeTruthy();
  });
});
