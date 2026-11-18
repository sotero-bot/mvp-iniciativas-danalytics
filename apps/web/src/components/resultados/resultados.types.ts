/**
 * Tipos y utilidades puras del agregado por pregunta (`agregarPorCampo` del backend),
 * compartidos por las vistas de resultados (admin y facilitador).
 */

export type CampoOpciones = {
  campoId: string;
  etiqueta: string;
  tipoCampo: string;
  opciones: { valor: string; etiqueta: string; conteo: number }[];
  n: number;
};

export type CampoAgregado =
  | { campoId: string; etiqueta: string; tipoCampo: string; promedio: number | null; n: number }
  | CampoOpciones
  | { campoId: string; etiqueta: string; tipoCampo: string; textos: string[]; n: number };

export const esCampoOpciones = (c: CampoAgregado): c is CampoOpciones => 'opciones' in c;

/** Respuesta individual ya legible (HU-05): etiqueta de la pregunta → valor. */
export interface RespuestaLegible {
  campoId: string;
  etiqueta: string;
  seccion?: string;
  valor: string;
}

export interface GrupoRespuestas {
  seccion: string | null;
  respuestas: RespuestaLegible[];
}

/** Agrupa por `seccion` conservando el orden de aparición; las sin sección van en un grupo `null`. */
export function agruparPorSeccion(respuestas: RespuestaLegible[]): GrupoRespuestas[] {
  const grupos: GrupoRespuestas[] = [];
  for (const respuesta of respuestas) {
    const seccion = respuesta.seccion || null;
    let grupo = grupos.find(g => g.seccion === seccion);
    if (!grupo) {
      grupo = { seccion, respuestas: [] };
      grupos.push(grupo);
    }
    grupo.respuestas.push(respuesta);
  }
  return grupos;
}
