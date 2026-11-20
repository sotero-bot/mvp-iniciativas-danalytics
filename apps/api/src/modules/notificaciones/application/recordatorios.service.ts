import { Injectable, Logger } from '@nestjs/common';
import type { TipoNotificacion } from '@prisma/client';

import { PrismaService } from '../../../prisma.service';
import { EmailService } from '../../email/email.service';
import { TIPOS_INDIVIDUALES, esRecurrentePorSesion } from '../../formularios/application/tipos-formulario';
import { ENTREGA_SELECT } from '../../grupos/application/entrega-grupo';
import { leerCadencias } from './recordatorios.config';
import {
  type FormularioDatos,
  candidatosAvisoRetoIniciado,
  candidatosAvisoRetoProximo,
  candidatosEntregaReto,
  candidatosFormularios,
  candidatosSeguimientoReto,
  type Candidato,
  type EnvioPrevio,
  type ProgramaDatos,
  type ResultadoRegla,
} from './recordatorios.reglas';

export interface ResumenTipo {
  candidatos: number;
  enviados: number;
  omitidosPorDedupe: number;
  fallidos: number;
}
export type ResumenRecordatorios = Record<string, ResumenTipo>;

export const TIPOS_RECORDATORIO: TipoNotificacion[] = [
  'recordatorio_formularios',
  'recordatorio_seguimiento_reto',
  'recordatorio_entrega_reto',
  'aviso_facilitador_reto_proximo',
  'aviso_facilitador_reto_iniciado',
];

const USUARIO_SELECT = { id: true, nombre: true, email: true, idioma: true, activo: true } as const;

/**
 * HU-06: orquesta el cron diario de recordatorios. Cuatro consultas fijas (programas con todo lo
 * anidado, plantillas, respuestas enviadas y bitácora de envíos), sin N+1: las reglas puras deciden
 * a quién escribir y este servicio solo envía y cuenta.
 *
 * Desviación consciente: NO llama a `PendientesEstudianteService.listar` por estudiante (sería
 * 3 consultas por estudiante). Replica su criterio de formularios pendientes en lote
 * (plantillas activas individuales + respuesta `submitted`); la regla de estado de programa
 * (encuesta de ingreso en borrador/activo, el resto solo activo) vive en `recordatorios.reglas.ts`.
 * HU-25 §C: la jornada (tipo recurrente) se responde por sesión, así que aporta una fila por
 * cada sesión ligada YA iniciada sin respuesta enviada CON ese `sesionId` (misma regla que
 * `PendientesEstudianteService.listar`); el correo enlaza con `?sesionId=`.
 */
@Injectable()
export class RecordatoriosService {
  private readonly logger = new Logger(RecordatoriosService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
  ) {}

  async ejecutar(now: Date = new Date()): Promise<ResumenRecordatorios> {
    const resumen: ResumenRecordatorios = Object.fromEntries(
      TIPOS_RECORDATORIO.map((t) => [t, { candidatos: 0, enviados: 0, omitidosPorDedupe: 0, fallidos: 0 }]),
    );

    const programasDb = await this.prisma.programa.findMany({
      where: { activo: true, estado: { in: ['borrador', 'activo'] } },
      select: {
        id: true,
        nombre: true,
        estado: true,
        activo: true,
        bitacoraHabilitadaEn: true,
        presentacionDesdeSesion: true,
        sesiones: { select: { numeroSesion: true, fechaProgramada: true } },
        facilitadores: { select: { usuario: { select: USUARIO_SELECT } } },
        participantes: {
          select: { activo: true, confirmadoEn: true, usuario: { select: USUARIO_SELECT } },
        },
        grupos: {
          select: { id: true, finalizadoEn: true, miembros: { select: { usuarioId: true } }, ...ENTREGA_SELECT },
        },
      },
    });
    if (programasDb.length === 0) return resumen;

    const programaIds = programasDb.map((p) => p.id);
    const usuarioIds = [
      ...new Set([
        ...programasDb.flatMap((p) => p.participantes.map((x) => x.usuario.id)),
        ...programasDb.flatMap((p) => p.facilitadores.map((x) => x.usuario.id)),
      ]),
    ];

    const [plantillas, envios] = await Promise.all([
      this.prisma.plantillaFormulario.findMany({
        where: { programaId: { in: programaIds }, activa: true, tipoFormulario: { in: [...TIPOS_INDIVIDUALES] } },
        select: {
          id: true,
          nombre: true,
          programaId: true,
          tipoFormulario: true,
          sesiones: { select: { sesion: { select: { id: true, numeroSesion: true, fechaProgramada: true } } } },
        },
      }),
      this.prisma.notificacionEmail.findMany({
        // Los `fallida` no cuentan para el dedupe (se reintentan en la siguiente ejecución).
        where: { tipo: { in: TIPOS_RECORDATORIO }, estado: { not: 'fallida' }, usuarioId: { in: usuarioIds } },
        select: { tipo: true, usuarioId: true, programaId: true, estado: true, createdAt: true },
      }),
    ]);
    const respuestas = plantillas.length
      ? await this.prisma.respuestaFormulario.findMany({
          where: {
            plantillaId: { in: plantillas.map((p) => p.id) },
            usuarioRespondienteId: { in: usuarioIds },
            estado: 'submitted',
          },
          select: { plantillaId: true, usuarioRespondienteId: true, sesionId: true },
        })
      : [];

    // Clave plantilla:usuario (una respuesta) y plantilla:usuario:sesion (jornada, HU-25 §C).
    const enviadas = new Set(respuestas.map((r) => `${r.plantillaId}:${r.usuarioRespondienteId}`));
    const enviadasPorSesion = new Set(
      respuestas.filter((r) => r.sesionId).map((r) => `${r.plantillaId}:${r.usuarioRespondienteId}:${r.sesionId}`),
    );
    const formulariosDe = (usuarioId: string, pls: typeof plantillas): FormularioDatos[] =>
      pls.flatMap((pl): FormularioDatos[] => {
        const base = { plantillaId: pl.id, nombre: pl.nombre, tipoFormulario: pl.tipoFormulario };
        if (!esRecurrentePorSesion(pl.tipoFormulario)) {
          return [{ ...base, respondido: enviadas.has(`${pl.id}:${usuarioId}`) }];
        }
        return (pl.sesiones ?? [])
          .map((v) => v.sesion)
          .filter((s) => s.fechaProgramada.getTime() <= now.getTime())
          .sort((a, b) => a.numeroSesion - b.numeroSesion)
          .map((s) => ({
            ...base,
            sesionId: s.id,
            sesionNumero: s.numeroSesion,
            respondido: enviadasPorSesion.has(`${pl.id}:${usuarioId}:${s.id}`),
          }));
      });
    const plantillasPorPrograma = new Map<string, typeof plantillas>();
    for (const pl of plantillas) {
      if (!pl.programaId) continue;
      plantillasPorPrograma.set(pl.programaId, [...(plantillasPorPrograma.get(pl.programaId) ?? []), pl]);
    }

    const programas: ProgramaDatos[] = programasDb.map((p) => ({
      id: p.id,
      nombre: p.nombre,
      estado: p.estado,
      activo: p.activo,
      bitacoraHabilitadaEn: p.bitacoraHabilitadaEn,
      presentacionDesdeSesion: p.presentacionDesdeSesion,
      sesiones: p.sesiones,
      facilitadores: p.facilitadores.map((f) => f.usuario),
      participantes: p.participantes.map((x) => ({
        usuario: x.usuario,
        activo: x.activo,
        confirmadoEn: x.confirmadoEn,
        formularios: formulariosDe(x.usuario.id, plantillasPorPrograma.get(p.id) ?? []),
      })),
      grupos: p.grupos.map((g) => ({
        id: g.id,
        finalizadoEn: g.finalizadoEn,
        miembrosIds: g.miembros.map((m) => m.usuarioId),
        presentacionFinal: g.presentacionFinal,
        respuestasFormulario: g.respuestasFormulario,
      })),
    }));

    const previos = envios as EnvioPrevio[];
    const cad = leerCadencias();
    const pasos: [TipoNotificacion, ResultadoRegla][] = [
      ['recordatorio_formularios', candidatosFormularios(programas, previos, cad.formulariosDias, now)],
      ['recordatorio_seguimiento_reto', candidatosSeguimientoReto(programas, previos, cad.seguimientoDias, now)],
      ['recordatorio_entrega_reto', candidatosEntregaReto(programas, previos, cad.entregaDias, now)],
      ['aviso_facilitador_reto_proximo', candidatosAvisoRetoProximo(programas, previos, cad.avisoRetoProximoDias, now)],
      ['aviso_facilitador_reto_iniciado', candidatosAvisoRetoIniciado(programas, previos, now)],
    ];

    for (const [tipo, r] of pasos) {
      const fila = resumen[tipo];
      fila.candidatos = r.candidatos.length;
      fila.omitidosPorDedupe = r.omitidosPorDedupe;
      for (const c of r.aEnviar) {
        try {
          await this.enviar(c);
          fila.enviados++;
        } catch (err) {
          // Un fallo no corta el lote: EmailService ya dejó la fila `fallida` en la bitácora.
          fila.fallidos++;
          this.logger.error(`[recordatorios] fallo al enviar ${tipo} a ${c.usuarioId}: ${err instanceof Error ? err.message : err}`);
        }
      }
    }
    return resumen;
  }

  private enviar(c: Candidato): Promise<void> {
    const vars = { nombreUsuario: c.nombre, programas: c.vars.programas };
    const refs = { usuarioId: c.usuarioId, programaId: c.programaId ?? undefined };
    switch (c.tipo) {
      case 'recordatorio_formularios':
        return this.email.sendRecordatorioFormularios(c.email, c.idioma, vars, refs);
      case 'recordatorio_seguimiento_reto':
        return this.email.sendRecordatorioSeguimientoReto(c.email, c.idioma, vars, refs);
      case 'recordatorio_entrega_reto':
        return this.email.sendRecordatorioEntregaReto(c.email, c.idioma, vars, refs);
      case 'aviso_facilitador_reto_proximo':
        return this.email.sendAvisoRetoProximo(c.email, c.idioma, vars, refs);
      case 'aviso_facilitador_reto_iniciado':
        return this.email.sendAvisoRetoIniciado(c.email, c.idioma, vars, refs);
      default:
        return Promise.reject(new Error(`Tipo no soportado: ${c.tipo}`));
    }
  }
}
