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

function build(plantilla: Record<string, unknown>, programaFindUnique: ReturnType<typeof vi.fn>) {
  const prisma = {
    plantillaFormulario: {
      findUnique: vi.fn().mockResolvedValue({ nombre: 'Encuesta', descripcion: null, activa: true, ...plantilla }),
    },
    campoFormulario: { findMany: vi.fn().mockResolvedValue(CAMPOS) },
    respuestaFormulario: { findFirst: vi.fn().mockResolvedValue(null) },
    programa: { findUnique: programaFindUnique },
    // HU-25 §C: la jornada (feedback) se abre con la sesión (ya iniciada) a la que corresponde.
    sesion: {
      findFirst: vi.fn().mockResolvedValue({ id: 's1', numeroSesion: 1, titulo: 'S1', fechaProgramada: new Date(0) }),
      findMany: vi.fn().mockResolvedValue([]),
    },
  };
  const scope = { assertProgramaAccessible: vi.fn().mockResolvedValue(undefined), assertRequisitosCumplidos: vi.fn().mockResolvedValue(undefined), cargarFlujo: vi.fn().mockResolvedValue(null) };
  const translations = { applyOverlay: vi.fn().mockResolvedValue({}) };
  return {
    controller: new EstudianteFormulariosController(prisma as any, scope as any, translations as any),
    prisma,
    scope,
  };
}

// La encuesta de inicio es el snapshot `diagnostico_inicial` de cada programa.
const ENCUESTA_PROG1 = { id: 'enc', programaId: 'prog1', tipoFormulario: 'diagnostico_inicial' };

describe('getFormulario — encuesta de inicio con los modelos de SU programa', () => {
  it('usa los modelos del programa dueño de la encuesta; opciones intactas', async () => {
    const findUnique = vi.fn().mockResolvedValue({ modelosIa: ['chatgpt', 'copilot'] });
    const { controller, scope } = build(ENCUESTA_PROG1, findUnique);

    const r = await controller.getFormulario('enc', ACTOR, 'es');

    expect(scope.assertProgramaAccessible).toHaveBeenCalledWith(expect.anything(), ACTOR, 'prog1');
    expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'prog1' } }));
    expect(r.campos[0].etiqueta).toBe('¿Tienes una cuenta en ChatGPT o Microsoft Copilot empresarial?');
    expect(r.campos[0].configPublica.seccion).toBe('Conocimientos y uso actual de ChatGPT o Microsoft Copilot');
    expect(r.campos[1].configPublica.opciones).toEqual([{ valor: 'gemini', etiqueta: 'Gemini' }]);
  });

  it('dos programas con modelos distintos → cada encuesta muestra los suyos', async () => {
    const a = build(ENCUESTA_PROG1, vi.fn().mockResolvedValue({ modelosIa: ['claude'] }));
    const b = build(
      { id: 'enc2', programaId: 'prog2', tipoFormulario: 'diagnostico_inicial' },
      vi.fn().mockResolvedValue({ modelosIa: ['gemini'] }),
    );
    expect((await a.controller.getFormulario('enc', ACTOR, 'es')).campos[0].etiqueta).toBe(
      '¿Tienes una cuenta en Claude empresarial?',
    );
    expect((await b.controller.getFormulario('enc2', ACTOR, 'es')).campos[0].etiqueta).toBe(
      '¿Tienes una cuenta en Gemini empresarial?',
    );
  });

  it('en pt la lista usa "ou"', async () => {
    const { controller } = build(ENCUESTA_PROG1, vi.fn().mockResolvedValue({ modelosIa: ['gemini', 'chatgpt'] }));
    const r = await controller.getFormulario('enc', ACTOR, 'pt');
    expect(r.campos[0].etiqueta).toBe('¿Tienes una cuenta en Gemini ou ChatGPT empresarial?');
  });

  it('programa sin modelos → el texto conserva "Gemini"', async () => {
    const { controller } = build(ENCUESTA_PROG1, vi.fn().mockResolvedValue({ modelosIa: [] }));
    const r = await controller.getFormulario('enc', ACTOR, 'es');
    expect(r.campos[0].etiqueta).toBe('¿Tienes una cuenta en Gemini empresarial?');
  });

  // HU-25 §F: la encuesta de salida y la jornada también nombran "Gemini".
  it('encuesta de salida (diagnostico_final): enunciados con los modelos del programa', async () => {
    const { controller } = build(
      { id: 'sal', programaId: 'prog1', tipoFormulario: 'diagnostico_final' },
      vi.fn().mockResolvedValue({ modelosIa: ['gemini', 'claude'] }),
    );
    const r = await controller.getFormulario('sal', ACTOR, 'es');
    expect(r.campos[0].etiqueta).toBe('¿Tienes una cuenta en Gemini o Claude empresarial?');
    expect(r.campos[1].configPublica.opciones).toEqual([{ valor: 'gemini', etiqueta: 'Gemini' }]);
  });

  it('jornada (feedback): también el nombre y la descripción de la plantilla', async () => {
    const { controller } = build(
      { id: 'fb', programaId: 'prog1', tipoFormulario: 'feedback', nombre: 'Evaluación', descripcion: 'Curso de Gemini' },
      vi.fn().mockResolvedValue({ modelosIa: ['claude'] }),
    );
    const r = await controller.getFormulario('fb', ACTOR, 'es', 's1');
    expect(r.descripcion).toBe('Curso de Claude');
    expect(r.campos[0].etiqueta).toBe('¿Tienes una cuenta en Claude empresarial?');
  });

  it('cualquier otro formulario del programa (p. ej. quiz) también adapta sus enunciados, no sus opciones', async () => {
    const { controller } = build(
      { id: 'qz', programaId: 'prog1', tipoFormulario: 'quiz' },
      vi.fn().mockResolvedValue({ modelosIa: ['claude'] }),
    );

    const r = await controller.getFormulario('qz', ACTOR, 'es');

    expect(r.campos[0].etiqueta).toBe('¿Tienes una cuenta en Claude empresarial?');
    expect(r.campos[1].configPublica.opciones).toEqual([{ valor: 'gemini', etiqueta: 'Gemini' }]);
  });
});
