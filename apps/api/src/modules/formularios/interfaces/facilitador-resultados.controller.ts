import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';

import { PrismaService } from '../../../prisma.service';
import { ActorScopeService } from '../../auth/scoping/actor-scope.service';
import { JwtAuthGuard, RolesGuard, Roles, CurrentUser } from '../../auth/guards';
import type { AuthUser } from '../../auth/guards';
import { ResultadosService } from '../application/resultados.service';

// Autorización (Plan 2 §0.1, RF-33/RF-36/RN-06/RN-07): el facilitador ve SOLO
// agregados de su programa — sin individuales, sin export, feedback anónimo.
//
// HU-05 (17 Nov 2026) DEROGA RF-33 SOLO para la encuesta de ingreso (`diagnostico_inicial`):
// ahí el facilitador sí ve individuales con nombre (GET programas/:id/encuesta-inicio).
// Siguen vigentes: RF-33 para `diagnostico_final` y `feedback`; RN-06 (feedback anónimo);
// RNF-04/RN-02 (nunca configJson, `score` de las opciones ni scoresPorDimensionJson
// individual); RN-07 (sin exportación para el facilitador).
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('facilitador')
@Controller('facilitador')
export class FacilitadorResultadosController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ActorScopeService,
    private readonly resultados: ResultadosService,
  ) {}

  // RF-33: promedio por dimensión, inicial y final. Nada individual.
  @Get('programas/:id/diagnostico/agregado')
  async diagnosticoAgregado(@Param('id') programaId: string, @CurrentUser() actor: AuthUser) {
    await this.scope.assertProgramaAccessible(this.prisma, actor, programaId);
    return this.resultados.diagnosticoAgregado(programaId);
  }

  // RF-36/RN-06: feedback agregado y anónimo — ninguna respuesta se vincula a un usuario.
  // HU-25 §C: `?sesionId=` acota la jornada a una sesión (sin él, todas las sesiones).
  @Get('programas/:id/feedback/agregado')
  async feedbackAgregado(
    @Param('id') programaId: string,
    @CurrentUser() actor: AuthUser,
    @Query('sesionId') sesionId?: string,
  ) {
    await this.scope.assertProgramaAccessible(this.prisma, actor, programaId);
    return sesionId
      ? this.resultados.feedbackAgregado(programaId, undefined, { sesionId })
      : this.resultados.feedbackAgregado(programaId);
  }

  // HU-05: encuesta de ingreso del programa — agregado por pregunta + individuales con nombre.
  // Deroga RF-33 solo aquí (ver comentario de clase). El locale ("o"/"ou" entre los modelos)
  // viene por query, 'es' por defecto, igual que en el controller del estudiante.
  @Get('programas/:id/encuesta-inicio')
  async encuestaInicio(
    @Param('id') programaId: string,
    @CurrentUser() actor: AuthUser,
    @Query('locale') locale?: string,
  ) {
    await this.scope.assertProgramaAccessible(this.prisma, actor, programaId);
    return this.resultados.encuestaInicioFacilitador(programaId, locale);
  }
}
