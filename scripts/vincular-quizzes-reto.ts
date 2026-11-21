/**
 * Migración de datos (HU-25 §D): vincula los quizzes del reto al recurso que desbloquean
 * (`PlantillaFormulario.desbloquea`), en globales y copias por programa que aún no lo tengan.
 * Lógica en scripts/lib/quizzes-reto.ts.
 *
 * Corre en CADA deploy de Vercel (scripts/vercel-db-sync.sh), en cualquier rama, después de
 * db push y de copiar los formularios obligatorios a los programas. Así no depende de que ese
 * deploy haya corrido los seeds. Seguro en la BD compartida: solo rellena `desbloquea` donde está
 * en null (nunca pisa lo que eligió el admin) y es idempotente.
 *
 * Si la BD no responde (hipo del pooler), avisa y sale con 0 para no tumbar un deploy
 * solo-frontend; el siguiente deploy reintenta. Otros errores (p. ej. falta la columna porque
 * db push no se aplicó): sale con 1, porque la app no funcionaría.
 *
 * Manual: npm run migrate:quizzes-reto
 */
import { Prisma, PrismaClient } from '@prisma/client';

import { vincularQuizzesReto } from './lib/quizzes-reto';

const CODIGOS_CONEXION = new Set(['P1000', 'P1001', 'P1002', 'P1017']);

const prisma = new PrismaClient();

function esErrorDeConexion(e: unknown): boolean {
  if (e instanceof Prisma.PrismaClientInitializationError) return true;
  return e instanceof Prisma.PrismaClientKnownRequestError && CODIGOS_CONEXION.has(e.code);
}

async function main() {
  console.log('[quizzes-reto] vínculo quiz → recurso que desbloquea');
  const total = await vincularQuizzesReto(prisma, msg => console.log(`[quizzes-reto]   ${msg}`));
  console.log(`[quizzes-reto] plantillas vinculadas: ${total}`);
}

main()
  .catch(e => {
    if (esErrorDeConexion(e)) {
      console.warn('[quizzes-reto] ⚠ no pude conectar a la BD; se omite (el próximo deploy reintenta).');
      console.warn(`[quizzes-reto]   ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`);
      return;
    }
    console.error('[quizzes-reto] ✗ la migración falló:', e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
