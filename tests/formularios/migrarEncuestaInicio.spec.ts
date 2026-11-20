/**
 * Migración de la encuesta de inicio GLOBAL → POR PROGRAMA
 * (apps/api/src/modules/formularios/application/migrar-encuesta-inicio.ts).
 *
 * Se prueba contra una BD en memoria que implementa solo las consultas que usa la
 * migración: snapshots faltantes, regla de matrícula previa al envío, mapeo de campos
 * por contenido entre versiones, scores recalculados, idempotencia y dry-run.
 */

import { describe, it, expect } from 'vitest';

import { migrarEncuestaInicioPorPrograma } from '../../apps/api/src/modules/formularios/application/migrar-encuesta-inicio';
import { clavesDeCampos, mapaEntrePlantillas, remapearDatos, unificarCampos } from '../../apps/api/src/modules/formularios/application/unificar-campos';

type Row = Record<string, any>;

function fakeDb(seed: { programas: Row[]; plantillas: Row[]; campos: Row[]; respuestas: Row[]; matriculas: Row[] }) {
  const db = {
    programas: seed.programas,
    plantillas: seed.plantillas,
    campos: seed.campos,
    respuestas: seed.respuestas,
    matriculas: seed.matriculas,
  };
  const api: any = {
    $transaction: (fn: (tx: any) => any) => fn(api),
    programa: {
      // `none` → programas SIN encuesta de inicio; `some` → programas que YA la tienen (HU-25 §A).
      findMany: async ({ where }: any) => {
        const tieneEncuesta = (p: Row) =>
          db.plantillas.some(pl => pl.programaId === p.id && pl.tipoFormulario === 'diagnostico_inicial');
        const estados: string[] = typeof where.estado === 'string' ? [where.estado] : where.estado.in;
        return db.programas
          .filter(p => estados.includes(p.estado))
          .filter(p => (where.plantillasFormulario?.some ? tieneEncuesta(p) : !tieneEncuesta(p)))
          .map(p => ({ id: p.id, nombre: p.nombre }));
      },
    },
    plantillaFormulario: {
      findFirst: async ({ where }: any) => {
        const rows = db.plantillas
          .filter(pl => pl.programaId === where.programaId && pl.tipoFormulario === where.tipoFormulario)
          .filter(pl => where.activa === undefined || pl.activa === where.activa)
          .sort((a, b) => (b.version ?? 0) - (a.version ?? 0));
        const pl = rows[0];
        if (!pl) return null;
        return { ...pl, campos: db.campos.filter(c => c.plantillaId === pl.id).sort((a, b) => a.orden - b.orden) };
      },
      // HU-25 §A: asegurarPlantillasObligatorias lista las copias del programa y los quizzes globales.
      findMany: async ({ where }: any) =>
        db.plantillas
          .filter(pl => pl.programaId === where.programaId)
          .filter(pl => where.tipoFormulario === undefined || pl.tipoFormulario === where.tipoFormulario)
          .filter(pl => where.activa === undefined || pl.activa === where.activa)
          .map(pl => ({ ...pl, campos: db.campos.filter(c => c.plantillaId === pl.id).sort((a, b) => a.orden - b.orden) })),
      create: async ({ data }: any) => {
        db.plantillas.push({ ...data });
        return data;
      },
    },
    campoFormulario: {
      create: async ({ data }: any) => {
        db.campos.push({ ...data });
        return data;
      },
      findMany: async ({ where }: any) => db.campos.filter(c => c.plantillaId === where.plantillaId),
    },
    participantePrograma: {
      findMany: async ({ where }: any) =>
        db.matriculas
          .filter(m => m.usuarioId === where.usuarioId && m.activo && m.createdAt <= where.createdAt.lte)
          .map(m => {
            const prog = db.programas.find(p => p.id === m.programaId)!;
            const snaps = db.plantillas.filter(
              pl => pl.programaId === m.programaId && pl.tipoFormulario === 'diagnostico_inicial',
            );
            return { programaId: m.programaId, programa: { nombre: prog.nombre, plantillasFormulario: snaps.slice(0, 1).map(s => ({ id: s.id })) } };
          }),
    },
    respuestaFormulario: {
      findMany: async () =>
        db.respuestas.filter(r => {
          const pl = db.plantillas.find(p => p.id === r.plantillaId);
          return r.programaId === null && r.estado === 'submitted' && r.usuarioRespondienteId && pl?.programaId === null;
        }),
      findFirst: async ({ where }: any) =>
        db.respuestas.find(r => r.plantillaId === where.plantillaId && r.usuarioRespondienteId === where.usuarioRespondienteId) ?? null,
      create: async ({ data }: any) => {
        db.respuestas.push({ ...data });
        return data;
      },
    },
  };
  return { api, db };
}

const likert = { min: 1, max: 5 };

// Global v1 (inactiva): 3 preguntas. v2 (activa): quita "Género" e inserta una nueva al
// principio → el `orden` se corre, por eso el mapeo debe ser por contenido.
const G1 = 'g1';
const G2 = 'g2';
const camposGlobales = [
  { id: 'v1-genero', plantillaId: G1, campoPadreId: null, tipoCampo: 'opcion_multiple', etiqueta: 'Género', orden: 1, dimension: null, configJson: { opciones: [{ valor: 'm', etiqueta: 'Mujer' }] } },
  { id: 'v1-prompt', plantillaId: G1, campoPadreId: null, tipoCampo: 'likert', etiqueta: '¿Qué tan seguro te sientes con Gemini?', orden: 2, dimension: 'prompting', configJson: likert },
  { id: 'v1-texto', plantillaId: G1, campoPadreId: null, tipoCampo: 'texto_largo', etiqueta: 'Ejemplo de prompt', orden: 3, dimension: null, configJson: {} },
  { id: 'v2-nueva', plantillaId: G2, campoPadreId: null, tipoCampo: 'texto_corto', etiqueta: 'Cargo', orden: 1, dimension: null, configJson: {} },
  { id: 'v2-prompt', plantillaId: G2, campoPadreId: null, tipoCampo: 'likert', etiqueta: '¿Qué tan  seguro te sientes con GEMINI?', orden: 2, dimension: 'prompting', configJson: likert },
  { id: 'v2-texto', plantillaId: G2, campoPadreId: null, tipoCampo: 'texto_largo', etiqueta: 'Ejemplo de prompt', orden: 3, dimension: null, configJson: {} },
];

function escenario() {
  const enero = new Date('2026-01-10');
  const marzo = new Date('2026-03-01');
  return fakeDb({
    programas: [
      { id: 'pA', nombre: 'Programa A', estado: 'activo' },
      { id: 'pB', nombre: 'Programa B', estado: 'activo' },
      { id: 'pC', nombre: 'Programa C (posterior)', estado: 'activo' },
      { id: 'pD', nombre: 'Programa D (borrador)', estado: 'borrador' },
    ],
    plantillas: [
      { id: G1, programaId: null, tipoFormulario: 'diagnostico_inicial', version: 1, activa: false },
      { id: G2, programaId: null, tipoFormulario: 'diagnostico_inicial', version: 2, activa: true },
      // pA ya tiene su encuesta (copiada de v2); pB y pC no tienen → se crean desde v2.
      { id: 'sA', programaId: 'pA', tipoFormulario: 'diagnostico_inicial', version: 2, activa: true },
    ],
    campos: [
      ...camposGlobales,
      { ...camposGlobales[3], id: 'sA-nueva', plantillaId: 'sA' },
      { ...camposGlobales[4], id: 'sA-prompt', plantillaId: 'sA' },
      { ...camposGlobales[5], id: 'sA-texto', plantillaId: 'sA' },
    ],
    respuestas: [
      // Ana respondió la v1 en febrero; estaba en A y B desde enero; entró a C en marzo.
      {
        id: 'r-ana', plantillaId: G1, programaId: null, usuarioRespondienteId: 'ana', estado: 'submitted',
        enviadoEn: new Date('2026-02-01'), ultimaEdicionEn: new Date('2026-02-01'), updatedAt: new Date('2026-02-01'),
        datosRespuestaJson: { 'v1-genero': 'm', 'v1-prompt': 4, 'v1-texto': 'Resume este correo' },
      },
      // Luis respondió antes de tener programas.
      {
        id: 'r-luis', plantillaId: G2, programaId: null, usuarioRespondienteId: 'luis', estado: 'submitted',
        enviadoEn: new Date('2025-12-01'), ultimaEdicionEn: null, updatedAt: new Date('2025-12-01'),
        datosRespuestaJson: { 'v2-prompt': 2 },
      },
    ],
    matriculas: [
      { usuarioId: 'ana', programaId: 'pA', activo: true, createdAt: enero },
      { usuarioId: 'ana', programaId: 'pB', activo: true, createdAt: enero },
      { usuarioId: 'ana', programaId: 'pC', activo: true, createdAt: marzo },
      { usuarioId: 'luis', programaId: 'pA', activo: true, createdAt: enero },
      { usuarioId: 'ana', programaId: 'pD', activo: true, createdAt: enero },
    ],
  });
}

describe('migrarEncuestaInicioPorPrograma', () => {
  it('crea la encuesta de los programas activos que no la tienen (desde la global activa)', async () => {
    const { api, db } = escenario();
    const r = await migrarEncuestaInicioPorPrograma(api);
    expect(r.snapshotsCreados).toBe(2);
    for (const pid of ['pB', 'pC']) {
      const snap = db.plantillas.find(p => p.programaId === pid && p.tipoFormulario === 'diagnostico_inicial');
      expect(snap?.snapshotDeId).toBe(G2);
      expect(db.campos.filter(c => c.plantillaId === snap!.id)).toHaveLength(3);
    }
  });

  it('copia la respuesta solo a los programas que el estudiante ya tenía al responder', async () => {
    const { api, db } = escenario();
    const r = await migrarEncuestaInicioPorPrograma(api);

    const deAna = db.respuestas.filter(x => x.usuarioRespondienteId === 'ana' && x.programaId);
    expect(deAna.map(x => x.programaId).sort()).toEqual(['pA', 'pB']); // pC es posterior
    expect(r.copiadas).toBe(2);
    expect(r.sinProgramaDestino).toBe(1); // Luis no tenía programas al responder
    expect(r.programasSinEncuesta).toBe(1); // pD es borrador: sin encuesta todavía
    // Las globales no se tocan.
    expect(db.respuestas.filter(x => x.programaId === null)).toHaveLength(2);
  });

  it('mapea los campos por contenido entre versiones (v1 → snapshot de v2) y recalcula scores', async () => {
    const { api, db } = escenario();
    const r = await migrarEncuestaInicioPorPrograma(api);

    const copiaA = db.respuestas.find(x => x.usuarioRespondienteId === 'ana' && x.programaId === 'pA')!;
    expect(copiaA.plantillaId).toBe('sA');
    expect(copiaA.datosRespuestaJson).toEqual({ 'sA-prompt': 4, 'sA-texto': 'Resume este correo' });
    expect(copiaA.estado).toBe('submitted');
    expect(copiaA.enviadoEn).toEqual(new Date('2026-02-01'));
    expect(copiaA.scoresPorDimensionJson.escala.prompting).toMatchObject({ promedio: 4 });
    // "Género" no existe en v2 → sin pareja (una vez por cada programa destino).
    expect(r.camposSinPareja).toBe(2);
  });

  it('es idempotente: una segunda corrida no inserta nada', async () => {
    const { api, db } = escenario();
    await migrarEncuestaInicioPorPrograma(api);
    const antes = { respuestas: db.respuestas.length, plantillas: db.plantillas.length };

    const r2 = await migrarEncuestaInicioPorPrograma(api);
    expect(r2.snapshotsCreados).toBe(0);
    expect(r2.copiadas).toBe(0);
    expect(r2.yaExistian).toBe(2);
    expect({ respuestas: db.respuestas.length, plantillas: db.plantillas.length }).toEqual(antes);
  });

  it('no pisa una respuesta que el estudiante ya dio en la encuesta del programa', async () => {
    const { api, db } = escenario();
    db.respuestas.push({ id: 'propia', plantillaId: 'sA', programaId: 'pA', usuarioRespondienteId: 'ana', estado: 'draft', datosRespuestaJson: {} });
    await migrarEncuestaInicioPorPrograma(api);
    const deAnaEnA = db.respuestas.filter(x => x.usuarioRespondienteId === 'ana' && x.programaId === 'pA');
    expect(deAnaEnA.map(x => x.id)).toEqual(['propia']);
  });

  it('HU-25 §A / decisión 4b: los programas ACTIVOS que ya tenían encuesta reciben el resto de obligatorias', async () => {
    const { api, db } = escenario();
    db.plantillas.push(
      { id: 'gDesc', programaId: null, tipoFormulario: 'descubrimiento', version: 1, activa: true },
      { id: 'gSat', programaId: null, tipoFormulario: 'satisfaccion', version: 1, activa: true },
      { id: 'gQuiz', programaId: null, tipoFormulario: 'quiz', version: 1, activa: true },
      // Programa finalizado con encuesta: no se le añaden formularios nuevos.
      { id: 'sE', programaId: 'pE', tipoFormulario: 'diagnostico_inicial', version: 2, activa: true },
    );
    db.programas.push({ id: 'pE', nombre: 'Programa E (finalizado)', estado: 'finalizado' });

    const r = await migrarEncuestaInicioPorPrograma(api);
    const tiposDe = (pid: string) => db.plantillas.filter(p => p.programaId === pid).map(p => p.tipoFormulario).sort();
    // pA ya tenía su encuesta: recibe descubrimiento, satisfacción y el quiz (sin duplicar la encuesta).
    expect(tiposDe('pA')).toEqual(['descubrimiento', 'diagnostico_inicial', 'quiz', 'satisfaccion']);
    expect(tiposDe('pE')).toEqual(['diagnostico_inicial']);
    expect(tiposDe('pD')).toEqual([]); // borrador: los recibe al activarse
    // 3 por cada programa activo: pA (ya tenía encuesta) y pB/pC (la reciben ahora, junto con el resto).
    expect(tiposDe('pB')).toEqual(['descubrimiento', 'diagnostico_inicial', 'quiz', 'satisfaccion']);
    expect(r.obligatoriasCreadas).toBe(9);

    // Idempotente.
    const antes = db.plantillas.length;
    const r2 = await migrarEncuestaInicioPorPrograma(api);
    expect(r2.obligatoriasCreadas).toBe(0);
    expect(db.plantillas.length).toBe(antes);
  });

  it('dry-run informa pero no escribe nada', async () => {
    const { api, db } = escenario();
    const antes = JSON.stringify(db);
    const logs: string[] = [];
    const r = await migrarEncuestaInicioPorPrograma(api, { dryRun: true, log: m => logs.push(m) });
    expect(JSON.stringify(db)).toBe(antes);
    expect(r.snapshotsCreados).toBe(2);
    expect(logs.some(l => l.startsWith('[dry-run]'))).toBe(true);
  });
});

describe('unificar-campos', () => {
  it('la clave ignora mayúsculas, tildes y espacios repetidos, pero distingue el tipo', () => {
    const claves = clavesDeCampos([
      { id: 'a', tipoCampo: 'likert', etiqueta: '¿Qué  tan SEGURO?' },
      { id: 'b', tipoCampo: 'likert', etiqueta: '¿que tan seguro?' },
      { id: 'c', tipoCampo: 'texto_corto', etiqueta: '¿Qué tan seguro?' },
    ]);
    expect(claves.get('a')).toBe(claves.get('b'));
    expect(claves.get('a')).not.toBe(claves.get('c'));
  });

  it('mapa entre plantillas incluye hijos de grupo_repetible (por padre + etiqueta)', () => {
    const origen = [
      { id: 'o-g', tipoCampo: 'grupo_repetible', etiqueta: 'Semana', orden: 1 },
      { id: 'o-h', campoPadreId: 'o-g', tipoCampo: 'texto_corto', etiqueta: 'Avance', orden: 1 },
    ];
    const destino = [
      { id: 'd-g', tipoCampo: 'grupo_repetible', etiqueta: 'Semana', orden: 1 },
      { id: 'd-h', campoPadreId: 'd-g', tipoCampo: 'texto_corto', etiqueta: 'Avance', orden: 1 },
    ];
    const mapa = mapaEntrePlantillas(origen, destino);
    expect(mapa.get('o-g')).toBe('d-g');
    expect(mapa.get('o-h')).toBe('d-h');
    const { datos } = remapearDatos({ 'o-g': [{ 'o-h': 'x', __creadaEn: 't' }] }, mapa);
    expect(datos).toEqual({ 'd-g': [{ 'd-h': 'x', __creadaEn: 't' }] });
  });

  it('unificarCampos deja un campo por pregunta y mapea todas las copias al canónico', () => {
    const { canonicos, idCanonico } = unificarCampos([
      { id: 'p1-q', tipoCampo: 'likert', etiqueta: 'Pregunta', orden: 1 },
      { id: 'p2-q', tipoCampo: 'likert', etiqueta: 'Pregunta', orden: 1 },
      { id: 'p2-extra', tipoCampo: 'texto_corto', etiqueta: 'Otra', orden: 2 },
    ]);
    expect(canonicos.map(c => c.id)).toEqual(['p1-q', 'p2-extra']);
    expect(idCanonico.get('p2-q')).toBe('p1-q');
  });
});
