/**
 * Datos de PRUEBA para el flujo de formularios de HU-25 (tipos de sesión, quizzes, jornada por
 * sesión y bloqueos). Crea una empresa, 2 facilitadores, 1 cliente_admin, 1 programa activo con
 * 7 sesiones de los tres tipos y 7 estudiantes, cada uno detenido en un punto distinto del flujo.
 *
 * Cada ejecución BORRA y recrea el programa demo (los usuarios se reutilizan): sirve para volver a
 * un estado limpio. Las fechas de las sesiones son relativas al momento de ejecutarlo.
 *
 * Requiere: npm run seed:admin, seed:diagnostico-inicial, seed:formularios-reto y
 * seed:formularios-flujo (plantillas globales).
 *
 * NUNCA en producción/Vercel/CI. Uso local: npm run demo:hu25  (contraseña de todos: test123)
 */

import { PrismaClient, Prisma, TipoFormulario, TipoSesion } from '@prisma/client';
import { randomUUID } from 'crypto';
import * as bcrypt from 'bcrypt';

import { asegurarPlantillasObligatorias, copiarPlantilla, ORDEN_VIGENTE } from '../apps/api/src/modules/formularios/application/copiar-plantilla';
import { calcularScoresPorDimension, type CampoParaScoring } from '../apps/api/src/modules/formularios/application/scoring';

if (process.env.VERCEL || process.env.CI || process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production') {
  console.error('⛔  demo:hu25 está bloqueado en producción/Vercel/CI. Abortado.');
  process.exit(1);
}

const prisma = new PrismaClient();
const PASSWORD = process.env.TEST_PASSWORD ?? 'test123';
const DOMINIO = 'demo-hu25.test';
const EMPRESA_NOMBRE = 'Empresa Demo HU-25';
const PROGRAMA_NOMBRE = 'Programa Demo HU-25 · Flujo de formularios';
const DIA = 86_400_000;
const AHORA = Date.now();
const fecha = (dias: number) => new Date(AHORA + dias * DIA);

type Campo = { id: string; tipoCampo: string; campoPadreId: string | null; esObligatorio: boolean; dimension: string | null; configJson: unknown; etiqueta: string };
type Plantilla = { id: string; tipoFormulario: TipoFormulario; nombre: string; campos: Campo[] };

// ─── Usuarios ────────────────────────────────────────────────────────────────

async function rolId(slug: string): Promise<string> {
  const r = await prisma.role.findUnique({ where: { slug } });
  if (!r) throw new Error(`Falta el rol ${slug}. Corre "npm run seed:admin" primero.`);
  return r.id;
}

async function usuario(opts: { email: string; nombre: string; rol: string; empresaId: string | null; cargo?: string }) {
  const data = {
    email: opts.email,
    username: opts.email,
    nombre: opts.nombre,
    cargo: opts.cargo ?? null,
    password: await bcrypt.hash(PASSWORD, 10),
    roleId: await rolId(opts.rol),
    empresaId: opts.empresaId,
    puedeIniciarSesion: true,
    activo: true,
    estado: 'activo',
  };
  const existente = await prisma.usuario.findFirst({ where: { username: opts.email } });
  return existente
    ? prisma.usuario.update({ where: { id: existente.id }, data })
    : prisma.usuario.create({ data: { id: randomUUID(), ...data } });
}

// ─── Respuestas ──────────────────────────────────────────────────────────────

type ConfigOpciones = { opciones?: { valor: string; correcta?: boolean }[]; multiple?: boolean; min?: number; max?: number };

/** Respuestas plausibles para cada campo de primer nivel. En un quiz: correctas o (si `fallar`) la primera incorrecta. */
function datosPara(p: Plantilla, nombre: string, opts: { fallar?: boolean; variante?: number } = {}): Record<string, unknown> {
  const datos: Record<string, unknown> = {};
  const v = opts.variante ?? 0;
  for (const c of p.campos) {
    if (c.campoPadreId) continue;
    const cfg = (c.configJson ?? {}) as ConfigOpciones;
    switch (c.tipoCampo) {
      case 'opcion_multiple': {
        const ops = cfg.opciones ?? [];
        if (ops.length === 0) break;
        if (p.tipoFormulario === 'quiz') {
          const correctas = ops.filter(o => o.correcta).map(o => o.valor);
          const incorrecta = ops.find(o => !o.correcta)?.valor ?? ops[0].valor;
          if (opts.fallar) datos[c.id] = cfg.multiple ? [incorrecta] : incorrecta;
          else datos[c.id] = cfg.multiple ? correctas : correctas[0];
        } else {
          const elegido = ops[v % ops.length].valor;
          datos[c.id] = cfg.multiple ? [elegido] : elegido;
        }
        break;
      }
      case 'likert': {
        const min = cfg.min ?? 1;
        const max = cfg.max ?? 5;
        datos[c.id] = Math.min(max, Math.max(min, max - (v % 3)));
        break;
      }
      case 'numero':
        datos[c.id] = 3 + v;
        break;
      case 'texto_corto':
      case 'texto_largo':
        datos[c.id] = `Respuesta de prueba de ${nombre} — «${c.etiqueta.slice(0, 40)}»`;
        break;
      default:
        break; // tabla / grupo_repetible: no se usan en los formularios individuales del flujo
    }
  }
  // Un quiz con fallar=true que solo tiene preguntas bien respondidas por azar: fuerza un error.
  return datos;
}

async function responder(
  p: Plantilla,
  programaId: string,
  est: { id: string; nombre: string },
  opts: { sesionId?: string; borrador?: boolean; fallarQuiz?: boolean; intentos?: number; variante?: number; haceDias?: number } = {},
) {
  const datos = datosPara(p, est.nombre, { fallar: opts.fallarQuiz, variante: opts.variante });
  const enviado = !opts.borrador && !opts.fallarQuiz;
  const cuando = fecha(-(opts.haceDias ?? 1));
  const califica = enviado && p.tipoFormulario !== 'quiz';
  await prisma.respuestaFormulario.create({
    data: {
      id: randomUUID(),
      plantillaId: p.id,
      programaId,
      usuarioRespondienteId: est.id,
      sesionId: opts.sesionId ?? null,
      datosRespuestaJson: datos as Prisma.InputJsonValue,
      scoresPorDimensionJson: califica
        ? (calcularScoresPorDimension(p.campos as unknown as CampoParaScoring[], datos) as unknown as Prisma.InputJsonValue)
        : Prisma.DbNull,
      estado: enviado ? 'submitted' : 'draft',
      enviadoEn: enviado ? cuando : null,
      intentos: p.tipoFormulario === 'quiz' ? (opts.intentos ?? (enviado ? 1 : 0)) : 0,
      ultimoEditorId: est.id,
      ultimaEdicionEn: cuando,
    },
  });
}

// ─── Programa ────────────────────────────────────────────────────────────────

async function globalVigente(tipo: TipoFormulario, nombre?: string) {
  return prisma.plantillaFormulario.findFirst({
    where: { programaId: null, tipoFormulario: tipo, activa: true, ...(nombre ? { nombre } : {}) },
    include: { campos: { orderBy: { orden: 'asc' } } },
    orderBy: ORDEN_VIGENTE,
  });
}

async function main() {
  console.log('🌱  Datos de prueba HU-25 (flujo de formularios)\n');

  // Empresa
  const empresa =
    (await prisma.empresa.findFirst({ where: { nombre: EMPRESA_NOMBRE } })) ??
    (await prisma.empresa.create({ data: { id: randomUUID(), nombre: EMPRESA_NOMBRE, sector: 'Servicios', tipoOrganizacion: 'Privada' } }));

  // Programa previo: se borra (cascade: sesiones, matrículas, grupos, copias de plantillas, respuestas).
  const previos = await prisma.programa.findMany({ where: { empresaId: empresa.id, nombre: PROGRAMA_NOMBRE }, select: { id: true } });
  for (const p of previos) await prisma.programa.delete({ where: { id: p.id } });
  if (previos.length) console.log(`  Programa demo anterior borrado (${previos.length})`);

  // Personas
  const fac1 = await usuario({ email: `facilitadora@${DOMINIO}`, nombre: 'Laura Facilitadora', rol: 'facilitador', empresaId: null });
  const fac2 = await usuario({ email: `facilitador2@${DOMINIO}`, nombre: 'Mateo Facilitador', rol: 'facilitador', empresaId: null });
  const cliente = await usuario({ email: `coordinador@${DOMINIO}`, nombre: 'Coordinadora Cliente', rol: 'cliente_admin', empresaId: empresa.id });
  await prisma.usuarioCliente.upsert({
    where: { empresaId_usuarioId: { empresaId: empresa.id, usuarioId: cliente.id } },
    update: { activo: true },
    create: { id: randomUUID(), empresaId: empresa.id, usuarioId: cliente.id },
  });

  const PERFILES = [
    { clave: 'e1', nombre: 'Estudiante 1 · Nuevo', cargo: 'Analista' },
    { clave: 'e2', nombre: 'Estudiante 2 · Solo ingreso', cargo: 'Coordinador' },
    { clave: 'e3', nombre: 'Estudiante 3 · Con descubrimiento', cargo: 'Especialista' },
    { clave: 'e4', nombre: 'Estudiante 4 · Jornadas al día', cargo: 'Líder de proceso' },
    { clave: 'e5', nombre: 'Estudiante 5 · Quiz fallado', cargo: 'Analista senior' },
    { clave: 'e6', nombre: 'Estudiante 6 · Quizzes aprobados', cargo: 'Profesional' },
    { clave: 'e7', nombre: 'Estudiante 7 · Programa completo', cargo: 'Gerente' },
  ];
  const est: Record<string, { id: string; nombre: string; email: string }> = {};
  for (const p of PERFILES) {
    const u = await usuario({ email: `${p.clave}@${DOMINIO}`, nombre: p.nombre, rol: 'estudiante', empresaId: empresa.id, cargo: p.cargo });
    est[p.clave] = { id: u.id, nombre: u.nombre, email: u.email! };
  }

  const programa = await prisma.programa.create({
    data: {
      id: randomUUID(),
      nombre: PROGRAMA_NOMBRE,
      descripcion: 'Programa de prueba para recorrer los formularios, quizzes y bloqueos de HU-25.',
      empresaId: empresa.id,
      facilitadorId: fac1.id,
      estado: 'activo',
      timezone: 'America/Bogota',
      totalSesionesEsperadas: 7,
      presentacionDesdeSesion: 6,
      bitacoraHabilitadaEn: fecha(-10),
      modelosIa: ['gemini', 'claude'],
      fechaInicio: fecha(-25),
      fechaFin: fecha(30),
      facilitadores: { create: [{ id: randomUUID(), usuarioId: fac1.id }, { id: randomUUID(), usuarioId: fac2.id }] },
      participantes: {
        create: Object.values(est).map(e => ({ id: randomUUID(), usuarioId: e.id, activo: true, confirmadoEn: fecha(-24) })),
      },
    },
  });

  // Sesiones (fechas relativas a hoy)
  const SESIONES: { n: number; tipo: TipoSesion; dias: number; titulo: string }[] = [
    { n: 1, tipo: 'entendimiento', dias: -20, titulo: 'Sesión de entendimiento: oportunidades de IA por área' },
    { n: 2, tipo: 'entrenamiento', dias: -14, titulo: 'Fundamentos de IA generativa y prompting' },
    { n: 3, tipo: 'entrenamiento', dias: -7, titulo: 'IA aplicada a documentos y datos' },
    { n: 4, tipo: 'mentoria', dias: -4, titulo: 'Mentoría 1: definición del caso de uso' },
    { n: 5, tipo: 'entrenamiento', dias: -2, titulo: 'Automatización de tareas repetitivas' },
    { n: 6, tipo: 'entrenamiento', dias: 1, titulo: 'Presentación de avances del reto' },
    { n: 7, tipo: 'mentoria', dias: 7, titulo: 'Mentoría 2: cierre del proyecto' },
  ];
  const sesion: Record<number, { id: string; tipo: TipoSesion }> = {};
  for (const s of SESIONES) {
    const f = fecha(s.dias);
    const creada = await prisma.sesion.create({
      data: {
        id: randomUUID(),
        programaId: programa.id,
        numeroSesion: s.n,
        tipo: s.tipo,
        titulo: s.titulo,
        descripcion: `Sesión ${s.n} (${s.tipo}) del programa de prueba.`,
        fechaProgramada: f,
        materialDesbloqueoEn: new Date(f.getTime() + DIA),
        urlPresentacion: 'https://example.com/presentacion-demo',
        urlRecursos: 'https://drive.google.com/drive/folders/demo-hu25',
        urlGrabacion: s.dias < 0 ? 'https://example.com/grabacion-demo' : null,
        estado: s.dias < 0 ? 'completada' : 'pendiente',
      },
    });
    sesion[s.n] = { id: creada.id, tipo: s.tipo };
  }

  // Plantillas del programa: obligatorias (ingreso, descubrimiento, salidas, quizzes) + jornada,
  // reto IA y documentos del grupo.
  await prisma.$transaction(tx => asegurarPlantillasObligatorias(tx, programa.id, null), { timeout: 60_000 });
  const extras: [TipoFormulario, string?][] = [['feedback', 'Evaluación de la jornada'], ['reto_ia'], ['bitacora'], ['plantilla_proyecto']];
  for (const [tipo, nombre] of extras) {
    const g = (await globalVigente(tipo, nombre)) ?? (await globalVigente(tipo));
    if (!g) {
      console.warn(`  ⚠ No hay plantilla global activa de ${tipo}: corre los seeds de formularios.`);
      continue;
    }
    await prisma.$transaction(tx => copiarPlantilla(tx, g, programa.id, null), { timeout: 60_000 });
  }
  const plantillas = (await prisma.plantillaFormulario.findMany({
    where: { programaId: programa.id },
    include: { campos: { orderBy: { orden: 'asc' } } },
    orderBy: { createdAt: 'asc' },
  })) as unknown as Plantilla[];
  const de = (tipo: TipoFormulario) => plantillas.filter(p => p.tipoFormulario === tipo);
  const una = (tipo: TipoFormulario) => {
    const p = de(tipo)[0];
    if (!p) throw new Error(`El programa no tiene plantilla de tipo ${tipo}. Corre los seeds de formularios.`);
    return p;
  };
  const ingreso = una('diagnostico_inicial');
  const descubrimiento = una('descubrimiento');
  const jornada = una('feedback');
  const reto = una('reto_ia');
  const salida = una('diagnostico_final');
  const satisfaccion = una('satisfaccion');
  const quizzes = de('quiz');
  const quizBitacora = quizzes.find(q => /bit[aá]cora/i.test(q.nombre)) ?? quizzes[0];
  const quizPlantilla = quizzes.find(q => q !== quizBitacora) ?? quizzes[0];

  // Jornada ligada SOLO a las sesiones de entrenamiento (decisión 4b); cierre ligado a la sesión 7.
  const entrenamientos = SESIONES.filter(s => s.tipo === 'entrenamiento').map(s => s.n);
  await prisma.sesionFormulario.createMany({
    data: [
      ...entrenamientos.map(n => ({ sesionId: sesion[n].id, plantillaId: jornada.id })),
      { sesionId: sesion[7].id, plantillaId: salida.id },
      { sesionId: sesion[7].id, plantillaId: satisfaccion.id },
    ],
  });

  // Grupos: G1 = e5 + e6 (mismo grupo, un integrante sin quizzes) · G2 = e4 + e7.
  const grupo = async (nombre: string, orden: number, miembros: string[]) => {
    const g = await prisma.grupo.create({ data: { id: randomUUID(), programaId: programa.id, nombre, orden, creadoPorId: fac1.id } });
    await prisma.miembroGrupo.createMany({ data: miembros.map(u => ({ id: randomUUID(), grupoId: g.id, programaId: programa.id, usuarioId: u })) });
    return g;
  };
  await grupo('Grupo 1 · Operaciones', 1, [est.e5.id, est.e6.id]);
  await grupo('Grupo 2 · Finanzas', 2, [est.e4.id, est.e7.id]);

  // Estados de cada estudiante
  const jornadas = async (e: { id: string; nombre: string }, sesiones: number[]) => {
    for (const n of sesiones) await responder(jornada, programa.id, e, { sesionId: sesion[n].id, variante: n, haceDias: 1 });
  };
  // e1: nada.
  // e2: solo ingreso.
  await responder(ingreso, programa.id, est.e2, { haceDias: 22 });
  // e3: ingreso + descubrimiento; descubrimiento de e3 queda listo, sin jornadas.
  await responder(ingreso, programa.id, est.e3, { haceDias: 22, variante: 1 });
  await responder(descubrimiento, programa.id, est.e3, { haceDias: 21, variante: 1 });
  // e4, e5, e6, e7: ingreso + descubrimiento + jornadas de las sesiones 2, 3 y 5 (la 6 es futura).
  for (const [k, v] of [['e4', 2], ['e5', 3], ['e6', 4], ['e7', 5]] as const) {
    await responder(ingreso, programa.id, est[k], { haceDias: 22, variante: v });
    await responder(descubrimiento, programa.id, est[k], { haceDias: 21, variante: v });
    await jornadas(est[k], [2, 3, 5]);
  }
  // e4: ningún quiz. e5: quiz de bitácora fallado 2 veces (borrador) y el de la plantilla sin empezar.
  if (quizBitacora) await responder(quizBitacora, programa.id, est.e5, { fallarQuiz: true, intentos: 2 });
  // e6 y e7: ambos quizzes aprobados (e6 al 2.º intento).
  for (const q of quizzes) {
    await responder(q, programa.id, est.e6, { intentos: q === quizBitacora ? 2 : 1 });
    await responder(q, programa.id, est.e7, { intentos: 1 });
  }
  // e7: además reto IA, encuesta de salida y satisfacción (falta solo la entrega del grupo para el certificado).
  await responder(reto, programa.id, est.e7, { haceDias: 3 });
  await responder(salida, programa.id, est.e7, { haceDias: 1, variante: 1 });
  await responder(satisfaccion, programa.id, est.e7, { haceDias: 1 });
  // e6: reto IA en borrador.
  await responder(reto, programa.id, est.e6, { borrador: true });

  // Resumen
  console.log(`  Empresa:  ${empresa.nombre}`);
  console.log(`  Programa: ${programa.nombre} (id ${programa.id})`);
  console.log(`  Plantillas del programa: ${plantillas.map(p => `${p.tipoFormulario}`).join(', ')}`);
  console.log(`  Quiz bitácora: ${quizBitacora?.nombre ?? '—'} · Quiz plantilla: ${quizPlantilla?.nombre ?? '—'}`);
  console.log('\n  Sesiones:');
  for (const s of SESIONES) console.log(`    ${s.n}. [${s.tipo}] ${s.titulo} — ${s.dias < 0 ? `hace ${-s.dias} d` : `en ${s.dias} d`}`);
  console.log(`\n  Usuarios (contraseña de todos: ${PASSWORD}):`);
  console.log(`    admin                     → admin (contraseña de ADMIN_PASSWORD del .env)`);
  console.log(`    facilitadora@${DOMINIO}   → facilitadora del programa`);
  console.log(`    facilitador2@${DOMINIO}   → segundo facilitador`);
  console.log(`    coordinador@${DOMINIO}    → cliente_admin de la empresa`);
  for (const p of PERFILES) console.log(`    ${p.clave}@${DOMINIO}             → ${p.nombre}`);
  console.log('\n✅  Listo. Vuelve a ejecutarlo para resetear el programa demo.');
}

main()
  .catch(e => {
    console.error('❌  demo:hu25 falló:', e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
