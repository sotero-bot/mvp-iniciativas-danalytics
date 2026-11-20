/**
 * HU-25 §D — `ActorScopeService.cargarFlujo` / `assertRequisitosCumplidos`.
 * Solo el estudiante se bloquea; facilitador y admin no (ni siquiera se consulta la BD).
 */

import { describe, it, expect, vi } from 'vitest';

import { ActorScopeService } from '../../apps/api/src/modules/auth/scoping/actor-scope.service';

const ESTUDIANTE = { sub: 'e1', userId: 'e1', role: 'estudiante' as const, empresaId: null };
const FACILITADOR = { sub: 'f1', userId: 'f1', role: 'facilitador' as const, empresaId: null };
const ADMIN = { sub: 'a1', userId: 'a1', role: 'danalytics_admin' as const, empresaId: null };

function prismaCon(plantillas: unknown[], sesiones: unknown[] = []) {
  return {
    plantillaFormulario: { findMany: vi.fn().mockResolvedValue(plantillas) },
    sesion: { findMany: vi.fn().mockResolvedValue(sesiones) },
  };
}

describe('ActorScopeService.cargarFlujo', () => {
  it('carga plantillas activas del programa con las respuestas DEL actor y las sesiones con sus vínculos', async () => {
    const prisma = prismaCon(
      [{ id: 'ini', tipoFormulario: 'diagnostico_inicial', respuestas: [{ estado: 'submitted', sesionId: null }] }],
      [{ id: 's1', numeroSesion: 1, tipo: 'entrenamiento', fechaProgramada: new Date(), formularios: [{ plantillaId: 'jor' }] }],
    );
    const flujo = await new ActorScopeService().cargarFlujo(prisma as any, ESTUDIANTE, 'p1');
    expect(flujo).toEqual({
      plantillas: [{ id: 'ini', tipoFormulario: 'diagnostico_inicial', respuestas: [{ estado: 'submitted', sesionId: null }] }],
      sesiones: [{ id: 's1', numeroSesion: 1, tipo: 'entrenamiento', fechaProgramada: expect.any(Date), plantillaIds: ['jor'] }],
    });
    const args = prisma.plantillaFormulario.findMany.mock.calls[0][0];
    expect(args.where).toMatchObject({ programaId: 'p1', activa: true });
    expect(args.select.respuestas.where).toEqual({ usuarioRespondienteId: 'e1' });
    expect(prisma.sesion.findMany.mock.calls[0][0].where).toEqual({ programaId: 'p1' });
  });

  it('facilitador/admin → null sin consultar', async () => {
    const prisma = prismaCon([]);
    const svc = new ActorScopeService();
    expect(await svc.cargarFlujo(prisma as any, FACILITADOR, 'p1')).toBeNull();
    expect(await svc.cargarFlujo(prisma as any, ADMIN, 'p1')).toBeNull();
    expect(prisma.plantillaFormulario.findMany).not.toHaveBeenCalled();
  });
});

describe('ActorScopeService.assertRequisitosCumplidos', () => {
  const sinIngreso = [{ id: 'ini', tipoFormulario: 'diagnostico_inicial', respuestas: [] }];

  it('estudiante sin el formulario requerido → FORMULARIO_REQUERIDO_PENDIENTE (403) con las plantillaIds', async () => {
    const prisma = prismaCon(sinIngreso);
    await expect(
      new ActorScopeService().assertRequisitosCumplidos(prisma as any, ESTUDIANTE, 'p1', 'formularios'),
    ).rejects.toMatchObject({
      code: 'FORMULARIO_REQUERIDO_PENDIENTE',
      statusCode: 403,
      details: { plantillaIds: ['ini'], faltan: [{ plantillaId: 'ini', tipoFormulario: 'diagnostico_inicial', sesionId: null }] },
    });
  });

  it('estudiante con todo enviado → permitido', async () => {
    const prisma = prismaCon([{ id: 'ini', tipoFormulario: 'diagnostico_inicial', respuestas: [{ estado: 'submitted', sesionId: null }] }]);
    await expect(
      new ActorScopeService().assertRequisitosCumplidos(prisma as any, ESTUDIANTE, 'p1', 'formularios'),
    ).resolves.toBeUndefined();
  });

  it('facilitador y admin nunca se bloquean', async () => {
    const prisma = prismaCon(sinIngreso);
    const svc = new ActorScopeService();
    await expect(svc.assertRequisitosCumplidos(prisma as any, FACILITADOR, 'p1', 'material_sesion', { sesionId: 's1' })).resolves.toBeUndefined();
    await expect(svc.assertRequisitosCumplidos(prisma as any, ADMIN, 'p1', 'plantillas_grupo')).resolves.toBeUndefined();
    expect(prisma.plantillaFormulario.findMany).not.toHaveBeenCalled();
  });
});
