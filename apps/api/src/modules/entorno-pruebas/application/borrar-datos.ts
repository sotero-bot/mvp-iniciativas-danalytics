import type { Prisma } from '@prisma/client';

/**
 * Entorno de pruebas: borra TODOS los datos de negocio y conserva solo lo que no es de un cliente.
 *
 * Se conserva:
 *  - los usuarios `danalytics_admin` (sin empresa ni área tras el reset);
 *  - los catálogos globales: roles, plantillas globales de formularios (programaId null) con sus
 *    campos, plantillas de actividades de la metodología, traducciones de esos catálogos y la
 *    configuración de notificaciones;
 *  - el log de auditoría `RegistroAcceso` (RNF-13: append-only, nunca se borra).
 *
 * Se borra todo lo demás: empresas (con sus áreas e iniciativas), programas (sesiones, grupos,
 * matrículas, copias de plantillas, respuestas, asistencia, observaciones, entregas), la ejecución
 * de actividades y los usuarios que no son admin (con sus magic links y notificaciones).
 *
 * El orden respeta las FK sin `onDelete: Cascade`. Pensado para correr dentro de UNA transacción.
 * SOLO se invoca desde EntornoPruebasController, que exige APP_ENV=development|test.
 */
export async function borrarDatosDeNegocio(
  tx: Prisma.TransactionClient,
): Promise<{ usuarios: number; empresas: number; programas: number }> {
  const admins = await tx.usuario.findMany({ where: { role: { slug: 'danalytics_admin' } }, select: { id: true } });
  const adminIds = admins.map((a) => a.id);
  const noAdmin = { id: { notIn: adminIds } };

  // Traducciones de las copias por programa (el resto de traducciones son de catálogos).
  const copias = await tx.plantillaFormulario.findMany({
    where: { programaId: { not: null } },
    select: { id: true, campos: { select: { id: true } } },
  });
  const programas = await tx.programa.findMany({ select: { id: true } });

  // 1) Ejecución de actividades de la metodología (todo cuelga de iniciativas de empresas).
  await tx.canvasBloque.deleteMany();
  await tx.interaccion.deleteMany();
  await tx.respuesta.deleteMany();
  await tx.instanciaActividad.deleteMany();
  await tx.enlaceActividad.deleteMany();
  await tx.preguntaActividad.deleteMany();
  await tx.pasoActividad.deleteMany();
  await tx.actividad.deleteMany();
  await tx.iniciativa.deleteMany();

  // 2) Programas y todo lo que cuelga de ellos.
  await tx.respuestaFormulario.deleteMany();
  await tx.asistencia.deleteMany();
  await tx.observacionFacilitador.deleteMany();
  await tx.presentacionFinal.deleteMany();
  await tx.miembroGrupo.deleteMany();
  await tx.grupo.deleteMany();
  await tx.participantePrograma.deleteMany();
  await tx.usuarioClientePrograma.deleteMany();
  await tx.programaFacilitador.deleteMany();
  await tx.sesionFormulario.deleteMany();
  await tx.sesion.deleteMany();
  await tx.recursoPrograma.deleteMany();
  await tx.plantillaFormulario.deleteMany({ where: { programaId: { not: null } } }); // campos: cascade
  await tx.programa.deleteMany();

  const idsCopias = copias.map((c) => c.id);
  const idsCampos = copias.flatMap((c) => c.campos.map((x) => x.id));
  await tx.translation.deleteMany({
    where: {
      OR: [
        { entityType: 'PlantillaFormulario', entityId: { in: idsCopias } },
        { entityType: 'CampoFormulario', entityId: { in: idsCampos } },
        { entityType: 'Programa', entityId: { in: programas.map((p) => p.id) } },
      ],
    },
  });

  // 3) Usuarios que no son admin.
  await tx.notificacionEmail.deleteMany({
    where: { OR: [{ usuarioId: null }, { usuarioId: { notIn: adminIds } }, { programaId: { not: null } }] },
  });
  await tx.usuarioCliente.deleteMany();
  await tx.magicLink.deleteMany({ where: { usuarioId: { notIn: adminIds } } });
  // Las plantillas globales se conservan aunque las haya creado alguien que se borra.
  await tx.plantillaFormulario.updateMany({ where: { creadoPorId: { notIn: adminIds } }, data: { creadoPorId: null } });
  const usuarios = await tx.usuario.deleteMany({ where: noAdmin });

  // 4) Empresas (sus áreas caen en cascada). Antes, los admins se desligan de empresa y área.
  await tx.usuario.updateMany({ where: { id: { in: adminIds } }, data: { empresaId: null, areaId: null } });
  const empresas = await tx.empresa.deleteMany();

  return { usuarios: usuarios.count, empresas: empresas.count, programas: programas.length };
}
