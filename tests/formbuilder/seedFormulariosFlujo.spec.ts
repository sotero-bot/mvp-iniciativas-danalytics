/**
 * HU-25 paso 6 — Seed de las plantillas globales del flujo de formularios
 * (scripts/seed-formularios-flujo.ts), réplica de los Google Forms exportados en
 * `_tareas_realizar/formularios/formularios_nuevos/contenido/`.
 *
 * Se validan los DATOS del seed (sin BD) y la idempotencia por (tipoFormulario, nombre)
 * con un prisma mockeado.
 */

import { describe, it, expect, vi } from 'vitest';

import {
  DESCUBRIMIENTO,
  JORNADA,
  QUIZ_BITACORA,
  QUIZ_PLANTILLA_PROYECTO,
  RETO_IA,
  DIAGNOSTICO_FINAL,
  SATISFACCION,
  PLANTILLAS_FLUJO,
  sembrarPlantilla,
  CampoFlujoSeed,
} from '../../scripts/seed-formularios-flujo';
import {
  validarConfigCampo,
  derivarConfigPublica,
  OpcionCampo,
} from '../../apps/api/src/modules/formularios/application/form-config';

const opcionesDe = (campo: CampoFlujoSeed): OpcionCampo[] =>
  (campo.configJson?.opciones ?? []) as OpcionCampo[];

describe('seed-formularios-flujo — definiciones', () => {
  it('cubre las piezas 2, 3, 4a, 4b, 5, 7 y 8 con su tipo (la 1 vive en seed-diagnostico-inicial)', () => {
    expect(PLANTILLAS_FLUJO.map(p => p.tipoFormulario)).toEqual([
      'descubrimiento',
      'feedback',
      'quiz',
      'quiz',
      'reto_ia',
      'diagnostico_final',
      'satisfaccion',
    ]);
    expect(PLANTILLAS_FLUJO.some(p => p.tipoFormulario === 'diagnostico_inicial')).toBe(false);
    expect(DESCUBRIMIENTO.tipoFormulario).toBe('descubrimiento');
    expect(JORNADA.tipoFormulario).toBe('feedback');
    expect(QUIZ_BITACORA.tipoFormulario).toBe('quiz');
    expect(QUIZ_PLANTILLA_PROYECTO.tipoFormulario).toBe('quiz');
    expect(RETO_IA.tipoFormulario).toBe('reto_ia');
    expect(DIAGNOSTICO_FINAL.tipoFormulario).toBe('diagnostico_final');
    expect(SATISFACCION.tipoFormulario).toBe('satisfaccion');
  });

  it('los nombres son únicos (clave de idempotencia junto con el tipo)', () => {
    const claves = PLANTILLAS_FLUJO.map(p => `${p.tipoFormulario}::${p.nombre}`);
    expect(new Set(claves).size).toBe(claves.length);
    expect(JORNADA.nombre).toBe('Evaluación de la jornada');
  });

  it('todos los campos pasan validarConfigCampo con el tipo de su plantilla (CAMPO_CONFIG_INVALIDA)', () => {
    for (const plantilla of PLANTILLAS_FLUJO) {
      expect(plantilla.campos.length, plantilla.nombre).toBeGreaterThan(0);
      for (const campo of plantilla.campos) {
        expect(
          () => validarConfigCampo(campo.tipoCampo, campo.configJson ?? {}, plantilla.tipoFormulario),
          `${plantilla.nombre} → "${campo.etiqueta}"`,
        ).not.toThrow();
      }
    }
  });

  it('ningún campo pide correo, nombre ni cargo (el respondiente ya está autenticado)', () => {
    for (const plantilla of PLANTILLAS_FLUJO) {
      for (const campo of plantilla.campos) {
        const etiqueta = campo.etiqueta.toLowerCase();
        expect(etiqueta, plantilla.nombre).not.toMatch(/correo|e-?mail/);
        expect(etiqueta, plantilla.nombre).not.toMatch(/^nombre( completo)?$/);
        expect(etiqueta, plantilla.nombre).not.toMatch(/^cargo$/);
      }
    }
  });

  it('las opciones de cada opcion_multiple tienen valores únicos y no incluyen "Other"', () => {
    for (const plantilla of PLANTILLAS_FLUJO) {
      for (const campo of plantilla.campos.filter(c => c.tipoCampo === 'opcion_multiple')) {
        const opciones = opcionesDe(campo);
        const valores = opciones.map(o => o.valor);
        expect(new Set(valores).size, `${plantilla.nombre} → "${campo.etiqueta}"`).toBe(valores.length);
        for (const op of opciones) {
          expect(op.etiqueta, `${plantilla.nombre} → "${campo.etiqueta}"`).not.toMatch(/^(other|otro)\b/i);
        }
      }
    }
  });

  it('las secciones aparecen una sola vez por plantilla (agrupador §2.0 #3)', () => {
    for (const plantilla of PLANTILLAS_FLUJO) {
      const secciones = plantilla.campos
        .map(c => c.configJson?.seccion)
        .filter(Boolean) as string[];
      expect(new Set(secciones).size, plantilla.nombre).toBe(secciones.length);
    }
  });

  it('las escalas 1-5 se cargan como likert', () => {
    for (const plantilla of PLANTILLAS_FLUJO) {
      for (const campo of plantilla.campos.filter(c => c.tipoCampo === 'likert')) {
        expect(campo.configJson?.min, campo.etiqueta).toBe(1);
        expect(campo.configJson?.max, campo.etiqueta).toBe(5);
      }
    }
    expect(JORNADA.campos.filter(c => c.tipoCampo === 'likert')).toHaveLength(2);
    expect(SATISFACCION.campos.filter(c => c.tipoCampo === 'likert')).toHaveLength(3);
    expect(DIAGNOSTICO_FINAL.campos.filter(c => c.tipoCampo === 'likert')).toHaveLength(6);
  });
});

describe('seed-formularios-flujo — quizzes (HU-25 §B)', () => {
  it.each([
    ['bitácora', QUIZ_BITACORA, 5],
    ['plantilla del proyecto', QUIZ_PLANTILLA_PROYECTO, 4],
  ])('quiz de %s: %#', (_nombre, quiz, preguntas) => {
    expect(quiz.campos).toHaveLength(preguntas);
    for (const campo of quiz.campos) {
      expect(campo.tipoCampo).toBe('opcion_multiple');
      expect(campo.esObligatorio).toBe(true);
      expect(campo.configJson?.multiple ?? false).toBe(false);
      const correctas = opcionesDe(campo).filter(o => o.correcta === true);
      expect(correctas, campo.etiqueta).toHaveLength(1);
      // Sin dimensión ni score: un quiz se califica por acierto, no puntúa por dimensión.
      expect(campo.dimension, campo.etiqueta).toBeUndefined();
      expect(JSON.stringify(campo.configJson), campo.etiqueta).not.toContain('score');
    }
  });

  it('marca como correcta la opción que indica el Google Form', () => {
    const correctaDe = (campo: CampoFlujoSeed) => opcionesDe(campo).find(o => o.correcta)?.etiqueta;
    expect(correctaDe(QUIZ_BITACORA.campos[0])).toBe('Falso, se empieza a diligenciar para la sesión 2');
    expect(correctaDe(QUIZ_BITACORA.campos[4])).toBe('Más de una');
    expect(correctaDe(QUIZ_PLANTILLA_PROYECTO.campos[0])).toBe('Falso');
    expect(correctaDe(QUIZ_PLANTILLA_PROYECTO.campos[2])).toBe(
      'Integrantes, Importancia del proyecto y Situación actual.',
    );
  });

  it('la respuesta correcta nunca llega al estudiante (derivarConfigPublica)', () => {
    for (const quiz of [QUIZ_BITACORA, QUIZ_PLANTILLA_PROYECTO]) {
      for (const campo of quiz.campos) {
        expect(JSON.stringify(derivarConfigPublica(campo.tipoCampo, campo.configJson))).not.toContain('correcta');
      }
    }
  });

  it('solo los quizzes llevan "correcta"', () => {
    for (const plantilla of PLANTILLAS_FLUJO.filter(p => p.tipoFormulario !== 'quiz')) {
      expect(JSON.stringify(plantilla.campos), plantilla.nombre).not.toContain('correcta');
    }
  });
});

describe('seed-formularios-flujo — contenido', () => {
  it('la jornada nombra a Gemini, no a Microsoft Copilot (HU-25 §F)', () => {
    const texto = JSON.stringify(JORNADA);
    expect(texto).toContain('Gemini');
    expect(texto).not.toContain('Copilot');
  });

  it('el descubrimiento conserva sus preguntas sin la identificación (12 del Google Form − correo, nombre y cargo)', () => {
    expect(DESCUBRIMIENTO.campos).toHaveLength(9);
    expect(DESCUBRIMIENTO.campos.every(c => c.esObligatorio === true)).toBe(true);
  });

  it('la encuesta de salida reutiliza las dimensiones del ingreso para comparar la evolución', () => {
    const dimensiones = DIAGNOSTICO_FINAL.campos.map(c => c.dimension).filter(Boolean);
    expect(dimensiones).toEqual(expect.arrayContaining(['comprension', 'prompting', 'aplicacion', 'valor_percibido']));
  });

  it('la satisfacción incluye el permiso del testimonio y el testimonio opcional', () => {
    const permiso = SATISFACCION.campos.find(c => /permiso/i.test(c.etiqueta));
    expect(permiso?.tipoCampo).toBe('opcion_multiple');
    expect(permiso?.esObligatorio).toBe(true);
    const testimonio = SATISFACCION.campos.find(c => c.etiqueta === 'Testimonio');
    expect(testimonio?.tipoCampo).toBe('texto_largo');
    expect(testimonio?.esObligatorio ?? false).toBe(false);
  });

  it('el reto IA es individual: no pide postular varias ideas por formulario (decisión 3)', () => {
    expect(RETO_IA.descripcion).not.toMatch(/un formulario por cada idea/i);
    const multiples = RETO_IA.campos.filter(c => c.configJson?.multiple === true);
    expect(multiples.map(c => c.etiqueta)).toEqual(['¿Qué dificultades tiene hoy esta actividad?']);
  });
});

describe('seed-formularios-flujo — idempotencia por (tipoFormulario, nombre)', () => {
  function mockDb(existente: unknown, otrasActivas: unknown[] = []) {
    const tx = {
      plantillaFormulario: { create: vi.fn().mockResolvedValue({ id: 'p-1' }) },
      campoFormulario: { create: vi.fn().mockResolvedValue({ id: 'c-1' }) },
    };
    const db = {
      plantillaFormulario: {
        findFirst: vi.fn().mockResolvedValue(existente),
        findMany: vi.fn().mockResolvedValue(otrasActivas),
        updateMany: vi.fn().mockResolvedValue({ count: otrasActivas.length }),
      },
      $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    return { db, tx };
  }

  it('HU-25 §A: al sembrar la jornada real retira (activa=false) las otras globales activas de su tipo', async () => {
    const prueba = { id: 'fb-prueba', nombre: 'Diagnóstico Final', version: 1 };
    const { db } = mockDb(null, [prueba]);
    await sembrarPlantilla(db as never, JORNADA);
    expect(db.plantillaFormulario.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { programaId: null, tipoFormulario: 'feedback', activa: true, id: { not: 'p-1' } },
      }),
    );
    expect(db.plantillaFormulario.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['fb-prueba'] } },
      data: { activa: false },
    });
  });

  it('también retira las de prueba si la real ya existía (re-ejecutar el seed corrige el catálogo)', async () => {
    const { db, tx } = mockDb({ id: 'ya', nombre: SATISFACCION.nombre, version: 1, _count: { campos: 3 } }, [{ id: 'sat-prueba', nombre: 'X', version: 1 }]);
    await sembrarPlantilla(db as never, SATISFACCION);
    expect(tx.plantillaFormulario.create).not.toHaveBeenCalled();
    expect(db.plantillaFormulario.findMany.mock.calls[0][0].where).toMatchObject({ tipoFormulario: 'satisfaccion', id: { not: 'ya' } });
    expect(db.plantillaFormulario.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['sat-prueba'] } }, data: { activa: false } });
  });

  it('sin otras activas del tipo no actualiza nada', async () => {
    const { db } = mockDb(null, []);
    await sembrarPlantilla(db as never, DIAGNOSTICO_FINAL);
    expect(db.plantillaFormulario.updateMany).not.toHaveBeenCalled();
  });

  it('los quizzes conviven (varios por programa): nunca retira otras globales de quiz', async () => {
    const { db } = mockDb(null, [{ id: 'otro-quiz', nombre: 'Q', version: 1 }]);
    await sembrarPlantilla(db as never, QUIZ_BITACORA);
    expect(db.plantillaFormulario.findMany).not.toHaveBeenCalled();
    expect(db.plantillaFormulario.updateMany).not.toHaveBeenCalled();
  });

  it('si ya existe una global activa con ese tipo y nombre, la salta sin tocar nada', async () => {
    const { db, tx } = mockDb({ id: 'ya', nombre: JORNADA.nombre, version: 1, _count: { campos: 3 } });
    const resultado = await sembrarPlantilla(db as never, JORNADA);
    expect(resultado).toBe('existente');
    expect(db.plantillaFormulario.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { programaId: null, tipoFormulario: 'feedback', nombre: JORNADA.nombre, activa: true },
      }),
    );
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(tx.plantillaFormulario.create).not.toHaveBeenCalled();
  });

  it('si no existe, crea la plantilla global y sus campos en orden', async () => {
    const { db, tx } = mockDb(null);
    const resultado = await sembrarPlantilla(db as never, QUIZ_PLANTILLA_PROYECTO);
    expect(resultado).toBe('creada');
    expect(tx.plantillaFormulario.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        programaId: null,
        tipoFormulario: 'quiz',
        nombre: QUIZ_PLANTILLA_PROYECTO.nombre,
        activa: true,
      }),
    });
    expect(tx.campoFormulario.create).toHaveBeenCalledTimes(4);
    const ordenes = tx.campoFormulario.create.mock.calls.map(([arg]) => arg.data.orden);
    expect(ordenes).toEqual([1, 2, 3, 4]);
    expect(tx.campoFormulario.create.mock.calls[0][0].data).toEqual(
      expect.objectContaining({ plantillaId: 'p-1', tipoCampo: 'opcion_multiple', esObligatorio: true, dimension: null }),
    );
  });
});
