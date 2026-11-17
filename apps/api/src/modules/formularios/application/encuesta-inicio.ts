import { EstadoPrograma } from '@prisma/client';

// La encuesta de inicio (snapshot `diagnostico_inicial` de cada programa) se exige en todo
// programa que el estudiante ve: su scope no filtra por estado, así que un programa en
// borrador ya le muestra sus sesiones. Los demás formularios siguen siendo solo de
// programas activos. Finalizado/cancelado ya no la piden.
export const ESTADOS_CON_ENCUESTA_INICIO: EstadoPrograma[] = ['borrador', 'activo'];
