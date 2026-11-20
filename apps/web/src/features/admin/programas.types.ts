import type { RecursoForm, RecursoPrograma } from './recursosPrograma';

export type EstadoPrograma = 'borrador' | 'activo' | 'finalizado' | 'cancelado';

export interface EmpresaLite { id: string; nombre: string; }
export interface FacilitadorLite { id: string; nombre: string; email: string | null; }

// HU-18: facilitador tal como lo devuelve `GET admin/programas`.
export interface FacilitadorPrograma extends FacilitadorLite {
  tituloAcademico: string | null;
  telefono: string | null;
  fotoUrl: string | null;
}

export interface Programa {
  id: string;
  nombre: string;
  descripcion: string | null;
  empresaId: string;
  estado: EstadoPrograma;
  timezone: string;
  diasGracia: number;
  totalSesionesEsperadas: number | null; // RF-01
  presentacionDesdeSesion: number | null; // RF-32
  fechaInicio: string | null;
  fechaFin: string | null;
  activo: boolean;
  bitacoraHabilitadaEn: string | null; // O-01
  modelosIa: string[]; // catálogo MODELOS_IA; sustituyen "Gemini" en la encuesta de inicio
  createdAt: string;
  updatedAt: string;
  empresa: { id: string; nombre: string } | null;
  // C-01: N:M — un programa puede tener varios facilitadores.
  // HU-18: el admin recibe título, teléfono y la foto firmada (`fotoUrl`); `fotoKey` no sale.
  facilitadores: FacilitadorPrograma[];
  // HU-19: herramientas externas y personal de apoyo (solo admin/facilitador).
  recursos?: RecursoPrograma[];
  // HU-19 (G20): cliente_admin activo de la empresa; solo viene en el detalle del admin.
  coordinadorCliente?: { id: string; nombre: string; email: string | null } | null;
  _count: { sesiones: number; participantes: number };
}

export interface TraduccionCampos {
  nombre: string;
  descripcion: string;
}

export interface PlantillaGlobalLite {
  id: string;
  tipoFormulario: string;
  nombre: string;
  version: number;
  activa: boolean;
}

// Tipos de formulario que se congelan en el snapshot del programa (RF-46), en orden.
// HU-25 §A: el catálogo (con descubrimiento, quiz, reto_ia y satisfaccion) vive en tiposFormulario.ts.
export { TIPOS_SNAPSHOT } from './tiposFormulario';

export interface FormState {
  nombre: string;
  descripcion: string;
  empresaId: string;
  facilitadorIds: string[];
  estado: EstadoPrograma;
  timezone: string;
  diasGracia: number;
  totalSesionesEsperadas: string; // RF-01 ('' = sin definir)
  presentacionDesdeSesion: string; // RF-32 ('' = sin gate de sesión)
  fechaInicio: string;
  fechaFin: string;
  modelosIa: string[]; // obligatorio, mínimo 1
  recursos: RecursoForm[]; // HU-19
  traduccionesPt: TraduccionCampos;
  // RF-46: plantilla global elegida por tipo (''=ninguna). Solo aplica al crear.
  plantillaSeleccion: Record<string, string>;
}

export const TIPOS_SESION = ['entendimiento', 'entrenamiento', 'mentoria'] as const;
export type TipoSesion = (typeof TIPOS_SESION)[number];

export interface Sesion {
  id: string;
  programaId: string;
  numeroSesion: number;
  tipo: TipoSesion; // HU-25
  titulo: string;
  descripcion: string | null;
  fechaProgramada: string;
  materialArchivoKey: string | null;
  urlPresentacion: string | null;
  presentacionArchivoKey: string | null;
  urlGrabacion: string | null;
  urlRecursos: string | null; // HU-10
  materialDesbloqueoEn: string | null;
  estado: 'pendiente' | 'completada';
}

export interface GrupoMiembro {
  id: string;
  usuarioId: string;
  usuario: { id: string; nombre: string; email: string | null };
}

export interface Grupo {
  id: string;
  programaId: string;
  nombre: string;
  orden: number;
  finalizadoEn: string | null;
  finalizadoPor: { id: string; nombre: string } | null;
  // HU-03: null = el grupo aún no entregó el reto.
  presentacionFinal?: { entregadoEn: string | null } | null;
  miembros: GrupoMiembro[];
}
