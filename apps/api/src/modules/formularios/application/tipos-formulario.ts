import type { TipoFormulario } from '@prisma/client';

/**
 * Catálogo de tipos de formulario por nivel de respuesta (HU-25 §A).
 *
 * - Individuales: los responde cada estudiante (`usuarioRespondienteId`). Los listan
 *   `/formularios/disponibles`, los pendientes del estudiante y los recordatorios.
 * - Grupales: los responde el grupo (`grupoRespondienteId`) vía recursos de grupo (Fase 3).
 *
 * Todo valor del enum `TipoFormulario` debe estar en exactamente una de las dos listas
 * (lo comprueba `tests/formbuilder/tiposFormulario.spec.ts`).
 */
export const TIPOS_INDIVIDUALES: readonly TipoFormulario[] = [
  'diagnostico_inicial',
  'descubrimiento',
  'feedback',
  'quiz',
  'reto_ia',
  'diagnostico_final',
  'satisfaccion',
];

export const TIPOS_GRUPALES: readonly TipoFormulario[] = ['bitacora', 'plantilla_proyecto'];

/**
 * Tipos recurrentes: una respuesta POR SESIÓN (HU-25 §C, decisión 2). Hoy solo la evaluación de
 * la jornada (`feedback`). La encuesta de salida (`diagnostico_final`) se puede ligar a una sesión
 * pero se responde una sola vez. La respuesta de un tipo recurrente lleva `sesionId`; la del resto,
 * `sesionId = null`.
 */
export const TIPOS_POR_SESION_RESPUESTA: readonly TipoFormulario[] = ['feedback'];

export const esRecurrentePorSesion = (tipo: TipoFormulario): boolean => TIPOS_POR_SESION_RESPUESTA.includes(tipo);
