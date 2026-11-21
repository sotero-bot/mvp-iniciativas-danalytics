/**
 * HU-25 §D — vínculo quiz → recurso que desbloquea (scripts/lib/quizzes-reto.ts), que el deploy
 * aplica en cada corrida (migrate:quizzes-reto) y el seed reutiliza.
 */
import { describe, it, expect, vi } from 'vitest';

import { QUIZZES_RETO, vincularQuizzesReto } from '../../scripts/lib/quizzes-reto';
import { QUIZ_BITACORA, QUIZ_PLANTILLA_PROYECTO } from '../../scripts/seed-formularios-flujo';

describe('QUIZZES_RETO', () => {
  it('el seed toma de aquí el nombre y el recurso de cada quiz', () => {
    expect(QUIZ_BITACORA).toMatchObject({ nombre: QUIZZES_RETO.bitacora.nombre, desbloquea: 'bitacora' });
    expect(QUIZ_PLANTILLA_PROYECTO).toMatchObject({
      nombre: QUIZZES_RETO.plantillaProyecto.nombre,
      desbloquea: 'plantilla_proyecto',
    });
  });
});

describe('vincularQuizzesReto', () => {
  it('solo rellena desbloquea donde es null: globales por nombre y copias por su global de origen', async () => {
    const updateMany = vi.fn().mockResolvedValueOnce({ count: 3 }).mockResolvedValueOnce({ count: 0 });
    const total = await vincularQuizzesReto({ plantillaFormulario: { updateMany } } as any);

    expect(total).toBe(3);
    expect(updateMany).toHaveBeenCalledTimes(2);
    const { nombre } = QUIZZES_RETO.bitacora;
    expect(updateMany.mock.calls[0][0]).toEqual({
      where: {
        tipoFormulario: 'quiz',
        desbloquea: null,
        OR: [{ nombre }, { snapshotDe: { is: { nombre, programaId: null, tipoFormulario: 'quiz' } } }],
      },
      data: { desbloquea: 'bitacora' },
    });
    expect(updateMany.mock.calls[1][0].data).toEqual({ desbloquea: 'plantilla_proyecto' });
  });
});
