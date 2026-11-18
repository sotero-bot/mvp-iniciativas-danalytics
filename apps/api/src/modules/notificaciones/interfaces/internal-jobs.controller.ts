import { Controller, Get, Headers } from '@nestjs/common';

import { PrismaService } from '../../../prisma.service';
import { EmailService } from '../../email/email.service';
import { AppError } from '../../../shared/errors/AppError';

import { VENTANA_MS, sesionesADesbloquearEnVentana } from '../application/material-ventana';
import { esIdioma } from '../../../shared/utils/idioma';
import { RecordatoriosService } from '../application/recordatorios.service';

// HU-24 B.1: el cron corre una vez al día (vercel.json); 26 h = 24 h + 2 h de solape, cubiertas
// por el dedupe por sesión.

/**
 * HU-06: `GET internal/jobs/recordatorios` (cron diario, 13:00 UTC) delega en `RecordatoriosService`
 * y devuelve el resumen por tipo `{ candidatos, enviados, omitidosPorDedupe, fallidos }`.
 *
 * RF-40/§8: batch "material disponible" — sin infraestructura de cron persistente en
 * el proyecto (serverless), se dispara vía Vercel Cron (GET, convención de Vercel) llamando
 * a este endpoint interno. Vercel firma sus llamadas de cron con
 * `Authorization: Bearer $CRON_SECRET` automáticamente cuando esa env var existe en el
 * proyecto — no hay JWT de usuario para un job de máquina, por eso no usa JwtAuthGuard.
 */
@Controller('internal/jobs')
export class InternalJobsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    private readonly recordatorios: RecordatoriosService,
  ) {}

  @Get('recordatorios')
  async ejecutarRecordatorios(@Headers('authorization') authorization?: string) {
    this.assertCron(authorization);
    return this.recordatorios.ejecutar(new Date());
  }

  private assertCron(authorization?: string): void {
    const expected = process.env.CRON_SECRET;
    if (!expected || authorization !== `Bearer ${expected}`) throw new AppError('FORBIDDEN');
  }

  @Get('material-disponible')
  async notificarMaterialDisponible(@Headers('authorization') authorization?: string) {
    this.assertCron(authorization);

    const now = new Date();
    const ventanaInicio = new Date(now.getTime() - VENTANA_MS);

    const candidatas = await this.prisma.sesion.findMany({
      where: { materialDesbloqueoEn: { gte: ventanaInicio, lte: now } },
      select: {
        id: true,
        materialDesbloqueoEn: true,
        numeroSesion: true,
        programaId: true,
        programa: {
          select: {
            nombre: true,
            activo: true,
            participantes: {
              where: { activo: true },
              select: {
                usuarioId: true,
                usuario: { select: { nombre: true, email: true, idioma: true } },
              },
            },
          },
        },
      },
    });

    const sesiones = sesionesADesbloquearEnVentana(candidatas, now);

    // Dedupe por (usuario, sesión), para siempre: UNA consulta en vez de una por participante.
    const previas = sesiones.length
      ? await this.prisma.notificacionEmail.findMany({
          where: {
            tipo: 'material_disponible',
            sesionId: { in: sesiones.map((s) => s.id) },
          },
          select: { usuarioId: true, sesionId: true },
        })
      : [];
    const yaNotificados = new Set(previas.map((n) => `${n.usuarioId}:${n.sesionId}`));

    let notificados = 0;
    for (const sesion of sesiones) {
      if (!sesion.programa.activo) continue;
      for (const participante of sesion.programa.participantes) {
        const clave = `${participante.usuarioId}:${sesion.id}`;
        if (yaNotificados.has(clave)) continue;
        if (!participante.usuario.email) continue;
        try {
          await this.email.sendMaterialDisponible(
            participante.usuario.email,
            esIdioma(participante.usuario.idioma) ? participante.usuario.idioma : 'es',
            {
              nombreUsuario: participante.usuario.nombre,
              programa: sesion.programa.nombre,
              numeroSesion: sesion.numeroSesion,
            },
            { programaId: sesion.programaId, usuarioId: participante.usuarioId, sesionId: sesion.id },
          );
          yaNotificados.add(clave);
          notificados++;
        } catch (err) {
          console.error('[material-disponible] fallo al notificar:', err);
        }
      }
    }

    return { sesionesEnVentana: sesiones.length, notificados };
  }
}
