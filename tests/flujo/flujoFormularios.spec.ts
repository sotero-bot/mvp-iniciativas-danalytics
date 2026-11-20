/**
 * HU-25 §D — motor de bloqueos: catálogo y reglas puras (`shared/catalogos/flujo-formularios.ts`).
 */

import { describe, it, expect } from 'vitest';

import {
  REQUISITOS,
  TIPOS_BLOQUEANTES,
  bloqueoSesion,
  bloqueosPrograma,
  elegibleCertificado,
  faltanRecurso,
  type FlujoEstudiante,
  type PlantillaFlujo,
  type SesionFlujo,
} from '../../apps/api/src/shared/catalogos/flujo-formularios';

const NOW = Date.parse('2026-11-19T12:00:00Z');
const hace = (dias: number) => new Date(NOW - dias * 86_400_000);
const en = (dias: number) => new Date(NOW + dias * 86_400_000);

const enviada = (sesionId: string | null = null) => ({ estado: 'submitted', sesionId });
const borrador = (sesionId: string | null = null) => ({ estado: 'draft', sesionId });

function pl(id: string, tipoFormulario: PlantillaFlujo['tipoFormulario'], respuestas: PlantillaFlujo['respuestas'] = []): PlantillaFlujo {
  return { id, tipoFormulario, respuestas };
}

function ses(id: string, numeroSesion: number, tipo: SesionFlujo['tipo'], fechaProgramada: Date, plantillaIds: string[] = []): SesionFlujo {
  return { id, numeroSesion, tipo, fechaProgramada, plantillaIds };
}

function flujo(plantillas: PlantillaFlujo[], sesiones: SesionFlujo[] = []): FlujoEstudiante {
  return { plantillas, sesiones };
}

const ids = (fs: { plantillaId: string }[]) => fs.map((f) => f.plantillaId).sort();

describe('catálogo REQUISITOS', () => {
  it('fija las reglas de la sección D (sin material_post_reto: decisión abierta 1)', () => {
    expect(REQUISITOS).toEqual({
      formularios: ['diagnostico_inicial'],
      sesion_entendimiento: ['diagnostico_inicial', 'descubrimiento'],
      jornada: ['diagnostico_inicial', 'descubrimiento'],
      siguiente_sesion: ['feedback'],
      plantillas_grupo: ['quiz'],
      certificado: ['diagnostico_final', 'satisfaccion'],
    });
    expect(Object.keys(REQUISITOS)).not.toContain('material_post_reto');
  });

  it('tipos bloqueantes: los que gatean algo hoy (no reto_ia, ni los del certificado)', () => {
    expect([...TIPOS_BLOQUEANTES].sort()).toEqual(['descubrimiento', 'diagnostico_inicial', 'feedback', 'quiz']);
  });
});

describe('recurso formularios — la encuesta de ingreso bloquea todo', () => {
  it('bloqueado sin diagnostico_inicial enviado (un draft no cuenta)', () => {
    const f = flujo([pl('ini', 'diagnostico_inicial', [borrador()])]);
    expect(faltanRecurso(f, 'formularios', {}, NOW)).toEqual([
      { plantillaId: 'ini', tipoFormulario: 'diagnostico_inicial', sesionId: null },
    ]);
  });

  it('permitido con diagnostico_inicial enviado', () => {
    const f = flujo([pl('ini', 'diagnostico_inicial', [enviada()])]);
    expect(faltanRecurso(f, 'formularios', {}, NOW)).toEqual([]);
  });

  it('si el programa no tiene la plantilla requerida, no bloquea por ella', () => {
    expect(faltanRecurso(flujo([]), 'formularios', {}, NOW)).toEqual([]);
  });
});

describe('recurso jornada — exige ingreso + descubrimiento (decisión 4b)', () => {
  const base = (desc: PlantillaFlujo['respuestas']) => [
    pl('ini', 'diagnostico_inicial', [enviada()]),
    pl('desc', 'descubrimiento', desc),
    pl('jor', 'feedback'),
  ];

  it('bloqueada sin descubrimiento, aunque no haya sesiones de entendimiento', () => {
    const f = flujo(base([]), [ses('s1', 1, 'entrenamiento', hace(1), ['jor'])]);
    expect(ids(faltanRecurso(f, 'jornada', { sesionId: 's1' }, NOW))).toEqual(['desc']);
  });

  it('permitida con ingreso y descubrimiento enviados', () => {
    const f = flujo(base([enviada()]), [ses('s1', 1, 'entrenamiento', hace(1), ['jor'])]);
    expect(faltanRecurso(f, 'jornada', { sesionId: 's1' }, NOW)).toEqual([]);
  });

  it('la jornada de una sesión bloqueada por la cadena también se bloquea', () => {
    const f = flujo(base([enviada()]), [
      ses('s1', 1, 'entrenamiento', hace(8), ['jor']),
      ses('s2', 2, 'entrenamiento', hace(1), ['jor']),
    ]);
    expect(faltanRecurso(f, 'jornada', { sesionId: 's2' }, NOW)).toEqual([
      { plantillaId: 'jor', tipoFormulario: 'feedback', sesionId: 's1' },
    ]);
  });
});

describe('sesiones — entendimiento y cadena de entrenamiento', () => {
  const ini = (r = [enviada()]) => pl('ini', 'diagnostico_inicial', r);
  const desc = (r: PlantillaFlujo['respuestas'] = []) => pl('desc', 'descubrimiento', r);

  it('sin encuesta de ingreso, TODAS las sesiones quedan bloqueadas (acceso)', () => {
    const f = flujo([ini([]), desc()], [
      ses('s1', 1, 'entendimiento', hace(3)),
      ses('s2', 2, 'entrenamiento', hace(2)),
      ses('s3', 3, 'mentoria', hace(1)),
    ]);
    for (const id of ['s1', 's2', 's3']) {
      expect(ids(bloqueoSesion(f, id, NOW).acceso)).toContain('ini');
    }
  });

  it('entendimiento exige descubrimiento; entrenamiento y mentoría no', () => {
    const f = flujo([ini(), desc()], [
      ses('s1', 1, 'entendimiento', hace(3)),
      ses('s2', 2, 'entrenamiento', hace(2)),
      ses('s3', 3, 'mentoria', hace(1)),
    ]);
    expect(ids(bloqueoSesion(f, 's1', NOW).acceso)).toEqual(['desc']);
    expect(bloqueoSesion(f, 's2', NOW).acceso).toEqual([]);
    expect(bloqueoSesion(f, 's3', NOW).acceso).toEqual([]);
  });

  it('entendimiento con descubrimiento enviado → permitido', () => {
    const f = flujo([ini(), desc([enviada()])], [ses('s1', 1, 'entendimiento', hace(3))]);
    expect(bloqueoSesion(f, 's1', NOW)).toEqual({ acceso: [], material: [] });
  });

  it('entrenamiento N exige la jornada del entrenamiento ANTERIOR; entendimiento/mentoría no cortan la cadena', () => {
    const jor = pl('jor', 'feedback');
    const sesiones = [
      ses('s1', 1, 'entrenamiento', hace(10), ['jor']),
      ses('s2', 2, 'mentoria', hace(8)),
      ses('s3', 3, 'entendimiento', hace(6)),
      ses('s4', 4, 'entrenamiento', hace(4), ['jor']),
    ];
    const bloqueado = bloqueoSesion(flujo([ini(), desc([enviada()]), jor], sesiones), 's4', NOW);
    expect(bloqueado.acceso).toEqual([{ plantillaId: 'jor', tipoFormulario: 'feedback', sesionId: 's1' }]);

    const ok = bloqueoSesion(flujo([ini(), desc([enviada()]), pl('jor', 'feedback', [enviada('s1'), enviada('s4')])], sesiones), 's4', NOW);
    expect(ok.acceso).toEqual([]);
    // mentoría y entendimiento no entran en la cadena
    expect(bloqueoSesion(flujo([ini(), desc([enviada()]), jor], sesiones), 's2', NOW).acceso).toEqual([]);
  });

  it('la jornada de OTRA sesión no sirve: cuenta la respuesta con el sesionId de la anterior', () => {
    const f = flujo([ini(), pl('jor', 'feedback', [enviada('s2'), enviada(null)])], [
      ses('s1', 1, 'entrenamiento', hace(10), ['jor']),
      ses('s2', 2, 'entrenamiento', hace(4), ['jor']),
    ]);
    expect(bloqueoSesion(f, 's2', NOW).acceso).toEqual([{ plantillaId: 'jor', tipoFormulario: 'feedback', sesionId: 's1' }]);
  });

  it('si el entrenamiento anterior no tiene jornada ligada, no exige nada', () => {
    const f = flujo([ini(), pl('jor', 'feedback')], [
      ses('s1', 1, 'entrenamiento', hace(10), ['jor']),
      ses('s2', 2, 'entrenamiento', hace(6)),
      ses('s3', 3, 'entrenamiento', hace(2), ['jor']),
    ]);
    expect(bloqueoSesion(f, 's3', NOW).acceso).toEqual([]);
    expect(bloqueoSesion(f, 's2', NOW).acceso).toHaveLength(1); // s2 sí exige la de s1
  });

  it('el primer entrenamiento no tiene anterior: solo exige el ingreso', () => {
    const f = flujo([ini(), pl('jor', 'feedback')], [ses('s1', 1, 'entrenamiento', hace(2), ['jor'])]);
    expect(bloqueoSesion(f, 's1', NOW).acceso).toEqual([]);
  });

  it('una jornada que aún no se puede responder (sesión anterior futura) no bloquea', () => {
    const f = flujo([ini(), pl('jor', 'feedback')], [
      ses('s1', 1, 'entrenamiento', en(1), ['jor']),
      ses('s2', 2, 'entrenamiento', en(8), ['jor']),
    ]);
    expect(bloqueoSesion(f, 's2', NOW)).toEqual({ acceso: [], material: [] });
  });

  it('el material de un entrenamiento exige además SU propia jornada', () => {
    const sesiones = [ses('s1', 1, 'entrenamiento', hace(2), ['jor'])];
    const sin = bloqueoSesion(flujo([ini(), pl('jor', 'feedback')], sesiones), 's1', NOW);
    expect(sin.acceso).toEqual([]);
    expect(sin.material).toEqual([{ plantillaId: 'jor', tipoFormulario: 'feedback', sesionId: 's1' }]);

    const con = bloqueoSesion(flujo([ini(), pl('jor', 'feedback', [enviada('s1')])], sesiones), 's1', NOW);
    expect(con.material).toEqual([]);
  });

  it('el material incluye lo que bloquea el acceso', () => {
    const f = flujo([ini([])], [ses('s1', 1, 'mentoria', hace(2))]);
    expect(ids(bloqueoSesion(f, 's1', NOW).material)).toEqual(['ini']);
  });

  it('faltanRecurso(sesion / material_sesion) equivale a bloqueoSesion', () => {
    const f = flujo([ini(), pl('jor', 'feedback')], [ses('s1', 1, 'entrenamiento', hace(2), ['jor'])]);
    expect(faltanRecurso(f, 'sesion', { sesionId: 's1' }, NOW)).toEqual([]);
    expect(faltanRecurso(f, 'material_sesion', { sesionId: 's1' }, NOW)).toHaveLength(1);
  });

  it('sesión desconocida → sin requisitos de sesión (solo el ingreso)', () => {
    expect(bloqueoSesion(flujo([ini([])]), 'nope', NOW).acceso).toHaveLength(1);
  });
});

describe('recurso plantillas_grupo — TODOS los quizzes aprobados por el actor (decisión 5)', () => {
  it('bloqueado mientras falte algún quiz (un intento fallido queda en draft)', () => {
    const f = flujo([pl('q1', 'quiz', [enviada()]), pl('q2', 'quiz', [borrador()])]);
    expect(faltanRecurso(f, 'plantillas_grupo', {}, NOW)).toEqual([
      { plantillaId: 'q2', tipoFormulario: 'quiz', sesionId: null },
    ]);
  });

  it('permitido con todos los quizzes aprobados', () => {
    const f = flujo([pl('q1', 'quiz', [enviada()]), pl('q2', 'quiz', [enviada()])]);
    expect(faltanRecurso(f, 'plantillas_grupo', {}, NOW)).toEqual([]);
  });

  it('sin quizzes en el programa → no bloquea', () => {
    expect(faltanRecurso(flujo([pl('ini', 'diagnostico_inicial')]), 'plantillas_grupo', {}, NOW)).toEqual([]);
  });
});

describe('elegibleCertificado (HU-07, sin endpoint)', () => {
  const plantillas = (df: PlantillaFlujo['respuestas'], sat: PlantillaFlujo['respuestas']) => [
    pl('df', 'diagnostico_final', df),
    pl('sat', 'satisfaccion', sat),
  ];

  it('elegible con entrega completa + encuesta de salida + satisfacción', () => {
    expect(elegibleCertificado({ plantillas: plantillas([enviada()], [enviada()]), entregaCompleta: true })).toEqual({
      elegible: true,
      faltan: [],
      entregaCompleta: true,
    });
  });

  it('no elegible si falta la entrega del grupo', () => {
    expect(elegibleCertificado({ plantillas: plantillas([enviada()], [enviada()]), entregaCompleta: false }).elegible).toBe(false);
  });

  it('no elegible si falta alguna encuesta; dice cuál', () => {
    const r = elegibleCertificado({ plantillas: plantillas([enviada()], [borrador()]), entregaCompleta: true });
    expect(r.elegible).toBe(false);
    expect(ids(r.faltan)).toEqual(['sat']);
  });
});

describe('bloqueosPrograma — lo que devuelve GET estudiante/programas/:id/pendientes', () => {
  it('lista cada recurso bloqueado con lo que falta; nada si todo está al día', () => {
    const f = flujo(
      [pl('ini', 'diagnostico_inicial'), pl('desc', 'descubrimiento'), pl('jor', 'feedback'), pl('q1', 'quiz')],
      [ses('s1', 1, 'entrenamiento', hace(2), ['jor'])],
    );
    const b = bloqueosPrograma(f, NOW);
    expect(b.map((x) => x.recurso)).toEqual(['formularios', 'jornada', 'plantillas_grupo', 'sesion']);
    expect(b.find((x) => x.recurso === 'sesion')).toMatchObject({ sesionId: 's1' });

    const listo = flujo(
      [
        pl('ini', 'diagnostico_inicial', [enviada()]),
        pl('desc', 'descubrimiento', [enviada()]),
        pl('jor', 'feedback', [enviada('s1')]),
        pl('q1', 'quiz', [enviada()]),
      ],
      [ses('s1', 1, 'entrenamiento', hace(2), ['jor'])],
    );
    expect(bloqueosPrograma(listo, NOW)).toEqual([]);
  });

  it('sin jornada en el programa, el descubrimiento no aparece como bloqueo de jornada', () => {
    const f = flujo([pl('ini', 'diagnostico_inicial', [enviada()]), pl('desc', 'descubrimiento')]);
    expect(bloqueosPrograma(f, NOW)).toEqual([]);
  });
});

describe('recurso formularios — formulario de una sola respuesta ligado a sesiones', () => {
  const base = () => [pl('ini', 'diagnostico_inicial', [enviada()]), pl('desc', 'descubrimiento'), pl('fin', 'diagnostico_final')];

  it('bloqueado si TODAS sus sesiones ligadas están bloqueadas (aquí: entendimiento sin descubrimiento)', () => {
    const f = flujo(base(), [ses('e1', 1, 'entendimiento', hace(3), ['fin'])]);
    expect(ids(faltanRecurso(f, 'formularios', { plantillaId: 'fin' }, NOW))).toEqual(['desc']);
  });

  it('permitido si al menos una sesión ligada es accesible', () => {
    const f = flujo(base(), [
      ses('e1', 1, 'entendimiento', hace(3), ['fin']),
      ses('m1', 2, 'mentoria', hace(1), ['fin']),
    ]);
    expect(faltanRecurso(f, 'formularios', { plantillaId: 'fin' }, NOW)).toEqual([]);
  });

  it('sin sesiones ligadas solo exige la encuesta de ingreso', () => {
    const f = flujo(base(), [ses('e1', 1, 'entendimiento', hace(3))]);
    expect(faltanRecurso(f, 'formularios', { plantillaId: 'fin' }, NOW)).toEqual([]);
  });
});
