/**
 * HU-06 — `RecordatoriosService.ejecutar`: carga (sin N+1), dedupe contra `NotificacionEmail`,
 * agrupación, exclusiones y tolerancia a fallos. Prisma y EmailService mockeados: no se envía nada.
 */
import { describe, it, expect, vi } from 'vitest';

import { RecordatoriosService } from '../../apps/api/src/modules/notificaciones/application/recordatorios.service';

const DIA = 86_400_000;
const NOW = new Date('2026-11-17T13:00:00Z');
const hace = (d: number) => new Date(NOW.getTime() - d * DIA);
const en = (d: number) => new Date(NOW.getTime() + d * DIA);

const TIPOS = [
  'recordatorio_formularios',
  'recordatorio_seguimiento_reto',
  'recordatorio_entrega_reto',
  'aviso_facilitador_reto_proximo',
  'aviso_facilitador_reto_iniciado',
];

const usuario = (id: string, over: Record<string, unknown> = {}) => ({
  id, nombre: id.toUpperCase(), email: `${id}@x.com`, idioma: null, activo: true, ...over,
});
const part = (id: string, over: Record<string, unknown> = {}) => ({
  activo: true, confirmadoEn: hace(10), usuario: usuario(id), ...over,
});

function programaDb(over: Record<string, unknown> = {}) {
  return {
    id: 'p1', nombre: 'Programa X', estado: 'activo', activo: true,
    bitacoraHabilitadaEn: null, presentacionDesdeSesion: null,
    sesiones: [{ numeroSesion: 1, fechaProgramada: hace(20) }],
    facilitadores: [],
    participantes: [part('e1')],
    grupos: [],
    ...over,
  };
}

function build(opts: {
  programas?: unknown[];
  plantillas?: unknown[];
  respuestas?: unknown[];
  envios?: unknown[];
} = {}) {
  const prisma = {
    programa: { findMany: vi.fn().mockResolvedValue(opts.programas ?? []) },
    plantillaFormulario: { findMany: vi.fn().mockResolvedValue(opts.plantillas ?? []) },
    respuestaFormulario: { findMany: vi.fn().mockResolvedValue(opts.respuestas ?? []) },
    notificacionEmail: { findMany: vi.fn().mockResolvedValue(opts.envios ?? []) },
  };
  const email = {
    sendRecordatorioFormularios: vi.fn().mockResolvedValue(undefined),
    sendRecordatorioSeguimientoReto: vi.fn().mockResolvedValue(undefined),
    sendRecordatorioEntregaReto: vi.fn().mockResolvedValue(undefined),
    sendAvisoRetoProximo: vi.fn().mockResolvedValue(undefined),
    sendAvisoRetoIniciado: vi.fn().mockResolvedValue(undefined),
  };
  const service = new RecordatoriosService(prisma as any, email as any);
  return { service, prisma, email };
}

// Por defecto un tipo de UNA respuesta (la jornada, `feedback`, es por sesión: ver su describe).
const plantilla = (id: string, programaId = 'p1', tipoFormulario = 'satisfaccion', sesiones: unknown[] = []) => ({
  id, programaId, nombre: `Form ${id}`, tipoFormulario, sesiones,
});
const ligada = (id: string, numeroSesion: number, fechaProgramada: Date) => ({ sesion: { id, numeroSesion, fechaProgramada } });

describe('RecordatoriosService.ejecutar — resumen', () => {
  it('devuelve una entrada por cada uno de los 5 tipos aunque no haya datos', async () => {
    const { service } = build();
    const r = await service.ejecutar(NOW);
    expect(Object.keys(r).sort()).toEqual([...TIPOS].sort());
    for (const t of TIPOS) expect(r[t]).toEqual({ candidatos: 0, enviados: 0, omitidosPorDedupe: 0, fallidos: 0 });
  });
});

describe('RecordatoriosService.ejecutar — formularios', () => {
  it('un estudiante con 2 formularios pendientes recibe UN correo que los lista', async () => {
    const { service, email } = build({
      programas: [programaDb()],
      plantillas: [plantilla('f1'), plantilla('f2', 'p1', 'diagnostico_final')],
    });
    const r = await service.ejecutar(NOW);
    expect(email.sendRecordatorioFormularios).toHaveBeenCalledTimes(1);
    const [to, locale, vars, refs] = email.sendRecordatorioFormularios.mock.calls[0];
    expect(to).toBe('e1@x.com');
    expect(locale).toBe('es');
    expect(vars.nombreUsuario).toBe('E1');
    expect(vars.programas[0].formularios.map((f: any) => f.plantillaId)).toEqual(['f1', 'f2']);
    expect(refs).toEqual({ usuarioId: 'e1', programaId: 'p1' });
    expect(r.recordatorio_formularios).toEqual({ candidatos: 1, enviados: 1, omitidosPorDedupe: 0, fallidos: 0 });
  });

  it('los formularios con respuesta `submitted` no cuentan', async () => {
    const { service, email } = build({
      programas: [programaDb()],
      plantillas: [plantilla('f1'), plantilla('f2')],
      respuestas: [{ plantillaId: 'f1', usuarioRespondienteId: 'e1' }],
    });
    await service.ejecutar(NOW);
    expect(email.sendRecordatorioFormularios.mock.calls[0][2].programas[0].formularios.map((f: any) => f.plantillaId)).toEqual(['f2']);
  });

  it("usa el idioma del usuario ('pt')", async () => {
    const { service, email } = build({
      programas: [programaDb({ participantes: [part('e1', { usuario: usuario('e1', { idioma: 'pt' }) })] })],
      plantillas: [plantilla('f1')],
    });
    await service.ejecutar(NOW);
    expect(email.sendRecordatorioFormularios.mock.calls[0][1]).toBe('pt');
  });

  it('dedupe: último envío hace 1 día → no envía y cuenta omitidosPorDedupe', async () => {
    const { service, email } = build({
      programas: [programaDb()],
      plantillas: [plantilla('f1')],
      envios: [{ tipo: 'recordatorio_formularios', usuarioId: 'e1', programaId: 'p1', estado: 'enviada', createdAt: hace(1) }],
    });
    const r = await service.ejecutar(NOW);
    expect(email.sendRecordatorioFormularios).not.toHaveBeenCalled();
    expect(r.recordatorio_formularios).toEqual({ candidatos: 1, enviados: 0, omitidosPorDedupe: 1, fallidos: 0 });
  });

  it('exclusiones: matrícula sin confirmar, inactiva, usuario inactivo o sin email', async () => {
    const { service, email } = build({
      programas: [programaDb({
        participantes: [
          part('a', { confirmadoEn: null }),
          part('b', { activo: false }),
          part('c', { usuario: usuario('c', { activo: false }) }),
          part('d', { usuario: usuario('d', { email: null }) }),
        ],
      })],
      plantillas: [plantilla('f1')],
    });
    const r = await service.ejecutar(NOW);
    expect(email.sendRecordatorioFormularios).not.toHaveBeenCalled();
    expect(r.recordatorio_formularios.candidatos).toBe(0);
  });

  it('exclusiones de programa: finalizado, cancelado, inactivo', async () => {
    const { service, email } = build({
      programas: [programaDb({ estado: 'finalizado' }), programaDb({ id: 'p2', estado: 'cancelado' }), programaDb({ id: 'p3', activo: false })],
      plantillas: [plantilla('f1', 'p1'), plantilla('f2', 'p2'), plantilla('f3', 'p3')],
    });
    await service.ejecutar(NOW);
    expect(email.sendRecordatorioFormularios).not.toHaveBeenCalled();
  });
});

describe('RecordatoriosService.ejecutar — jornada por sesión (HU-25 §C)', () => {
  const jornada = () =>
    plantilla('fb', 'p1', 'feedback', [ligada('s1', 1, hace(7)), ligada('s2', 2, hace(1)), ligada('s3', 3, en(6))]);

  it('un pendiente por cada sesión ligada YA iniciada sin respuesta enviada CON ese sesionId', async () => {
    const { service, email, prisma } = build({
      programas: [programaDb()],
      plantillas: [jornada()],
      respuestas: [{ plantillaId: 'fb', usuarioRespondienteId: 'e1', sesionId: 's1' }],
    });
    await service.ejecutar(NOW);
    expect(email.sendRecordatorioFormularios).toHaveBeenCalledTimes(1);
    const forms = email.sendRecordatorioFormularios.mock.calls[0][2].programas[0].formularios;
    // s1 respondida, s3 todavía no empieza: solo queda s2.
    expect(forms).toEqual([{ plantillaId: 'fb', nombre: 'Form fb', tipoFormulario: 'feedback', sesionId: 's2', sesionNumero: 2 }]);
    // La consulta trae el sesionId de las respuestas y las sesiones ligadas de cada plantilla.
    expect(prisma.respuestaFormulario.findMany.mock.calls[0][0].select).toMatchObject({ sesionId: true });
    expect(prisma.plantillaFormulario.findMany.mock.calls[0][0].select.sesiones).toBeTruthy();
  });

  it('una jornada enviada para una sesión NO cuenta para las demás', async () => {
    const { service, email } = build({
      programas: [programaDb()],
      plantillas: [plantilla('fb', 'p1', 'feedback', [ligada('s1', 1, hace(7)), ligada('s2', 2, hace(1))])],
      respuestas: [{ plantillaId: 'fb', usuarioRespondienteId: 'e1', sesionId: 's1' }],
    });
    await service.ejecutar(NOW);
    const forms = email.sendRecordatorioFormularios.mock.calls[0][2].programas[0].formularios;
    expect(forms.map((f: any) => f.sesionId)).toEqual(['s2']);
  });

  it('antes de que empiece la primera sesión ligada la jornada no está pendiente', async () => {
    const { service, email } = build({
      programas: [programaDb()],
      plantillas: [plantilla('fb', 'p1', 'feedback', [ligada('s1', 1, en(2))])],
    });
    const r = await service.ejecutar(NOW);
    expect(email.sendRecordatorioFormularios).not.toHaveBeenCalled();
    expect(r.recordatorio_formularios.candidatos).toBe(0);
  });

  it('una respuesta sin sesionId (legado) no marca respondida ninguna sesión de la jornada', async () => {
    const { service, email } = build({
      programas: [programaDb()],
      plantillas: [plantilla('fb', 'p1', 'feedback', [ligada('s1', 1, hace(7))])],
      respuestas: [{ plantillaId: 'fb', usuarioRespondienteId: 'e1', sesionId: null }],
    });
    await service.ejecutar(NOW);
    const forms = email.sendRecordatorioFormularios.mock.calls[0][2].programas[0].formularios;
    expect(forms.map((f: any) => f.sesionId)).toEqual(['s1']);
  });

  it('los formularios de una sola respuesta no llevan sesionId', async () => {
    const { service, email } = build({ programas: [programaDb()], plantillas: [plantilla('f1')] });
    await service.ejecutar(NOW);
    const [f] = email.sendRecordatorioFormularios.mock.calls[0][2].programas[0].formularios;
    expect(f.sesionId ?? null).toBeNull();
  });
});

describe('RecordatoriosService.ejecutar — reto y avisos', () => {
  const programaReto = () =>
    programaDb({
      bitacoraHabilitadaEn: hace(5),
      facilitadores: [{ usuario: usuario('fac1') }],
      participantes: [part('e1'), part('e2')],
      grupos: [{ id: 'g1', finalizadoEn: null, miembros: [{ usuarioId: 'e1' }, { usuarioId: 'e2' }], presentacionFinal: null, respuestasFormulario: [] }],
    });

  it('programa con reto habilitado y grupo sin entregar: seguimiento + entrega a los miembros y aviso de iniciado al facilitador', async () => {
    const { service, email } = build({ programas: [programaReto()] });
    const r = await service.ejecutar(NOW);
    expect(email.sendRecordatorioSeguimientoReto).toHaveBeenCalledTimes(2);
    expect(email.sendRecordatorioEntregaReto).toHaveBeenCalledTimes(2);
    expect(email.sendAvisoRetoIniciado).toHaveBeenCalledTimes(1);
    expect(email.sendAvisoRetoIniciado.mock.calls[0][0]).toBe('fac1@x.com');
    expect(email.sendRecordatorioEntregaReto.mock.calls[0][2].programas[0].faltantes).toEqual(['presentacion', 'bitacora', 'plantillaProyecto']);
    expect(r.recordatorio_entrega_reto.enviados).toBe(2);
    expect(r.aviso_facilitador_reto_iniciado.enviados).toBe(1);
  });

  it('aviso de reto próximo: sesión a 5 días y sin grupos', async () => {
    const p = programaDb({
      presentacionDesdeSesion: 3,
      sesiones: [{ numeroSesion: 1, fechaProgramada: hace(10) }, { numeroSesion: 3, fechaProgramada: en(5) }],
      facilitadores: [{ usuario: usuario('fac1') }],
      participantes: [],
    });
    const { service, email } = build({ programas: [p] });
    const r = await service.ejecutar(NOW);
    expect(email.sendAvisoRetoProximo).toHaveBeenCalledTimes(1);
    expect(email.sendAvisoRetoProximo.mock.calls[0][3]).toEqual({ usuarioId: 'fac1', programaId: 'p1' });
    expect(r.aviso_facilitador_reto_proximo).toEqual({ candidatos: 1, enviados: 1, omitidosPorDedupe: 0, fallidos: 0 });
  });

  it('los avisos al facilitador no se repiten si ya hay un NotificacionEmail no fallido', async () => {
    const { service, email } = build({
      programas: [programaReto()],
      envios: [{ tipo: 'aviso_facilitador_reto_iniciado', usuarioId: 'fac1', programaId: 'p1', estado: 'enviada', createdAt: hace(60) }],
    });
    const r = await service.ejecutar(NOW);
    expect(email.sendAvisoRetoIniciado).not.toHaveBeenCalled();
    expect(r.aviso_facilitador_reto_iniciado).toEqual({ candidatos: 1, enviados: 0, omitidosPorDedupe: 1, fallidos: 0 });
  });

  it('un grupo con la entrega completa no genera recordatorios de reto', async () => {
    const p = programaReto();
    (p as any).grupos[0].presentacionFinal = { entregadoEn: hace(1) };
    (p as any).grupos[0].respuestasFormulario = [{ plantilla: { tipoFormulario: 'bitacora' } }, { plantilla: { tipoFormulario: 'plantilla_proyecto' } }];
    const { service, email } = build({ programas: [p] });
    await service.ejecutar(NOW);
    expect(email.sendRecordatorioSeguimientoReto).not.toHaveBeenCalled();
    expect(email.sendRecordatorioEntregaReto).not.toHaveBeenCalled();
  });
});

describe('RecordatoriosService.ejecutar — robustez', () => {
  it('un fallo de envío no corta el lote: se cuenta en `fallidos` y se sigue', async () => {
    const { service, email } = build({
      programas: [programaDb({ participantes: [part('e1'), part('e2'), part('e3')] })],
      plantillas: [plantilla('f1')],
    });
    email.sendRecordatorioFormularios.mockImplementation(async (to: string) => {
      if (to === 'e2@x.com') throw new Error('smtp caído');
    });
    const r = await service.ejecutar(NOW);
    expect(email.sendRecordatorioFormularios).toHaveBeenCalledTimes(3);
    expect(r.recordatorio_formularios).toEqual({ candidatos: 3, enviados: 2, omitidosPorDedupe: 0, fallidos: 1 });
  });

  it('sin N+1: el número de consultas no depende de la cantidad de estudiantes ni programas', async () => {
    const muchos = Array.from({ length: 30 }, (_, i) => part(`e${i}`));
    const programas = [programaDb({ participantes: muchos }), programaDb({ id: 'p2', participantes: muchos })];
    const { service, prisma } = build({ programas, plantillas: [plantilla('f1', 'p1'), plantilla('f1b', 'p2')] });
    await service.ejecutar(NOW);
    expect(prisma.programa.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.plantillaFormulario.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.respuestaFormulario.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.notificacionEmail.findMany).toHaveBeenCalledTimes(1);
  });

  it('la consulta de programas excluye finalizado/cancelado/inactivo y la de envíos ignora fallidos', async () => {
    const { service, prisma } = build({ programas: [programaDb()], plantillas: [plantilla('f1')] });
    await service.ejecutar(NOW);
    expect(prisma.programa.findMany.mock.calls[0][0].where).toMatchObject({ activo: true, estado: { in: ['borrador', 'activo'] } });
    const w = prisma.notificacionEmail.findMany.mock.calls[0][0].where;
    expect(w.tipo.in.sort()).toEqual([...TIPOS].sort());
    expect(w.estado).toEqual({ not: 'fallida' });
  });

  it('usa las cadencias de las variables de entorno', async () => {
    process.env.RECORDATORIO_FORMULARIOS_DIAS = '10';
    try {
      const { service, email } = build({
        programas: [programaDb()],
        plantillas: [plantilla('f1')],
        envios: [{ tipo: 'recordatorio_formularios', usuarioId: 'e1', programaId: 'p1', estado: 'enviada', createdAt: hace(5) }],
      });
      await service.ejecutar(NOW);
      expect(email.sendRecordatorioFormularios).not.toHaveBeenCalled();
    } finally {
      delete process.env.RECORDATORIO_FORMULARIOS_DIAS;
    }
  });
});
