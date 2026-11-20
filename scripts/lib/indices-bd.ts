import type { PrismaClient } from '@prisma/client';

/**
 * Índices parciales/funcionales y CHECKs de Postgres que `schema.prisma` no puede expresar
 * (`db push` no los crea ni los borra). Todo es idempotente (IF NOT EXISTS / DROP IF EXISTS).
 *
 * Lo usan `seed-admin.ts` (manual) y `asegurar-indices-bd.ts`, que corre en CADA deploy de Vercel
 * (scripts/vercel-db-sync.sh) para que índices nuevos —p. ej. el de la respuesta por sesión de
 * HU-25— lleguen a todos los entornos sin correr seed-admin (que reescribe el admin).
 */
export async function asegurarIndicesBd(prisma: PrismaClient, log: (msg: string) => void = console.log): Promise<void> {
  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "usuario_email_sin_empresa"
      ON "Usuario"("email")
      WHERE "empresaId" IS NULL AND "email" IS NOT NULL;
  `);
  log('  Índice usuario_email_sin_empresa asegurado');

  // Fase 2 — una respuesta por (plantilla, usuario) y por (plantilla, grupo).
  // HU-25 §C: la respuesta individual es única por (plantilla, usuario, sesión). Los formularios
  // recurrentes (jornada) se responden una vez POR SESIÓN; el resto lleva sesionId = null y
  // COALESCE lo trata como '' → sigue habiendo una sola respuesta por (plantilla, usuario).
  // Sustituye al antiguo "resp_form_usuario" (idempotente: DROP IF EXISTS + CREATE IF NOT EXISTS).
  await prisma.$executeRawUnsafe(`DROP INDEX IF EXISTS "resp_form_usuario";`);
  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "resp_form_usuario_sesion"
      ON "RespuestaFormulario"("plantillaId", "usuarioRespondienteId", COALESCE("sesionId", ''))
      WHERE "usuarioRespondienteId" IS NOT NULL;
  `);
  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "resp_form_grupo"
      ON "RespuestaFormulario"("plantillaId", "grupoRespondienteId")
      WHERE "grupoRespondienteId" IS NOT NULL;
  `);
  log('  Índices resp_form_usuario_sesion / resp_form_grupo asegurados');

  // Fase 2 — XOR: la respuesta es de un usuario O de un grupo, nunca ambos/ninguno.
  await prisma.$executeRawUnsafe(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'respuesta_formulario_respondiente_xor'
          AND conrelid = '"RespuestaFormulario"'::regclass
      ) THEN
        ALTER TABLE "RespuestaFormulario"
          ADD CONSTRAINT respuesta_formulario_respondiente_xor
          CHECK (
            ("usuarioRespondienteId" IS NOT NULL AND "grupoRespondienteId" IS NULL)
            OR ("usuarioRespondienteId" IS NULL AND "grupoRespondienteId" IS NOT NULL)
          );
      END IF;
    END $$;
  `);
  log('  CHECK respuesta_formulario_respondiente_xor asegurado');

  // Fase 3 — RF-32: la presentación final debe traer al menos un link o un archivo.
  await prisma.$executeRawUnsafe(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'presentacion_final_url_o_archivo'
          AND conrelid = '"PresentacionFinal"'::regclass
      ) THEN
        ALTER TABLE "PresentacionFinal"
          ADD CONSTRAINT presentacion_final_url_o_archivo
          CHECK (
            "urlPresentacion" IS NOT NULL OR "archivoKey" IS NOT NULL
          );
      END IF;
    END $$;
  `);
  log('  CHECK presentacion_final_url_o_archivo asegurado');

  // HU-14 — `db push` no crea índices funcionales. Impide "Diseño" y "diseño" ACTIVAS a la vez
  // en la misma empresa; se limita a las activas para que una inactiva no bloquee recrear el área.
  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "area_empresa_nombre_ci"
      ON "AreaEmpresa"("empresaId", lower("nombre"))
      WHERE "activo" = true;
  `);
  log('  Índice area_empresa_nombre_ci asegurado');
}
