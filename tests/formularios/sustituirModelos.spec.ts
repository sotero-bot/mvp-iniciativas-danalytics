/**
 * Encuesta de inicio: "Gemini" en los enunciados se sustituye en memoria por los
 * modelos de IA del programa (Programa.modelosIa). La BD no se toca y las opciones
 * de respuesta nunca cambian.
 */

import { describe, it, expect, vi } from 'vitest';

import {
  formatearModelos,
  sustituirModelos,
  sustituirModelosEnCampo,
} from '../../apps/api/src/modules/formularios/application/sustituir-modelos';
import { EstudianteFormulariosController } from '../../apps/api/src/modules/formularios/interfaces/estudiante-formularios.controller';

describe('formatearModelos', () => {
  it('lista disyuntiva localizada, en el orden del catálogo', () => {
    expect(formatearModelos(['gemini'], 'es')).toBe('Gemini');
    expect(formatearModelos(['chatgpt', 'gemini'], 'es')).toBe('Gemini o ChatGPT');
    expect(formatearModelos(['gemini', 'chatgpt', 'copilot'], 'es')).toBe('Gemini, ChatGPT o Microsoft Copilot');
    expect(formatearModelos(['gemini', 'chatgpt'], 'pt')).toBe('Gemini ou ChatGPT');
  });

  it('sin modelos válidos → null (el texto se deja tal cual)', () => {
    expect(formatearModelos([], 'es')).toBeNull();
    expect(formatearModelos(['inventado'], 'es')).toBeNull();
  });

  it('sin locale cae a español', () => {
    expect(formatearModelos(['gemini', 'claude'])).toBe('Gemini o Claude');
  });
});

describe('sustituirModelos', () => {
  it('reemplaza la palabra completa "Gemini", todas las apariciones', () => {
    expect(sustituirModelos('¿Tienes una cuenta en Gemini empresarial?', 'ChatGPT')).toBe(
      '¿Tienes una cuenta en ChatGPT empresarial?',
    );
    expect(sustituirModelos('Si no has usado Gemini… Gemini', 'Claude o Copilot')).toBe(
      'Si no has usado Claude o Copilot… Claude o Copilot',
    );
  });

  it('sin modelos o sin texto no cambia nada', () => {
    expect(sustituirModelos('Uso de Gemini', null)).toBe('Uso de Gemini');
    expect(sustituirModelos(null, 'ChatGPT')).toBeNull();
  });

  it('no toca palabras que solo contienen "Gemini"', () => {
    expect(sustituirModelos('Geminis y GeminiPro', 'ChatGPT')).toBe('Geminis y GeminiPro');
  });
});

describe('sustituirModelosEnCampo', () => {
  it('cambia etiqueta, descripción y sección, pero NO las opciones', () => {
    const campo = {
      id: 'c1',
      etiqueta: '¿Con qué frecuencia utilizas Gemini?',
      descripcion: 'Responde solo si usas Gemini.',
      configPublica: {
        seccion: 'Conocimientos y uso actual de Gemini',
        opciones: [{ valor: 'gemini', etiqueta: 'Gemini' }],
      },
    };
    const r = sustituirModelosEnCampo(campo, 'ChatGPT o Copilot');
    expect(r.etiqueta).toBe('¿Con qué frecuencia utilizas ChatGPT o Copilot?');
    expect(r.descripcion).toBe('Responde solo si usas ChatGPT o Copilot.');
    expect(r.configPublica.seccion).toBe('Conocimientos y uso actual de ChatGPT o Copilot');
    expect(r.configPublica.opciones).toEqual([{ valor: 'gemini', etiqueta: 'Gemini' }]);
    // No muta el original.
    expect(campo.etiqueta).toBe('¿Con qué frecuencia utilizas Gemini?');
  });
});

// ---------- getFormulario: resolución del programa y aplicación ----------

const ACTOR = { sub: 'est1', role: 'estudiante', empresaId: null } as any;

const CAMPOS = [
  {
    id: 'c1',
    campoPadreId: null,
    tipoCampo: 'opcion_multiple',
    etiqueta: '¿Tienes una cuenta en Gemini empresarial?',
    descripcion: null,
    esObligatorio: true,
    orden: 1,
    configJson: { seccion: 'Conocimientos y uso actual de Gemini', opciones: [{ valor: 'si', etiqueta: 'Sí' }] },
  },
  {
    id: 'c2',
    campoPadreId: null,
    tipoCampo: 'opcion_multiple',
    etiqueta: '¿Cuáles herramientas de IA generativa has usado?',
    descripcion: null,
    esObligatorio: false,
    orden: 2,
    configJson: { multiple: true, opciones: [{ valor: 'gemini', etiqueta: 'Gemini', score: 1 }] },
  },
];

function build(plantilla: Record<string, unknown>, programaFindFirst: ReturnType<typeof vi.fn>) {
  const prisma = {
    plantillaFormulario: {
      findUnique: vi.fn().mockResolvedValue({ nombre: 'Encuesta', descripcion: null, activa: true, ...plantilla }),
    },
    campoFormulario: { findMany: vi.fn().mockResolvedValue(CAMPOS) },
    respuestaFormulario: { findFirst: vi.fn().mockResolvedValue(null) },
    programa: { findFirst: programaFindFirst },
  };
  const scope = {
    assertProgramaAccessible: vi.fn().mockResolvedValue(undefined),
    programaScope: vi.fn().mockReturnValue({ participantes: { some: { usuarioId: 'est1' } } }),
  };
  const translations = { applyOverlay: vi.fn().mockResolvedValue({}) };
  return {
    controller: new EstudianteFormulariosController(prisma as any, scope as any, translations as any),
    prisma,
  };
}

const ENCUESTA_GLOBAL = { id: 'enc', programaId: null, tipoFormulario: 'diagnostico_inicial' };

describe('getFormulario — encuesta de inicio con modelos del programa', () => {
  it('con ?programaId accesible usa sus modelos; opciones intactas', async () => {
    const findFirst = vi.fn().mockResolvedValueOnce({ modelosIa: ['chatgpt', 'copilot'] });
    const { controller } = build(ENCUESTA_GLOBAL, findFirst);

    const r = await controller.getFormulario('enc', ACTOR, 'es', 'prog1');

    expect(r.campos[0].etiqueta).toBe('¿Tienes una cuenta en ChatGPT o Microsoft Copilot empresarial?');
    expect(r.campos[0].configPublica.seccion).toBe('Conocimientos y uso actual de ChatGPT o Microsoft Copilot');
    expect(r.campos[1].configPublica.opciones).toEqual([{ valor: 'gemini', etiqueta: 'Gemini' }]);
    // Solo lee programas dentro del scope del estudiante.
    const where = findFirst.mock.calls[0][0].where;
    expect(where.AND).toEqual(
      expect.arrayContaining([{ id: 'prog1' }, { participantes: { some: { usuarioId: 'est1' } } }]),
    );
    expect(findFirst).toHaveBeenCalledTimes(1);
  });

  it('programaId ajeno o sin modelos → cae al programa más reciente del estudiante', async () => {
    const findFirst = vi
      .fn()
      .mockResolvedValueOnce(null) // ?programaId no accesible
      .mockResolvedValueOnce({ modelosIa: ['claude'] });
    const { controller } = build(ENCUESTA_GLOBAL, findFirst);

    const r = await controller.getFormulario('enc', ACTOR, 'es', 'ajeno');

    expect(r.campos[0].etiqueta).toBe('¿Tienes una cuenta en Claude empresarial?');
    expect(findFirst.mock.calls[1][0].orderBy).toEqual({ createdAt: 'desc' });
  });

  it('sin ?programaId usa el más reciente; en pt la lista usa "ou"', async () => {
    const findFirst = vi.fn().mockResolvedValueOnce({ modelosIa: ['gemini', 'chatgpt'] });
    const { controller } = build(ENCUESTA_GLOBAL, findFirst);

    const r = await controller.getFormulario('enc', ACTOR, 'pt');

    expect(r.campos[0].etiqueta).toBe('¿Tienes una cuenta en Gemini ou ChatGPT empresarial?');
    expect(findFirst).toHaveBeenCalledTimes(1);
  });

  it('estudiante sin programas → el texto conserva "Gemini"', async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    const { controller } = build(ENCUESTA_GLOBAL, findFirst);

    const r = await controller.getFormulario('enc', ACTOR, 'es');

    expect(r.campos[0].etiqueta).toBe('¿Tienes una cuenta en Gemini empresarial?');
  });

  it('otros formularios (p. ej. feedback de programa) no se sustituyen ni consultan modelos', async () => {
    const findFirst = vi.fn();
    const { controller } = build({ id: 'fb', programaId: 'prog1', tipoFormulario: 'feedback' }, findFirst);

    const r = await controller.getFormulario('fb', ACTOR, 'es', 'prog1');

    expect(r.campos[0].etiqueta).toBe('¿Tienes una cuenta en Gemini empresarial?');
    expect(findFirst).not.toHaveBeenCalled();
  });
});
