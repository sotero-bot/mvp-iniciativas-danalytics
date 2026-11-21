import { Injectable } from '@nestjs/common';
import { Prisma, TipoFormulario } from '@prisma/client';

import { PrismaService } from '../../../prisma.service';
import { AppError } from '../../../shared/errors/AppError';
import {
  asegurarPlantillasObligatorias,
  copiarPlantilla,
  elegirGlobalesACopiar,
  ORDEN_VIGENTE,
  PlantillaConCampos,
  raicesSiHaceFalta,
} from './copiar-plantilla';

type Tx = Prisma.TransactionClient;

/**
 * Snapshot automático de plantillas de formulario por programa
 * (Plan 2 §2.2 — RF-46/47/48/49, RN-10).
 *
 * Al activar un programa (`borrador → activo`, ver AdminProgramasController) se copia
 * cada template global activo (`programaId = null`) con sus campos, creando plantillas
 * con `programaId = programa` y `snapshotDeId` apuntando al global de origen. Editar el
 * global después NO afecta a programas ya activados (RF-48): son filas independientes.
 */
@Injectable()
export class SnapshotFormulariosService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * RF-46: crea el snapshot del programa copiando los globales activos.
   * Idempotente por tipo: si el programa ya tiene un snapshot de un template, no lo duplica.
   */
  async snapshotPrograma(programaId: string, creadoPorId?: string | null): Promise<number> {
    return this.prisma.$transaction(async (tx) => this.copiarGlobales(tx, programaId, creadoPorId ?? null));
  }

  /**
   * RF-47: regenera el snapshot SOLO si no hay ninguna respuesta registrada sobre
   * las plantillas del programa; con ≥1 respuesta el snapshot es inmutable.
   */
  async regenerarSnapshot(programaId: string, creadoPorId?: string | null): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const respuestas = await tx.respuestaFormulario.count({
        where: { plantilla: { programaId } },
      });
      if (respuestas > 0) throw new AppError('SNAPSHOT_CON_RESPUESTAS');

      await tx.plantillaFormulario.deleteMany({ where: { programaId } });
      return this.copiarGlobales(tx, programaId, creadoPorId ?? null);
    });
  }

  /**
   * RF-49: estado del snapshot por plantilla — fecha de snapshot (`createdAt`) y si el
   * global de origen cambió después (`desactualizado`, indicador informativo, no error).
   */
  async estadoSnapshot(programaId: string) {
    const snapshots = await this.prisma.plantillaFormulario.findMany({
      where: { programaId },
      select: {
        id: true,
        tipoFormulario: true,
        nombre: true,
        version: true,
        videoUrl: true, // HU-09: el admin edita el video de la copia desde el detalle del programa
        desbloquea: true, // HU-25 §D: y el recurso que desbloquea un quiz
        createdAt: true,
        snapshotDeId: true,
        snapshotDe: { select: { id: true, updatedAt: true, activa: true } },
        _count: { select: { respuestas: true } },
      },
      orderBy: { createdAt: 'asc' },
    });

    return snapshots.map(s => ({
      id: s.id,
      tipoFormulario: s.tipoFormulario,
      nombre: s.nombre,
      version: s.version,
      videoUrl: s.videoUrl,
      desbloquea: s.desbloquea,
      snapshotEn: s.createdAt,
      respuestas: s._count.respuestas,
      // RF-49: el global cambió después de tomar el snapshot → "versión anterior".
      desactualizado: !!s.snapshotDe && s.snapshotDe.updatedAt.getTime() > s.createdAt.getTime(),
    }));
  }

  /**
   * RF-46: rellena SOLO los tipos de formulario que el programa aún NO tiene en su
   * snapshot, copiando el global activo vigente de ese tipo. NO toca ni duplica los
   * snapshots existentes: preserva el versionado inmutable (RF-48) — la versión que
   * quedó congelada al activar el programa se mantiene aunque el global se versione
   * después. Seguro con respuestas ya registradas (no borra nada).
   * HU-25 §A: `quiz` no sigue la regla "un formulario por tipo": se copia cada global
   * activa de quiz cuyo linaje de versiones el programa aún no tenga. Entre varias globales
   * activas de un tipo único gana la vigente (mayor versión; a igual versión, la más reciente).
   */
  async sincronizarPlantillasFaltantes(programaId: string, creadoPorId?: string | null): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const existentes = await tx.plantillaFormulario.findMany({
        where: { programaId },
        select: { tipoFormulario: true, snapshotDeId: true },
      });
      const globales = await tx.plantillaFormulario.findMany({
        where: { programaId: null, activa: true },
        include: { campos: { orderBy: { orden: 'asc' } } },
        orderBy: ORDEN_VIGENTE,
      });
      const elegidas = elegirGlobalesACopiar(globales, existentes, await raicesSiHaceFalta(tx, globales));
      for (const global of elegidas) await this.copiarPlantilla(tx, global, programaId, creadoPorId ?? null);
      return elegidas.length;
    });
  }

  /**
   * RF-46: crea el snapshot a partir de una SELECCIÓN explícita de plantillas globales
   * (una por tipo, elegidas al crear el programa). Congela exactamente esas versiones.
   * Ignora ids que no sean globales y evita duplicar un tipo ya presente en el programa.
   * HU-25 §A: `quiz` admite varios (uno por linaje de versiones).
   */
  async snapshotDesdeSeleccion(
    programaId: string,
    plantillaGlobalIds: string[],
    creadoPorId?: string | null,
  ): Promise<number> {
    const ids = [...new Set(plantillaGlobalIds)].filter(Boolean);
    if (ids.length === 0) return 0;
    return this.prisma.$transaction(async (tx) => {
      const globales = await tx.plantillaFormulario.findMany({
        where: { id: { in: ids }, programaId: null },
        include: { campos: { orderBy: { orden: 'asc' } } },
      });
      const existentes = await tx.plantillaFormulario.findMany({
        where: { programaId },
        select: { tipoFormulario: true, snapshotDeId: true },
      });
      const elegidas = elegirGlobalesACopiar(globales, existentes, await raicesSiHaceFalta(tx, globales));
      for (const global of elegidas) await this.copiarPlantilla(tx, global, programaId, creadoPorId ?? null);
      return elegidas.length;
    });
  }

  /**
   * HU-13: fija en el programa UNA versión concreta del catálogo (la elegida en una sesión) y
   * devuelve el id del snapshot. Idempotente: si ese global ya tiene snapshot en el programa,
   * devuelve el existente. `null` si el global no existe o no está activo.
   */
  async asegurarSnapshot(programaId: string, globalId: string, creadoPorId?: string | null): Promise<string | null> {
    return this.prisma.$transaction(async (tx) => {
      const existente = await tx.plantillaFormulario.findFirst({
        where: { programaId, snapshotDeId: globalId },
        select: { id: true },
      });
      if (existente) return existente.id;
      const global = await tx.plantillaFormulario.findFirst({
        where: { id: globalId, programaId: null, activa: true },
        include: { campos: { orderBy: { orden: 'asc' } } },
      });
      if (!global) return null;
      return this.copiarPlantilla(tx, global, programaId, creadoPorId ?? null);
    });
  }

  /**
   * HU-25 §A: asegura las plantillas obligatorias del programa (una copia por tipo de
   * diagnostico_inicial, descubrimiento, satisfaccion y diagnostico_final; todos los quizzes
   * globales activos). Idempotente; no toca copias existentes (RF-48). Devuelve el tipo de
   * cada copia creada.
   */
  async asegurarPlantillasObligatorias(programaId: string, creadoPorId?: string | null): Promise<TipoFormulario[]> {
    return this.prisma.$transaction(async (tx) => asegurarPlantillasObligatorias(tx, programaId, creadoPorId ?? null));
  }

  /**
   * Copia las globales activas al programa: una por tipo único (la vigente) y una por linaje
   * de quiz. Idempotente: no duplica un global ya copiado ni un tipo ya presente.
   */
  private async copiarGlobales(tx: Tx, programaId: string, creadoPorId: string | null): Promise<number> {
    const globales = await tx.plantillaFormulario.findMany({
      where: { programaId: null, activa: true },
      include: { campos: { orderBy: { orden: 'asc' } } },
      orderBy: ORDEN_VIGENTE,
    });

    const existentes = await tx.plantillaFormulario.findMany({
      where: { programaId },
      select: { tipoFormulario: true, snapshotDeId: true },
    });
    const elegidas = elegirGlobalesACopiar(globales, existentes, await raicesSiHaceFalta(tx, globales));
    for (const global of elegidas) await this.copiarPlantilla(tx, global, programaId, creadoPorId);
    return elegidas.length;
  }

  /** Copia un global (plantilla + campos con jerarquía campoPadreId) al programa. */
  private copiarPlantilla(
    tx: Tx,
    global: PlantillaConCampos,
    programaId: string,
    creadoPorId: string | null,
  ): Promise<string> {
    return copiarPlantilla(tx, global, programaId, creadoPorId);
  }
}
