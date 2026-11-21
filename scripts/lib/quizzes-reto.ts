import type { PrismaClient } from '@prisma/client';

/**
 * HU-25 §D: qué recurso del grupo desbloquea cada quiz del reto sembrado por
 * `seed-formularios-flujo.ts`. Fuente única: el seed toma de aquí el nombre y el vínculo, y el
 * paso de deploy `migrate:quizzes-reto` los aplica a las plantillas que ya existían.
 */
export const QUIZZES_RETO = {
  bitacora: {
    nombre: 'Quiz comprensión diligenciamiento de la Bitácora',
    desbloquea: 'bitacora',
  },
  plantillaProyecto: {
    nombre: 'Quiz de comprensión de la plantilla para diligenciar caso de uso de AI',
    desbloquea: 'plantilla_proyecto',
  },
} as const;

type Db = Pick<PrismaClient, 'plantillaFormulario'>;

/**
 * Vincula cada quiz del reto a su recurso en las plantillas SIN vínculo (`desbloquea` null): las
 * globales (cualquier versión) y las copias por programa hechas de ellas. Nunca pisa un vínculo
 * ya elegido por el admin. Idempotente: una segunda corrida no cambia nada. Devuelve cuántas
 * filas vinculó en total.
 */
export async function vincularQuizzesReto(db: Db, log: (msg: string) => void = () => {}): Promise<number> {
  let total = 0;
  for (const { nombre, desbloquea } of Object.values(QUIZZES_RETO)) {
    const { count } = await db.plantillaFormulario.updateMany({
      where: {
        tipoFormulario: 'quiz',
        desbloquea: null,
        OR: [
          { nombre },
          { snapshotDe: { is: { nombre, programaId: null, tipoFormulario: 'quiz' } } },
        ],
      },
      data: { desbloquea },
    });
    if (count > 0) log(`"${nombre}" → desbloquea ${desbloquea} (${count} plantillas vinculadas)`);
    total += count;
  }
  return total;
}
