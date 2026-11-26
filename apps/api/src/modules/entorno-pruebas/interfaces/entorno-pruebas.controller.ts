import { Body, Controller, Get, HttpCode, Logger, Post, UseGuards } from '@nestjs/common';

import { PrismaService } from '../../../prisma.service';
import { JwtAuthGuard, RolesGuard, Roles, CurrentUser } from '../../auth/guards';
import type { AuthUser } from '../../auth/guards';
import { AppError } from '../../../shared/errors/AppError';
import { declaredAppEnv, permiteResetDePruebas } from '../../../shared/config/app-env';
import { borrarDatosDeNegocio } from '../application/borrar-datos';
import { crearEscenarioPruebas } from '../application/escenario-pruebas';

/** Palabra que el admin debe escribir en el segundo modal; el servidor también la exige. */
export const CONFIRMACION_RESET = 'RESETEAR';

/**
 * Entorno de PRUEBAS: borra todos los datos de negocio (salvo admins y catálogos) y crea un
 * escenario con fechas relativas a hoy. SOLO `danalytics_admin` y SOLO con APP_ENV=development|test
 * (nunca si VERCEL_ENV=production). Fuera de ese entorno el endpoint responde 403 sin tocar nada,
 * y la web ni siquiera muestra el botón. Regla dura: nunca un borrado masivo en producción.
 */
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('danalytics_admin')
@Controller('admin/entorno-pruebas')
export class EntornoPruebasController {
  private readonly logger = new Logger(EntornoPruebasController.name);

  constructor(private readonly prisma: PrismaService) {}

  @Get()
  estado() {
    return { habilitado: permiteResetDePruebas(), appEnv: declaredAppEnv() ?? null };
  }

  @Post('reset')
  @HttpCode(200)
  async reset(@Body() body: { confirmacion?: string }, @CurrentUser() actor: AuthUser) {
    if (!permiteResetDePruebas()) throw new AppError('ENTORNO_NO_PERMITIDO');
    if (body?.confirmacion !== CONFIRMACION_RESET) throw new AppError('CONFIRMACION_INVALIDA');

    this.logger.warn(`Reset del entorno de pruebas solicitado por ${actor.sub} (APP_ENV=${process.env.APP_ENV})`);
    const borrados = await this.prisma.$transaction((tx) => borrarDatosDeNegocio(tx), { timeout: 120_000, maxWait: 20_000 });
    const escenario = await crearEscenarioPruebas(this.prisma, { log: (m) => this.logger.warn(m) });
    this.logger.warn(`Reset terminado: ${JSON.stringify(borrados)}; ${escenario.usuarios.length} usuarios de prueba creados`);
    return { borrados, escenario };
  }
}
