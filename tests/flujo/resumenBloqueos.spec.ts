/**
 * HU-25 §D — `GET estudiante/resumen` (inicio del estudiante) también expone los bloqueos del
 * flujo de formularios: `programas[].bloqueos` (mismo cálculo que `GET estudiante/programas/:id/pendientes`)
 * y `proximaSesion.bloqueada` cuenta el bloqueo por formulario, no solo el de tiempo.
 */
import { describe, it, expect, vi } from 'vitest';
import 'reflect-metadata';

import { ActorSesionesController } from '../../apps/api/src/modules/sesiones/interfaces/actor-sesiones.controller';
import { PendientesEstudianteService } from '../../apps/api/src/modules/sesiones/application/pendientes-estudiante.service';
import type { FlujoEstudiante } from '../../apps/api/src/shared/catalogos/flujo-formularios';

const ESTUDIANTE = { sub: 'e1', userId: 'e1', role: 'estudiante' as const, empresaId: null };
const DIA = 86_400_000;

function programa(id: string, sesiones: { id: string; numeroSesion: number; fechaProgramada: Date }[]) {
  return {
    id,
    nombre: `Programa ${id}`,
    timezone: 'UTC',
    totalSesionesEsperadas: null,
    bitacoraHabilitadaEn: null,
    presentacionDesdeSesion: null,
    empresa: null,
    sesiones: sesiones.map((s) => ({
      ...s,
      titulo: `S${s.numeroSesion}`,
      urlPresentacion: 'https://x/p',
      presentacionArchivoKey: null,
      urlGrabacion: null,
      urlRecursos: null,
    })),
    grupos: [],
  };
}

function build(programas: unknown[], flujos: Record<string, FlujoEstudiante | null>) {
  const prismaMock = {
    programa: { findMany: vi.fn().mockResolvedValue(programas) },
    plantillaFormulario: { findMany: vi.fn().mockResolvedValue([]) },
    participantePrograma: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const scopeStub = {
    programaScope: vi.fn().mockReturnValue({}),
    graciaVencida: vi.fn().mockReturnValue(false),
    cargarFlujo: vi.fn(async (_p: unknown, _a: unknown, programaId: string) => flujos[programaId] ?? null),
  };
  const pendientes = new PendientesEstudianteService(prismaMock as any, scopeStub as any);
  const controller = new ActorSesionesController(prismaMock as any, scopeStub as any, {} as any, pendientes);
  return { controller, scopeStub, prismaMock };
}

// Sin encuesta de ingreso enviada: bloquea formularios y todas las sesiones.
const sinIngreso = (sesionIds: string[]): FlujoEstudiante => ({
  plantillas: [{ id: 'ini', tipoFormulario: 'diagnostico_inicial', respuestas: [] }],
  sesiones: sesionIds.map((id, i) => ({
    id,
    numeroSesion: i + 1,
    tipo: 'entrenamiento',
    fechaProgramada: new Date(Date.now() + (i + 1) * DIA),
    plantillaIds: [],
  })),
});

const alDia: FlujoEstudiante = {
  plantillas: [{ id: 'ini', tipoFormulario: 'diagnostico_inicial', respuestas: [{ estado: 'submitted', sesionId: null }] }],
  sesiones: [],
};

describe('GET estudiante/resumen — bloqueos del flujo (HU-25 §D)', () => {
  it('cada programa trae sus bloqueos (calculados por el servidor)', async () => {
    const { controller, scopeStub } = build(
      [programa('p1', [{ id: 's1', numeroSesion: 1, fechaProgramada: new Date(Date.now() + DIA) }]), programa('p2', [])],
      { p1: sinIngreso(['s1']), p2: alDia },
    );
    const r = await controller.resumenEstudiante(ESTUDIANTE);
    const p1 = r.programas.find((p) => p.id === 'p1')!;
    const p2 = r.programas.find((p) => p.id === 'p2')!;
    expect(p1.bloqueos.map((b) => b.recurso)).toEqual(['formularios', 'sesion']);
    expect(p1.bloqueos[0].faltan[0]).toMatchObject({ plantillaId: 'ini', sesionId: null });
    expect(p2.bloqueos).toEqual([]);
    expect(scopeStub.cargarFlujo).toHaveBeenCalledTimes(2);
  });

  it('proximaSesion bloqueada por formulario: bloqueada=true, motivo "formulario" y lo que falta', async () => {
    // La próxima sesión (s2) queda bloqueada porque falta la encuesta de ingreso.
    const pasada = new Date(Date.now() - 2 * DIA);
    const futura = new Date(Date.now() + DIA);
    const flujo: FlujoEstudiante = {
      plantillas: [{ id: 'ini', tipoFormulario: 'diagnostico_inicial', respuestas: [] }],
      sesiones: [
        { id: 's1', numeroSesion: 1, tipo: 'entrenamiento', fechaProgramada: pasada, plantillaIds: [] },
        { id: 's2', numeroSesion: 2, tipo: 'entrenamiento', fechaProgramada: futura, plantillaIds: [] },
      ],
    };
    const { controller } = build(
      [programa('p1', [{ id: 's1', numeroSesion: 1, fechaProgramada: pasada }, { id: 's2', numeroSesion: 2, fechaProgramada: futura }])],
      { p1: flujo },
    );
    const r = await controller.resumenEstudiante(ESTUDIANTE);
    expect(r.proximaSesion).toMatchObject({ numeroSesion: 2, bloqueada: true, motivoBloqueo: 'formulario' });
    expect(r.proximaSesion!.faltan.map((f) => f.plantillaId)).toEqual(['ini']);
  });

  it('sin bloqueo por formulario el motivo es el de tiempo (o ninguno)', async () => {
    const futura = new Date(Date.now() + DIA);
    const { controller } = build([programa('p1', [{ id: 's1', numeroSesion: 1, fechaProgramada: futura }])], {
      p1: { ...alDia, sesiones: [{ id: 's1', numeroSesion: 1, tipo: 'entrenamiento', fechaProgramada: futura, plantillaIds: [] }] },
    });
    const r = await controller.resumenEstudiante(ESTUDIANTE);
    expect(r.proximaSesion?.faltan).toEqual([]);
    expect(r.proximaSesion?.motivoBloqueo).toBe(r.proximaSesion?.bloqueada ? 'tiempo' : null);
  });
});
