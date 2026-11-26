/**
 * Datos de PRUEBA para el flujo de formularios de HU-25, desde la terminal. Crea (o rehace) el
 * mismo escenario que el botón "Resetear datos de prueba" del admin, pero SIN borrar el resto de
 * la BD: solo borra los programas demo anteriores y los recrea. Los usuarios se reutilizan.
 *
 * Escenario: apps/api/src/modules/entorno-pruebas/application/escenario-pruebas.ts.
 *
 * Requiere: npm run seed:admin, seed:diagnostico-inicial, seed:formularios-reto y
 * seed:formularios-flujo (plantillas globales).
 *
 * NUNCA en producción. Uso local: APP_ENV=development npm run demo:hu25  (contraseña: test123)
 */

import { PrismaClient } from '@prisma/client';

import { assertDevOrTest } from './lib/app-env';
import { crearEscenarioPruebas } from '../apps/api/src/modules/entorno-pruebas/application/escenario-pruebas';

assertDevOrTest('demo:hu25');

const prisma = new PrismaClient();

async function main() {
  console.log('🌱  Datos de prueba HU-25 (flujo de formularios)\n');

  // Programas demo previos (cascade: sesiones, matrículas, grupos, copias de plantillas…). Las
  // respuestas no caen en cascada desde la plantilla: se borran antes.
  const previos = await prisma.programa.findMany({
    where: { nombre: { startsWith: 'Programa Demo HU-25' }, empresa: { nombre: 'Empresa Demo HU-25' } },
    select: { id: true },
  });
  const ids = previos.map((p) => p.id);
  if (ids.length) {
    await prisma.respuestaFormulario.deleteMany({ where: { programaId: { in: ids } } });
    await prisma.asistencia.deleteMany({ where: { sesion: { programaId: { in: ids } } } });
    await prisma.observacionFacilitador.deleteMany({ where: { programaId: { in: ids } } });
    for (const id of ids) await prisma.programa.delete({ where: { id } });
    console.log(`  Programas demo anteriores borrados (${ids.length})`);
  }

  const r = await crearEscenarioPruebas(prisma, { log: (m) => console.log(`  ${m}`) });

  console.log(`  Empresa:   ${r.empresa}`);
  for (const p of r.programas) console.log(`  Programa:  ${p.nombre} (id ${p.id})`);
  console.log(`\n  Usuarios (contraseña de todos: ${r.password}):`);
  console.log('    admin → contraseña de ADMIN_PASSWORD del .env');
  for (const u of r.usuarios) console.log(`    ${u.email.padEnd(32)} ${u.rol.padEnd(14)} ${u.caso}${u.programa ? ` · ${u.programa}` : ''}`);
  console.log('\n✅  Listo. Vuelve a ejecutarlo para rehacer los programas demo.');
}

main()
  .catch((e) => {
    console.error('❌  demo:hu25 falló:', e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
