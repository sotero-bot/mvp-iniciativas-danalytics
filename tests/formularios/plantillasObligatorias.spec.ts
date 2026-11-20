/**
 * HU-25 §A — copia por programa de las plantillas obligatorias
 * (apps/api/src/modules/formularios/application/copiar-plantilla.ts →
 * `asegurarPlantillasObligatorias`) y excepción de `quiz` a la regla "un formulario por
 * tipo" en `SnapshotFormulariosService.sincronizarPlantillasFaltantes` /
 * `snapshotDesdeSeleccion`.
 *
 * - Una copia por tipo (la global activa de mayor versión) para diagnostico_inicial,
 *   descubrimiento, satisfaccion y diagnostico_final, solo si el programa no tiene ninguna.
 * - Para `quiz`, TODAS las globales activas que el programa aún no tenga (por snapshotDeId).
 * - Idempotente y nunca toca copias existentes (RF-48).
 *
 * Se prueba contra una BD en memoria con solo las consultas que usa la copia.
 */

import { describe, it, expect } from 'vitest';

import {
  asegurarPlantillasObligatorias,
  TIPOS_OBLIGATORIOS_UNICOS,
} from '../../apps/api/src/modules/formularios/application/copiar-plantilla';
import { SnapshotFormulariosService } from '../../apps/api/src/modules/formularios/application/snapshot-formularios.service';

type Row = Record<string, any>;

function coincide(row: Row, where: Row = {}): boolean {
  for (const [k, v] of Object.entries(where)) {
    if (v !== null && typeof v === 'object' && 'in' in v) {
      if (!(v.in as unknown[]).includes(row[k])) return false;
    } else if ((row[k] ?? null) !== v) {
      return false;
    }
  }
  return true;
}

function fakeDb(plantillas: Row[], campos: Row[] = []) {
  const db = { plantillas: plantillas.map(p => ({ ...p })), campos: campos.map(c => ({ ...c })) };
  const conCampos = (pl: Row) => ({
    ...pl,
    campos: db.campos.filter(c => c.plantillaId === pl.id).sort((a, b) => a.orden - b.orden),
  });
  // Respeta TODAS las claves del orderBy (desempates incluidos), como Prisma.
  const ordenar = (rows: Row[], orderBy?: Row | Row[]) => {
    const obs = (Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : []).map(o => Object.entries(o)[0]);
    if (obs.length === 0) return rows;
    return [...rows].sort((a, b) => {
      for (const [k, dir] of obs) {
        const c = (a[k] ?? 0) > (b[k] ?? 0) ? 1 : (a[k] ?? 0) < (b[k] ?? 0) ? -1 : 0;
        if (c !== 0) return dir === 'desc' ? -c : c;
      }
      return 0;
    });
  };
  const api: any = {
    $transaction: (fn: (tx: any) => any) => fn(api),
    plantillaFormulario: {
      findMany: async ({ where, include, orderBy }: any = {}) => {
        const rows = ordenar(db.plantillas.filter(p => coincide(p, where)), orderBy);
        return include?.campos ? rows.map(conCampos) : rows.map(r => ({ ...r }));
      },
      findFirst: async ({ where, include, orderBy }: any = {}) => {
        const row = ordenar(db.plantillas.filter(p => coincide(p, where)), orderBy)[0];
        if (!row) return null;
        return include?.campos ? conCampos(row) : { ...row };
      },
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
    },
  };
  return { api, db };
}

const g = (id: string, tipoFormulario: string, extra: Row = {}): Row => ({
  id,
  programaId: null,
  tipoFormulario,
  nombre: `Global ${id}`,
  descripcion: null,
  videoUrl: null,
  version: 1,
  activa: true,
  snapshotDeId: null,
  createdAt: new Date('2026-01-01'),
  ...extra,
});

const snap = (id: string, programaId: string, tipoFormulario: string, snapshotDeId: string | null): Row => ({
  id,
  programaId,
  tipoFormulario,
  nombre: `Copia ${id}`,
  version: 1,
  activa: true,
  snapshotDeId,
});

function globalesCompletos(): Row[] {
  return [
    g('ini-v1', 'diagnostico_inicial', { version: 1, activa: false }),
    g('ini-v2', 'diagnostico_inicial', { version: 2 }),
    g('desc', 'descubrimiento'),
    g('sat-v1', 'satisfaccion', { version: 1 }),
    g('sat-v3', 'satisfaccion', { version: 3 }),
    g('fin', 'diagnostico_final'),
    g('quiz-bit', 'quiz', { nombre: 'Quiz bitácora' }),
    g('quiz-pla', 'quiz', { nombre: 'Quiz plantilla' }),
    g('quiz-old', 'quiz', { activa: false }),
    g('fb', 'feedback'),
    g('reto', 'reto_ia'),
    g('bit', 'bitacora'),
    // Una plantilla de OTRO programa no es global: nunca se copia.
    snap('otro-desc', 'pOtro', 'descubrimiento', 'desc'),
  ];
}

const copiasDe = (db: { plantillas: Row[] }, programaId: string) => db.plantillas.filter(p => p.programaId === programaId);

describe('asegurarPlantillasObligatorias (HU-25 §A)', () => {
  it('los tipos únicos obligatorios son diagnostico_inicial, descubrimiento, satisfaccion y diagnostico_final', () => {
    expect([...TIPOS_OBLIGATORIOS_UNICOS].sort()).toEqual(
      ['descubrimiento', 'diagnostico_final', 'diagnostico_inicial', 'satisfaccion'],
    );
  });

  it('programa vacío: una copia por tipo único (mayor versión activa) y TODOS los quizzes activos', async () => {
    const { api, db } = fakeDb(globalesCompletos());
    const creados = await asegurarPlantillasObligatorias(api, 'p1', 'admin1');

    const copias = copiasDe(db, 'p1');
    expect(copias.map(c => c.snapshotDeId).sort()).toEqual(['desc', 'fin', 'ini-v2', 'quiz-bit', 'quiz-pla', 'sat-v3']);
    expect(creados).toHaveLength(6);
    expect([...creados].sort()).toEqual(
      ['descubrimiento', 'diagnostico_final', 'diagnostico_inicial', 'quiz', 'quiz', 'satisfaccion'],
    );
    // Cada copia es del programa, activa y con su autor.
    for (const c of copias) {
      expect(c).toMatchObject({ programaId: 'p1', activa: true, creadoPorId: 'admin1' });
    }
    // No copia tipos no obligatorios (feedback, reto_ia, bitacora) ni quizzes inactivos.
    expect(copias.some(c => ['feedback', 'reto_ia', 'bitacora'].includes(c.tipoFormulario))).toBe(false);
    expect(copias.some(c => c.snapshotDeId === 'quiz-old')).toBe(false);
  });

  it('copia también los campos del global (con la jerarquía campoPadreId)', async () => {
    const { api, db } = fakeDb(
      [g('desc', 'descubrimiento')],
      [
        { id: 'c1', plantillaId: 'desc', campoPadreId: null, tipoCampo: 'grupo_repetible', etiqueta: 'Ideas', descripcion: null, dimension: null, esObligatorio: true, orden: 1, configJson: {} },
        { id: 'c2', plantillaId: 'desc', campoPadreId: 'c1', tipoCampo: 'texto_corto', etiqueta: 'Idea', descripcion: null, dimension: null, esObligatorio: true, orden: 2, configJson: {} },
      ],
    );
    await asegurarPlantillasObligatorias(api, 'p1', null);
    const copia = copiasDe(db, 'p1')[0];
    const campos = db.campos.filter(c => c.plantillaId === copia.id);
    expect(campos).toHaveLength(2);
    const padre = campos.find(c => c.etiqueta === 'Ideas')!;
    const hijo = campos.find(c => c.etiqueta === 'Idea')!;
    expect(padre.id).not.toBe('c1');
    expect(hijo.campoPadreId).toBe(padre.id);
  });

  it('idempotente: una segunda corrida no crea nada', async () => {
    const { api, db } = fakeDb(globalesCompletos());
    await asegurarPlantillasObligatorias(api, 'p1', null);
    const antes = copiasDe(db, 'p1').length;
    const creados = await asegurarPlantillasObligatorias(api, 'p1', null);
    expect(creados).toEqual([]);
    expect(copiasDe(db, 'p1')).toHaveLength(antes);
  });

  it('RF-48: si el programa ya tiene un tipo (aunque sea de otra versión) no lo toca ni lo duplica', async () => {
    const existentes = [
      snap('p1-ini', 'p1', 'diagnostico_inicial', 'ini-v1'), // versión vieja: se respeta
      snap('p1-sat', 'p1', 'satisfaccion', null), // creada a mano en el programa
    ];
    const { api, db } = fakeDb([...globalesCompletos(), ...existentes]);
    const creados = await asegurarPlantillasObligatorias(api, 'p1', null);

    expect(creados).not.toContain('diagnostico_inicial');
    expect(creados).not.toContain('satisfaccion');
    const copias = copiasDe(db, 'p1');
    expect(copias.filter(c => c.tipoFormulario === 'diagnostico_inicial')).toHaveLength(1);
    expect(copias.find(c => c.tipoFormulario === 'diagnostico_inicial')!.snapshotDeId).toBe('ini-v1');
    expect(copias.filter(c => c.tipoFormulario === 'satisfaccion')).toHaveLength(1);
  });

  it('quiz: añade solo las globales activas que el programa aún no tiene (por snapshotDeId)', async () => {
    const { api, db } = fakeDb([...globalesCompletos(), snap('p1-qbit', 'p1', 'quiz', 'quiz-bit')]);
    const creados = await asegurarPlantillasObligatorias(api, 'p1', null);

    expect(creados.filter(t => t === 'quiz')).toHaveLength(1);
    const quizzes = copiasDe(db, 'p1').filter(c => c.tipoFormulario === 'quiz');
    expect(quizzes.map(q => q.snapshotDeId).sort()).toEqual(['quiz-bit', 'quiz-pla']);
  });

  it('sin global activa de un tipo, ese tipo se omite sin fallar', async () => {
    const { api, db } = fakeDb([g('ini', 'diagnostico_inicial')]);
    const creados = await asegurarPlantillasObligatorias(api, 'p1', null);
    expect(creados).toEqual(['diagnostico_inicial']);
    expect(copiasDe(db, 'p1')).toHaveLength(1);
  });
});

describe('SnapshotFormulariosService — quiz no sigue la regla "un formulario por tipo" (HU-25 §A)', () => {
  it('sincronizarPlantillasFaltantes copia TODOS los quizzes globales activos que falten, y un solo global del resto de tipos', async () => {
    const { api, db } = fakeDb([
      g('fb-a', 'feedback'),
      g('fb-b', 'feedback'),
      g('quiz-bit', 'quiz'),
      g('quiz-pla', 'quiz'),
      g('quiz-nuevo', 'quiz'),
      snap('p1-qbit', 'p1', 'quiz', 'quiz-bit'),
    ]);
    const service = new SnapshotFormulariosService(api);
    const creados = await service.sincronizarPlantillasFaltantes('p1', null);

    const copias = copiasDe(db, 'p1');
    expect(copias.filter(c => c.tipoFormulario === 'feedback')).toHaveLength(1);
    expect(copias.filter(c => c.tipoFormulario === 'quiz').map(q => q.snapshotDeId).sort()).toEqual(
      ['quiz-bit', 'quiz-nuevo', 'quiz-pla'],
    );
    expect(creados).toBe(3);
  });

  it('snapshotDesdeSeleccion admite varios quizzes y no duplica un quiz ya copiado', async () => {
    const { api, db } = fakeDb([
      g('fb-a', 'feedback'),
      g('fb-b', 'feedback'),
      g('quiz-bit', 'quiz'),
      g('quiz-pla', 'quiz'),
      g('quiz-ret', 'quiz'),
      snap('p1-qret', 'p1', 'quiz', 'quiz-ret'),
    ]);
    const service = new SnapshotFormulariosService(api);
    const creados = await service.snapshotDesdeSeleccion('p1', ['fb-a', 'fb-b', 'quiz-bit', 'quiz-pla', 'quiz-ret'], null);

    const copias = copiasDe(db, 'p1');
    expect(copias.filter(c => c.tipoFormulario === 'feedback')).toHaveLength(1);
    expect(copias.filter(c => c.tipoFormulario === 'quiz').map(q => q.snapshotDeId).sort()).toEqual(
      ['quiz-bit', 'quiz-pla', 'quiz-ret'],
    );
    expect(creados).toBe(3);
  });

  it('asegurarPlantillasObligatorias del servicio delega en la función dentro de una transacción', async () => {
    const { api, db } = fakeDb([g('ini', 'diagnostico_inicial'), g('desc', 'descubrimiento')]);
    const service = new SnapshotFormulariosService(api);
    const creados = await service.asegurarPlantillasObligatorias('p1');
    expect([...creados].sort()).toEqual(['descubrimiento', 'diagnostico_inicial']);
    expect(copiasDe(db, 'p1')).toHaveLength(2);
  });
});

describe('Linaje de versiones de un quiz (HU-25: duplicar un quiz global no lo convierte en otro quiz)', () => {
  // v1 se retiró al duplicar; v2 (activa) apunta a v1 por snapshotDeId (linaje).
  const linaje = (): Row[] => [
    g('qbit-v1', 'quiz', { activa: false, nombre: 'Quiz bitácora' }),
    g('qbit-v2', 'quiz', { version: 2, snapshotDeId: 'qbit-v1', nombre: 'Quiz bitácora' }),
    g('qpla', 'quiz', { nombre: 'Quiz plantilla' }),
  ];

  it('asegurarPlantillasObligatorias: un programa con la copia de v1 NO recibe v2', async () => {
    const { api, db } = fakeDb([...linaje(), snap('p1-qbit', 'p1', 'quiz', 'qbit-v1')]);
    const creados = await asegurarPlantillasObligatorias(api, 'p1', null);
    expect(creados).toEqual(['quiz']);
    const quizzes = copiasDe(db, 'p1').filter(c => c.tipoFormulario === 'quiz');
    expect(quizzes.map(q => q.snapshotDeId).sort()).toEqual(['qbit-v1', 'qpla']);
  });

  it('asegurarPlantillasObligatorias: un programa sin el quiz recibe la versión vigente (v2)', async () => {
    const { api, db } = fakeDb(linaje());
    await asegurarPlantillasObligatorias(api, 'p1', null);
    const quizzes = copiasDe(db, 'p1').filter(c => c.tipoFormulario === 'quiz');
    expect(quizzes.map(q => q.snapshotDeId).sort()).toEqual(['qbit-v2', 'qpla']);
  });

  it('linaje de 3 versiones (v3 → v2 → v1): la copia de v1 cubre a v3', async () => {
    const { api, db } = fakeDb([
      g('q-v1', 'quiz', { activa: false }),
      g('q-v2', 'quiz', { activa: false, version: 2, snapshotDeId: 'q-v1' }),
      g('q-v3', 'quiz', { version: 3, snapshotDeId: 'q-v2' }),
      snap('p1-q', 'p1', 'quiz', 'q-v1'),
    ]);
    expect(await asegurarPlantillasObligatorias(api, 'p1', null)).toEqual([]);
    expect(copiasDe(db, 'p1')).toHaveLength(1);
  });

  it('sincronizarPlantillasFaltantes (POST programas/:id/sincronizar-plantillas): tampoco duplica el quiz', async () => {
    const { api, db } = fakeDb([...linaje(), snap('p1-qbit', 'p1', 'quiz', 'qbit-v1')]);
    const service = new SnapshotFormulariosService(api);
    const creados = await service.sincronizarPlantillasFaltantes('p1', null);
    expect(creados).toBe(1);
    const quizzes = copiasDe(db, 'p1').filter(c => c.tipoFormulario === 'quiz');
    expect(quizzes.map(q => q.snapshotDeId).sort()).toEqual(['qbit-v1', 'qpla']);
  });

  it('snapshotPrograma: si conviven dos versiones activas del mismo quiz, copia solo la mayor', async () => {
    const { api, db } = fakeDb([
      g('q-v1', 'quiz'),
      g('q-v2', 'quiz', { version: 2, snapshotDeId: 'q-v1' }),
    ]);
    const service = new SnapshotFormulariosService(api);
    expect(await service.snapshotPrograma('p1')).toBe(1);
    expect(copiasDe(db, 'p1').map(c => c.snapshotDeId)).toEqual(['q-v2']);
  });
});

describe('Varias globales activas del mismo tipo único (plantilla de prueba + real)', () => {
  const dosJornadas = (): Row[] => [
    g('fb-prueba', 'feedback', { version: 1, createdAt: new Date('2026-01-01') }),
    g('fb-real', 'feedback', { version: 1, createdAt: new Date('2026-11-19') }),
    g('fin-v1', 'diagnostico_final', { version: 1 }),
    g('fin-v2', 'diagnostico_final', { version: 2, createdAt: new Date('2025-01-01') }),
  ];

  it('sincronizarPlantillasFaltantes elige la de mayor versión y, a igual versión, la más reciente', async () => {
    const { api, db } = fakeDb(dosJornadas());
    const service = new SnapshotFormulariosService(api);
    await service.sincronizarPlantillasFaltantes('p1', null);
    expect(copiasDe(db, 'p1').map(c => c.snapshotDeId).sort()).toEqual(['fb-real', 'fin-v2']);
  });

  it('snapshotPrograma copia UNA por tipo (no las dos jornadas)', async () => {
    const { api, db } = fakeDb(dosJornadas());
    const service = new SnapshotFormulariosService(api);
    expect(await service.snapshotPrograma('p1')).toBe(2);
    expect(copiasDe(db, 'p1').map(c => c.snapshotDeId).sort()).toEqual(['fb-real', 'fin-v2']);
  });

  it('asegurarPlantillasObligatorias desempata por la más reciente a igual versión', async () => {
    const { api, db } = fakeDb([
      g('sat-prueba', 'satisfaccion', { createdAt: new Date('2026-01-01') }),
      g('sat-real', 'satisfaccion', { createdAt: new Date('2026-11-19') }),
    ]);
    await asegurarPlantillasObligatorias(api, 'p1', null);
    expect(copiasDe(db, 'p1').map(c => c.snapshotDeId)).toEqual(['sat-real']);
  });
});
