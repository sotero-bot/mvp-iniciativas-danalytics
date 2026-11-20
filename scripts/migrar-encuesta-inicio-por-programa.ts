/**
 * Migración: encuesta de inicio GLOBAL → encuesta de inicio POR PROGRAMA.
 * Lógica en apps/api/src/modules/formularios/application/migrar-encuesta-inicio.ts.
 *
 * Corre en CADA deploy de Vercel (scripts/vercel-db-sync.sh), en cualquier rama.
 * Es seguro en la BD compartida de Preview: SOLO INSERTA (nunca borra ni modifica
 * respuestas globales) y es idempotente (una segunda corrida no inserta nada).
 *
 * Si la BD no responde (hipo del pooler), avisa y sale con 0 para no tumbar un deploy
 * solo-frontend; el siguiente deploy reintenta. Otros errores: sale con 1.
 *
 * Manual: npm run migrate:encuesta-inicio [-- --dry-run]
 */
import { Prisma, PrismaClient } from '@prisma/client';

import { migrarEncuestaInicioPorPrograma } from '../apps/api/src/modules/formularios/application/migrar-encuesta-inicio';

const DRY_RUN = process.argv.includes('--dry-run');
const CODIGOS_CONEXION = new Set(['P1000', 'P1001', 'P1002', 'P1017']);

const prisma = new PrismaClient();

function esErrorDeConexion(e: unknown): boolean {
  if (e instanceof Prisma.PrismaClientInitializationError) return true;
  return e instanceof Prisma.PrismaClientKnownRequestError && CODIGOS_CONEXION.has(e.code);
}

async function main() {
  console.log(`[encuesta-inicio] migración global → por programa${DRY_RUN ? ' (dry-run, no escribe)' : ''}`);
  const r = await migrarEncuestaInicioPorPrograma(prisma, {
    dryRun: DRY_RUN,
    log: msg => console.log(`[encuesta-inicio]   ${msg}`),
  });
  console.log(
    `[encuesta-inicio] encuestas de programa creadas: ${r.snapshotsCreados} · ` +
      `respuestas globales: ${r.respuestasGlobales} · copiadas: ${r.copiadas} · ` +
      `ya existían: ${r.yaExistian} · sin programa al responder: ${r.sinProgramaDestino} · ` +
      `programas sin encuesta: ${r.programasSinEncuesta} · campos sin pareja: ${r.camposSinPareja} · ` +
      `otras obligatorias creadas (HU-25): ${r.obligatoriasCreadas}`,
  );
}

main()
  .catch(e => {
    if (esErrorDeConexion(e)) {
      console.warn('[encuesta-inicio] ⚠ no pude conectar a la BD; se omite (el próximo deploy reintenta).');
      console.warn(`[encuesta-inicio]   ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`);
      return;
    }
    console.error('[encuesta-inicio] ✗ la migración falló:', e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
