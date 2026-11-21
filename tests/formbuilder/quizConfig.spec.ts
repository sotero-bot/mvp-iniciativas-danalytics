/**
 * HU-25 §B — configuración de un quiz (solo admin):
 * - `OpcionCampo.correcta` vive en configJson (privado, RNF-04).
 * - En una plantilla `quiz`, todos los campos son `opcion_multiple` con al menos una opción
 *   correcta (exactamente una si multiple=false); si no, CAMPO_CONFIG_INVALIDA.
 * - `derivarConfigPublica` (lista blanca) nunca expone `correcta` al estudiante.
 */

import { describe, it, expect, vi } from 'vitest';

import {
  derivarConfigPublica,
  validarConfigCampo,
} from '../../apps/api/src/modules/formularios/application/form-config';
import { AdminFormulariosController } from '../../apps/api/src/modules/formularios/interfaces/admin-formularios.controller';
import { EstudianteFormulariosController } from '../../apps/api/src/modules/formularios/interfaces/estudiante-formularios.controller';

const CONFIG_SIMPLE = {
  opciones: [
    { valor: 'a', etiqueta: 'A' },
    { valor: 'b', etiqueta: 'B', correcta: true },
  ],
  multiple: false,
};

const invalida = expect.objectContaining({ code: 'CAMPO_CONFIG_INVALIDA' });

describe('validarConfigCampo con plantilla quiz (HU-25 §B)', () => {
  it('simple con exactamente una correcta pasa', () => {
    expect(validarConfigCampo('opcion_multiple', CONFIG_SIMPLE, 'quiz').opciones).toHaveLength(2);
  });

  it('múltiple con varias correctas pasa', () => {
    const config = {
      opciones: [
        { valor: 'a', etiqueta: 'A', correcta: true },
        { valor: 'b', etiqueta: 'B', correcta: true },
        { valor: 'c', etiqueta: 'C' },
      ],
      multiple: true,
    };
    expect(() => validarConfigCampo('opcion_multiple', config, 'quiz')).not.toThrow();
  });

  it('un campo que no es opcion_multiple → CAMPO_CONFIG_INVALIDA', () => {
    expect(() => validarConfigCampo('texto_corto', {}, 'quiz')).toThrowError(invalida);
    expect(() => validarConfigCampo('likert', { min: 1, max: 5 }, 'quiz')).toThrowError(invalida);
  });

  it('sin ninguna opción correcta → CAMPO_CONFIG_INVALIDA', () => {
    const config = { opciones: [{ valor: 'a', etiqueta: 'A' }], multiple: true };
    expect(() => validarConfigCampo('opcion_multiple', config, 'quiz')).toThrowError(invalida);
  });

  it('simple con dos correctas → CAMPO_CONFIG_INVALIDA', () => {
    const config = {
      opciones: [
        { valor: 'a', etiqueta: 'A', correcta: true },
        { valor: 'b', etiqueta: 'B', correcta: true },
      ],
    };
    expect(() => validarConfigCampo('opcion_multiple', config, 'quiz')).toThrowError(invalida);
  });

  it('"correcta" no booleana → CAMPO_CONFIG_INVALIDA (en cualquier plantilla)', () => {
    const config = { opciones: [{ valor: 'a', etiqueta: 'A', correcta: 'si' }] };
    expect(() => validarConfigCampo('opcion_multiple', config, 'quiz')).toThrowError(invalida);
    expect(() => validarConfigCampo('opcion_multiple', config)).toThrowError(invalida);
  });

  it('fuera de un quiz no exige respuesta correcta (sin regresión)', () => {
    expect(() =>
      validarConfigCampo('opcion_multiple', { opciones: [{ valor: 'a', etiqueta: 'A', score: 1 }] }, 'feedback'),
    ).not.toThrow();
    expect(validarConfigCampo('texto_corto', undefined, 'feedback')).toEqual({});
  });
});

describe('derivarConfigPublica nunca filtra "correcta" (RNF-04, HU-25 §B)', () => {
  it('la config pública de un quiz no contiene correcta ni score', () => {
    const publica = derivarConfigPublica('opcion_multiple', {
      ...CONFIG_SIMPLE,
      opciones: CONFIG_SIMPLE.opciones.map(o => ({ ...o, score: 1 })),
    });
    const json = JSON.stringify(publica);
    expect(json).not.toContain('correcta');
    expect(json).not.toContain('score');
    expect(publica).toEqual({
      opciones: [
        { valor: 'a', etiqueta: 'A' },
        { valor: 'b', etiqueta: 'B' },
      ],
      multiple: false,
    });
  });

  it('GET formularios/:id de un quiz: lo que recibe el estudiante no menciona la respuesta correcta', async () => {
    const prisma = {
      sesion: { findMany: vi.fn().mockResolvedValue([]) },
      plantillaFormulario: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'qz1',
          programaId: 'prog1',
          tipoFormulario: 'quiz',
          nombre: 'Quiz bitácora',
          descripcion: null,
          activa: true,
          videoUrl: null,
        }),
      },
      campoFormulario: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'c1',
            campoPadreId: null,
            tipoCampo: 'opcion_multiple',
            etiqueta: '¿Qué registra la bitácora?',
            descripcion: null,
            esObligatorio: true,
            orden: 1,
            configJson: CONFIG_SIMPLE,
          },
        ]),
      },
      respuestaFormulario: { findFirst: vi.fn().mockResolvedValue(null) },
      programa: { findUnique: vi.fn().mockResolvedValue(null) },
    };
    const scope = { assertProgramaAccessible: vi.fn().mockResolvedValue(undefined), assertRequisitosCumplidos: vi.fn().mockResolvedValue(undefined), cargarFlujo: vi.fn().mockResolvedValue(null) };
    const controller = new EstudianteFormulariosController(prisma as any, scope as any, { applyOverlay: vi.fn() } as any);
    const res = await controller.getFormulario('qz1', { sub: 'est1', role: 'estudiante' } as any);
    const json = JSON.stringify(res);
    expect(json).not.toContain('correcta');
    expect(json).not.toContain('configJson');
    expect(res.campos[0].configPublica).toEqual({
      opciones: [
        { valor: 'a', etiqueta: 'A' },
        { valor: 'b', etiqueta: 'B' },
      ],
      multiple: false,
    });
  });
});

describe('AdminFormulariosController — campos de un quiz (HU-25 §B)', () => {
  function build(tipoFormulario: string, campoExistente: any = null) {
    const prisma = {
      plantillaFormulario: {
        findUnique: vi.fn().mockResolvedValue({ id: 'qz1', tipoFormulario, _count: { respuestas: 0 } }),
      },
      campoFormulario: {
        findUnique: vi.fn().mockResolvedValue(campoExistente),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockImplementation(({ data }: any) => Promise.resolve(data)),
        update: vi.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: 'c1', ...data })),
      },
    };
    return { controller: new AdminFormulariosController(prisma as any, {} as any), prisma };
  }

  it('crear una pregunta de quiz sin respuesta correcta → CAMPO_CONFIG_INVALIDA', async () => {
    const { controller, prisma } = build('quiz');
    await expect(
      controller.createCampo('qz1', {
        tipoCampo: 'opcion_multiple' as any,
        etiqueta: 'P1',
        configJson: { opciones: [{ valor: 'a', etiqueta: 'A' }] },
      }),
    ).rejects.toMatchObject({ code: 'CAMPO_CONFIG_INVALIDA' });
    expect(prisma.campoFormulario.create).not.toHaveBeenCalled();
  });

  it('crear un campo de texto en un quiz → CAMPO_CONFIG_INVALIDA', async () => {
    const { controller } = build('quiz');
    await expect(
      controller.createCampo('qz1', { tipoCampo: 'texto_corto' as any, etiqueta: 'P1' }),
    ).rejects.toMatchObject({ code: 'CAMPO_CONFIG_INVALIDA' });
  });

  it('crear una pregunta de quiz válida guarda "correcta" en configJson (privado)', async () => {
    const { controller, prisma } = build('quiz');
    await controller.createCampo('qz1', {
      tipoCampo: 'opcion_multiple' as any,
      etiqueta: 'P1',
      configJson: CONFIG_SIMPLE,
    });
    const data = prisma.campoFormulario.create.mock.calls[0][0].data;
    expect(data.configJson.opciones[1]).toMatchObject({ valor: 'b', correcta: true });
  });

  it('editar una pregunta de quiz quitando la correcta → CAMPO_CONFIG_INVALIDA', async () => {
    const { controller, prisma } = build('quiz', {
      id: 'c1',
      plantillaId: 'qz1',
      tipoCampo: 'opcion_multiple',
      configJson: CONFIG_SIMPLE,
    });
    await expect(
      controller.updateCampo('c1', { configJson: { opciones: [{ valor: 'a', etiqueta: 'A' }] } }),
    ).rejects.toMatchObject({ code: 'CAMPO_CONFIG_INVALIDA' });
    expect(prisma.campoFormulario.update).not.toHaveBeenCalled();
  });

  it('en una plantilla que no es quiz, crear un campo de texto sigue funcionando', async () => {
    const { controller, prisma } = build('feedback');
    await controller.createCampo('qz1', { tipoCampo: 'texto_corto' as any, etiqueta: 'P1' });
    expect(prisma.campoFormulario.create).toHaveBeenCalled();
  });
});
