/**
 * "Diagnóstico inicial global" (admin): con la encuesta de inicio POR PROGRAMA, agrega
 * las respuestas de todos los snapshots y unifica las preguntas (cada programa tiene su
 * copia con ids propios) para que cada pregunta salga UNA vez.
 */

import { describe, it, expect, vi } from 'vitest';

import { ResultadosService } from '../../apps/api/src/modules/formularios/application/resultados.service';

const CAMPOS = [
  // Programa A
  { id: 'a-q', plantillaId: 'sA', campoPadreId: null, tipoCampo: 'opcion_multiple', etiqueta: '¿Usas IA?', orden: 1, configJson: { opciones: [{ valor: 'si', etiqueta: 'Sí' }, { valor: 'no', etiqueta: 'No' }] } },
  // Programa B: misma pregunta, otro id
  { id: 'b-q', plantillaId: 'sB', campoPadreId: null, tipoCampo: 'opcion_multiple', etiqueta: '¿Usas IA?', orden: 1, configJson: { opciones: [{ valor: 'si', etiqueta: 'Sí' }, { valor: 'no', etiqueta: 'No' }] } },
];

const RESPUESTAS = [
  { plantillaId: 'sA', datosRespuestaJson: { 'a-q': 'si' }, scoresPorDimensionJson: null, enviadoEn: new Date('2026-02-01'), usuarioRespondiente: { id: 'u1', nombre: 'Ana', email: 'a@x.co' } },
  { plantillaId: 'sB', datosRespuestaJson: { 'b-q': 'no' }, scoresPorDimensionJson: null, enviadoEn: new Date('2026-02-02'), usuarioRespondiente: { id: 'u2', nombre: 'Luis', email: 'l@x.co' } },
];

function build() {
  const prisma = {
    respuestaFormulario: { findMany: vi.fn().mockResolvedValue(RESPUESTAS) },
    campoFormulario: { findMany: vi.fn().mockResolvedValue(CAMPOS) },
  };
  return { svc: new ResultadosService(prisma as any), prisma };
}

describe('ResultadosService.diagnosticoInicialGlobal (encuesta por programa)', () => {
  it('lee las respuestas de todos los programas (no las globales)', async () => {
    const { svc, prisma } = build();
    await svc.diagnosticoInicialGlobal();
    const where = prisma.respuestaFormulario.findMany.mock.calls[0][0].where;
    expect(where.programaId).toEqual({ not: null });
    expect(where.plantilla).toEqual({ is: { tipoFormulario: 'diagnostico_inicial' } });
  });

  it('filtra por programa y empresa directamente sobre la respuesta', async () => {
    const { svc, prisma } = build();
    await svc.diagnosticoInicialGlobal({ programaId: 'pA', empresaId: 'e1' });
    const where = prisma.respuestaFormulario.findMany.mock.calls[0][0].where;
    expect(where.programaId).toBe('pA');
    expect(where.programa).toEqual({ is: { empresaId: 'e1' } });
  });

  it('cada pregunta sale una vez y suma las respuestas de todas las copias', async () => {
    const { svc } = build();
    const r = await svc.diagnosticoInicialGlobal();
    expect(r.campos.map(c => c.id)).toEqual(['a-q']);
    expect(r.porCampo).toHaveLength(1);
    expect(r.totalRespuestas).toBe(2);
    // Los datos individuales quedan con el id canónico (para el Excel).
    expect(r.individuales.map(i => i.datos)).toEqual([{ 'a-q': 'si' }, { 'a-q': 'no' }]);
  });
});
