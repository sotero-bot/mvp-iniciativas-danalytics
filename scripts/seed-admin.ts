/**
 * Semilla de roles y del usuario administrador de Danalytics.
 *
 * Este script:
 *   1. Aplica índices parciales de Postgres que no son expresables en el
 *      schema.prisma (usuario_email_sin_empresa). Idempotente vía IF NOT EXISTS.
 *   2. Upsertea los 6 roles del sistema en la tabla Role.
 *   3. Backfillea Usuario.roleId de los usuarios existentes que aún no
 *      tienen role asignado (les asigna 'participante_legacy').
 *   4. Backfillea el catálogo AreaEmpresa desde Usuario.area (HU-14, idempotente).
 *   5. Upsertea el admin en Usuario con role=danalytics_admin.
 *   6. Upsertea las listas de destinatarios de notificaciones (RF-40).
 *
 * NO corre en el deploy (reescribe el admin). Los índices sí: `scripts/asegurar-indices-bd.ts`.
 *
 * Uso:
 *   npx tsx scripts/seed-admin.ts
 */

import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { agruparAreas, claveArea } from '../apps/api/src/modules/organization/application/areas';
import { asegurarIndicesBd } from './lib/indices-bd';

const prisma = new PrismaClient();

// Credenciales del admin desde el entorno (.env local / Env Vars de Vercel).
// ADMIN_PASSWORD es obligatoria: nunca hardcodeamos la contraseña en el repo.
const ADMIN_USERNAME = process.env.ADMIN_USERNAME ?? 'admin';
const ADMIN_NOMBRE = process.env.ADMIN_NOMBRE ?? 'Admin Principal';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
if (!ADMIN_PASSWORD) {
  throw new Error(
    'ADMIN_PASSWORD no está definida. Añádela al .env (local) o a las Environment Variables de Vercel.',
  );
}

interface RoleSeed {
  slug: string;
  nombre: string;
  descripcion: string;
}

const ROLES: RoleSeed[] = [
  { slug: 'danalytics_admin',    nombre: 'Admin Danalytics',   descripcion: 'Equipo Danalytics con acceso total al sistema.' },
  { slug: 'facilitador',         nombre: 'Facilitador',        descripcion: 'Contratista externo asignado a uno o más programas.' },
  { slug: 'estudiante',          nombre: 'Estudiante',         descripcion: 'Participante de un programa de IA en Acción.' },
  { slug: 'cliente_admin',       nombre: 'Admin de cliente',   descripcion: 'Gerente designado por la organización cliente.' },
  { slug: 'usuario_cliente',     nombre: 'Usuario cliente',    descripcion: 'Usuario adicional invitado por el cliente_admin.' },
  { slug: 'participante_legacy', nombre: 'Participante legacy', descripcion: 'Usuario preexistente de Decisión IA sin capacidad de login.' },
];


// Fase 4 — RF-44 / CLIENTE_ADMIN_UNICO (Plan 2 §4.4): a lo sumo un Usuario ACTIVO
// con rol cliente_admin por empresa. El predicado necesita el rol, y la única tabla
// con empresaId + rol + activo en una sola fila es Usuario; por eso el índice va ahí.
// roleId se interpola en tiempo de seed (el id es estable por el upsert por slug).
// Se ejecuta DESPUÉS de upsertRoles() para garantizar que el rol exista.
async function ensureIndiceClienteAdminUnico() {
  const clienteAdminRole = await prisma.role.findUniqueOrThrow({
    where: { slug: 'cliente_admin' },
  });
  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "usuario_cliente_admin_unico_por_empresa"
      ON "Usuario"("empresaId")
      WHERE "roleId" = '${clienteAdminRole.id}' AND "activo" = true AND "empresaId" IS NOT NULL;
  `);
  console.log('  Índice usuario_cliente_admin_unico_por_empresa asegurado');
}

async function upsertRoles() {
  for (const r of ROLES) {
    await prisma.role.upsert({
      where: { slug: r.slug },
      update: { nombre: r.nombre, descripcion: r.descripcion, activo: true },
      create: { slug: r.slug, nombre: r.nombre, descripcion: r.descripcion, activo: true },
    });
  }
  console.log(`  ${ROLES.length} roles upserteados`);
}

async function backfillLegacyUsers() {
  const legacyRole = await prisma.role.findUniqueOrThrow({
    where: { slug: 'participante_legacy' },
  });
  const result = await prisma.usuario.updateMany({
    where: { roleId: null },
    data: { roleId: legacyRole.id, puedeIniciarSesion: false },
  });
  if (result.count > 0) {
    console.log(`  ${result.count} usuarios existentes marcados como participante_legacy`);
  }
}

// C-01: migra el FK único Programa.facilitadorId (deprecado) a la tabla N:M ProgramaFacilitador.
// Idempotente (skipDuplicates). Corre mientras la columna facilitadorId siga existiendo; se puede
// retirar la columna en una release futura una vez confirmado el backfill.
async function backfillFacilitadores() {
  const programas = await prisma.programa.findMany({
    where: { facilitadorId: { not: null } },
    select: { id: true, facilitadorId: true },
  });
  if (programas.length === 0) return;
  const result = await prisma.programaFacilitador.createMany({
    data: programas.map((p) => ({ programaId: p.id, usuarioId: p.facilitadorId as string })),
    skipDuplicates: true,
  });
  if (result.count > 0) {
    console.log(`  ${result.count} asignaciones facilitador→programa migradas a ProgramaFacilitador`);
  }
}

// HU-14: migra el texto libre Usuario.area (deprecado) al catálogo AreaEmpresa + Usuario.areaId.
// Idempotente: solo mira usuarios SIN areaId y reutiliza las áreas ya existentes de la empresa
// (comparando sin mayúsculas ni acentos), así que una segunda corrida no crea ni vincula nada.
// Se conserva Usuario.area hasta confirmar el backfill (expand-contract).
async function backfillAreasEmpresa() {
  const filas = await prisma.$queryRaw<{ empresaId: string; area: string }[]>`
    SELECT "empresaId", btrim("area") AS area
    FROM "Usuario"
    WHERE "empresaId" IS NOT NULL
      AND "areaId" IS NULL
      AND btrim(coalesce("area", '')) <> ''
    GROUP BY "empresaId", btrim("area")
    ORDER BY min("createdAt"), btrim("area")
  `; // orden estable: la "primera grafía vista" es la del usuario más antiguo

  let creadas = 0;
  let vinculados = 0;
  const grupos = agruparAreas(filas);
  const catalogo = new Map<string, Map<string, string>>(); // empresaId → clave → areaId
  for (const g of grupos) {
    let porClave = catalogo.get(g.empresaId);
    if (!porClave) {
      const existentes = await prisma.areaEmpresa.findMany({
        where: { empresaId: g.empresaId },
        select: { id: true, nombre: true },
      });
      porClave = new Map(existentes.map((a) => [claveArea(a.nombre), a.id]));
      catalogo.set(g.empresaId, porClave);
    }
    let areaId = porClave.get(claveArea(g.nombre));
    if (!areaId) {
      const creada = await prisma.areaEmpresa.create({
        data: { empresaId: g.empresaId, nombre: g.nombre },
      });
      areaId = creada.id;
      porClave.set(claveArea(g.nombre), areaId);
      creadas++;
    }
    vinculados += await prisma.$executeRaw`
      UPDATE "Usuario"
      SET "areaId" = ${areaId}
      WHERE "empresaId" = ${g.empresaId}
        AND "areaId" IS NULL
        AND btrim("area") = ANY(${g.variantes})
    `;
  }

  const [{ n: noMigrables }] = await prisma.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n
    FROM "Usuario"
    WHERE "empresaId" IS NULL AND btrim(coalesce("area", '')) <> ''
  `;
  console.log(`  Áreas de empresa: ${creadas} creadas, ${vinculados} usuarios vinculados`);
  if (noMigrables > 0) {
    console.warn(
      `  WARNING: ${noMigrables} usuarios tienen área pero empresaId NULL: no son migrables y conservan el texto suelto`,
    );
  }
}

function parseEmails(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

async function upsertConfiguracionNotificaciones() {
  // Configurable en runtime por el admin; el seed solo garantiza que las claves existan.
  // Se pueblan desde env en el primer deploy; upsert no pisa cambios manuales de emails.
  const normales = parseEmails(process.env.NOTIF_ADMIN_EMAILS);
  const urgentes = parseEmails(process.env.NOTIF_ADMIN_EMAILS_URGENTE) ;

  const configs = [
    {
      clave: 'admins_observacion_normal',
      descripcion: 'Destinatarios de observaciones normales del facilitador (RF-40).',
      emailsDefault: normales,
    },
    {
      clave: 'admins_observacion_urgente',
      descripcion: 'Destinatarios de observaciones URGENTES del facilitador (RF-40).',
      emailsDefault: urgentes.length ? urgentes : normales,
    },
  ];

  for (const c of configs) {
    await prisma.configuracionNotificacion.upsert({
      where: { clave: c.clave },
      // No sobreescribimos "emails" en update: el admin puede haberlos editado por UI.
      update: { descripcion: c.descripcion },
      create: { clave: c.clave, descripcion: c.descripcion, emails: c.emailsDefault },
    });
  }
  console.log(`  ${configs.length} claves de ConfiguracionNotificacion aseguradas`);
}

async function upsertAdmin() {
  const adminRole = await prisma.role.findUniqueOrThrow({
    where: { slug: 'danalytics_admin' },
  });
  const hashedPassword = await bcrypt.hash(ADMIN_PASSWORD, 10);

  await prisma.usuario.upsert({
    where: { username: ADMIN_USERNAME },
    update: {
      password: hashedPassword,
      roleId: adminRole.id,
      puedeIniciarSesion: true,
      activo: true,
    },
    create: {
      username: ADMIN_USERNAME,
      nombre: ADMIN_NOMBRE,
      password: hashedPassword,
      roleId: adminRole.id,
      puedeIniciarSesion: true,
      activo: true,
    },
  });

  console.log(`  Admin "${ADMIN_USERNAME}" upserteado en Usuario`);
}

async function main() {
  console.log('🌱  Seed de roles y admin');
  await asegurarIndicesBd(prisma);
  await upsertRoles();
  await ensureIndiceClienteAdminUnico();
  await backfillLegacyUsers();
  await backfillFacilitadores();
  await backfillAreasEmpresa();
  await upsertAdmin();
  await upsertConfiguracionNotificaciones();
  console.log('✅  Seed completado');
}

main()
  .catch((err) => {
    console.error('❌  Seed falló:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
