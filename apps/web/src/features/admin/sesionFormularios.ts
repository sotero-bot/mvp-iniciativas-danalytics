// Formularios que el admin liga a una sesión (HU-13) y regla de la jornada (HU-25 decisión 4b):
// la evaluación de la jornada (`feedback`) solo se liga a sesiones de entrenamiento. El servidor
// lo hace cumplir (JORNADA_SOLO_ENTRENAMIENTO); el modal solo la ofrece cuando corresponde.
import type { TipoSesion } from './programas.types';

// Tipos que se pueden ligar a una sesión (mismo filtro que PUT admin/sesiones/:id/formularios).
export const TIPOS_POR_SESION: readonly string[] = ['feedback', 'diagnostico_final'];

// Tipos con una respuesta POR SESIÓN (espejo de TIPOS_POR_SESION_RESPUESTA del backend).
export const TIPOS_POR_SESION_RESPUESTA: readonly string[] = ['feedback'];

// Tipos de sesión que admiten la jornada.
const TIPOS_SESION_CON_JORNADA: readonly TipoSesion[] = ['entrenamiento'];

export interface OpcionFormularioSesion {
  id: string;
  nombre: string;
  version: number;
  tipoFormulario: string;
}

const admite = (tipoFormulario: string, tipoSesion: TipoSesion) =>
  tipoFormulario !== 'feedback' || TIPOS_SESION_CON_JORNADA.includes(tipoSesion);

/** Opciones que el modal ofrece para el tipo de sesión elegido. */
export function formulariosOfrecidos<T extends OpcionFormularioSesion>(opciones: T[], tipoSesion: TipoSesion): T[] {
  return opciones.filter((o) => admite(o.tipoFormulario, tipoSesion));
}

/** Selección tras cambiar el tipo de sesión: desmarca lo que ese tipo no admite. */
export function seleccionParaTipo(
  seleccion: Set<string>,
  opciones: OpcionFormularioSesion[],
  tipoSesion: TipoSesion,
): Set<string> {
  const quitar = opciones.filter((o) => seleccion.has(o.id) && !admite(o.tipoFormulario, tipoSesion));
  if (quitar.length === 0) return seleccion;
  const next = new Set(seleccion);
  for (const o of quitar) next.delete(o.id);
  return next;
}
