import { Injectable } from '@nestjs/common';
import { Prisma, TipoFormulario } from '@prisma/client';

import { PrismaService } from '../../../prisma.service';
import {
  agregarPorCampo,
  agregarScoresPorDimension,
  CampoAgregado,
  CampoParaFormato,
  DimensionesPorCategoria,
  formatValorLegible,
} from './agregados';
import { formatearModelos, sustituirModelosEnCampo } from './sustituir-modelos';
import { ScoresPorDimension } from './scoring';
import { remapearDatos, unificarCampos } from './unificar-campos';

export interface DiagnosticoAgregado {
  totalRespuestas: number;
  dimensiones: DimensionesPorCategoria;
}

export interface ComparativoDimension {
  dimension: string;
  inicial: number | null;
  final: number | null;
  preguntas: number;
}

export interface DiagnosticoIndividual {
  usuario: { id: string; nombre: string; email: string };
  scores: ScoresPorDimension | null;
  enviadoEn: Date | null;
}

export interface CampoDiagnostico extends CampoParaFormato {
  orden: number;
}

export interface DiagnosticoInicialGlobal extends DiagnosticoAgregado {
  porCampo: CampoAgregado[];
  campos: CampoDiagnostico[];
  individuales: (DiagnosticoIndividual & { datos: Record<string, unknown> })[];
}

export interface EncuestaInicioFacilitador {
  totalRespuestas: number;
  porCampo: CampoAgregado[];
  individuales: {
    usuario: { id: string; nombre: string; email: string | null };
    enviadoEn: Date | null;
    respuestas: { campoId: string; etiqueta: string; seccion?: string; valor: string }[];
  }[];
}

/**
 * Consultas de resultados (Plan 2 §2.4). Las vistas agregadas NUNCA incluyen
 * identificadores de respondiente (RF-33/RF-36/RN-06); los individuales solo
 * los arma `diagnosticoDetalle`, reservado al controller de admin (RF-34).
 */
@Injectable()
export class ResultadosService {
  constructor(private readonly prisma: PrismaService) {}

  // `usuarioWhere` (HU-14): acota por atributos del respondiente (p. ej. su área); solo para agregados.
  async diagnosticoAgregado(programaId: string, usuarioWhere?: Prisma.UsuarioWhereInput): Promise<{
    inicial: DiagnosticoAgregado;
    final: DiagnosticoAgregado;
  }> {
    const [inicial, final] = await Promise.all([
      this.agregadoDeTipo(programaId, 'diagnostico_inicial', usuarioWhere),
      this.agregadoDeTipo(programaId, 'diagnostico_final', usuarioWhere),
    ]);
    return { inicial, final };
  }

  // RF-36/RN-06: feedback agregado y anónimo — se descartan los ids de
  // respondiente antes de agregar; ningún campo del resultado los contiene.
  // HU-25 §C: la jornada se responde por sesión; `sesionId` acota el agregado a UNA sesión.
  async feedbackAgregado(
    programaId: string,
    usuarioWhere?: Prisma.UsuarioWhereInput,
    opts: { sesionId?: string } = {},
  ): Promise<{
    totalRespuestas: number;
    campos: CampoAgregado[];
  }> {
    const respuestas = await this.prisma.respuestaFormulario.findMany({
      where: {
        programaId,
        estado: 'submitted',
        plantilla: { tipoFormulario: 'feedback' },
        ...(usuarioWhere ? { usuarioRespondiente: usuarioWhere } : {}),
        ...(opts.sesionId ? { sesionId: opts.sesionId } : {}),
      },
      select: { datosRespuestaJson: true, plantillaId: true },
    });
    if (respuestas.length === 0) return { totalRespuestas: 0, campos: [] };

    const campos = await this.prisma.campoFormulario.findMany({
      where: { plantillaId: { in: [...new Set(respuestas.map(r => r.plantillaId))] } },
      select: { id: true, tipoCampo: true, etiqueta: true, configJson: true, orden: true },
      orderBy: { orden: 'asc' },
    });

    return {
      totalRespuestas: respuestas.length,
      campos: agregarPorCampo(
        campos,
        respuestas.map(r => (r.datosRespuestaJson ?? {}) as Record<string, unknown>),
      ),
    };
  }

  // HU-05 (17 Nov 2026) — DEROGA RF-33 solo para `diagnostico_inicial`: el facilitador ve la
  // encuesta de ingreso de SU programa agregada por pregunta e individual con nombre.
  // Siguen vigentes RNF-04/RN-02 (nunca configJson, `score` ni scoresPorDimensionJson: ni
  // siquiera se piden a la BD; los valores se resuelven a etiquetas aquí) y RN-06 (el feedback
  // sigue anónimo: este método solo lee `diagnostico_inicial`). El llamador ya validó el scope.
  async encuestaInicioFacilitador(programaId: string, locale?: string): Promise<EncuestaInicioFacilitador> {
    const [programa, respuestas] = await Promise.all([
      this.prisma.programa.findUnique({ where: { id: programaId }, select: { modelosIa: true } }),
      this.prisma.respuestaFormulario.findMany({
        where: this.whereRespuestasDeTipo(programaId, 'diagnostico_inicial'),
        select: {
          plantillaId: true,
          datosRespuestaJson: true,
          enviadoEn: true,
          usuarioRespondiente: { select: { id: true, nombre: true, email: true } },
        },
        orderBy: { enviadoEn: 'asc' },
      }),
    ]);
    if (respuestas.length === 0) return { totalRespuestas: 0, porCampo: [], individuales: [] };

    const camposTodos = await this.prisma.campoFormulario.findMany({
      where: { plantillaId: { in: [...new Set(respuestas.map(r => r.plantillaId))] } },
      select: {
        id: true,
        campoPadreId: true,
        tipoCampo: true,
        etiqueta: true,
        descripcion: true,
        orden: true,
        configJson: true,
      },
      orderBy: { orden: 'asc' },
    });

    // "Gemini" del enunciado → modelos del programa (igual que se le sirve al estudiante).
    // Solo enunciados: las opciones (configJson.opciones) no se tocan.
    const modelos = programa ? formatearModelos(programa.modelosIa, locale) : null;
    const camposConModelos = camposTodos.map(c => {
      const seccion = (c.configJson as { seccion?: unknown } | null)?.seccion;
      const { etiqueta, configPublica } = sustituirModelosEnCampo(
        { etiqueta: c.etiqueta, descripcion: c.descripcion, configPublica: { seccion } },
        modelos,
      );
      return { ...c, etiqueta, seccion: typeof configPublica.seccion === 'string' ? configPublica.seccion : undefined };
    });

    // Varias copias/versiones de la encuesta: una pregunta una sola vez, con datos remapeados.
    const { canonicos: campos, idCanonico } = unificarCampos(camposConModelos);
    const datosList = respuestas.map(
      r => remapearDatos((r.datosRespuestaJson ?? {}) as Record<string, unknown>, idCanonico).datos,
    );
    const camposTop = campos.filter(c => !c.campoPadreId);
    const hijosPorPadre = new Map<string, CampoParaFormato[]>();
    for (const c of campos) {
      if (!c.campoPadreId) continue;
      hijosPorPadre.set(c.campoPadreId, [...(hijosPorPadre.get(c.campoPadreId) ?? []), c]);
    }

    return {
      totalRespuestas: respuestas.length,
      porCampo: agregarPorCampo(camposTop, datosList),
      individuales: respuestas
        .map((r, i) => ({ r, datos: datosList[i] }))
        .filter(({ r }) => r.usuarioRespondiente)
        .map(({ r, datos }) => ({
          usuario: r.usuarioRespondiente!,
          enviadoEn: r.enviadoEn,
          respuestas: camposTop
            .map(c => ({
              campoId: c.id,
              etiqueta: c.etiqueta,
              seccion: c.seccion,
              valor: formatValorLegible(c, datos[c.id], hijosPorPadre),
            }))
            .filter(x => x.valor !== ''),
        })),
    };
  }

  // RF-34 (solo admin): individuales + comparativo inicial vs. final. Escala y
  // selección se comparan por separado — nunca se combinan (ver scoring.ts).
  async diagnosticoDetalle(programaId: string): Promise<{
    inicial: DiagnosticoAgregado & { porCampo: CampoAgregado[]; individuales: DiagnosticoIndividual[] };
    final: DiagnosticoAgregado & { porCampo: CampoAgregado[]; individuales: DiagnosticoIndividual[] };
    comparativo: DimensionesPorCategoria<ComparativoDimension>;
  }> {
    const [inicial, final] = await Promise.all([
      this.detalleDeTipo(programaId, 'diagnostico_inicial'),
      this.detalleDeTipo(programaId, 'diagnostico_final'),
    ]);

    return {
      inicial,
      final,
      comparativo: {
        escala: this.compararCategoria(inicial.dimensiones.escala, final.dimensiones.escala),
        seleccion: this.compararCategoria(inicial.dimensiones.seleccion, final.dimensiones.seleccion),
      },
    };
  }

  private compararCategoria(
    inicial: DiagnosticoAgregado['dimensiones']['escala'],
    final: DiagnosticoAgregado['dimensiones']['escala'],
  ): ComparativoDimension[] {
    const dimensiones = new Set([...inicial.map(d => d.dimension), ...final.map(d => d.dimension)]);
    return [...dimensiones].sort().map(dimension => {
      const dInicial = inicial.find(d => d.dimension === dimension);
      const dFinal = final.find(d => d.dimension === dimension);
      return {
        dimension,
        inicial: dInicial?.promedio ?? null,
        final: dFinal?.promedio ?? null,
        preguntas: Math.max(dInicial?.preguntas ?? 0, dFinal?.preguntas ?? 0),
      };
    });
  }

  // Inicial y final son snapshots DEL PROGRAMA: ambos se filtran por la respuesta de
  // ese programa (RespuestaFormulario.programaId).
  private whereRespuestasDeTipo(
    programaId: string,
    tipo: TipoFormulario,
    usuarioWhere?: Prisma.UsuarioWhereInput,
  ): Prisma.RespuestaFormularioWhereInput {
    return {
      programaId,
      estado: 'submitted',
      plantilla: { tipoFormulario: tipo },
      ...(usuarioWhere ? { usuarioRespondiente: usuarioWhere } : {}),
    };
  }

  private async agregadoDeTipo(
    programaId: string,
    tipo: TipoFormulario,
    usuarioWhere?: Prisma.UsuarioWhereInput,
  ): Promise<DiagnosticoAgregado> {
    const respuestas = await this.prisma.respuestaFormulario.findMany({
      where: this.whereRespuestasDeTipo(programaId, tipo, usuarioWhere),
      select: { scoresPorDimensionJson: true },
    });
    return {
      totalRespuestas: respuestas.length,
      dimensiones: agregarScoresPorDimension(
        respuestas.map(r => r.scoresPorDimensionJson as unknown as ScoresPorDimension | null),
      ),
    };
  }

  private async detalleDeTipo(programaId: string, tipo: TipoFormulario) {
    const respuestas = await this.prisma.respuestaFormulario.findMany({
      where: this.whereRespuestasDeTipo(programaId, tipo),
      select: {
        plantillaId: true,
        datosRespuestaJson: true,
        scoresPorDimensionJson: true,
        enviadoEn: true,
        usuarioRespondiente: { select: { id: true, nombre: true, email: true } },
      },
      orderBy: { enviadoEn: 'asc' },
    });

    // Solo los campos de las plantillas efectivamente respondidas (igual que
    // diagnosticoInicialGlobal) — evita mostrar preguntas de versiones sin respuestas.
    const plantillaIds = [...new Set(respuestas.map(r => r.plantillaId))];
    const campos = plantillaIds.length
      ? await this.prisma.campoFormulario.findMany({
          where: { plantillaId: { in: plantillaIds } },
          select: { id: true, campoPadreId: true, tipoCampo: true, etiqueta: true, orden: true, configJson: true },
          orderBy: { orden: 'asc' },
        })
      : [];
    const camposTop = campos.filter(c => !c.campoPadreId);
    const datosList = respuestas.map(r => (r.datosRespuestaJson ?? {}) as Record<string, unknown>);

    return {
      totalRespuestas: respuestas.length,
      dimensiones: agregarScoresPorDimension(
        respuestas.map(r => r.scoresPorDimensionJson as unknown as ScoresPorDimension | null),
      ),
      porCampo: agregarPorCampo(camposTop, datosList),
      individuales: respuestas
        .filter(r => r.usuarioRespondiente)
        .map(r => ({
          usuario: r.usuarioRespondiente!,
          scores: (r.scoresPorDimensionJson ?? null) as unknown as ScoresPorDimension | null,
          enviadoEn: r.enviadoEn,
        })),
    };
  }

  // Diagnóstico de inicio de TODA la plataforma: agrega las respuestas a la encuesta de
  // inicio de todos los programas (cada programa tiene su snapshot). Reservado a
  // danalytics_admin (RN-07): además de scores por dimensión, devuelve el desglose por
  // pregunta (conteo por opción, promedios, textos) y las respuestas individuales
  // completas (con `datos` crudos) para el detalle y el Excel.
  async diagnosticoInicialGlobal(
    filtros?: { empresaId?: string; programaId?: string },
  ): Promise<DiagnosticoInicialGlobal> {
    const where: Prisma.RespuestaFormularioWhereInput = {
      programaId: filtros?.programaId ? filtros.programaId : { not: null },
      estado: 'submitted',
      plantilla: { is: { tipoFormulario: 'diagnostico_inicial' } },
    };
    if (filtros?.empresaId) where.programa = { is: { empresaId: filtros.empresaId } };

    const respuestas = await this.prisma.respuestaFormulario.findMany({
      where,
      select: {
        plantillaId: true,
        datosRespuestaJson: true,
        scoresPorDimensionJson: true,
        enviadoEn: true,
        usuarioRespondiente: { select: { id: true, nombre: true, email: true } },
      },
      orderBy: { enviadoEn: 'asc' },
    });

    // Solo los campos de las plantillas efectivamente respondidas (evita mostrar
    // preguntas de versiones sin respuestas).
    const plantillaIds = [...new Set(respuestas.map(r => r.plantillaId))];
    const camposTodos = plantillaIds.length
      ? await this.prisma.campoFormulario.findMany({
          where: { plantillaId: { in: plantillaIds } },
          select: {
            id: true,
            campoPadreId: true,
            tipoCampo: true,
            etiqueta: true,
            orden: true,
            configJson: true,
          },
          orderBy: { orden: 'asc' },
        })
      : [];

    // Cada programa tiene su copia de la encuesta (ids de campo propios): se unifican por
    // contenido para que cada pregunta salga una sola vez, y los `datos` de cada respuesta
    // se reescriben a los ids canónicos.
    const { canonicos: campos, idCanonico } = unificarCampos(camposTodos);
    const datosCanonicos = respuestas.map(
      r => remapearDatos((r.datosRespuestaJson ?? {}) as Record<string, unknown>, idCanonico).datos,
    );

    const camposTop = campos.filter(c => !c.campoPadreId);
    const datosList = datosCanonicos;

    return {
      totalRespuestas: respuestas.length,
      dimensiones: agregarScoresPorDimension(
        respuestas.map(r => r.scoresPorDimensionJson as unknown as ScoresPorDimension | null),
      ),
      porCampo: agregarPorCampo(camposTop, datosList),
      campos: campos.map(c => ({
        id: c.id,
        campoPadreId: c.campoPadreId,
        tipoCampo: c.tipoCampo,
        etiqueta: c.etiqueta,
        orden: c.orden,
        configJson: c.configJson,
      })),
      individuales: respuestas
        .map((r, i) => ({ r, datos: datosCanonicos[i] }))
        .filter(({ r }) => r.usuarioRespondiente)
        .map(({ r, datos }) => ({
          usuario: r.usuarioRespondiente!,
          scores: (r.scoresPorDimensionJson ?? null) as unknown as ScoresPorDimension | null,
          datos,
          enviadoEn: r.enviadoEn,
        })),
    };
  }
}
