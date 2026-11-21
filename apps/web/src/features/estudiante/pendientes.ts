// Pendientes del estudiante: tipos y destino de cada uno. Compartido por el inicio
// (EstudianteHome) y la vista por sesión (PendientesPage) para que los destinos no se
// desincronicen cuando se añada un tipo de pendiente (HU-13).

// HU-25 §A: los tipos de formulario individuales nuevos (descubrimiento, quiz, reto_ia,
// satisfaccion) llegan como `formulario`, igual que la jornada y la encuesta de salida.
export type PendienteTipo = 'encuesta_inicio' | 'matricula' | 'entregable' | 'formulario';

export interface PendienteSesion {
  numeroSesion: number;
  titulo: string;
  fechaProgramada: string;
}

export interface Pendiente {
  tipo: PendienteTipo;
  plantillaId: string | null;
  programaId: string | null;
  programaNombre: string | null;
  nombre: string | null;
  // N:M: sesiones del programa a las que está ligado el formulario (vacío = ninguna).
  sesiones: PendienteSesion[];
  // HU-25 §C: la jornada llega como un pendiente POR SESIÓN; es la sesión cuya respuesta falta
  // (el formulario se abre con `?sesionId=`). null/ausente en el resto.
  sesionId?: string | null;
  // HU-25 §D: lo dice el servidor (completarlo desbloquea algo). Ausente → no bloqueante.
  bloqueante?: boolean;
}

// HU-25 §D: formulario que falta para desbloquear un recurso (`sesionId` solo en la jornada).
export interface FormularioFaltante {
  plantillaId: string;
  tipoFormulario?: string;
  sesionId: string | null;
}

// HU-25 §D: recurso del programa bloqueado para el estudiante. El servidor es la autoridad.
export interface Bloqueo {
  recurso: 'formularios' | 'jornada' | 'bitacora' | 'plantilla_proyecto' | 'sesion';
  sesionId?: string;
  faltan: FormularioFaltante[];
}

// HU-25 §D: quizzes que le faltan al estudiante para abrir cada recurso del reto. Cada quiz
// desbloquea UN recurso (bitácora o plantilla del proyecto); la presentación final no depende de ellos.
export interface QuizzesPendientesReto {
  bitacora: FormularioFaltante[];
  plantilla_proyecto: FormularioFaltante[];
}

export function quizzesPendientesReto(bloqueos: Bloqueo[] | undefined): QuizzesPendientesReto {
  return {
    bitacora: bloqueoDe(bloqueos, 'bitacora')?.faltan ?? [],
    plantilla_proyecto: bloqueoDe(bloqueos, 'plantilla_proyecto')?.faltan ?? [],
  };
}

export interface PendientesAgrupados {
  total: number;
  porSesion: (PendienteSesion & { realizada: boolean; items: Pendiente[] })[];
  generales: Pendiente[];
  bloqueos?: Bloqueo[];
}

// Destino de cada pendiente según su tipo. Cada uno enlaza a su acción real
// (el formulario concreto, la confirmación del programa, el reto del grupo),
// no a un listado genérico.
export function pendienteTo(p: Pendiente): string {
  switch (p.tipo) {
    // La encuesta de inicio también es del programa: al terminar vuelve a su vista.
    case 'encuesta_inicio':
    case 'formulario': {
      const from = `/estudiante/programas/${p.programaId}/sesiones`;
      const sesion = p.sesionId ? `sesionId=${encodeURIComponent(p.sesionId)}&` : '';
      return `/estudiante/formularios/${p.plantillaId}?${sesion}from=${encodeURIComponent(from)}`;
    }
    case 'entregable':
      return `/estudiante/programas/${p.programaId}/sesiones`;
    case 'matricula':
      return '/estudiante/programas';
  }
}

// HU-04 / HU-25 §D: lo que el estudiante debe completar para avanzar. Lo decide el servidor, que
// además lo hace cumplir (FORMULARIO_REQUERIDO_PENDIENTE); aquí solo se lee.
export function esBloqueante(p: Pendiente): boolean {
  return p.bloqueante === true;
}

// HU-25 §D: gate de la vista del programa: sin la encuesta de ingreso, el resto queda bloqueado.
export function gateFormulariosActivo(bloqueos: Bloqueo[] | undefined): boolean {
  return !!bloqueos?.some((b) => b.recurso === 'formularios' && b.faltan.length > 0);
}

// HU-25 §D: el programa tiene algún recurso bloqueado por formularios (inicio del estudiante).
export function tieneBloqueos(bloqueos: Bloqueo[] | undefined): boolean {
  return !!bloqueos?.some((b) => b.faltan.length > 0);
}

// Bloqueo de un recurso (de una sesión concreta si `sesionId`), o null si no está bloqueado.
export function bloqueoDe(
  bloqueos: Bloqueo[] | undefined,
  recurso: Bloqueo['recurso'],
  sesionId?: string,
): Bloqueo | null {
  return bloqueos?.find((b) => b.recurso === recurso && (sesionId === undefined || b.sesionId === sesionId)) ?? null;
}

// Enlace al formulario que falta (con `?sesionId=` si es la jornada de una sesión).
export function faltanteTo(f: Pick<FormularioFaltante, 'plantillaId' | 'sesionId'>, from: string): string {
  const sesion = f.sesionId ? `sesionId=${encodeURIComponent(f.sesionId)}&` : '';
  return `/estudiante/formularios/${f.plantillaId}?${sesion}from=${encodeURIComponent(from)}`;
}

// Si el faltante es una jornada (sesionId != null) y la jornada está bloqueada, devuelve lo que la
// desbloquea (p. ej. el descubrimiento): enlazar a la jornada llevaría a otro candado. Si no, el mismo.
export function faltanteEfectivo(f: FormularioFaltante, bloqueos: Bloqueo[] | undefined): FormularioFaltante {
  if (!f.sesionId) return f;
  return bloqueoDe(bloqueos, 'jornada')?.faltan[0] ?? f;
}

const ORDEN_TIPO: Record<PendienteTipo, number> = {
  encuesta_inicio: 0,
  matricula: 1,
  entregable: 2,
  formulario: 3,
};

// Sesión más temprana del pendiente; sin sesión → al final de su grupo.
const primeraSesion = (p: Pendiente): number =>
  p.sesiones.length === 0 ? Infinity : Math.min(...p.sesiones.map((s) => s.numeroSesion));

// HU-04: lo bloqueante primero (HU-25 §D); luego encuesta_inicio → matricula → entregable →
// formulario; dentro de cada tipo, por la sesión más temprana (hoy solo los formularios tienen
// sesiones). Copia estable: no muta la entrada.
export function ordenarPendientes(items: Pendiente[]): Pendiente[] {
  return items
    .map((p, i) => ({ p, i }))
    .sort(
      (a, b) =>
        Number(esBloqueante(b.p)) - Number(esBloqueante(a.p)) ||
        ORDEN_TIPO[a.p.tipo] - ORDEN_TIPO[b.p.tipo] ||
        (primeraSesion(a.p) === primeraSesion(b.p) ? 0 : primeraSesion(a.p) < primeraSesion(b.p) ? -1 : 1) ||
        a.i - b.i,
    )
    .map(({ p }) => p);
}

// Destino de "Ver todos": con un solo programa, su vista de pendientes; con varios (o ninguno),
// el listado de programas.
export function destinoVerTodos(programas: { id: string }[]): string {
  return programas.length === 1
    ? `/estudiante/programas/${programas[0].id}/pendientes`
    : '/estudiante/programas';
}

// Argumentos de i18n para decir de qué sesión(es) es un pendiente (null si no tiene).
export function etiquetaSesiones(p: Pendiente): { count: number; lista: string } | null {
  if (p.sesiones.length === 0) return null;
  const numeros = p.sesiones.map((s) => s.numeroSesion).sort((a, b) => a - b);
  return { count: numeros.length, lista: numeros.join(', ') };
}
