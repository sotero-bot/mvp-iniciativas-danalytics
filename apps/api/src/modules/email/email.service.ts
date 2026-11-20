import { Inject, Injectable } from '@nestjs/common';
import { TipoNotificacion } from '@prisma/client';
import { randomUUID } from 'crypto';

import { PrismaService } from '../../prisma.service';
import { AppError } from '../../shared/errors/AppError';
import { esIdioma } from '../../shared/utils/idioma';
import { EMAIL_TRANSPORT, EmailTransport } from './transports/email-transport.interface';

type Locale = 'es' | 'pt';

interface MagicLinkPayload {
  to: string;
  url: string;
  nombreUsuario: string;
  locale: Locale;
  expiraMinutos: number;
}

const SUBJECT: Record<Locale, string> = {
  es: 'Tu enlace de acceso a Danalytics',
  pt: 'Seu link de acesso ao Danalytics',
};

const BODY_HTML: Record<Locale, (p: MagicLinkPayload) => string> = {
  es: (p) => `
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111">
      <h2 style="margin:0 0 16px">Hola, ${escapeHtml(p.nombreUsuario)}</h2>
      <p>Recibiste este correo porque alguien solicitó acceso a Danalytics para <strong>${escapeHtml(p.to)}</strong>.</p>
      <p style="margin:24px 0">
        <a href="${p.url}" style="display:inline-block;padding:12px 24px;background:#2563eb;color:#fff;border-radius:6px;text-decoration:none;font-weight:600">
          Iniciar sesión
        </a>
      </p>
      <p style="color:#6b7280;font-size:14px">
        El enlace expira en ${p.expiraMinutos} minutos y solo puede usarse una vez.
        Si no fuiste tú, puedes ignorar este correo.
      </p>
    </div>
  `,
  pt: (p) => `
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111">
      <h2 style="margin:0 0 16px">Olá, ${escapeHtml(p.nombreUsuario)}</h2>
      <p>Você recebeu este e-mail porque alguém solicitou acesso ao Danalytics para <strong>${escapeHtml(p.to)}</strong>.</p>
      <p style="margin:24px 0">
        <a href="${p.url}" style="display:inline-block;padding:12px 24px;background:#2563eb;color:#fff;border-radius:6px;text-decoration:none;font-weight:600">
          Entrar
        </a>
      </p>
      <p style="color:#6b7280;font-size:14px">
        O link expira em ${p.expiraMinutos} minutos e só pode ser usado uma vez.
        Se não foi você, pode ignorar este e-mail.
      </p>
    </div>
  `,
};

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

interface ObservacionEmailVars {
  programa: string;
  tipo: string;
  urgencia: string;
  texto: string;
}

interface MaterialDisponibleVars {
  nombreUsuario: string;
  programa: string;
  numeroSesion: number;
}

interface ObservacionGeneralSesionVars {
  programa: string;
  sesionNumero: number;
  sesionTitulo: string;
  autorNombre: string;
  autorEmail: string;
  texto: string;
}

/** Templates internos de operación (RF-40) — solo español: destinatarios son el equipo Danalytics. */
function renderObservacionEmail(urgente: boolean, v: ObservacionEmailVars): { subject: string; html: string } {
  const prefix = urgente ? '⚠ URGENTE ' : '';
  return {
    subject: `${prefix}[IA en Acción] Observación — ${v.programa}`,
    html: `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111">
        <h2 style="margin:0 0 16px">${prefix}Nueva observación en ${escapeHtml(v.programa)}</h2>
        <p><strong>Tipo:</strong> ${escapeHtml(v.tipo)} · <strong>Urgencia:</strong> ${escapeHtml(v.urgencia)}</p>
        <p style="white-space:pre-wrap">${escapeHtml(v.texto)}</p>
      </div>
    `,
  };
}

/** RF-09/RNF-10 — sí requiere locale: el destinatario es el estudiante. */
const MATERIAL_DISPONIBLE_SUBJECT: Record<Locale, (v: MaterialDisponibleVars) => string> = {
  es: (v) => `Material de la sesión ${v.numeroSesion} disponible — ${v.programa}`,
  pt: (v) => `Material da sessão ${v.numeroSesion} disponível — ${v.programa}`,
};
const MATERIAL_DISPONIBLE_HTML: Record<Locale, (v: MaterialDisponibleVars) => string> = {
  es: (v) => `
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111">
      <h2 style="margin:0 0 16px">Hola, ${escapeHtml(v.nombreUsuario)}</h2>
      <p>El material de la sesión ${v.numeroSesion} de <strong>${escapeHtml(v.programa)}</strong> ya está disponible.</p>
    </div>
  `,
  pt: (v) => `
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111">
      <h2 style="margin:0 0 16px">Olá, ${escapeHtml(v.nombreUsuario)}</h2>
      <p>O material da sessão ${v.numeroSesion} de <strong>${escapeHtml(v.programa)}</strong> já está disponível.</p>
    </div>
  `,
};

/** HU-06: datos de un recordatorio. Un correo puede agrupar varios programas del mismo destinatario. */
export interface RecordatorioProgramaVars {
  programaId: string;
  programaNombre: string;
  /** HU-25 §C: la jornada lleva la sesión a la que corresponde (enlace con `?sesionId=`). */
  formularios?: {
    plantillaId: string;
    nombre: string;
    tipoFormulario: string;
    sesionId?: string | null;
    sesionNumero?: number | null;
  }[];
  faltantes?: ('presentacion' | 'bitacora' | 'plantillaProyecto')[];
  sesionNumero?: number;
  diasRestantes?: number;
}
export interface RecordatorioVars {
  nombreUsuario: string;
  programas: RecordatorioProgramaVars[];
}
export interface RecordatorioRefs {
  usuarioId: string;
  programaId?: string;
}

// ---------------------------------------------------------------------------------------------
// HU-06: plantillas de recordatorios y avisos (es/pt). Un correo por destinatario y tipo; el
// enlace directo se construye con APP_BASE_URL.
// ---------------------------------------------------------------------------------------------

type TipoRecordatorio = Extract<
  TipoNotificacion,
  | 'recordatorio_formularios'
  | 'recordatorio_seguimiento_reto'
  | 'recordatorio_entrega_reto'
  | 'aviso_facilitador_reto_proximo'
  | 'aviso_facilitador_reto_iniciado'
>;

const TIPOS_RECORDATORIO: readonly string[] = [
  'recordatorio_formularios',
  'recordatorio_seguimiento_reto',
  'recordatorio_entrega_reto',
  'aviso_facilitador_reto_proximo',
  'aviso_facilitador_reto_iniciado',
];

function esTipoRecordatorio(tipo: string): tipo is TipoRecordatorio {
  return TIPOS_RECORDATORIO.includes(tipo);
}

interface CopiaRecordatorio {
  /** `programas`: nombres de los programas del correo ya unidos ("A, B"). */
  asunto: (programas: string, n: number, v: RecordatorioVars) => string;
  intro: (programas: string, n: number, v: RecordatorioVars) => string;
  cta: string;
}

const COPIA: Record<TipoRecordatorio, Record<Locale, CopiaRecordatorio>> = {
  recordatorio_formularios: {
    es: {
      asunto: (p, n) => (n === 1 ? `Tienes formularios pendientes — ${p}` : 'Tienes formularios pendientes'),
      intro: () => 'Tienes formularios por completar. Estos son los que aún están pendientes:',
      cta: 'Completar formularios',
    },
    pt: {
      asunto: (p, n) => (n === 1 ? `Você tem formulários pendentes — ${p}` : 'Você tem formulários pendentes'),
      intro: () => 'Você tem formulários para preencher. Estes são os que ainda estão pendentes:',
      cta: 'Preencher formulários',
    },
  },
  recordatorio_seguimiento_reto: {
    es: {
      asunto: (p, n) => (n === 1 ? `Seguimiento del reto IA — ${p}` : 'Seguimiento del reto IA'),
      intro: () => 'Tu grupo está en la fase del reto IA y todavía no ha completado la entrega. Esto es lo que falta:',
      cta: 'Ir a mi grupo',
    },
    pt: {
      asunto: (p, n) => (n === 1 ? `Acompanhamento do desafio IA — ${p}` : 'Acompanhamento do desafio IA'),
      intro: () => 'Seu grupo está na fase do desafio IA e ainda não concluiu a entrega. Isto é o que falta:',
      cta: 'Ir para o meu grupo',
    },
  },
  recordatorio_entrega_reto: {
    es: {
      asunto: (p, n) => (n === 1 ? `Sube el material para cerrar el reto — ${p}` : 'Sube el material para cerrar el reto'),
      intro: () => 'Ya puedes entregar el reto. Para cerrarlo falta subir:',
      cta: 'Subir el material',
    },
    pt: {
      asunto: (p, n) => (n === 1 ? `Envie o material para encerrar o desafio — ${p}` : 'Envie o material para encerrar o desafio'),
      intro: () => 'Você já pode entregar o desafio. Para encerrá-lo falta enviar:',
      cta: 'Enviar o material',
    },
  },
  aviso_facilitador_reto_proximo: {
    es: {
      asunto: (p) => `El reto IA empieza pronto — ${p}`,
      intro: (p, _n, v) => {
        const d = v.programas[0]?.diasRestantes;
        const s = v.programas[0]?.sesionNumero;
        const cuando = d === undefined ? 'pronto' : d === 0 ? 'hoy' : `en ${d} día${d === 1 ? '' : 's'}`;
        const sesion = s === undefined ? '' : ` (sesión ${s})`;
        return `El reto IA de ${escapeHtml(p)} empieza ${cuando}${sesion} y todavía faltan grupos por conformar. Crea los grupos para que los estudiantes puedan trabajar en el reto.`;
      },
      cta: 'Crear grupos',
    },
    pt: {
      asunto: (p) => `O desafio IA começa em breve — ${p}`,
      intro: (p, _n, v) => {
        const d = v.programas[0]?.diasRestantes;
        const s = v.programas[0]?.sesionNumero;
        const cuando = d === undefined ? 'em breve' : d === 0 ? 'hoje' : `em ${d} dia${d === 1 ? '' : 's'}`;
        const sesion = s === undefined ? '' : ` (sessão ${s})`;
        return `O desafio IA de ${escapeHtml(p)} começa ${cuando}${sesion} e ainda faltam grupos a formar. Crie os grupos para que os estudantes possam trabalhar no desafio.`;
      },
      cta: 'Criar grupos',
    },
  },
  aviso_facilitador_reto_iniciado: {
    es: {
      asunto: (p) => `El reto IA ha empezado — ${p}`,
      intro: (p) => `El reto IA de ${escapeHtml(p)} ya está habilitado. Ya puedes resolver las dudas de los grupos sobre las plantillas (Plantilla proyecto IA y Bitácora).`,
      cta: 'Ir al reto',
    },
    pt: {
      asunto: (p) => `O desafio IA começou — ${p}`,
      intro: (p) => `O desafio IA de ${escapeHtml(p)} já está habilitado. Você já pode esclarecer as dúvidas dos grupos sobre os modelos (Modelo do projeto IA e Diário de bordo).`,
      cta: 'Ir para o desafio',
    },
  },
};

const ENTREGABLES: Record<Locale, Record<'presentacion' | 'bitacora' | 'plantillaProyecto', string>> = {
  es: { presentacion: 'Presentación final', bitacora: 'Bitácora', plantillaProyecto: 'Plantilla proyecto IA' },
  pt: { presentacion: 'Apresentação final', bitacora: 'Diário de bordo', plantillaProyecto: 'Modelo do projeto' },
};

const SALUDO: Record<Locale, string> = { es: 'Hola', pt: 'Olá' };
const SESION: Record<Locale, string> = { es: 'Sesión', pt: 'Sessão' };
const PIE: Record<Locale, string> = {
  es: 'Recibes este correo automático porque participas en un programa de Danalytics.',
  pt: 'Você recebe este e-mail automático porque participa de um programa da Danalytics.',
};

function baseUrl(): string {
  return (process.env.APP_BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
}

/** Enlace directo según el tipo: a la página concreta si hay un solo programa; al listado si no. */
function enlaceRecordatorio(tipo: TipoRecordatorio, v: RecordatorioVars): string {
  const unico = v.programas.length === 1 ? v.programas[0].programaId : null;
  const base = baseUrl();
  switch (tipo) {
    case 'recordatorio_formularios':
      return unico ? `${base}/estudiante/programas/${unico}/pendientes` : `${base}/estudiante/programas`;
    case 'recordatorio_seguimiento_reto':
    case 'recordatorio_entrega_reto':
      return unico ? `${base}/estudiante/programas/${unico}/grupo` : `${base}/estudiante/programas`;
    case 'aviso_facilitador_reto_proximo':
      return unico ? `${base}/facilitador/programas/${unico}/grupos` : `${base}/facilitador/programas`;
    case 'aviso_facilitador_reto_iniciado':
      return unico ? `${base}/facilitador/programas/${unico}/reto` : `${base}/facilitador/programas`;
  }
}

function renderRecordatorio(tipo: TipoRecordatorio, locale: Locale, v: RecordatorioVars): { subject: string; html: string } {
  const copia = COPIA[tipo][locale] ?? COPIA[tipo].es;
  const nombres = v.programas.map((p) => p.programaNombre).join(', ');
  const n = v.programas.length;
  const base = baseUrl();

  const detalle = v.programas
    .map((p) => {
      const items: string[] = [];
      for (const f of p.formularios ?? []) {
        // HU-25 §C: un formulario por sesión (jornada) solo se abre con su `sesionId`.
        const query = f.sesionId ? `?sesionId=${encodeURIComponent(f.sesionId)}` : '';
        const sufijo = f.sesionId && f.sesionNumero != null ? ` (${SESION[locale] ?? SESION.es} ${f.sesionNumero})` : '';
        items.push(
          `<a href="${base}/estudiante/formularios/${encodeURIComponent(f.plantillaId)}${query}">${escapeHtml(f.nombre + sufijo)}</a>`,
        );
      }
      for (const k of p.faltantes ?? []) items.push(escapeHtml((ENTREGABLES[locale] ?? ENTREGABLES.es)[k]));
      // Los avisos al facilitador ya nombran el programa en la introducción.
      if (tipo.startsWith('aviso_')) return '';
      const lista = items.length ? `<ul style="margin:4px 0 12px;padding-left:20px">${items.map((i) => `<li>${i}</li>`).join('')}</ul>` : '';
      return `<p style="margin:12px 0 0"><strong>${escapeHtml(p.programaNombre)}</strong></p>${lista}`;
    })
    .join('');

  // La intro de los avisos ya lleva el programa (HTML escapado dentro de la copia); la del resto no.
  const intro = copia.intro(nombres, n, v);
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111">
      <h2 style="margin:0 0 16px">${SALUDO[locale] ?? SALUDO.es}, ${escapeHtml(v.nombreUsuario)}</h2>
      <p>${intro}</p>
      ${detalle}
      <p style="margin:24px 0">
        <a href="${enlaceRecordatorio(tipo, v)}" style="display:inline-block;padding:12px 24px;background:#2563eb;color:#fff;border-radius:6px;text-decoration:none;font-weight:600">
          ${copia.cta}
        </a>
      </p>
      <p style="color:#6b7280;font-size:14px">${PIE[locale] ?? PIE.es}</p>
    </div>
  `;
  return { subject: copia.asunto(nombres, n, v), html };
}

interface SendParams {
  tipo: TipoNotificacion;
  to: string;
  subject: string;
  html: string;
  programaId?: string;
  usuarioId?: string;
  observacionId?: string;
  sesionId?: string; // HU-24: dedupe de material_disponible por sesión
}

@Injectable()
export class EmailService {
  constructor(
    @Inject(EMAIL_TRANSPORT) private readonly transport: EmailTransport,
    private readonly prisma: PrismaService,
  ) {}

  async sendMagicLink(payload: MagicLinkPayload): Promise<void> {
    const subject = SUBJECT[payload.locale] ?? SUBJECT.es;
    const html = (BODY_HTML[payload.locale] ?? BODY_HTML.es)(payload);
    await this.send({ tipo: TipoNotificacion.magic_link, to: payload.to, subject, html });
  }

  async sendObservacion(
    urgente: boolean,
    destinatarios: string[],
    vars: ObservacionEmailVars,
    refs: { programaId: string; observacionId: string },
  ): Promise<void> {
    const { subject, html } = renderObservacionEmail(urgente, vars);
    const tipo = urgente ? TipoNotificacion.observacion_urgente : TipoNotificacion.observacion_normal;
    await Promise.all(
      destinatarios.map((to) => this.send({ tipo, to, subject, html, ...refs })),
    );
  }

  /**
   * Observación general que el facilitador escribe al tomar asistencia de una
   * sesión. Se envía al buzón operativo del equipo (configurable vía
   * OBSERVACION_GENERAL_EMAIL, por defecto sotero@danalyticspro.co) y queda
   * registrada en la bitácora `NotificacionEmail`.
   */
  async sendObservacionGeneralSesion(
    vars: ObservacionGeneralSesionVars,
    refs: { programaId: string },
  ): Promise<void> {
    const to = process.env.OBSERVACION_GENERAL_EMAIL || 'sotero@danalyticspro.co';
    const subject = `[IA en Acción] Observación de sesión ${vars.sesionNumero} — ${vars.programa}`;
    const html = `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111">
        <h2 style="margin:0 0 16px">Observación de sesión</h2>
        <p><strong>Programa:</strong> ${escapeHtml(vars.programa)}</p>
        <p><strong>Sesión:</strong> ${vars.sesionNumero} — ${escapeHtml(vars.sesionTitulo)}</p>
        <p><strong>Facilitador:</strong> ${escapeHtml(vars.autorNombre)} (${escapeHtml(vars.autorEmail)})</p>
        <hr style="border:none;border-top:1px solid #e5e7eb;margin:16px 0" />
        <p style="white-space:pre-wrap">${escapeHtml(vars.texto)}</p>
      </div>
    `;
    await this.send({
      tipo: TipoNotificacion.observacion_normal,
      to,
      subject,
      html,
      programaId: refs.programaId,
    });
  }

  async sendMaterialDisponible(
    to: string,
    locale: Locale,
    vars: MaterialDisponibleVars,
    refs: { programaId: string; usuarioId: string; sesionId: string },
  ): Promise<void> {
    const subject = (MATERIAL_DISPONIBLE_SUBJECT[locale] ?? MATERIAL_DISPONIBLE_SUBJECT.es)(vars);
    const html = (MATERIAL_DISPONIBLE_HTML[locale] ?? MATERIAL_DISPONIBLE_HTML.es)(vars);
    await this.send({ tipo: TipoNotificacion.material_disponible, to, subject, html, ...refs });
  }

  // ---- HU-06: recordatorios y avisos (cron diario) ----

  async sendRecordatorioFormularios(to: string, locale: Locale, vars: RecordatorioVars, refs: RecordatorioRefs): Promise<void> {
    await this.sendRecordatorio('recordatorio_formularios', to, locale, vars, refs);
  }

  async sendRecordatorioSeguimientoReto(to: string, locale: Locale, vars: RecordatorioVars, refs: RecordatorioRefs): Promise<void> {
    await this.sendRecordatorio('recordatorio_seguimiento_reto', to, locale, vars, refs);
  }

  async sendRecordatorioEntregaReto(to: string, locale: Locale, vars: RecordatorioVars, refs: RecordatorioRefs): Promise<void> {
    await this.sendRecordatorio('recordatorio_entrega_reto', to, locale, vars, refs);
  }

  async sendAvisoRetoProximo(to: string, locale: Locale, vars: RecordatorioVars, refs: RecordatorioRefs): Promise<void> {
    await this.sendRecordatorio('aviso_facilitador_reto_proximo', to, locale, vars, refs);
  }

  async sendAvisoRetoIniciado(to: string, locale: Locale, vars: RecordatorioVars, refs: RecordatorioRefs): Promise<void> {
    await this.sendRecordatorio('aviso_facilitador_reto_iniciado', to, locale, vars, refs);
  }

  private async sendRecordatorio(
    tipo: TipoRecordatorio, to: string, locale: Locale, vars: RecordatorioVars, refs: RecordatorioRefs,
  ): Promise<void> {
    const { subject, html } = renderRecordatorio(tipo, locale, vars);
    await this.send({ tipo, to, subject, html, usuarioId: refs.usuarioId, programaId: refs.programaId });
  }

  /**
   * RNF-12 "reenvío manual": reconstruye el email desde los soft-refs de
   * `NotificacionEmail` (sin columnas nuevas) y reintenta sobre la MISMA fila
   * (incrementa `intentos`, no crea una fila nueva).
   */
  async resend(notificacionId: string): Promise<void> {
    const row = await this.prisma.notificacionEmail.findUnique({ where: { id: notificacionId } });
    if (!row) throw new AppError('NOTIFICACION_NOT_FOUND');

    if (row.tipo === TipoNotificacion.observacion_normal || row.tipo === TipoNotificacion.observacion_urgente) {
      if (!row.observacionId) {
        throw new AppError('VALIDATION_ERROR', { message: 'La notificación no tiene observacionId asociado' });
      }
      const observacion = await this.prisma.observacionFacilitador.findUnique({
        where: { id: row.observacionId },
      });
      if (!observacion) throw new AppError('OBSERVACION_NOT_FOUND');
      const programa = await this.prisma.programa.findUnique({ where: { id: observacion.programaId } });
      const { subject, html } = renderObservacionEmail(row.tipo === TipoNotificacion.observacion_urgente, {
        programa: programa?.nombre ?? '',
        tipo: observacion.tipo,
        urgencia: observacion.urgencia,
        texto: observacion.texto,
      });
      await this.resendRaw(row.id, row.destinatario, subject, html);
      return;
    }

    if (esTipoRecordatorio(row.tipo)) {
      if (!row.usuarioId) {
        throw new AppError('VALIDATION_ERROR', { message: 'La notificación no tiene usuarioId asociado' });
      }
      const usuario = await this.prisma.usuario.findUnique({
        where: { id: row.usuarioId },
        select: { nombre: true, idioma: true },
      });
      if (!usuario) throw new AppError('USUARIO_NOT_FOUND');
      const programa = row.programaId
        ? await this.prisma.programa.findUnique({ where: { id: row.programaId }, select: { id: true, nombre: true } })
        : null;
      // Los detalles (formularios / entregables que faltaban) no se guardan en la bitácora: el
      // reenvío manual reconstruye un correo genérico con el enlace directo.
      const { subject, html } = renderRecordatorio(row.tipo, esIdioma(usuario.idioma) ? usuario.idioma : 'es', {
        nombreUsuario: usuario.nombre,
        programas: programa ? [{ programaId: programa.id, programaNombre: programa.nombre }] : [],
      });
      await this.resendRaw(row.id, row.destinatario, subject, html);
      return;
    }

    throw new AppError('VALIDATION_ERROR', {
      message: `Reenvío no soportado todavía para tipo=${row.tipo}`,
    });
  }

  private async resendRaw(notificacionId: string, to: string, subject: string, html: string): Promise<void> {
    try {
      await this.transport.send({ to, subject, html });
      await this.prisma.notificacionEmail.update({
        where: { id: notificacionId },
        data: { estado: 'enviada', enviadoEn: new Date(), intentos: { increment: 1 }, error: null },
      });
    } catch (err) {
      await this.prisma.notificacionEmail.update({
        where: { id: notificacionId },
        data: {
          estado: 'fallida',
          error: err instanceof Error ? err.message : String(err),
          intentos: { increment: 1 },
        },
      });
      throw err;
    }
  }

  /**
   * RNF-12: envío genérico que SIEMPRE registra una fila `NotificacionEmail`
   * (enviada/fallida) — permite bitácora + reenvío manual desde el panel admin.
   */
  async send(params: SendParams): Promise<void> {
    const notificacion = await this.prisma.notificacionEmail.create({
      data: {
        id: randomUUID(),
        tipo: params.tipo,
        destinatario: params.to,
        asunto: params.subject,
        programaId: params.programaId ?? null,
        usuarioId: params.usuarioId ?? null,
        observacionId: params.observacionId ?? null,
        sesionId: params.sesionId ?? null,
      },
    });
    try {
      await this.transport.send({ to: params.to, subject: params.subject, html: params.html });
      await this.prisma.notificacionEmail.update({
        where: { id: notificacion.id },
        data: { estado: 'enviada', enviadoEn: new Date(), intentos: { increment: 1 } },
      });
    } catch (err) {
      await this.prisma.notificacionEmail.update({
        where: { id: notificacion.id },
        data: {
          estado: 'fallida',
          error: err instanceof Error ? err.message : String(err),
          intentos: { increment: 1 },
        },
      });
      throw err;
    }
  }
}
