/**
 * Asegura los índices parciales/funcionales y CHECKs que `schema.prisma` no expresa
 * (scripts/lib/indices-bd.ts). Corre en CADA deploy de Vercel (scripts/vercel-db-sync.sh),
 * después de `db push` (algún índice usa columnas nuevas, p. ej. RespuestaFormulario.sesionId).
 *
 * Idempotente y seguro en la BD compartida. Si la BD no responde (hipo del pooler), avisa y
 * sale con 0 para no tumbar un deploy solo-frontend; el siguiente deploy reintenta.
 *
 * Manual: npm run migrate:indices-bd
 */
import { Prisma, PrismaClient } from '@prisma/client';

import { asegurarIndicesBd } from './lib/indices-bd';

const CODIGOS_CONEXION = new Set(['P1000', 'P1001', 'P1002', 'P1017']);
const prisma = new PrismaClient();

function esErrorDeConexion(e: unknown): boolean {
  if (e instanceof Prisma.PrismaClientInitializationError) return true;
  return e instanceof Prisma.PrismaClientKnownRequestError && CODIGOS_CONEXION.has(e.code);
}

asegurarIndicesBd(prisma, msg => console.log(`[indices-bd]${msg}`))
  .catch(e => {
    if (esErrorDeConexion(e)) {
      console.warn('[indices-bd] ⚠ no pude conectar a la BD; se omite (el próximo deploy reintenta).');
      return;
    }
    console.error('[indices-bd] ✗ falló:', e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
