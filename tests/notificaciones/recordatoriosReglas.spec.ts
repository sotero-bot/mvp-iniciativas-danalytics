/**
 * HU-06 — reglas puras de los recordatorios (sin Prisma, `now` explícito).
 */
import { describe, it, expect } from 'vitest';

import {
  candidatosAvisoRetoIniciado,
  candidatosAvisoRetoProximo,
  candidatosEntregaReto,
  candidatosFormularios,
  candidatosSeguimientoReto,
  debeEnviarse,
  type EnvioPrevio,
  type GrupoDatos,
  type ProgramaDatos,
  type UsuarioDatos,
} from '../../apps/api/src/modules/notificaciones/application/recordatorios.reglas';
import { leerCadencias } from '../../apps/api/src/modules/notificaciones/application/recordatorios.config';

const DIA = 86_400_000;
const NOW = new Date('2026-11-17T13:00:00Z');
const hace = (dias: number) => new Date(NOW.getTime() - dias * DIA);
const en = (dias: number) => new Date(NOW.getTime() + dias * DIA);

function usuario(id: string, over: Partial<UsuarioDatos> = {}): UsuarioDatos {
  return { id, nombre: id.toUpperCase(), email: `${id}@x.com`, idioma: null, activo: true, ...over };
}

const form = (plantillaId: string, respondido = false, tipoFormulario = 'feedback') => ({
  plantillaId, nombre: `Form ${plantillaId}`, tipoFormulario, respondido,
});

function participante(id: string, over: Record<string, unknown> = {}) {
  return {
    usuario: usuario(id), activo: true, confirmadoEn: hace(10),
    formularios: [form('f1'), form('f2', false, 'diagnostico_final')], ...over,
  };
}

function grupo(id: string, miembrosIds: string[], over: Partial<GrupoDatos> = {}): GrupoDatos {
  return { id, finalizadoEn: null, miembrosIds, presentacionFinal: null, respuestasFormulario: [], ...over };
}

function programa(over: Partial<ProgramaDatos> = {}): ProgramaDatos {
  return {
    id: 'p1', nombre: 'Programa X', estado: 'activo', activo: true,
    bitacoraHabilitadaEn: null, presentacionDesdeSesion: null,
    sesiones: [{ numeroSesion: 1, fechaProgramada: hace(20) }],
    facilitadores: [usuario('fac1'), usuario('fac2')],
    participantes: [participante('e1')],
    grupos: [], ...over,
  };
}

/** Programa en fase 3 (reto habilitado) con un grupo de e1 y e2 sin entregar nada. */
function programaReto(over: Partial<ProgramaDatos> = {}): ProgramaDatos {
  return programa({
    bitacoraHabilitadaEn: hace(5),
    participantes: [participante('e1', { formularios: [] }), participante('e2', { formularios: [] })],
    grupos: [grupo('g1', ['e1', 'e2'])],
    ...over,
  });
}

const envio = (tipo: string, usuarioId: string, dias: number, over: Partial<EnvioPrevio> = {}): EnvioPrevio => ({
  tipo, usuarioId, programaId: 'p1', estado: 'enviada', createdAt: hace(dias), ...over,
});

describe('debeEnviarse', () => {
  it('sin envío previo → true', () => expect(debeEnviarse(null, 3, NOW)).toBe(true));
  it('hace 1 día con cadencia 3 → false', () => expect(debeEnviarse(hace(1), 3, NOW)).toBe(false));
  it('hace 4 días con cadencia 3 → true', () => expect(debeEnviarse(hace(4), 3, NOW)).toBe(true));
  it('justo la cadencia (con la tolerancia del cron) → true', () => expect(debeEnviarse(hace(3), 3, NOW)).toBe(true));
  it('2 días 23 h 30 min (jitter del cron) → true', () => {
    expect(debeEnviarse(new Date(NOW.getTime() - (3 * DIA - 30 * 60_000)), 3, NOW)).toBe(true);
  });
});

describe('candidatosFormularios', () => {
  it('estudiante con 2 formularios pendientes y sin envío previo → 1 candidato que lista los 2', () => {
    const r = candidatosFormularios([programa()], [], 3, NOW);
    expect(r.aEnviar).toHaveLength(1);
    expect(r.aEnviar[0]).toMatchObject({ tipo: 'recordatorio_formularios', usuarioId: 'e1', email: 'e1@x.com', programaId: 'p1', idioma: 'es' });
    expect(r.aEnviar[0].vars.programas[0].formularios?.map((f) => f.plantillaId)).toEqual(['f1', 'f2']);
  });

  it('último envío hace 1 día, cadencia 3 → 0 a enviar, 1 omitido', () => {
    const r = candidatosFormularios([programa()], [envio('recordatorio_formularios', 'e1', 1)], 3, NOW);
    expect(r.aEnviar).toHaveLength(0);
    expect(r.omitidosPorDedupe).toBe(1);
    expect(r.candidatos).toHaveLength(1);
  });

  it('último envío hace 4 días → 1', () => {
    expect(candidatosFormularios([programa()], [envio('recordatorio_formularios', 'e1', 4)], 3, NOW).aEnviar).toHaveLength(1);
  });

  it('último envío FALLIDO hace 1 día → 1 (los fallidos no cuentan)', () => {
    const r = candidatosFormularios([programa()], [envio('recordatorio_formularios', 'e1', 1, { estado: 'fallida' })], 3, NOW);
    expect(r.aEnviar).toHaveLength(1);
  });

  it('un envío de OTRO tipo o de otro usuario no cuenta', () => {
    const r = candidatosFormularios([programa()], [envio('recordatorio_entrega_reto', 'e1', 1), envio('recordatorio_formularios', 'otro', 1)], 3, NOW);
    expect(r.aEnviar).toHaveLength(1);
  });

  it('matrícula sin confirmar o inactiva → 0', () => {
    expect(candidatosFormularios([programa({ participantes: [participante('e1', { confirmadoEn: null })] })], [], 3, NOW).candidatos).toHaveLength(0);
    expect(candidatosFormularios([programa({ participantes: [participante('e1', { activo: false })] })], [], 3, NOW).candidatos).toHaveLength(0);
  });

  it('usuario inactivo o sin email → 0', () => {
    const inactivo = participante('e1', { usuario: usuario('e1', { activo: false }) });
    const sinEmail = participante('e1', { usuario: usuario('e1', { email: null }) });
    expect(candidatosFormularios([programa({ participantes: [inactivo] })], [], 3, NOW).candidatos).toHaveLength(0);
    expect(candidatosFormularios([programa({ participantes: [sinEmail] })], [], 3, NOW).candidatos).toHaveLength(0);
  });

  it('programa finalizado, cancelado o inactivo → 0', () => {
    for (const over of [{ estado: 'finalizado' }, { estado: 'cancelado' }, { activo: false }]) {
      expect(candidatosFormularios([programa(over)], [], 3, NOW).candidatos).toHaveLength(0);
    }
  });

  it('programa en borrador: solo cuenta la encuesta de ingreso', () => {
    const p = programa({
      estado: 'borrador',
      participantes: [participante('e1', { formularios: [form('f1', false, 'diagnostico_inicial'), form('f2', false, 'feedback')] })],
    });
    const r = candidatosFormularios([p], [], 3, NOW);
    expect(r.aEnviar[0].vars.programas[0].formularios?.map((f) => f.plantillaId)).toEqual(['f1']);
  });

  it('formularios ya respondidos no cuentan; sin pendientes → 0', () => {
    const p = programa({ participantes: [participante('e1', { formularios: [form('f1', true)] })] });
    expect(candidatosFormularios([p], [], 3, NOW).candidatos).toHaveLength(0);
  });

  it('un estudiante en dos programas recibe UN correo que lista ambos (programaId null)', () => {
    const p2 = programa({ id: 'p2', nombre: 'Programa Y' });
    const r = candidatosFormularios([programa(), p2], [], 3, NOW);
    expect(r.aEnviar).toHaveLength(1);
    expect(r.aEnviar[0].programaId).toBeNull();
    expect(r.aEnviar[0].vars.programas.map((x) => x.programaId)).toEqual(['p1', 'p2']);
  });

  it("idioma: 'pt' → 'pt'; valor desconocido → 'es'", () => {
    const pt = participante('e1', { usuario: usuario('e1', { idioma: 'pt' }) });
    const raro = participante('e1', { usuario: usuario('e1', { idioma: 'en' }) });
    expect(candidatosFormularios([programa({ participantes: [pt] })], [], 3, NOW).aEnviar[0].idioma).toBe('pt');
    expect(candidatosFormularios([programa({ participantes: [raro] })], [], 3, NOW).aEnviar[0].idioma).toBe('es');
  });
});

describe('candidatosSeguimientoReto / candidatosEntregaReto', () => {
  it('programa en fase 2 → 0 de seguimiento y de entrega', () => {
    const p = programaReto({ bitacoraHabilitadaEn: null, sesiones: [{ numeroSesion: 1, fechaProgramada: hace(5) }, { numeroSesion: 2, fechaProgramada: en(5) }] });
    expect(candidatosSeguimientoReto([p], [], 7, NOW).candidatos).toHaveLength(0);
    expect(candidatosEntregaReto([p], [], 3, NOW).candidatos).toHaveLength(0);
  });

  it('fase 3, grupo con entrega completa → 0', () => {
    const completo = grupo('g1', ['e1', 'e2'], {
      presentacionFinal: { entregadoEn: hace(1) },
      respuestasFormulario: [{ plantilla: { tipoFormulario: 'bitacora' } }, { plantilla: { tipoFormulario: 'plantilla_proyecto' } }],
    });
    const p = programaReto({ grupos: [completo] });
    expect(candidatosSeguimientoReto([p], [], 7, NOW).candidatos).toHaveLength(0);
    expect(candidatosEntregaReto([p], [], 3, NOW).candidatos).toHaveLength(0);
  });

  it('fase 3, grupo finalizado → 0', () => {
    const p = programaReto({ grupos: [grupo('g1', ['e1', 'e2'], { finalizadoEn: hace(1) })] });
    expect(candidatosSeguimientoReto([p], [], 7, NOW).candidatos).toHaveLength(0);
    expect(candidatosEntregaReto([p], [], 3, NOW).candidatos).toHaveLength(0);
  });

  it('entrega habilitada y falta la bitácora → todos los miembros; vars.faltantes incluye bitacora y NO la presentación entregada', () => {
    const g = grupo('g1', ['e1', 'e2'], {
      presentacionFinal: { entregadoEn: hace(1) },
      respuestasFormulario: [{ plantilla: { tipoFormulario: 'plantilla_proyecto' } }],
    });
    const r = candidatosEntregaReto([programaReto({ grupos: [g] })], [], 3, NOW);
    expect(r.aEnviar.map((c) => c.usuarioId)).toEqual(['e1', 'e2']);
    expect(r.aEnviar[0]).toMatchObject({ tipo: 'recordatorio_entrega_reto', programaId: 'p1' });
    expect(r.aEnviar[0].vars.programas[0].faltantes).toEqual(['bitacora']);
  });

  it('una bitácora en `draft` cuenta como entregada (se usa faltanteEntrega, no el estado)', () => {
    const g = grupo('g1', ['e1'], { respuestasFormulario: [{ plantilla: { tipoFormulario: 'bitacora' } }] });
    const r = candidatosEntregaReto([programaReto({ grupos: [g] })], [], 3, NOW);
    expect(r.aEnviar[0].vars.programas[0].faltantes).toEqual(['presentacion', 'plantillaProyecto']);
  });

  it('seguimiento: fase 3 con grupo incompleto → miembros; cadencia 7 días', () => {
    const p = programaReto();
    expect(candidatosSeguimientoReto([p], [], 7, NOW).aEnviar.map((c) => c.usuarioId)).toEqual(['e1', 'e2']);
    const reciente = [envio('recordatorio_seguimiento_reto', 'e1', 3)];
    const r = candidatosSeguimientoReto([p], reciente, 7, NOW);
    expect(r.aEnviar.map((c) => c.usuarioId)).toEqual(['e2']);
    expect(r.omitidosPorDedupe).toBe(1);
  });

  it('fase 3 por calendario terminado sin bitácora habilitada: seguimiento sí, entrega no', () => {
    const p = programaReto({ bitacoraHabilitadaEn: null, sesiones: [{ numeroSesion: 1, fechaProgramada: hace(10) }] });
    expect(candidatosSeguimientoReto([p], [], 7, NOW).aEnviar).toHaveLength(2);
    expect(candidatosEntregaReto([p], [], 3, NOW).candidatos).toHaveLength(0);
  });

  it('presentacionDesdeSesion aún no ocurrida → no hay entrega', () => {
    const p = programaReto({ presentacionDesdeSesion: 3, sesiones: [{ numeroSesion: 1, fechaProgramada: hace(10) }, { numeroSesion: 3, fechaProgramada: en(2) }] });
    expect(candidatosEntregaReto([p], [], 3, NOW).candidatos).toHaveLength(0);
  });

  it('miembro con matrícula sin confirmar, usuario inactivo o programa finalizado → excluido', () => {
    const p = programaReto({ participantes: [participante('e1', { formularios: [], confirmadoEn: null }), participante('e2', { formularios: [], usuario: usuario('e2', { activo: false }) })] });
    expect(candidatosEntregaReto([p], [], 3, NOW).candidatos).toHaveLength(0);
    expect(candidatosEntregaReto([programaReto({ estado: 'finalizado' })], [], 3, NOW).candidatos).toHaveLength(0);
  });

  it('un fallido no cuenta para el dedupe de entrega', () => {
    const r = candidatosEntregaReto([programaReto()], [envio('recordatorio_entrega_reto', 'e1', 1, { estado: 'fallida' })], 3, NOW);
    expect(r.aEnviar.map((c) => c.usuarioId)).toEqual(['e1', 'e2']);
  });
});

describe('candidatosAvisoRetoProximo', () => {
  const sesionesReto = (dias: number) => [
    { numeroSesion: 1, fechaProgramada: hace(10) },
    { numeroSesion: 4, fechaProgramada: en(dias) },
  ];

  it('sesión presentacionDesdeSesion a 5 días y 0 grupos → aviso a cada facilitador', () => {
    const p = programa({ presentacionDesdeSesion: 4, sesiones: sesionesReto(5), grupos: [] });
    const r = candidatosAvisoRetoProximo([p], [], 7, NOW);
    expect(r.aEnviar.map((c) => c.usuarioId)).toEqual(['fac1', 'fac2']);
    expect(r.aEnviar[0]).toMatchObject({ tipo: 'aviso_facilitador_reto_proximo', programaId: 'p1' });
    expect(r.aEnviar[0].vars.programas[0]).toMatchObject({ sesionNumero: 4, diasRestantes: 5 });
  });

  it('ya se envió el aviso antes (aunque sea hace meses) → 0', () => {
    const p = programa({ presentacionDesdeSesion: 4, sesiones: sesionesReto(5) });
    const r = candidatosAvisoRetoProximo([p], [envio('aviso_facilitador_reto_proximo', 'fac1', 90), envio('aviso_facilitador_reto_proximo', 'fac2', 1)], 7, NOW);
    expect(r.aEnviar).toHaveLength(0);
    expect(r.omitidosPorDedupe).toBe(2);
  });

  it('un aviso FALLIDO previo no cuenta', () => {
    const p = programa({ presentacionDesdeSesion: 4, sesiones: sesionesReto(5) });
    const r = candidatosAvisoRetoProximo([p], [envio('aviso_facilitador_reto_proximo', 'fac1', 1, { estado: 'fallida' })], 7, NOW);
    expect(r.aEnviar.map((c) => c.usuarioId)).toEqual(['fac1', 'fac2']);
  });

  it('el aviso es por programa: haberlo recibido de otro programa no lo omite', () => {
    const p = programa({ presentacionDesdeSesion: 4, sesiones: sesionesReto(5) });
    const r = candidatosAvisoRetoProximo([p], [envio('aviso_facilitador_reto_proximo', 'fac1', 1, { programaId: 'otro' })], 7, NOW);
    expect(r.aEnviar).toHaveLength(2);
  });

  it('presentacionDesdeSesion = null → no hay aviso (no se puede predecir)', () => {
    const p = programa({ presentacionDesdeSesion: null, sesiones: sesionesReto(5) });
    expect(candidatosAvisoRetoProximo([p], [], 7, NOW).candidatos).toHaveLength(0);
  });

  it('sesión a más de 7 días, o ya pasada → 0', () => {
    expect(candidatosAvisoRetoProximo([programa({ presentacionDesdeSesion: 4, sesiones: sesionesReto(9) })], [], 7, NOW).candidatos).toHaveLength(0);
    expect(candidatosAvisoRetoProximo([programa({ presentacionDesdeSesion: 4, sesiones: sesionesReto(-1) })], [], 7, NOW).candidatos).toHaveLength(0);
  });

  it('programa con grupos de al menos 2 integrantes → 0; con un grupo de 1 integrante → aviso', () => {
    const base = { presentacionDesdeSesion: 4, sesiones: sesionesReto(5) };
    expect(candidatosAvisoRetoProximo([programa({ ...base, grupos: [grupo('g1', ['e1', 'e2'])] })], [], 7, NOW).candidatos).toHaveLength(0);
    expect(candidatosAvisoRetoProximo([programa({ ...base, grupos: [grupo('g1', ['e1', 'e2']), grupo('g2', ['e3'])] })], [], 7, NOW).aEnviar).toHaveLength(2);
  });

  it('facilitador inactivo o sin email, y programa finalizado → excluidos', () => {
    const p = programa({ presentacionDesdeSesion: 4, sesiones: sesionesReto(5), facilitadores: [usuario('fac1', { activo: false }), usuario('fac2', { email: null }), usuario('fac3')] });
    expect(candidatosAvisoRetoProximo([p], [], 7, NOW).aEnviar.map((c) => c.usuarioId)).toEqual(['fac3']);
    expect(candidatosAvisoRetoProximo([{ ...p, estado: 'finalizado' }], [], 7, NOW).candidatos).toHaveLength(0);
  });
});

describe('candidatosAvisoRetoIniciado', () => {
  it('presentacionHabilitada true y aviso nunca enviado → aviso a cada facilitador', () => {
    const r = candidatosAvisoRetoIniciado([programaReto()], [], NOW);
    expect(r.aEnviar.map((c) => c.usuarioId)).toEqual(['fac1', 'fac2']);
    expect(r.aEnviar[0]).toMatchObject({ tipo: 'aviso_facilitador_reto_iniciado', programaId: 'p1' });
  });

  it('ya enviado → 0 (una sola vez)', () => {
    const r = candidatosAvisoRetoIniciado([programaReto()], [envio('aviso_facilitador_reto_iniciado', 'fac1', 30), envio('aviso_facilitador_reto_iniciado', 'fac2', 30)], NOW);
    expect(r.aEnviar).toHaveLength(0);
    expect(r.omitidosPorDedupe).toBe(2);
  });

  it('presentación no habilitada → 0', () => {
    expect(candidatosAvisoRetoIniciado([programaReto({ bitacoraHabilitadaEn: null })], [], NOW).candidatos).toHaveLength(0);
    const p = programaReto({ presentacionDesdeSesion: 3, sesiones: [{ numeroSesion: 3, fechaProgramada: en(2) }] });
    expect(candidatosAvisoRetoIniciado([p], [], NOW).candidatos).toHaveLength(0);
  });

  it('programa cancelado → 0', () => {
    expect(candidatosAvisoRetoIniciado([programaReto({ estado: 'cancelado' })], [], NOW).candidatos).toHaveLength(0);
  });
});

describe('leerCadencias', () => {
  it('valores por defecto: 3, 7, 3 y 7', () => {
    expect(leerCadencias({})).toEqual({ formulariosDias: 3, seguimientoDias: 7, entregaDias: 3, avisoRetoProximoDias: 7 });
  });
  it('override por variable de entorno', () => {
    const c = leerCadencias({ RECORDATORIO_FORMULARIOS_DIAS: '2', RECORDATORIO_SEGUIMIENTO_DIAS: '10', RECORDATORIO_ENTREGA_DIAS: '1', AVISO_RETO_PROXIMO_DIAS: '14' });
    expect(c).toEqual({ formulariosDias: 2, seguimientoDias: 10, entregaDias: 1, avisoRetoProximoDias: 14 });
  });
  it('valores inválidos (no numérico, 0, negativo) caen al valor por defecto', () => {
    const c = leerCadencias({ RECORDATORIO_FORMULARIOS_DIAS: 'abc', RECORDATORIO_SEGUIMIENTO_DIAS: '0', RECORDATORIO_ENTREGA_DIAS: '-2' });
    expect(c).toEqual({ formulariosDias: 3, seguimientoDias: 7, entregaDias: 3, avisoRetoProximoDias: 7 });
  });
});
