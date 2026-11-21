import type { TipoFormulario, TipoSesion } from '@prisma/client';

/**
 * Motor de bloqueos del flujo de formularios (HU-25 §D).
 *
 * El flujo es IGUAL en todos los programas, así que las reglas viven aquí, en código, sin
 * columnas en la BD. Este archivo es puro (sin Prisma ni Nest): recibe el estado del estudiante
 * en un programa (`FlujoEstudiante`, lo carga `ActorScopeService.cargarFlujo`) y dice qué
 * formularios faltan para cada recurso. Solo aplica al rol estudiante.
 *
 * Regla común: si el programa NO tiene la plantilla requerida (p. ej. sin copia de ese tipo),
 * no se bloquea por ella. Un formulario cuenta como hecho cuando su respuesta está `submitted`
 * (en un quiz, eso significa aprobado: los intentos fallidos se quedan en `draft`).
 */
export type RecursoFlujo =
  | 'formularios'
  | 'sesion_entendimiento'
  | 'jornada'
  | 'siguiente_sesion'
  | 'quizzes_reto'
  | 'certificado';

/**
 * Recursos grupales del reto que se desbloquean con quizzes. Cada quiz dice cuál desbloquea en
 * `PlantillaFormulario.desbloquea`; un quiz sin vínculo no bloquea nada.
 */
export const RECURSOS_QUIZ = ['bitacora', 'plantilla_proyecto'] as const satisfies readonly TipoFormulario[];
export type RecursoQuiz = (typeof RECURSOS_QUIZ)[number];

export function esRecursoQuiz(v: unknown): v is RecursoQuiz {
  return typeof v === 'string' && (RECURSOS_QUIZ as readonly string[]).includes(v);
}

export const REQUISITOS: Record<RecursoFlujo, readonly TipoFormulario[]> = {
  // 1: sin la encuesta de ingreso no se responde ningún otro formulario ni se ve una sesión.
  formularios: ['diagnostico_inicial'],
  // Decisión 4: solo sesiones con Sesion.tipo = entendimiento.
  sesion_entendimiento: ['diagnostico_inicial', 'descubrimiento'],
  // Decisión 4b: siempre, haya o no sesiones de entendimiento.
  jornada: ['diagnostico_inicial', 'descubrimiento'],
  // Jornada (con sesionId) del entrenamiento anterior → acceso a la sesión N; la propia → material de N.
  siguiente_sesion: ['feedback'],
  // Decisión 5 (ajustada 2026-11-20): bitácora y plantilla del proyecto exigen, cada una, los
  // quizzes del programa vinculados a ELLA (`desbloquea`), aprobados por ESE integrante.
  quizzes_reto: ['quiz'],
  // + entregaCompleta del grupo (ver elegibleCertificado).
  certificado: ['diagnostico_final', 'satisfaccion'],
  // material_post_reto (['reto_ia']) espera la decisión abierta 1 de HU-25: aún no se aplica.
};

/**
 * Tipos de formulario que hoy gatean algo (para marcar un pendiente como bloqueante). Fuera
 * quedan los del certificado (HU-07 aún no existe) y reto_ia (material_post_reto, sin aplicar).
 */
export const TIPOS_BLOQUEANTES: ReadonlySet<TipoFormulario> = new Set<TipoFormulario>([
  ...REQUISITOS.formularios,
  ...REQUISITOS.sesion_entendimiento,
  ...REQUISITOS.jornada,
  ...REQUISITOS.siguiente_sesion,
  ...REQUISITOS.quizzes_reto,
]);

/** ¿Este formulario gatea algo? Un quiz solo si está vinculado a un recurso (`desbloquea`). */
export function esBloqueante(p: { tipoFormulario: TipoFormulario; desbloquea?: TipoFormulario | null }): boolean {
  if (p.tipoFormulario === 'quiz') return esRecursoQuiz(p.desbloquea);
  return TIPOS_BLOQUEANTES.has(p.tipoFormulario);
}

/** Recursos que se pueden comprobar con `ActorScopeService.assertRequisitosCumplidos`. */
export type RecursoBloqueable =
  | 'formularios' // GET/draft/submit de cualquier formulario que no sea diagnostico_inicial
  | 'jornada' // GET/draft/submit de la jornada de una sesión (sesionId)
  | RecursoQuiz // bitácora / plantilla del proyecto: sus quizzes vinculados
  | 'sesion' // acceso a una sesión: ingreso + entendimiento + cadena de entrenamiento
  | 'material_sesion'; // material/URLs de una sesión: acceso + su propia jornada

export interface PlantillaFlujo {
  id: string;
  tipoFormulario: TipoFormulario;
  /** Solo quizzes: recurso que desbloquea (`bitacora` | `plantilla_proyecto`) o null. */
  desbloquea?: TipoFormulario | null;
  /** Respuestas DEL ESTUDIANTE a esta plantilla. */
  respuestas: { estado: string; sesionId: string | null }[];
}

export interface SesionFlujo {
  id: string;
  numeroSesion: number;
  tipo: TipoSesion;
  fechaProgramada: Date;
  /** Plantillas ligadas a la sesión (SesionFormulario). */
  plantillaIds: string[];
}

/** Estado del estudiante en UN programa: plantillas activas del programa y sus sesiones. */
export interface FlujoEstudiante {
  plantillas: PlantillaFlujo[];
  sesiones: SesionFlujo[];
}

/** Formulario que falta. `sesionId` solo en la jornada (se abre con `?sesionId=`). */
export interface FormularioFaltante {
  plantillaId: string;
  tipoFormulario: TipoFormulario;
  sesionId: string | null;
}

export interface BloqueoRecurso {
  recurso: 'formularios' | 'jornada' | RecursoQuiz | 'sesion';
  /** Solo en `sesion`: la sesión cuyo material/acceso está bloqueado. */
  sesionId?: string;
  faltan: FormularioFaltante[];
}

const RECURRENTES: ReadonlySet<TipoFormulario> = new Set<TipoFormulario>(REQUISITOS.siguiente_sesion);

const enviada = (respuestas: PlantillaFlujo['respuestas'], sesionId?: string) =>
  respuestas.some((r) => r.estado === 'submitted' && (sesionId === undefined || r.sesionId === sesionId));

function unicos(faltan: FormularioFaltante[]): FormularioFaltante[] {
  const vistos = new Set<string>();
  return faltan.filter((f) => {
    const k = `${f.plantillaId}:${f.sesionId ?? ''}`;
    if (vistos.has(k)) return false;
    vistos.add(k);
    return true;
  });
}

/** Plantillas del programa de esos tipos (de una sola respuesta) sin respuesta enviada. */
export function faltanTipos(flujo: FlujoEstudiante, tipos: readonly TipoFormulario[]): FormularioFaltante[] {
  return flujo.plantillas
    .filter((p) => tipos.includes(p.tipoFormulario) && !RECURRENTES.has(p.tipoFormulario))
    .filter((p) => !enviada(p.respuestas))
    .map((p) => ({ plantillaId: p.id, tipoFormulario: p.tipoFormulario, sesionId: null }));
}

/**
 * Tipos que se piden ANTES de la sesión porque la desbloquean (ingreso, descubrimiento): se
 * responden sin esperar a que empiece aunque estén ligados a ella.
 */
const PREVIOS_A_SESION: ReadonlySet<TipoFormulario> = new Set<TipoFormulario>([
  ...REQUISITOS.formularios,
  ...REQUISITOS.sesion_entendimiento,
]);

/**
 * Un formulario de UNA respuesta ligado a sesiones (p. ej. encuesta de salida o de satisfacción
 * en la sesión de cierre) se abre cuando empieza la PRIMERA de ellas, igual que la jornada se
 * abre con su sesión. Devuelve esa sesión mientras no haya empezado; null si ya se puede
 * responder (o si el formulario no espera a ninguna sesión).
 */
export function sesionQueAbre<S extends { fechaProgramada: Date }>(
  tipo: TipoFormulario,
  sesiones: readonly S[],
  now: number,
): S | null {
  if (RECURRENTES.has(tipo) || PREVIOS_A_SESION.has(tipo) || sesiones.length === 0) return null;
  const primera = sesiones.reduce((a, b) => (b.fechaProgramada.getTime() < a.fechaProgramada.getTime() ? b : a));
  return primera.fechaProgramada.getTime() > now ? primera : null;
}

/** Quizzes del programa vinculados a `recurso` sin aprobar (respuesta enviada). */
export function faltanQuizzesDe(flujo: FlujoEstudiante, recurso: RecursoQuiz): FormularioFaltante[] {
  return faltanTipos(
    { ...flujo, plantillas: flujo.plantillas.filter((p) => p.desbloquea === recurso) },
    REQUISITOS.quizzes_reto,
  );
}

/**
 * Jornadas ligadas a la sesión sin respuesta enviada CON ese sesionId. Una sesión que aún no
 * empezó no exige su jornada: todavía no se puede responder (y el bloqueo por tiempo ya actúa).
 */
function faltanJornadaDe(flujo: FlujoEstudiante, sesion: SesionFlujo, now: number): FormularioFaltante[] {
  if (sesion.fechaProgramada.getTime() > now) return [];
  return flujo.plantillas
    .filter((p) => RECURRENTES.has(p.tipoFormulario) && sesion.plantillaIds.includes(p.id))
    .filter((p) => !enviada(p.respuestas, sesion.id))
    .map((p) => ({ plantillaId: p.id, tipoFormulario: p.tipoFormulario, sesionId: sesion.id }));
}

/** Entrenamiento anterior (por número de sesión). Entendimiento y mentoría no entran en la cadena. */
function entrenamientoAnterior(flujo: FlujoEstudiante, sesion: SesionFlujo): SesionFlujo | null {
  return flujo.sesiones
    .filter((s) => s.tipo === 'entrenamiento' && s.numeroSesion < sesion.numeroSesion)
    .reduce<SesionFlujo | null>((max, s) => (!max || s.numeroSesion > max.numeroSesion ? s : max), null);
}

/**
 * Bloqueo de una sesión:
 * - `acceso`: lo que oculta la sesión entera (material, URLs y formularios ligados): ingreso,
 *   descubrimiento si es de entendimiento y la jornada del entrenamiento anterior si es de entrenamiento.
 * - `material`: `acceso` + la jornada de la propia sesión. Se suma al bloqueo de 24 h; no lo reemplaza.
 */
export function bloqueoSesion(
  flujo: FlujoEstudiante,
  sesionId: string,
  now: number,
): { acceso: FormularioFaltante[]; material: FormularioFaltante[] } {
  const sesion = flujo.sesiones.find((s) => s.id === sesionId);
  const acceso = [...faltanTipos(flujo, REQUISITOS.formularios)];
  if (sesion?.tipo === 'entendimiento') acceso.push(...faltanTipos(flujo, REQUISITOS.sesion_entendimiento));
  if (sesion?.tipo === 'entrenamiento') {
    const anterior = entrenamientoAnterior(flujo, sesion);
    if (anterior) acceso.push(...faltanJornadaDe(flujo, anterior, now));
  }
  const accesoUnico = unicos(acceso);
  const propia = sesion?.tipo === 'entrenamiento' ? faltanJornadaDe(flujo, sesion, now) : [];
  return { acceso: accesoUnico, material: unicos([...accesoUnico, ...propia]) };
}

/** Lo que falta para usar un recurso. Vacío = permitido. */
export function faltanRecurso(
  flujo: FlujoEstudiante,
  recurso: RecursoBloqueable,
  opts: { sesionId?: string | null; plantillaId?: string | null },
  now: number,
): FormularioFaltante[] {
  switch (recurso) {
    case 'formularios': {
      const base = faltanTipos(flujo, REQUISITOS.formularios);
      // Un formulario de una sola respuesta ligado a sesiones solo se abre si el estudiante tiene
      // acceso a AL MENOS una de ellas (la web lo oculta en las sesiones bloqueadas).
      const ligadas = opts.plantillaId
        ? flujo.sesiones.filter((s) => s.plantillaIds.includes(opts.plantillaId!))
        : [];
      if (ligadas.length === 0) return base;
      const accesos = ligadas.map((s) => bloqueoSesion(flujo, s.id, now).acceso);
      if (accesos.some((a) => a.length === 0)) return base;
      const primera = ligadas.reduce((a, b) => (b.numeroSesion < a.numeroSesion ? b : a));
      return unicos([...base, ...bloqueoSesion(flujo, primera.id, now).acceso]);
    }
    case 'bitacora':
    case 'plantilla_proyecto':
      return faltanQuizzesDe(flujo, recurso);
    case 'jornada':
      // Además de ingreso + descubrimiento, no se evalúa la jornada de una sesión a la que el
      // estudiante aún no tiene acceso (la cadena exige primero la del entrenamiento anterior).
      return unicos([
        ...faltanTipos(flujo, REQUISITOS.jornada),
        ...(opts.sesionId ? bloqueoSesion(flujo, opts.sesionId, now).acceso : []),
      ]);
    case 'sesion':
      return opts.sesionId ? bloqueoSesion(flujo, opts.sesionId, now).acceso : faltanTipos(flujo, REQUISITOS.formularios);
    case 'material_sesion':
      return opts.sesionId ? bloqueoSesion(flujo, opts.sesionId, now).material : faltanTipos(flujo, REQUISITOS.formularios);
  }
}

/** Recursos del programa bloqueados para el estudiante (los consume la web: el servidor es la autoridad). */
export function bloqueosPrograma(flujo: FlujoEstudiante, now: number): BloqueoRecurso[] {
  const bloqueos: BloqueoRecurso[] = [];
  const add = (b: BloqueoRecurso) => {
    if (b.faltan.length > 0) bloqueos.push(b);
  };
  add({ recurso: 'formularios', faltan: faltanRecurso(flujo, 'formularios', {}, now) });
  // Sin jornada en el programa, el bloqueo de jornada no gatea nada.
  if (flujo.plantillas.some((p) => RECURRENTES.has(p.tipoFormulario))) {
    add({ recurso: 'jornada', faltan: faltanTipos(flujo, REQUISITOS.jornada) });
  }
  for (const recurso of RECURSOS_QUIZ) add({ recurso, faltan: faltanQuizzesDe(flujo, recurso) });
  for (const s of [...flujo.sesiones].sort((a, b) => a.numeroSesion - b.numeroSesion)) {
    add({ recurso: 'sesion', sesionId: s.id, faltan: bloqueoSesion(flujo, s.id, now).material });
  }
  return bloqueos;
}

/**
 * Elegibilidad para el certificado (HU-25 §G; HU-07 aún no existe, sin endpoint): el grupo tiene
 * la entrega completa y el estudiante envió la encuesta de salida y la de satisfacción.
 */
export function elegibleCertificado(input: {
  plantillas: PlantillaFlujo[];
  entregaCompleta: boolean;
}): { elegible: boolean; faltan: FormularioFaltante[]; entregaCompleta: boolean } {
  const faltan = faltanTipos({ plantillas: input.plantillas, sesiones: [] }, REQUISITOS.certificado);
  return { elegible: input.entregaCompleta && faltan.length === 0, faltan, entregaCompleta: input.entregaCompleta };
}
