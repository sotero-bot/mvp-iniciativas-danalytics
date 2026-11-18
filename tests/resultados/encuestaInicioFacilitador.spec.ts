/**
 * HU-05 (17 Nov 2026): el facilitador ve la encuesta de ingreso (`diagnostico_inicial`)
 * agregada por pregunta e individual con nombre. Deroga RF-33 SOLO para ese formulario.
 * Siguen vigentes RN-06 (feedback anónimo), RNF-04/RN-02 (jamás configJson, `score` ni
 * `scoresPorDimensionJson`) y RN-07 (sin export).
 */

import 'reflect-metadata';
import { describe, it, expect, vi } from 'vitest';

import { ResultadosService } from '../../apps/api/src/modules/formularios/application/resultados.service';
import { FacilitadorResultadosController } from '../../apps/api/src/modules/formularios/interfaces/facilitador-resultados.controller';
import { AppError } from '../../apps/api/src/shared/errors/AppError';

// Las opciones llevan `score` en configJson (dato privado) y las respuestas traen
// `scoresPorDimensionJson`: la prueba de privacidad solo es real si el mock los contiene.
const OPCIONES_USO = [
  { valor: 'a', etiqueta: 'Nunca', score: 1 },
  { valor: 'b', etiqueta: 'A diario', score: 5 },
];

const CAMPOS_V1 = [
  { id: 'q1', plantillaId: 'p1', campoPadreId: null, tipoCampo: 'opcion_multiple', etiqueta: '¿Con qué frecuencia usas Gemini?', descripcion: 'Sobre Gemini', orden: 1, configJson: { seccion: 'Uso de Gemini', opciones: OPCIONES_USO } },
  { id: 'q2', plantillaId: 'p1', campoPadreId: null, tipoCampo: 'texto_largo', etiqueta: 'Comentarios', descripcion: null, orden: 2, configJson: { seccion: 'Uso de Gemini' } },
];

const usuario = (id: string, nombre: string) => ({ id, nombre, email: `${id}@x.co` });
const respuesta = (plantillaId: string, datos: Record<string, unknown>, u: ReturnType<typeof usuario>) => ({
  plantillaId,
  datosRespuestaJson: datos,
  scoresPorDimensionJson: { seleccion: { uso: { total: 5, promedio: 5, respondidas: 1 } } },
  enviadoEn: new Date('2026-03-01'),
  usuarioRespondiente: u,
});

function build(opts: { modelosIa?: string[]; respuestas?: any[]; campos?: any[] } = {}) {
  const prisma = {
    programa: { findUnique: vi.fn().mockResolvedValue({ modelosIa: opts.modelosIa ?? ['gemini'] }) },
    respuestaFormulario: {
      findMany: vi.fn().mockResolvedValue(
        opts.respuestas ?? [
          respuesta('p1', { q1: 'b', q2: 'Genial' }, usuario('u1', 'Ana')),
          respuesta('p1', { q1: 'b' }, usuario('u2', 'Luis')),
        ],
      ),
    },
    campoFormulario: { findMany: vi.fn().mockResolvedValue(opts.campos ?? CAMPOS_V1) },
  };
  return { svc: new ResultadosService(prisma as any), prisma };
}

describe('ResultadosService.encuestaInicioFacilitador (HU-05)', () => {
  it('consulta solo las respuestas enviadas de diagnostico_inicial del programa', async () => {
    const { svc, prisma } = build();
    await svc.encuestaInicioFacilitador('prog1');
    expect(prisma.respuestaFormulario.findMany).toHaveBeenCalledTimes(1);
    const where = prisma.respuestaFormulario.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({
      programaId: 'prog1',
      estado: 'submitted', // los draft no aparecen
      plantilla: { tipoFormulario: 'diagnostico_inicial' }, // el feedback no aparece
    });
  });

  it('agrega por pregunta y lista los individuales con nombre y correo', async () => {
    const { svc } = build();
    const r = await svc.encuestaInicioFacilitador('prog1');
    expect(r.totalRespuestas).toBe(2);
    const q1 = r.porCampo.find(c => c.campoId === 'q1') as any;
    expect(q1.opciones).toEqual([
      { valor: 'a', etiqueta: 'Nunca', conteo: 0 },
      { valor: 'b', etiqueta: 'A diario', conteo: 2 },
    ]);
    expect(r.individuales.map(i => i.usuario)).toEqual([
      { id: 'u1', nombre: 'Ana', email: 'u1@x.co' },
      { id: 'u2', nombre: 'Luis', email: 'u2@x.co' },
    ]);
    // Valor legible (etiqueta de la opción), nunca el valor crudo; sin respuestas vacías.
    expect(r.individuales[0].respuestas.map(x => x.valor)).toEqual(['A diario', 'Genial']);
    expect(r.individuales[1].respuestas.map(x => x.valor)).toEqual(['A diario']);
  });

  it('la salida no contiene score, configJson ni scoresPorDimensionJson (RNF-04/RN-02)', async () => {
    const { svc, prisma } = build();
    const r = await svc.encuestaInicioFacilitador('prog1');
    expect(r.totalRespuestas).toBe(2); // la prueba solo vale si hay datos con score en el mock
    const json = JSON.stringify(r);
    expect(json).not.toContain('score');
    expect(json).not.toContain('configJson');
    expect(json).not.toContain('scoresPorDimensionJson');
    // Ni siquiera se pide a la BD.
    const select = prisma.respuestaFormulario.findMany.mock.calls[0][0].select;
    expect(select.scoresPorDimensionJson).toBeUndefined();
  });

  it('sustituye "Gemini" por los modelos del programa en porCampo e individuales', async () => {
    const { svc } = build({ modelosIa: ['chatgpt', 'copilot'] });
    const r = await svc.encuestaInicioFacilitador('prog1', 'es');
    expect(r.porCampo).toHaveLength(2);
    expect(r.porCampo[0].etiqueta).toBe('¿Con qué frecuencia usas ChatGPT o Microsoft Copilot?');
    expect(r.individuales).toHaveLength(2);
    expect(r.individuales[0].respuestas[0]).toMatchObject({
      etiqueta: '¿Con qué frecuencia usas ChatGPT o Microsoft Copilot?',
      seccion: 'Uso de ChatGPT o Microsoft Copilot',
    });
    expect(JSON.stringify(r)).not.toContain('Gemini');
  });

  it('usa "ou" entre los modelos en portugués', async () => {
    const { svc } = build({ modelosIa: ['chatgpt', 'copilot'] });
    const r = await svc.encuestaInicioFacilitador('prog1', 'pt');
    expect(r.porCampo).toHaveLength(2);
    expect(r.porCampo[0].etiqueta).toBe('¿Con qué frecuencia usas ChatGPT ou Microsoft Copilot?');
  });

  it('con dos versiones de la plantilla, las preguntas equivalentes no se duplican', async () => {
    const camposV2 = CAMPOS_V1.map(c => ({ ...c, id: c.id.replace('q', 'r'), plantillaId: 'p2' }));
    const { svc } = build({
      campos: [...CAMPOS_V1, ...camposV2],
      respuestas: [
        respuesta('p1', { q1: 'a' }, usuario('u1', 'Ana')),
        respuesta('p2', { r1: 'b' }, usuario('u2', 'Luis')),
      ],
    });
    const r = await svc.encuestaInicioFacilitador('prog1');
    expect(r.porCampo).toHaveLength(2);
    const q1 = r.porCampo.find(c => c.campoId === 'q1') as any;
    expect(q1.opciones.map((o: any) => o.conteo)).toEqual([1, 1]);
    expect(r.individuales[1].respuestas[0].valor).toBe('A diario');
  });

  it('sin respuestas devuelve el estado vacío sin consultar campos', async () => {
    const { svc, prisma } = build({ respuestas: [] });
    expect(await svc.encuestaInicioFacilitador('prog1')).toEqual({ totalRespuestas: 0, porCampo: [], individuales: [] });
    expect(prisma.campoFormulario.findMany).not.toHaveBeenCalled();
  });
});

describe('FacilitadorResultadosController.encuestaInicio (HU-05)', () => {
  const actor = { sub: 'f1', role: 'facilitador' } as any;

  it('un facilitador de otro programa recibe FORBIDDEN antes de consultar respuestas', async () => {
    const scope = { assertProgramaAccessible: vi.fn().mockRejectedValue(new AppError('FORBIDDEN')) };
    const resultados = { encuestaInicioFacilitador: vi.fn() };
    const ctrl = new FacilitadorResultadosController({} as any, scope as any, resultados as any);
    await expect(ctrl.encuestaInicio('ajeno', actor)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(resultados.encuestaInicioFacilitador).not.toHaveBeenCalled();
  });

  it('un facilitador del programa recibe el resultado, con el locale pedido', async () => {
    const scope = { assertProgramaAccessible: vi.fn().mockResolvedValue(undefined) };
    const resultados = { encuestaInicioFacilitador: vi.fn().mockResolvedValue({ totalRespuestas: 0 }) };
    const ctrl = new FacilitadorResultadosController({} as any, scope as any, resultados as any);
    await expect(ctrl.encuestaInicio('mio', actor, 'pt')).resolves.toEqual({ totalRespuestas: 0 });
    expect(scope.assertProgramaAccessible).toHaveBeenCalledWith(expect.anything(), actor, 'mio');
    expect(resultados.encuestaInicioFacilitador).toHaveBeenCalledWith('mio', 'pt');
  });
});
