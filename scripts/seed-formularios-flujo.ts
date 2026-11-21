/**
 * HU-25 paso 6 — Seed de las plantillas GLOBALES del flujo de formularios del programa.
 *
 * Réplica de los Google Forms de negocio, exportados como texto en
 * `_tareas_realizar/formularios/formularios_nuevos/contenido/`:
 *
 *   2  Formulario sesión de descubrimiento de IA        → descubrimiento
 *   3  Evaluación de la jornada                         → feedback
 *   4a Quiz comprensión diligenciamiento de la Bitácora → quiz
 *   4b Quiz de comprensión de la plantilla del proyecto → quiz
 *   5  Postulación de idea para el reto IA              → reto_ia
 *   7  Encuesta de salida sobre el uso de IA generativa → diagnostico_final
 *   8  Encuesta de satisfacción                         → satisfaccion
 *
 * La 1 (encuesta de inicio, `diagnostico_inicial`) vive en `seed-diagnostico-inicial.ts`.
 *
 * Adaptación al modelo del form builder (mismos criterios que seed-diagnostico-inicial y
 * seed-formularios-reto):
 *   - Plantillas globales (programaId=null). `asegurarPlantillasObligatorias` las copia a
 *     cada programa (una por tipo; todas las de `quiz`).
 *   - NO se migran los campos de identificación (correo, nombre, cargo): la respuesta ya
 *     queda ligada al usuario autenticado.
 *   - Escalas 1-5 → `likert`; selección → `opcion_multiple` (checkbox → `multiple: true`).
 *     Las opciones "Other:" de Google Forms no se crean (el builder no tiene texto libre
 *     dentro de una opción).
 *   - Las secciones del Google Form viajan como `configJson.seccion` en el PRIMER campo
 *     de cada bloque (§2.0 #3).
 *   - Quizzes (HU-25 §B): solo `opcion_multiple`, una opción `correcta: true` por
 *     pregunta, sin dimensión ni score. Las líneas "1 point" del export no son preguntas.
 *   - Jornada: el original dice "Microsoft Copilot"; aquí va "Gemini" (HU-25 §F), que es
 *     la palabra que sustituye el sistema por los modelos del programa.
 *   - Encuesta de salida: los 4 likert compartidos con el ingreso y la frecuencia de uso
 *     de Gemini llevan la misma `dimension` que en el ingreso, para comparar la evolución.
 *
 * Idempotente por (tipoFormulario, nombre) entre las globales ACTIVAS: si ya existe, no se
 * vuelve a crear.
 *
 * Sustituye a las plantillas de prueba (HU-25 §A, p. ej. la jornada de prueba "Diagnóstico
 * Final" de 1 pregunta): en los tipos de UNA copia por programa (todos menos `quiz`), tras crear
 * o encontrar la plantilla real se RETIRAN (activa=false) las demás globales activas del mismo
 * tipo. Con dos activas, el snapshot copiaría las dos y la sincronización elegiría una al azar.
 * Retirar una global no borra nada ni toca las copias que ya tienen los programas (RF-48).
 *
 * Manual (no forma parte de db:sync): npm run seed:formularios-flujo
 */

import { PrismaClient, Prisma, TipoCampo, TipoFormulario } from '@prisma/client';
import { randomUUID } from 'crypto';

import { esTipoMultiple } from '../apps/api/src/modules/formularios/application/copiar-plantilla';
import { QUIZZES_RETO, vincularQuizzesReto } from './lib/quizzes-reto';

export interface CampoFlujoSeed {
  tipoCampo: TipoCampo;
  etiqueta: string;
  descripcion?: string;
  dimension?: string;
  esObligatorio?: boolean;
  configJson?: Record<string, unknown>;
}

export interface PlantillaFlujoSeed {
  tipoFormulario: TipoFormulario;
  nombre: string;
  descripcion: string;
  /** Solo quizzes (HU-25 §D): recurso grupal que el quiz desbloquea. */
  desbloquea?: 'bitacora' | 'plantilla_proyecto';
  campos: CampoFlujoSeed[];
}

// ── Helpers de opciones ────────────────────────────────────────────────────

const SI_NO = [
  { valor: 'si', etiqueta: 'Sí' },
  { valor: 'no', etiqueta: 'No' },
];

const SI_NO_PARCIALMENTE = [...SI_NO, { valor: 'parcialmente', etiqueta: 'Parcialmente' }];

/** Pregunta de quiz de selección única: `correcta` = índice de la opción correcta. */
function preguntaQuiz(etiqueta: string, opciones: string[], correcta: number): CampoFlujoSeed {
  return {
    tipoCampo: 'opcion_multiple',
    etiqueta,
    esObligatorio: true,
    configJson: {
      opciones: opciones.map((texto, i) => ({
        valor: `op_${i + 1}`,
        etiqueta: texto,
        ...(i === correcta ? { correcta: true } : {}),
      })),
    },
  };
}

// Escala 1–5 de las encuestas de IA ("Nada en absoluto" → "Totalmente").
const LIKERT_IA = { min: 1, max: 5, etiquetaMin: 'Nada en absoluto', etiquetaMax: 'Totalmente' };

// ── 2. Formulario previo de la sesión de descubrimiento ─────────────────────

export const DESCUBRIMIENTO: PlantillaFlujoSeed = {
  tipoFormulario: 'descubrimiento',
  nombre: 'Formulario sesión de descubrimiento de IA',
  descripcion: 'Insumo para identificar oportunidades de implementación de IA por área.',
  campos: [
    {
      tipoCampo: 'texto_corto',
      etiqueta: 'Área o equipo',
      esObligatorio: true,
    },
    {
      tipoCampo: 'texto_largo',
      etiqueta: '¿Cuáles son tus 3 a 5 responsabilidades principales?',
      esObligatorio: true,
    },
    {
      tipoCampo: 'texto_largo',
      etiqueta: 'De tus tareas de una semana típica, ¿cuál es la que más tiempo te consume?',
      esObligatorio: true,
      configJson: { seccion: 'Tu proceso y priorización' },
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta: 'Para esa tarea, ¿qué tan lista y accesible está la información que necesitas?',
      esObligatorio: true,
      configJson: {
        opciones: [
          { valor: 'disponible', etiqueta: 'Está lista y disponible de inmediato' },
          { valor: 'varias_fuentes', etiqueta: 'Tengo que buscarla en varias fuentes o sistemas' },
          { valor: 'pedirla', etiqueta: 'Tengo que pedírsela a otras personas' },
          { valor: 'no_digitalizada', etiqueta: 'No existe digitalizada / hay que construirla' },
        ],
      },
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta: 'Aproximadamente, ¿cuántas horas a la semana dedicas a esa tarea?',
      esObligatorio: true,
      configJson: {
        opciones: [
          { valor: 'menos_2', etiqueta: 'Menos de 2 horas' },
          { valor: '2_5', etiqueta: 'Entre 2 y 5 horas' },
          { valor: '5_10', etiqueta: 'Entre 5 y 10 horas' },
          { valor: 'mas_10', etiqueta: 'Más de 10 horas' },
        ],
      },
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta:
        'Esa tarea, ¿qué tan repetitiva o basada en reglas es, frente a cuánto criterio o decisión tuya requiere?',
      esObligatorio: true,
      configJson: {
        opciones: [
          { valor: 'totalmente_repetitiva', etiqueta: 'Totalmente repetitiva, sigue siempre el mismo patrón' },
          { valor: 'mayormente_repetitiva', etiqueta: 'Mayormente repetitiva, con algo de criterio puntual' },
          { valor: 'bastante_criterio', etiqueta: 'Requiere bastante criterio o decisión caso a caso' },
          { valor: 'criterio_experto', etiqueta: 'Requiere criterio experto, difícil de estandarizar' },
        ],
      },
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta:
        'Aproximadamente, ¿cuántas personas en tu área hacen esta misma tarea o una muy similar a la tuya?',
      esObligatorio: true,
      configJson: {
        opciones: [
          { valor: 'solo_yo', etiqueta: 'Solo yo' },
          { valor: '2_3', etiqueta: '2-3 personas' },
          { valor: '4_8', etiqueta: '4-8 personas' },
          { valor: 'mas_8', etiqueta: 'Más de 8 personas' },
        ],
      },
    },
    {
      tipoCampo: 'texto_largo',
      etiqueta:
        'Más allá de tu propia tarea, ¿qué otros procesos de tu área conoces que les consuman mucho tiempo a tus compañeros?',
      esObligatorio: true,
      configJson: { seccion: 'Contexto del equipo' },
    },
    {
      tipoCampo: 'texto_largo',
      etiqueta: '¿Algo más que quieras que sepamos antes de la sesión?',
      esObligatorio: true,
    },
  ],
};

// ── 3. Evaluación de la jornada (recurrente, una respuesta por sesión) ──────

export const JORNADA: PlantillaFlujoSeed = {
  tipoFormulario: 'feedback',
  nombre: 'Evaluación de la jornada',
  descripcion:
    '¡Ayúdanos a mejorar! Esta encuesta sobre la jornada del curso de Gemini toma 1 minuto y nos ' +
    'permite asegurar que cada sesión tenga la mejor calidad posible.',
  campos: [
    {
      tipoCampo: 'likert',
      etiqueta: 'Calificación general de la sesión',
      esObligatorio: true,
      configJson: { min: 1, max: 5 },
    },
    {
      tipoCampo: 'likert',
      etiqueta: 'Dominio del tema por parte del facilitador/a',
      esObligatorio: true,
      configJson: { min: 1, max: 5, etiquetaMin: 'Bajo', etiquetaMax: 'Muy alto' },
    },
    {
      tipoCampo: 'texto_largo',
      etiqueta: '¿Algo que quieras comentar?',
    },
  ],
};

// ── 4a. Quiz de la bitácora ─────────────────────────────────────────────────

export const QUIZ_BITACORA: PlantillaFlujoSeed = {
  tipoFormulario: 'quiz',
  nombre: QUIZZES_RETO.bitacora.nombre,
  desbloquea: QUIZZES_RETO.bitacora.desbloquea,
  descripcion: 'Esta es una breve evaluación sobre el diligenciamiento de la bitácora.',
  campos: [
    preguntaQuiz(
      '¿La bitácora hay que diligenciarla antes de la sesión 1?',
      ['Verdadero, debe estar completa', 'Falso, se empieza a diligenciar para la sesión 2'],
      1,
    ),
    preguntaQuiz(
      '¿Por qué es importante diligenciar la bitácora antes de cada sesión de mentoría?',
      [
        'Porque si no, la sesión se convierte en una explicación de lo que hicieron en lugar de recibir ayuda real',
        'Porque el mentor necesita aprobar cada iteración antes de continuar',
        'Porque es el único registro del trabajo realizado durante el proyecto',
      ],
      0,
    ),
    preguntaQuiz(
      'Según el video, ¿cuál es la forma correcta de reportar un problema en la bitácora si el resultado de tu prompt no es el esperado?',
      [
        'Escribir "no funciona" o "error" para que el equipo técnico revise el historial.',
        'Detallar exactamente qué dato falta o cuál es el error específico, e indicar qué intentaste hacer para solucionarlo (ej. ajustar el prompt o revisar los datos).',
        'Borrar el intento fallido y registrar únicamente los prompts que arrojen resultados exitosos.',
      ],
      1,
    ),
    preguntaQuiz(
      'Llegaste a tu "Última iteración" y lograste el objetivo. En esta sección final de la bitácora, además de indicar el número del intento, ¿qué enlaces (hipervínculos) exactos debes pegar obligatoriamente para que el equipo de Danalytics pueda comprender el avance que has realizado?',
      [
        'Solo el enlace general a la carpeta de tu equipo.',
        'Únicamente el hipervínculo del prompt final utilizado',
        'Los hipervínculos de los archivos de insumos cargados y los hipervínculos de las salidas (la esperada y la real).',
      ],
      2,
    ),
    preguntaQuiz(
      '¿Cuántas iteraciones debes realizar entre sesiones?',
      ['Solo una', 'Más de una', 'Exactamente 4'],
      1,
    ),
  ],
};

// ── 4b. Quiz de la plantilla del proyecto ───────────────────────────────────

export const QUIZ_PLANTILLA_PROYECTO: PlantillaFlujoSeed = {
  tipoFormulario: 'quiz',
  nombre: QUIZZES_RETO.plantillaProyecto.nombre,
  desbloquea: QUIZZES_RETO.plantillaProyecto.desbloquea,
  descripcion: 'Esta es una breve evaluación sobre el diligenciamiento de la plantilla del proyecto.',
  campos: [
    preguntaQuiz(
      '¿Para la primera mentoría o sesión de acompañamiento, debo traer diligenciada la plantilla del proyecto?',
      ['Verdadero', 'Falso'],
      1,
    ),
    preguntaQuiz(
      "¿Cuál es el propósito de la tabla de 'Próximos pasos' incluida al final de la plantilla de proyecto?",
      [
        'Justificar por qué no se pudo completar el proyecto a tiempo.',
        'Hacer una lista de los errores cometidos durante las iteraciones de la bitácora.',
        'Garantizar que el uso de IA tenga continuidad más allá del programa',
      ],
      2,
    ),
    preguntaQuiz(
      'La Plantilla del Proyecto se diligencia por etapas. Según el video, ¿qué secciones específicas de la plantilla deben quedar completamente diligenciadas justo después de la primera sesión?',
      [
        'Impacto, resultados obtenidos y próximos pasos.',
        'Uso de la inteligencia artificial y aprendizajes.',
        'Integrantes, Importancia del proyecto y Situación actual.',
      ],
      2,
    ),
    preguntaQuiz(
      "Según la estructura de la 'Plantilla para diligenciar caso de uso de AI', ¿en qué momento se deben completar las secciones de 'Uso de la IA', 'Impacto' y 'Próximos pasos'?",
      [
        'Después del segundo acompañamiento o en la fase final del proyecto.',
        'Antes de definir los integrantes del equipo.',
        'Inmediatamente después de la primera sesión de acompañamiento.',
      ],
      0,
    ),
  ],
};

// ── 5. Postulación de idea para el reto IA (individual, decisión 3) ─────────

export const RETO_IA: PlantillaFlujoSeed = {
  tipoFormulario: 'reto_ia',
  nombre: 'Postulación de idea de caso de uso para el reto IA',
  descripcion:
    'Este formulario busca recoger ideas de actividades reales del trabajo que podrían convertirse ' +
    'en proyectos guía de inteligencia artificial durante el reto IA. No buscamos ideas perfectas ni ' +
    'soluciones completamente diseñadas. Buscamos identificar actividades concretas del día a día que ' +
    'tengan insumos, pasos, una salida verificable y potencial de mejora con IA. Cada integrante ' +
    'postula su idea; a partir de las ideas postuladas, el equipo elige y desarrolla su proyecto.',
  campos: [
    {
      tipoCampo: 'texto_corto',
      etiqueta: 'Nombre corto de la idea postulada',
      configJson: { seccion: 'Datos generales' },
    },
    {
      tipoCampo: 'texto_largo',
      etiqueta: '¿Qué actividad del trabajo quieren mejorar con IA?',
      esObligatorio: true,
      configJson: { seccion: 'Descripción de la idea' },
    },
    {
      tipoCampo: 'texto_corto',
      etiqueta: '¿En qué proceso o subproceso ocurre esta actividad?',
    },
    {
      tipoCampo: 'texto_largo',
      etiqueta: '¿Por qué creen que esta actividad sería una buena candidata para trabajar con IA?',
      esObligatorio: true,
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta: '¿Esta actividad se realiza actualmente en el equipo?',
      esObligatorio: true,
      configJson: { opciones: SI_NO_PARCIALMENTE },
    },
    {
      tipoCampo: 'texto_largo',
      etiqueta: '¿Cómo se realiza hoy esta actividad? Describan el paso a paso actual.',
      esObligatorio: true,
      configJson: { seccion: 'Situación actual del proceso' },
    },
    {
      tipoCampo: 'texto_corto',
      etiqueta: '¿Quién realiza normalmente esta actividad?',
      esObligatorio: true,
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta: '¿Cada cuánto se realiza?',
      esObligatorio: true,
      configJson: {
        opciones: [
          { valor: 'varias_semana', etiqueta: 'Varias veces por semana' },
          { valor: 'semanal', etiqueta: 'Semanal' },
          { valor: 'mensual', etiqueta: 'Mensual' },
          { valor: 'por_proyecto', etiqueta: 'Por proyecto' },
          { valor: 'por_lote', etiqueta: 'Por lote' },
        ],
      },
    },
    {
      tipoCampo: 'texto_corto',
      etiqueta: '¿Cuánto tiempo toma aproximadamente hacerla hoy?',
      descripcion: 'Especifica la unidad de tiempo.',
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta: '¿Qué dificultades tiene hoy esta actividad?',
      descripcion: 'Puedes marcar varias opciones.',
      esObligatorio: true,
      configJson: {
        multiple: true,
        opciones: [
          { valor: 'mucho_tiempo', etiqueta: 'Toma mucho tiempo.' },
          { valor: 'copiar_pegar', etiqueta: 'Requiere mucho copiar y pegar.' },
          { valor: 'errores_manuales', etiqueta: 'Hay riesgo de errores manuales.' },
          { valor: 'muchos_documentos', etiqueta: 'Depende de revisar muchos documentos.' },
          { valor: 'frecuente', etiqueta: 'Se repite con frecuencia.' },
          { valor: 'doble_revision', etiqueta: 'Requiere doble revisión.' },
          { valor: 'dificil_estandarizar', etiqueta: 'Es difícil estandarizarla.' },
          { valor: 'conocimiento_experto', etiqueta: 'Depende de conocimiento experto de pocas personas.' },
          { valor: 'reprocesos', etiqueta: 'Hay reprocesos.' },
        ],
      },
    },
    {
      tipoCampo: 'texto_largo',
      etiqueta: 'Describan los insumos principales que se usarían en este caso.',
      esObligatorio: true,
      configJson: { seccion: 'Insumos disponibles' },
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta: '¿El equipo tiene acceso directo a esos insumos?',
      esObligatorio: true,
      configJson: { opciones: SI_NO_PARCIALMENTE },
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta: '¿Los insumos dependen de otra área?',
      esObligatorio: true,
      configJson: { opciones: SI_NO_PARCIALMENTE },
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta: '¿Los insumos están organizados y disponibles para hacer pruebas?',
      esObligatorio: true,
      configJson: { opciones: SI_NO_PARCIALMENTE },
    },
    {
      tipoCampo: 'texto_largo',
      etiqueta: '¿Qué criterios usa el equipo para saber si esta actividad está bien hecha?',
      esObligatorio: true,
      configJson: { seccion: 'Conocimiento experto y contexto' },
    },
    {
      tipoCampo: 'texto_largo',
      etiqueta: '¿Qué reglas, alertas o validaciones revisan normalmente?',
      esObligatorio: true,
    },
    {
      tipoCampo: 'texto_largo',
      etiqueta: '¿Qué errores son frecuentes o peligrosos en esta actividad?',
      esObligatorio: true,
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta: '¿Tienen casos anteriores ya resueltos manualmente para probar esta idea?',
      esObligatorio: true,
      configJson: { seccion: 'Salida esperada', opciones: SI_NO },
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta: '¿Cuántos casos anteriores podrían usar para comparar?',
      esObligatorio: true,
      configJson: {
        opciones: [
          { valor: '0', etiqueta: '0' },
          { valor: '1', etiqueta: '1' },
          { valor: '2', etiqueta: '2' },
          { valor: '3_o_mas', etiqueta: '3 o más' },
        ],
      },
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta: '¿Esos casos tienen insumos y resultado final disponible?',
      esObligatorio: true,
      configJson: { opciones: SI_NO_PARCIALMENTE },
    },
    {
      tipoCampo: 'texto_largo',
      etiqueta: '¿Qué pasaría si la IA se equivoca en esta actividad?',
      esObligatorio: true,
      configJson: { seccion: 'Riesgos y cuidados' },
    },
    {
      tipoCampo: 'texto_largo',
      etiqueta: '¿Qué validación humana sería necesaria antes de usar el resultado?',
      esObligatorio: true,
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta: '¿Actualmente usan IA para apoyar esta actividad?',
      esObligatorio: true,
      configJson: {
        seccion: 'Uso actual de IA',
        opciones: [
          ...SI_NO,
          { valor: 'intentado', etiqueta: 'Lo hemos intentado, pero no de forma constante' },
        ],
      },
    },
    {
      tipoCampo: 'texto_corto',
      etiqueta: '¿Qué herramienta de IA han usado?',
      esObligatorio: true,
    },
    {
      tipoCampo: 'texto_largo',
      etiqueta: '¿Qué no ha funcionado bien?',
      esObligatorio: true,
    },
    {
      tipoCampo: 'texto_largo',
      etiqueta: '¿Qué les gustaría mejorar del uso actual de IA?',
      esObligatorio: true,
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta: '¿Tienen algún prompt, instrucción o ejemplo que hayan usado y puedan compartir?',
      esObligatorio: true,
      configJson: {
        opciones: [
          { valor: 'si', etiqueta: 'Sí (enviar al correo destrada@danalyticspro.co)' },
          { valor: 'no', etiqueta: 'No' },
        ],
      },
    },
    {
      tipoCampo: 'texto_largo',
      etiqueta: '¿Hay algo adicional que debamos saber sobre esta idea?',
      esObligatorio: true,
      configJson: { seccion: 'Pregunta final' },
    },
  ],
};

// ── 7. Encuesta de salida sobre el uso de IA generativa ─────────────────────

export const DIAGNOSTICO_FINAL: PlantillaFlujoSeed = {
  tipoFormulario: 'diagnostico_final',
  nombre: 'Encuesta de salida sobre el Uso de IA Generativa',
  descripcion:
    '¡Hola a todos! Agradecemos su excelente trabajo y el compromiso en la implementación de sus ' +
    'proyectos de Inteligencia Artificial. Este breve cuestionario busca entender cómo la IA ' +
    'generativa ha transformado nuestra manera de trabajar.',
  campos: [
    {
      tipoCampo: 'likert',
      etiqueta: '¿Qué tan claro tienes qué es la inteligencia artificial generativa y cómo funciona a nivel general?',
      dimension: 'comprension',
      esObligatorio: true,
      configJson: { seccion: 'Tu punto de partida con la IA generativa', ...LIKERT_IA },
    },
    {
      tipoCampo: 'likert',
      etiqueta: '¿Qué tan seguro(a) te sientes al dar instrucciones (prompts) para obtener resultados útiles en herramientas de IA como Gemini?',
      dimension: 'prompting',
      esObligatorio: true,
      configJson: { ...LIKERT_IA },
    },
    {
      tipoCampo: 'likert',
      etiqueta: '¿Qué tanto sabes cómo aplicar la IA generativa en tus tareas o responsabilidades actuales?',
      dimension: 'aplicacion',
      esObligatorio: true,
      configJson: { ...LIKERT_IA },
    },
    {
      tipoCampo: 'likert',
      etiqueta: '¿Qué tanto consideras que la IA generativa puede ayudarte a ahorrar tiempo y trabajar con más eficiencia?',
      dimension: 'valor_percibido',
      esObligatorio: true,
      configJson: { ...LIKERT_IA },
    },
    {
      tipoCampo: 'likert',
      etiqueta: '¿Qué tanto sientes que la IA generativa ya hace parte de los procesos de tu equipo o área?',
      dimension: 'adopcion_equipo',
      esObligatorio: true,
      configJson: { ...LIKERT_IA },
    },
    {
      tipoCampo: 'likert',
      etiqueta: '¿Qué tanto crees que la IA generativa puede aportar a la estrategia y resultados de tu organización en los próximos años?',
      dimension: 'aporte_estrategico',
      esObligatorio: true,
      configJson: { ...LIKERT_IA },
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta: '¿Tienes una cuenta en Gemini?',
      esObligatorio: true,
      configJson: { seccion: 'Conocimientos y uso actual de Gemini', opciones: SI_NO },
    },
    {
      // Mismos valores y scores que en el ingreso (dimension uso_gemini) para comparar.
      tipoCampo: 'opcion_multiple',
      etiqueta: '¿Con qué frecuencia utilizas Gemini?',
      dimension: 'uso_gemini',
      esObligatorio: true,
      configJson: {
        opciones: [
          { valor: 'frecuente', etiqueta: 'Sí, de forma frecuente (casi diaria)', score: 3 },
          { valor: 'ocasional', etiqueta: 'Sí, ocasionalmente (1-2 veces por semana)', score: 2 },
          { valor: 'explorado', etiqueta: 'Solo he explorado alguna vez', score: 1 },
        ],
      },
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta: '¿Para qué tipo de tareas has usado Gemini?',
      descripcion: 'Puedes marcar varias opciones.',
      esObligatorio: true,
      configJson: {
        multiple: true,
        opciones: [
          { valor: 'redaccion', etiqueta: 'Redacción de correos o documentos' },
          { valor: 'ideas', etiqueta: 'Generación de ideas o lluvia de ideas' },
          { valor: 'analisis', etiqueta: 'Análisis de datos o reportes' },
          { valor: 'consultas', etiqueta: 'Resolución de dudas o búsqueda de información' },
          { valor: 'automatizacion', etiqueta: 'Automatización de tareas administrativas' },
          { valor: 'no_usado', etiqueta: 'No lo he usado aún' },
        ],
      },
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta: 'Si no has usado Gemini, ¿cuál es la razón principal?',
      configJson: {
        opciones: [
          { valor: 'no_conozco', etiqueta: 'No lo conozco bien' },
          { valor: 'no_se_aplicar', etiqueta: 'No sé cómo aplicarlo a mi trabajo' },
          { valor: 'seguridad', etiqueta: 'Tengo preocupaciones sobre seguridad o privacidad' },
          { valor: 'sin_tiempo', etiqueta: 'No he tenido tiempo para explorarlo' },
          { valor: 'otra_ia', etiqueta: 'Utilizo otra IA' },
        ],
      },
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta: 'Actualmente, ¿usas otras herramientas de IA generativa?',
      esObligatorio: true,
      configJson: {
        seccion: 'Uso de otras IA generativas',
        opciones: [
          { valor: 'si', etiqueta: 'Sí (ChatGPT, Copilot, Grok, Midjourney, Claude u otra)' },
          { valor: 'no', etiqueta: 'No' },
        ],
      },
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta: '¿Cuáles herramientas de IA generativa has usado?',
      descripcion: 'Responde solo si aplica. Puedes marcar varias opciones.',
      configJson: {
        multiple: true,
        opciones: [
          { valor: 'notebooklm', etiqueta: 'NotebookLM' },
          { valor: 'chatgpt', etiqueta: 'ChatGPT' },
          { valor: 'gamma', etiqueta: 'Gamma' },
          { valor: 'grok', etiqueta: 'Grok' },
          { valor: 'gemini', etiqueta: 'Gemini' },
          { valor: 'perplexity', etiqueta: 'Perplexity' },
        ],
      },
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta: '¿Conoces qué es ingeniería de prompts?',
      esObligatorio: true,
      configJson: { opciones: SI_NO },
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta:
        '¿De qué manera la IA ha permitido incluir niveles de rigurosidad que antes no se aplicaban manualmente?',
      descripcion: 'Marca todas las que apliquen.',
      esObligatorio: true,
      configJson: {
        seccion: 'Impacto en la calidad y mitigación de riesgos',
        multiple: true,
        opciones: [
          {
            valor: 'contraste',
            etiqueta:
              'Contraste de información a fondo entre múltiples documentos (ej. revisión de anexos de pliegos, cotejo de soportes)',
          },
          { valor: 'inconsistencias', etiqueta: 'Identificación de inconsistencias con alta precisión' },
          {
            valor: 'estandarizacion',
            etiqueta: 'Estandarización de la respuesta a un formato útil (ej. tabla, CSV) que facilita la revisión rápida.',
          },
          { valor: 'sin_cambio', etiqueta: 'No ha habido un cambio significativo en la rigurosidad' },
        ],
      },
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta:
        '¿En qué medida el uso de la IA generativa ha reducido la probabilidad de errores humanos en tareas repetitivas?',
      esObligatorio: true,
      configJson: {
        opciones: [
          { valor: 'sustancial', etiqueta: 'Reducción sustancial (casi nula)' },
          { valor: 'moderada', etiqueta: 'Reducción moderada' },
          { valor: 'leve', etiqueta: 'Reducción leve' },
          { valor: 'no_aplica', etiqueta: 'No aplica' },
        ],
      },
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta:
        'Desde el punto de inicio (uso de prompts básicos), ¿consideras que la calidad y estructura de los prompts que diseñas ha mejorado (definiendo un rol, reglas rígidas y estandarizando la respuesta)?',
      esObligatorio: true,
      configJson: {
        seccion: 'Desarrollo de habilidades y prompt engineering',
        opciones: [
          {
            valor: 'notablemente',
            etiqueta: 'Sí, notablemente (Capaz de crear agentes de Gemini con múltiples etapas/prompts complementarios)',
          },
          {
            valor: 'un_poco',
            etiqueta: 'Sí, un poco (Mejoró la precisión, pero el prompt sigue siendo de una sola etapa).',
          },
          { valor: 'se_mantuvo', etiqueta: 'Se mantuvo.' },
        ],
      },
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta:
        '¿Qué nuevas habilidades has adquirido en la integración de herramientas de IA con otros sistemas o la gestión de insumos de datos?',
      descripcion: 'Marca todas las que apliquen.',
      esObligatorio: true,
      configJson: {
        multiple: true,
        opciones: [
          { valor: 'descomponer', etiqueta: 'Descomponer un proceso grande en agentes/etapas específicas.' },
          {
            valor: 'integracion',
            etiqueta: 'Integración de IA con gestores de proyectos (ej. ClickUp) o scripts (ej. Google Apps Script).',
          },
          { valor: 'volumen', etiqueta: 'Manejo de grandes volúmenes de documentos (masivos) para extracción de datos.' },
          {
            valor: 'estandarizar_insumos',
            etiqueta: 'Habilidad para estandarizar insumos de entrada (ej. plantillas de negociación) para el uso de IA.',
          },
          { valor: 'ninguna', etiqueta: 'Ninguna.' },
        ],
      },
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta:
        'Cuando piensas en que la IA generativa se encargue de tareas repetitivas (teniendo claro que la validación sigue siendo humana), ¿en qué actividades de "alto valor" (no automatizables) estás enfocando el tiempo liberado?',
      descripcion: 'Marca todas las que apliquen.',
      esObligatorio: true,
      configJson: {
        seccion: 'Cambio de mentalidad y enfoque estratégico',
        multiple: true,
        opciones: [
          { valor: 'analisis_critico', etiqueta: 'Análisis e interpretación crítica de los resultados de la IA' },
          { valor: 'estrategicas', etiqueta: 'Actividades estratégicas que apalancan el crecimiento' },
          { valor: 'nuevos_prompts', etiqueta: 'Desarrollo de nuevos prompts o replicación del agente en otros documentos' },
          { valor: 'atencion_mentoring', etiqueta: 'Atención al cliente o tareas de mentoring interno.' },
          {
            valor: 'otras_operativas',
            etiqueta: 'El tiempo liberado se usa en otras tareas operativas no relacionadas con el proyecto.',
          },
          { valor: 'personales', etiqueta: 'El tiempo liberado se usa en aspectos personales' },
        ],
      },
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta:
        'Después de la implementación práctica de tu proyecto, ¿ha cambiado tu percepción o "miedo" a la Inteligencia Artificial?',
      esObligatorio: true,
      configJson: {
        opciones: [
          {
            valor: 'radical',
            etiqueta: 'Sí, hubo un cambio radical (Superé el miedo y veo su alcance y responsabilidad).',
          },
          { valor: 'moderado', etiqueta: 'Sí, hubo un cambio moderado (La veo como una herramienta útil de apoyo).' },
          { valor: 'leve', etiqueta: 'Cambio leve (La sigo viendo con escepticismo).' },
          { valor: 'sin_miedo', etiqueta: 'No hubo cambio, no tenía ese miedo' },
          { valor: 'sin_cambio', etiqueta: 'No hubo cambio' },
        ],
      },
    },
  ],
};

// ── 8. Encuesta de satisfacción ─────────────────────────────────────────────

export const SATISFACCION: PlantillaFlujoSeed = {
  tipoFormulario: 'satisfaccion',
  nombre: 'Encuesta de satisfacción',
  descripcion:
    '¡Gracias por participar! Tu opinión es clave para seguir mejorando este entrenamiento y acompañar ' +
    'mejor a equipos como el tuyo en la adopción de la inteligencia artificial generativa. Este ' +
    'formulario toma máximo 5 minutos y nos ayuda a evaluar tu experiencia e identificar oportunidades ' +
    'de mejora.',
  campos: [
    {
      tipoCampo: 'likert',
      etiqueta: '¿Cómo calificarías tu experiencia general en el entrenamiento?',
      descripcion: '5 es excelente y 1 es que tuviste una experiencia muy negativa.',
      esObligatorio: true,
      configJson: {
        seccion: 'Sobre tu experiencia en el entrenamiento',
        min: 1,
        max: 5,
        etiquetaMin: 'Muy negativa',
        etiquetaMax: 'Excelente',
      },
    },
    {
      tipoCampo: 'likert',
      etiqueta: '¿Qué tan útil te pareció el contenido del entrenamiento para tu trabajo actual?',
      descripcion: '5 es 100% útil y aplicable y 1 es nada útil.',
      esObligatorio: true,
      configJson: { min: 1, max: 5, etiquetaMin: 'Nada útil', etiquetaMax: '100% útil y aplicable' },
    },
    {
      tipoCampo: 'texto_largo',
      etiqueta: '¿Qué parte del entrenamiento te pareció más útil o aplicable a tu trabajo?',
      esObligatorio: true,
    },
    {
      tipoCampo: 'texto_largo',
      etiqueta: '¿Hubo algo que te costó más o que no te aportó tanto?',
      esObligatorio: true,
    },
    {
      tipoCampo: 'texto_largo',
      etiqueta: 'Después del programa, ahora soy capaz de…',
      esObligatorio: true,
      configJson: { seccion: 'Completa estas frases' },
    },
    {
      tipoCampo: 'texto_largo',
      etiqueta: '¿Tienes algún ejemplo o resultado que hayas logrado gracias a lo aprendido?',
      esObligatorio: true,
    },
    {
      tipoCampo: 'likert',
      etiqueta: '¿Cómo calificarías la forma en que fue facilitado el programa?',
      esObligatorio: true,
      configJson: {
        seccion: 'Evaluación de la capacitadora',
        min: 1,
        max: 5,
        etiquetaMin: 'Malo',
        etiquetaMax: 'Excelente',
      },
    },
    {
      tipoCampo: 'texto_largo',
      etiqueta: '¿Qué destacarías de la facilitadora durante el programa?',
      esObligatorio: true,
    },
    {
      tipoCampo: 'texto_largo',
      etiqueta: '¿Qué mejorarías o te hubiera gustado que fuera diferente en la forma en que se guió el programa?',
      esObligatorio: true,
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta:
        '¿Nos darías permiso para usar tu testimonio (de forma anónima o con tu nombre o cargo, tú eliges) para inspirar a otras empresas?',
      descripcion:
        'Te invitamos a compartir un testimonio sobre lo que significó el programa para ti; este espacio es ' +
        'tuyo. Algunos testimonios podrían compartirse para inspirar a otras personas a comenzar este camino ' +
        'y mostrar el verdadero impacto de aplicar la IA en el día a día. Piensa en momentos del ' +
        'entrenamiento que te hicieron decir: «¡Wow, esto me cambia la manera de hacer mi trabajo!».',
      esObligatorio: true,
      configJson: {
        seccion: 'Testimonio (opcional)',
        opciones: [
          { valor: 'si_nombre_rol', etiqueta: 'Sí, con mi nombre y rol' },
          { valor: 'si_solo_rol', etiqueta: 'Sí, solo con mi rol' },
          { valor: 'no', etiqueta: 'No' },
        ],
      },
    },
    {
      tipoCampo: 'texto_largo',
      etiqueta: 'Testimonio',
      descripcion:
        'Este es el espacio para dejar tu experiencia. Te invitamos a ser detallado: nos interesa tu experiencia.',
    },
    {
      tipoCampo: 'opcion_multiple',
      etiqueta: '¿Recomendarías este programa para otras empresas?',
      esObligatorio: true,
      configJson: { seccion: 'Recomendación', opciones: SI_NO },
    },
  ],
};

export const PLANTILLAS_FLUJO: PlantillaFlujoSeed[] = [
  DESCUBRIMIENTO,
  JORNADA,
  QUIZ_BITACORA,
  QUIZ_PLANTILLA_PROYECTO,
  RETO_IA,
  DIAGNOSTICO_FINAL,
  SATISFACCION,
];

// ── Persistencia ───────────────────────────────────────────────────────────

type Db = Pick<PrismaClient, 'plantillaFormulario' | '$transaction'>;

/**
 * Retira (activa=false) las demás globales activas del tipo de `seed`, salvo `vigenteId`.
 * No aplica a los tipos con varias copias por programa (`quiz`). Devuelve cuántas retiró.
 */
export async function retirarOtrasGlobales(db: Db, seed: PlantillaFlujoSeed, vigenteId: string): Promise<number> {
  if (esTipoMultiple(seed.tipoFormulario)) return 0;
  const otras = await db.plantillaFormulario.findMany({
    where: { programaId: null, tipoFormulario: seed.tipoFormulario, activa: true, id: { not: vigenteId } },
    select: { id: true, nombre: true, version: true },
  });
  if (otras.length === 0) return 0;
  await db.plantillaFormulario.updateMany({
    where: { id: { in: otras.map(o => o.id) } },
    data: { activa: false },
  });
  for (const o of otras) {
    console.log(`↪️   Retirada la global "${o.nombre}" (${seed.tipoFormulario}, v${o.version}, id=${o.id}): la sustituye "${seed.nombre}".`);
  }
  return otras.length;
}

/**
 * Crea la plantilla global si no hay ya una ACTIVA con el mismo (tipoFormulario, nombre) y
 * retira las otras globales activas de su tipo (ver `retirarOtrasGlobales`).
 * Devuelve 'existente' si no la crea, o 'creada'.
 */
export async function sembrarPlantilla(db: Db, seed: PlantillaFlujoSeed): Promise<'creada' | 'existente'> {
  const existente = await db.plantillaFormulario.findFirst({
    where: { programaId: null, tipoFormulario: seed.tipoFormulario, nombre: seed.nombre, activa: true },
    include: { _count: { select: { campos: true } } },
  });
  if (existente) {
    console.log(
      `⚠️  Ya existe "${existente.nombre}" (${seed.tipoFormulario}, v${existente.version}, ` +
        `${existente._count.campos} campos, id=${existente.id}). No se tocó.`,
    );
    await retirarOtrasGlobales(db, seed, existente.id);
    return 'existente';
  }

  const plantilla = await db.$transaction(async tx => {
    const creada = await tx.plantillaFormulario.create({
      data: {
        id: randomUUID(),
        programaId: null,
        tipoFormulario: seed.tipoFormulario,
        nombre: seed.nombre,
        descripcion: seed.descripcion,
        desbloquea: seed.desbloquea ?? null,
        activa: true,
      },
    });
    let orden = 1;
    for (const campo of seed.campos) {
      await tx.campoFormulario.create({
        data: {
          id: randomUUID(),
          plantillaId: creada.id,
          tipoCampo: campo.tipoCampo,
          etiqueta: campo.etiqueta,
          descripcion: campo.descripcion ?? null,
          dimension: campo.dimension ?? null,
          esObligatorio: campo.esObligatorio ?? false,
          orden: orden++,
          configJson: (campo.configJson ?? {}) as Prisma.InputJsonValue,
        },
      });
    }
    return creada;
  });

  console.log(
    `✅  "${seed.nombre}" creada (${seed.tipoFormulario}, ${seed.campos.length} campos, id=${plantilla.id})`,
  );
  await retirarOtrasGlobales(db, seed, plantilla.id);
  return 'creada';
}

async function main() {
  const prisma = new PrismaClient();
  try {
    console.log('🌱  Seed: plantillas globales del flujo de formularios (HU-25)');
    for (const seed of PLANTILLAS_FLUJO) await sembrarPlantilla(prisma, seed);
    // HU-25 §D: el deploy lo repite siempre (migrate:quizzes-reto); aquí para la corrida manual.
    await vincularQuizzesReto(prisma, msg => console.log(`🔗  ${msg}`));
    console.log('    Revísalas en /admin/formularios. Se copian a cada programa con asegurarPlantillasObligatorias.');
  } finally {
    await prisma.$disconnect();
  }
}

// Bajo vitest solo se importan las definiciones; el seed real corre únicamente vía
// `npm run seed:formularios-flujo`.
if (!process.env.VITEST) {
  main().catch(err => {
    console.error('❌  Seed del flujo de formularios falló:', err);
    process.exit(1);
  });
}
