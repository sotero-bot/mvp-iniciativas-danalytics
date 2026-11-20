/**
 * HU-06: reglas PURAS de los recordatorios. Reciben datos planos y `now`; no tocan Prisma ni `Date.now()`.
 */
import type { TipoNotificacion } from '@prisma/client';

import { derivarFasePrograma, presentacionHabilitada } from '../../programas/application/fase-programa';
import { faltanteEntrega } from '../../grupos/application/entrega-grupo';
import { ESTADOS_CON_ENCUESTA_INICIO } from '../../formularios/application/encuesta-inicio';

export type Idioma = 'es' | 'pt';

export interface UsuarioDatos {
  id: string;
  nombre: string;
  email: string | null;
  idioma: string | null;
  activo: boolean;
}

export type Entregable = 'presentacion' | 'bitacora' | 'plantillaProyecto';

export interface FormularioDatos {
  plantillaId: string;
  nombre: string;
  tipoFormulario: string;
  /** El estudiante ya envió (`submitted`) su respuesta. */
  respondido: boolean;
  /**
   * HU-25 §C: en un tipo recurrente (la jornada) hay UNA fila por sesión ligada ya iniciada;
   * `sesionId`/`sesionNumero` identifican esa sesión. null en los tipos de una sola respuesta.
   */
  sesionId?: string | null;
  sesionNumero?: number | null;
}

export interface ParticipanteDatos {
  usuario: UsuarioDatos;
  activo: boolean;
  confirmadoEn: Date | null;
  formularios: FormularioDatos[];
}

export interface GrupoDatos {
  id: string;
  finalizadoEn: Date | null;
  miembrosIds: string[];
  presentacionFinal?: { entregadoEn?: Date | null } | null;
  respuestasFormulario?: { plantilla: { tipoFormulario: string } }[];
}

export interface ProgramaDatos {
  id: string;
  nombre: string;
  estado: string;
  activo: boolean;
  bitacoraHabilitadaEn: Date | null;
  presentacionDesdeSesion: number | null;
  sesiones: { numeroSesion: number; fechaProgramada: Date }[];
  facilitadores: UsuarioDatos[];
  participantes: ParticipanteDatos[];
  grupos: GrupoDatos[];
}

export interface EnvioPrevio {
  tipo: string;
  usuarioId: string | null;
  programaId: string | null;
  estado: string;
  createdAt: Date;
}

export interface ProgramaVars {
  programaId: string;
  programaNombre: string;
  /** Formularios pendientes (solo `recordatorio_formularios`). La jornada lleva su sesión. */
  formularios?: {
    plantillaId: string;
    nombre: string;
    tipoFormulario: string;
    sesionId?: string | null;
    sesionNumero?: number | null;
  }[];
  /** Entregables que faltan (reto). */
  faltantes?: Entregable[];
  /** Solo `aviso_facilitador_reto_proximo`. */
  sesionNumero?: number;
  diasRestantes?: number;
}

export interface Candidato {
  tipo: TipoNotificacion;
  usuarioId: string;
  email: string;
  nombre: string;
  idioma: Idioma;
  /** Programa único, o `null` si el correo agrupa varios programas. */
  programaId: string | null;
  vars: { programas: ProgramaVars[] };
}

export interface ResultadoRegla {
  /** Elegibles tras aplicar las exclusiones (antes del dedupe). */
  candidatos: Candidato[];
  /** Los que sí hay que enviar tras el dedupe. */
  aEnviar: Candidato[];
  omitidosPorDedupe: number;
}

const DIA_MS = 86_400_000;
/**
 * El cron corre a la misma hora cada día, pero `createdAt` del envío previo es unos segundos
 * posterior al arranque de aquella ejecución: sin tolerancia, una cadencia de 3 días se
 * convertiría en 4. Se resta 1 h.
 */
const TOLERANCIA_CRON_MS = 60 * 60 * 1000;

/** Cadencia: enviar si nunca se envió o si el último envío (no fallido) es anterior a `cadenciaDias`. */
export function debeEnviarse(ultimoEnvio: Date | null, cadenciaDias: number, now: Date): boolean {
  if (!ultimoEnvio) return true;
  return now.getTime() - ultimoEnvio.getTime() >= cadenciaDias * DIA_MS - TOLERANCIA_CRON_MS;
}

const ESTADOS_ACTIVOS = ['borrador', 'activo'];

function programaElegible(p: ProgramaDatos): boolean {
  return p.activo && ESTADOS_ACTIVOS.includes(p.estado);
}

function destinatarioElegible(u: UsuarioDatos): boolean {
  return u.activo && !!u.email;
}

function matriculaElegible(p: ParticipanteDatos): boolean {
  return p.activo && p.confirmadoEn !== null && destinatarioElegible(p.usuario);
}

const idiomaDe = (u: UsuarioDatos): Idioma => (u.idioma === 'pt' ? 'pt' : 'es');

/** Fecha del último envío NO fallido (los fallidos no cuentan para el dedupe). */
function ultimoEnvioValido(
  envios: EnvioPrevio[], tipo: string, usuarioId: string, programaId?: string,
): Date | null {
  let max: Date | null = null;
  for (const e of envios) {
    if (e.tipo !== tipo || e.usuarioId !== usuarioId || e.estado === 'fallida') continue;
    if (programaId !== undefined && e.programaId !== programaId) continue;
    if (!max || e.createdAt > max) max = e.createdAt;
  }
  return max;
}

function resultado(candidatos: Candidato[], aEnviar: Candidato[]): ResultadoRegla {
  return { candidatos, aEnviar, omitidosPorDedupe: candidatos.length - aEnviar.length };
}

/** Agrupa filas (usuario, programa) en UN candidato por usuario, conservando el orden de aparición. */
function agruparPorUsuario(
  tipo: TipoNotificacion,
  filas: { usuario: UsuarioDatos; vars: ProgramaVars }[],
): Candidato[] {
  const porUsuario = new Map<string, Candidato>();
  for (const { usuario, vars } of filas) {
    const existente = porUsuario.get(usuario.id);
    if (existente) {
      existente.vars.programas.push(vars);
      existente.programaId = null;
    } else {
      porUsuario.set(usuario.id, {
        tipo, usuarioId: usuario.id, email: usuario.email as string, nombre: usuario.nombre,
        idioma: idiomaDe(usuario), programaId: vars.programaId, vars: { programas: [vars] },
      });
    }
  }
  return [...porUsuario.values()];
}

/** Dedupe por cadencia sobre (tipo, usuario): un correo por usuario aunque tenga varios programas. */
function aplicarCadencia(candidatos: Candidato[], envios: EnvioPrevio[], dias: number, now: Date): ResultadoRegla {
  return resultado(
    candidatos,
    candidatos.filter((c) => debeEnviarse(ultimoEnvioValido(envios, c.tipo, c.usuarioId), dias, now)),
  );
}

/** Dedupe "una sola vez" por (tipo, facilitador, programa). */
function aplicarUnaVez(candidatos: Candidato[], envios: EnvioPrevio[]): ResultadoRegla {
  return resultado(
    candidatos,
    candidatos.filter((c) => ultimoEnvioValido(envios, c.tipo, c.usuarioId, c.programaId as string) === null),
  );
}

export function candidatosFormularios(
  programas: ProgramaDatos[], envios: EnvioPrevio[], cadenciaDias: number, now: Date,
): ResultadoRegla {
  const filas: { usuario: UsuarioDatos; vars: ProgramaVars }[] = [];
  for (const p of programas.filter(programaElegible)) {
    for (const part of p.participantes.filter(matriculaElegible)) {
      // Misma regla que PendientesEstudianteService: la encuesta de ingreso se pide en borrador
      // y activo; el resto de formularios solo en programas activos. La jornada (HU-25 §C) ya
      // llega como una fila por sesión ligada e iniciada (la arma RecordatoriosService).
      const pendientes = part.formularios.filter(
        (f) =>
          !f.respondido &&
          (f.tipoFormulario === 'diagnostico_inicial'
            ? (ESTADOS_CON_ENCUESTA_INICIO as string[]).includes(p.estado)
            : p.estado === 'activo'),
      );
      if (pendientes.length === 0) continue;
      filas.push({
        usuario: part.usuario,
        vars: {
          programaId: p.id,
          programaNombre: p.nombre,
          formularios: pendientes.map((f) => ({
            plantillaId: f.plantillaId,
            nombre: f.nombre,
            tipoFormulario: f.tipoFormulario,
            ...(f.sesionId ? { sesionId: f.sesionId, sesionNumero: f.sesionNumero ?? null } : {}),
          })),
        },
      });
    }
  }
  return aplicarCadencia(agruparPorUsuario('recordatorio_formularios', filas), envios, cadenciaDias, now);
}

/** Filas (miembro, programa, grupo) de los grupos con entrega pendiente que cumplan `programaOk`. */
function filasReto(
  programas: ProgramaDatos[], programaOk: (p: ProgramaDatos) => boolean,
): { usuario: UsuarioDatos; vars: ProgramaVars }[] {
  const filas: { usuario: UsuarioDatos; vars: ProgramaVars }[] = [];
  for (const p of programas.filter(programaElegible).filter(programaOk)) {
    const matriculas = new Map(p.participantes.filter(matriculaElegible).map((m) => [m.usuario.id, m.usuario]));
    for (const g of p.grupos) {
      if (g.finalizadoEn) continue;
      // La bitácora y la plantilla nunca pasan a `submitted`: se usa faltanteEntrega, no el estado.
      const f = faltanteEntrega(g);
      const faltantes: Entregable[] = [];
      if (f.presentacion) faltantes.push('presentacion');
      if (f.bitacora) faltantes.push('bitacora');
      if (f.plantillaProyecto) faltantes.push('plantillaProyecto');
      if (faltantes.length === 0) continue;
      for (const id of g.miembrosIds) {
        const usuario = matriculas.get(id);
        if (usuario) filas.push({ usuario, vars: { programaId: p.id, programaNombre: p.nombre, faltantes } });
      }
    }
  }
  return filas;
}

export function candidatosSeguimientoReto(
  programas: ProgramaDatos[], envios: EnvioPrevio[], cadenciaDias: number, now: Date,
): ResultadoRegla {
  const filas = filasReto(programas, (p) => derivarFasePrograma(p, now).clave === 'presentacion_final');
  return aplicarCadencia(agruparPorUsuario('recordatorio_seguimiento_reto', filas), envios, cadenciaDias, now);
}

export function candidatosEntregaReto(
  programas: ProgramaDatos[], envios: EnvioPrevio[], cadenciaDias: number, now: Date,
): ResultadoRegla {
  const filas = filasReto(programas, (p) => presentacionHabilitada(p, now));
  return aplicarCadencia(agruparPorUsuario('recordatorio_entrega_reto', filas), envios, cadenciaDias, now);
}

function candidatosFacilitadores(
  tipo: TipoNotificacion, p: ProgramaDatos, extra: Partial<ProgramaVars> = {},
): Candidato[] {
  return p.facilitadores.filter(destinatarioElegible).map((u) => ({
    tipo, usuarioId: u.id, email: u.email as string, nombre: u.nombre, idioma: idiomaDe(u),
    programaId: p.id, vars: { programas: [{ programaId: p.id, programaNombre: p.nombre, ...extra }] },
  }));
}

export function candidatosAvisoRetoProximo(
  programas: ProgramaDatos[], envios: EnvioPrevio[], antelacionDias: number, now: Date,
): ResultadoRegla {
  const candidatos: Candidato[] = [];
  for (const p of programas.filter(programaElegible)) {
    // Sin presentacionDesdeSesion no se puede predecir cuándo empieza el reto.
    if (p.presentacionDesdeSesion === null) continue;
    const sesion = p.sesiones.find((s) => s.numeroSesion === p.presentacionDesdeSesion);
    if (!sesion) continue;
    const faltan = sesion.fechaProgramada.getTime() - now.getTime();
    if (faltan < 0 || faltan > antelacionDias * DIA_MS) continue;
    const sinGrupos = p.grupos.length === 0 || p.grupos.some((g) => g.miembrosIds.length < 2);
    if (!sinGrupos) continue;
    candidatos.push(
      ...candidatosFacilitadores('aviso_facilitador_reto_proximo', p, {
        sesionNumero: sesion.numeroSesion,
        diasRestantes: Math.max(0, Math.round(faltan / DIA_MS)),
      }),
    );
  }
  return aplicarUnaVez(candidatos, envios);
}

export function candidatosAvisoRetoIniciado(
  programas: ProgramaDatos[], envios: EnvioPrevio[], now: Date,
): ResultadoRegla {
  const candidatos = programas
    .filter(programaElegible)
    .filter((p) => presentacionHabilitada(p, now))
    .flatMap((p) => candidatosFacilitadores('aviso_facilitador_reto_iniciado', p));
  return aplicarUnaVez(candidatos, envios);
}
