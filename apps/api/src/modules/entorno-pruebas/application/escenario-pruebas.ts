import { Prisma, PrismaClient, TipoFormulario, TipoSesion } from '@prisma/client';
import { randomUUID } from 'crypto';
import * as bcrypt from 'bcrypt';

import { asegurarPlantillasObligatorias, copiarPlantilla, ORDEN_VIGENTE } from '../../formularios/application/copiar-plantilla';
import { calcularScoresPorDimension, type CampoParaScoring } from '../../formularios/application/scoring';

/**
 * Escenario de PRUEBAS con fechas relativas al momento de crearlo: una empresa, 2 facilitadores,
 * 1 cliente_admin y dos programas con estudiantes detenidos en cada punto del flujo de formularios
 * (HU-25: tipos de sesión, quizzes, jornada por sesión, bloqueos, entrega final).
 *
 *  - Programa EN CURSO: sesiones de hace 20 días a dentro de 7 (la 6 y la 7 son futuras).
 *    e1 nuevo · e2 solo ingreso · e3 con descubrimiento · e4 jornadas al día · e5 quiz fallado ·
 *    e6 quizzes aprobados · e8 matrícula sin confirmar.
 *  - Programa EN CIERRE: todas las sesiones ya ocurrieron, presentación final habilitada.
 *    e7 programa completo (falta la entrega del grupo) · e9 su grupo ya entregó.
 *
 * Los usuarios se reutilizan si ya existen (por username); los programas se crean siempre. Requiere
 * los roles (seed:admin) y las plantillas globales de formularios (seeds de formularios).
 * Solo para APP_ENV=development|test (lo comprueban quienes lo llaman).
 */

export const DOMINIO_PRUEBAS = 'demo-hu25.test';
const EMPRESA_NOMBRE = 'Empresa Demo HU-25';
const DIA = 86_400_000;

export type CasoPrueba =
  | 'facilitador'
  | 'facilitador_2'
  | 'cliente_admin'
  | 'nuevo'
  | 'solo_ingreso'
  | 'con_descubrimiento'
  | 'jornadas_al_dia'
  | 'quiz_fallado'
  | 'quizzes_aprobados'
  | 'programa_completo'
  | 'matricula_pendiente'
  | 'entrega_final';

export interface UsuarioEscenario {
  email: string;
  nombre: string;
  rol: 'facilitador' | 'cliente_admin' | 'estudiante';
  caso: CasoPrueba;
  programa: string | null;
}

export interface ResumenEscenario {
  empresa: string;
  programa: { id: string; nombre: string };
  programas: { id: string; nombre: string }[];
  password: string;
  usuarios: UsuarioEscenario[];
}

type Campo = { id: string; tipoCampo: string; campoPadreId: string | null; esObligatorio: boolean; dimension: string | null; configJson: unknown; etiqueta: string };
type Plantilla = { id: string; tipoFormulario: TipoFormulario; nombre: string; campos: Campo[] };
type ConfigOpciones = { opciones?: { valor: string; correcta?: boolean }[]; multiple?: boolean; min?: number; max?: number };
type Est = { id: string; nombre: string };

/** Respuestas plausibles por campo de primer nivel. En un quiz: correctas o (si `fallar`) incorrectas. */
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
          const correctas = ops.filter((o) => o.correcta).map((o) => o.valor);
          const incorrecta = ops.find((o) => !o.correcta)?.valor ?? ops[0].valor;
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
  return datos;
}

const SESIONES_EN_CURSO: { n: number; tipo: TipoSesion; dias: number; titulo: string }[] = [
  { n: 1, tipo: 'entendimiento', dias: -20, titulo: 'Sesión de entendimiento: oportunidades de IA por área' },
  { n: 2, tipo: 'entrenamiento', dias: -14, titulo: 'Fundamentos de IA generativa y prompting' },
  { n: 3, tipo: 'entrenamiento', dias: -7, titulo: 'IA aplicada a documentos y datos' },
  { n: 4, tipo: 'mentoria', dias: -4, titulo: 'Mentoría 1: definición del caso de uso' },
  { n: 5, tipo: 'entrenamiento', dias: -2, titulo: 'Automatización de tareas repetitivas' },
  { n: 6, tipo: 'entrenamiento', dias: 1, titulo: 'Presentación de avances del reto' },
  { n: 7, tipo: 'mentoria', dias: 7, titulo: 'Mentoría 2: cierre del proyecto' },
];

const SESIONES_EN_CIERRE: typeof SESIONES_EN_CURSO = [
  { n: 1, tipo: 'entendimiento', dias: -45, titulo: 'Sesión de entendimiento: oportunidades de IA por área' },
  { n: 2, tipo: 'entrenamiento', dias: -38, titulo: 'Fundamentos de IA generativa y prompting' },
  { n: 3, tipo: 'entrenamiento', dias: -31, titulo: 'IA aplicada a documentos y datos' },
  { n: 4, tipo: 'mentoria', dias: -27, titulo: 'Mentoría 1: definición del caso de uso' },
  { n: 5, tipo: 'entrenamiento', dias: -20, titulo: 'Automatización de tareas repetitivas' },
  { n: 6, tipo: 'entrenamiento', dias: -13, titulo: 'Presentación de avances del reto' },
  { n: 7, tipo: 'mentoria', dias: -3, titulo: 'Mentoría 2: cierre del proyecto' },
];

export async function crearEscenarioPruebas(
  prisma: PrismaClient,
  opts: { password?: string; log?: (msg: string) => void } = {},
): Promise<ResumenEscenario> {
  const log = opts.log ?? (() => {});
  const password = opts.password ?? process.env.TEST_PASSWORD ?? 'test123';
  const passwordHash = await bcrypt.hash(password, 10); // una sola vez para todos
  const ahora = Date.now();
  const fecha = (dias: number) => new Date(ahora + dias * DIA);

  // ─── Roles y usuarios ─────────────────────────────────────────────────────
  const roles = await prisma.role.findMany({ where: { slug: { in: ['facilitador', 'cliente_admin', 'estudiante'] } } });
  const rolId = (slug: string) => {
    const r = roles.find((x) => x.slug === slug);
    if (!r) throw new Error(`Falta el rol ${slug}: corre "npm run seed:admin".`);
    return r.id;
  };

  const empresa =
    (await prisma.empresa.findFirst({ where: { nombre: EMPRESA_NOMBRE } })) ??
    (await prisma.empresa.create({ data: { id: randomUUID(), nombre: EMPRESA_NOMBRE, sector: 'Servicios', tipoOrganizacion: 'Privada' } }));

  const usuario = async (u: { email: string; nombre: string; rol: string; empresaId: string | null; cargo?: string }) => {
    const data = {
      email: u.email,
      username: u.email,
      nombre: u.nombre,
      cargo: u.cargo ?? null,
      password: passwordHash,
      roleId: rolId(u.rol),
      empresaId: u.empresaId,
      puedeIniciarSesion: true,
      activo: true,
      estado: 'activo',
    };
    const existente = await prisma.usuario.findFirst({ where: { username: u.email } });
    return existente
      ? prisma.usuario.update({ where: { id: existente.id }, data })
      : prisma.usuario.create({ data: { id: randomUUID(), ...data } });
  };

  const fac1 = await usuario({ email: `facilitadora@${DOMINIO_PRUEBAS}`, nombre: 'Laura Facilitadora', rol: 'facilitador', empresaId: null });
  const fac2 = await usuario({ email: `facilitador2@${DOMINIO_PRUEBAS}`, nombre: 'Mateo Facilitador', rol: 'facilitador', empresaId: null });
  const cliente = await usuario({ email: `coordinador@${DOMINIO_PRUEBAS}`, nombre: 'Coordinadora Cliente', rol: 'cliente_admin', empresaId: empresa.id });
  await prisma.usuarioCliente.upsert({
    where: { empresaId_usuarioId: { empresaId: empresa.id, usuarioId: cliente.id } },
    update: { activo: true },
    create: { id: randomUUID(), empresaId: empresa.id, usuarioId: cliente.id },
  });

  const PERFILES: { clave: string; nombre: string; cargo: string; caso: CasoPrueba; enCierre?: boolean }[] = [
    { clave: 'e1', nombre: 'Estudiante 1 · Nuevo', cargo: 'Analista', caso: 'nuevo' },
    { clave: 'e2', nombre: 'Estudiante 2 · Solo ingreso', cargo: 'Coordinador', caso: 'solo_ingreso' },
    { clave: 'e3', nombre: 'Estudiante 3 · Con descubrimiento', cargo: 'Especialista', caso: 'con_descubrimiento' },
    { clave: 'e4', nombre: 'Estudiante 4 · Jornadas al día', cargo: 'Líder de proceso', caso: 'jornadas_al_dia' },
    { clave: 'e5', nombre: 'Estudiante 5 · Quiz fallado', cargo: 'Analista senior', caso: 'quiz_fallado' },
    { clave: 'e6', nombre: 'Estudiante 6 · Quizzes aprobados', cargo: 'Profesional', caso: 'quizzes_aprobados' },
    { clave: 'e7', nombre: 'Estudiante 7 · Programa completo', cargo: 'Gerente', caso: 'programa_completo', enCierre: true },
    { clave: 'e8', nombre: 'Estudiante 8 · Matrícula sin confirmar', cargo: 'Asistente', caso: 'matricula_pendiente' },
    { clave: 'e9', nombre: 'Estudiante 9 · Entrega final', cargo: 'Directora', caso: 'entrega_final', enCierre: true },
  ];
  const est: Record<string, Est & { email: string }> = {};
  for (const p of PERFILES) {
    const u = await usuario({ email: `${p.clave}@${DOMINIO_PRUEBAS}`, nombre: p.nombre, rol: 'estudiante', empresaId: empresa.id, cargo: p.cargo });
    est[p.clave] = { id: u.id, nombre: u.nombre, email: u.email! };
  }

  // ─── Plantillas globales que se copian a cada programa ────────────────────
  const globalVigente = (tipo: TipoFormulario, nombre?: string) =>
    prisma.plantillaFormulario.findFirst({
      where: { programaId: null, tipoFormulario: tipo, activa: true, ...(nombre ? { nombre } : {}) },
      include: { campos: { orderBy: { orden: 'asc' } } },
      orderBy: ORDEN_VIGENTE,
    });

  const responder = async (
    p: Plantilla,
    programaId: string,
    e: Est,
    r: { sesionId?: string; borrador?: boolean; fallarQuiz?: boolean; intentos?: number; variante?: number; haceDias?: number } = {},
  ) => {
    const datos = datosPara(p, e.nombre, { fallar: r.fallarQuiz, variante: r.variante });
    const enviado = !r.borrador && !r.fallarQuiz;
    const cuando = fecha(-(r.haceDias ?? 1));
    const califica = enviado && p.tipoFormulario !== 'quiz';
    await prisma.respuestaFormulario.create({
      data: {
        id: randomUUID(),
        plantillaId: p.id,
        programaId,
        usuarioRespondienteId: e.id,
        sesionId: r.sesionId ?? null,
        datosRespuestaJson: datos as Prisma.InputJsonValue,
        scoresPorDimensionJson: califica
          ? (calcularScoresPorDimension(p.campos as unknown as CampoParaScoring[], datos) as unknown as Prisma.InputJsonValue)
          : Prisma.DbNull,
        estado: enviado ? 'submitted' : 'draft',
        enviadoEn: enviado ? cuando : null,
        intentos: p.tipoFormulario === 'quiz' ? (r.intentos ?? (enviado ? 1 : 0)) : 0,
        ultimoEditorId: e.id,
        ultimaEdicionEn: cuando,
      },
    });
  };

  /** Crea un programa con sus sesiones, plantillas copiadas y vínculos sesión↔formulario. */
  const crearPrograma = async (cfg: {
    nombre: string;
    descripcion: string;
    sesiones: typeof SESIONES_EN_CURSO;
    inicio: number;
    fin: number;
    bitacoraDesde: number;
    participantes: { e: Est; confirmada: boolean }[];
  }) => {
    const programa = await prisma.programa.create({
      data: {
        id: randomUUID(),
        nombre: cfg.nombre,
        descripcion: cfg.descripcion,
        empresaId: empresa.id,
        facilitadorId: fac1.id,
        estado: 'activo',
        timezone: 'America/Bogota',
        totalSesionesEsperadas: cfg.sesiones.length,
        presentacionDesdeSesion: 6,
        bitacoraHabilitadaEn: fecha(cfg.bitacoraDesde),
        modelosIa: ['gemini', 'claude'],
        fechaInicio: fecha(cfg.inicio),
        fechaFin: fecha(cfg.fin),
        facilitadores: { create: [{ id: randomUUID(), usuarioId: fac1.id }, { id: randomUUID(), usuarioId: fac2.id }] },
        participantes: {
          create: cfg.participantes.map(({ e, confirmada }) => ({
            id: randomUUID(),
            usuarioId: e.id,
            activo: true,
            confirmadoEn: confirmada ? fecha(cfg.inicio + 1) : null,
          })),
        },
      },
    });

    const sesion: Record<number, string> = {};
    for (const s of cfg.sesiones) {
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
      sesion[s.n] = creada.id;
    }

    // Obligatorias (ingreso, descubrimiento, salidas, quizzes) + jornada, reto IA y documentos del grupo.
    await prisma.$transaction((tx) => asegurarPlantillasObligatorias(tx, programa.id, null), { timeout: 60_000 });
    const extras: [TipoFormulario, string?][] = [['feedback', 'Evaluación de la jornada'], ['reto_ia'], ['bitacora'], ['plantilla_proyecto']];
    for (const [tipo, nombre] of extras) {
      const g = (await globalVigente(tipo, nombre)) ?? (await globalVigente(tipo));
      if (!g) {
        log(`⚠ No hay plantilla global activa de ${tipo}: corre los seeds de formularios.`);
        continue;
      }
      await prisma.$transaction((tx) => copiarPlantilla(tx, g, programa.id, null), { timeout: 60_000 });
    }
    const plantillas = (await prisma.plantillaFormulario.findMany({
      where: { programaId: programa.id },
      include: { campos: { orderBy: { orden: 'asc' } } },
      orderBy: { createdAt: 'asc' },
    })) as unknown as Plantilla[];
    const de = (tipo: TipoFormulario) => plantillas.filter((p) => p.tipoFormulario === tipo);
    const una = (tipo: TipoFormulario) => {
      const p = de(tipo)[0];
      if (!p) throw new Error(`El programa no tiene plantilla de tipo ${tipo}: corre los seeds de formularios.`);
      return p;
    };
    const f = {
      ingreso: una('diagnostico_inicial'),
      descubrimiento: una('descubrimiento'),
      jornada: una('feedback'),
      reto: una('reto_ia'),
      salida: una('diagnostico_final'),
      satisfaccion: una('satisfaccion'),
      quizzes: de('quiz'),
    };

    // Jornada ligada SOLO a las sesiones de entrenamiento; encuestas de cierre a la última sesión.
    const entrenamientos = cfg.sesiones.filter((s) => s.tipo === 'entrenamiento').map((s) => s.n);
    const ultima = cfg.sesiones[cfg.sesiones.length - 1].n;
    await prisma.sesionFormulario.createMany({
      data: [
        ...entrenamientos.map((n) => ({ sesionId: sesion[n], plantillaId: f.jornada.id })),
        { sesionId: sesion[ultima], plantillaId: f.salida.id },
        { sesionId: sesion[ultima], plantillaId: f.satisfaccion.id },
      ],
    });

    const grupo = async (nombre: string, orden: number, miembros: Est[]) => {
      const g = await prisma.grupo.create({ data: { id: randomUUID(), programaId: programa.id, nombre, orden, creadoPorId: fac1.id } });
      await prisma.miembroGrupo.createMany({
        data: miembros.map((m) => ({ id: randomUUID(), grupoId: g.id, programaId: programa.id, usuarioId: m.id })),
      });
      return g;
    };

    /** Jornadas de las sesiones de entrenamiento que ya empezaron. */
    const jornadasAlDia = async (e: Est) => {
      for (const s of cfg.sesiones) {
        if (s.tipo !== 'entrenamiento' || s.dias >= 0) continue;
        await responder(f.jornada, programa.id, e, { sesionId: sesion[s.n], variante: s.n, haceDias: Math.max(1, -s.dias - 1) });
      }
    };
    const ingresoYDescubrimiento = async (e: Est, variante: number) => {
      await responder(f.ingreso, programa.id, e, { haceDias: -cfg.inicio - 2, variante });
      await responder(f.descubrimiento, programa.id, e, { haceDias: -cfg.inicio - 3, variante });
    };

    return { programa, sesion, f, grupo, jornadasAlDia, ingresoYDescubrimiento };
  };

  const quizDe = (quizzes: Plantilla[], recurso: 'bitacora' | 'plantilla') =>
    recurso === 'bitacora'
      ? quizzes.find((q) => /bit[aá]cora/i.test(q.nombre)) ?? quizzes[0]
      : quizzes.find((q) => !/bit[aá]cora/i.test(q.nombre)) ?? quizzes[0];

  // ─── Programa EN CURSO ────────────────────────────────────────────────────
  const A = await crearPrograma({
    nombre: 'Programa Demo HU-25 · En curso',
    descripcion: 'Programa de prueba en curso: sesiones pasadas y futuras para recorrer formularios, quizzes y bloqueos.',
    sesiones: SESIONES_EN_CURSO,
    inicio: -25,
    fin: 30,
    bitacoraDesde: -10,
    participantes: ['e1', 'e2', 'e3', 'e4', 'e5', 'e6'].map((k) => ({ e: est[k], confirmada: true })).concat([{ e: est.e8, confirmada: false }]),
  });
  // Grupos: G1 = e5 + e6 (mismo grupo, uno sin quizzes aprobados) · G2 = e4 solo.
  await A.grupo('Grupo 1 · Operaciones', 1, [est.e5, est.e6]);
  await A.grupo('Grupo 2 · Finanzas', 2, [est.e4]);
  // e1: nada · e2: solo ingreso · e3: ingreso + descubrimiento.
  await responder(A.f.ingreso, A.programa.id, est.e2, { haceDias: 22 });
  await A.ingresoYDescubrimiento(est.e3, 1);
  // e4, e5, e6: ingreso + descubrimiento + jornadas de las sesiones ya ocurridas.
  for (const [k, v] of [['e4', 2], ['e5', 3], ['e6', 4]] as const) {
    await A.ingresoYDescubrimiento(est[k], v);
    await A.jornadasAlDia(est[k]);
  }
  const quizBitA = quizDe(A.f.quizzes, 'bitacora');
  // e5: quiz de la bitácora fallado 2 veces (borrador) y el de la plantilla sin empezar.
  if (quizBitA) await responder(quizBitA, A.programa.id, est.e5, { fallarQuiz: true, intentos: 2 });
  // e6: ambos quizzes aprobados (el de la bitácora al 2.º intento) y reto IA en borrador.
  for (const q of A.f.quizzes) await responder(q, A.programa.id, est.e6, { intentos: q === quizBitA ? 2 : 1 });
  await responder(A.f.reto, A.programa.id, est.e6, { borrador: true });

  // ─── Programa EN CIERRE ───────────────────────────────────────────────────
  const B = await crearPrograma({
    nombre: 'Programa Demo HU-25 · En cierre',
    descripcion: 'Programa de prueba en cierre: todas las sesiones ya ocurrieron y la presentación final está habilitada.',
    sesiones: SESIONES_EN_CIERRE,
    inicio: -50,
    fin: 10,
    bitacoraDesde: -40,
    participantes: [{ e: est.e7, confirmada: true }, { e: est.e9, confirmada: true }],
  });
  await B.grupo('Grupo A · Cierre pendiente', 1, [est.e7]);
  const gEntregado = await B.grupo('Grupo B · Entregado', 2, [est.e9]);
  // e7 y e9: todo respondido (ingreso, descubrimiento, jornadas, quizzes, reto, salida, satisfacción).
  for (const [k, v] of [['e7', 5], ['e9', 6]] as const) {
    await B.ingresoYDescubrimiento(est[k], v);
    await B.jornadasAlDia(est[k]);
    for (const q of B.f.quizzes) await responder(q, B.programa.id, est[k], { haceDias: 30 });
    await responder(B.f.reto, B.programa.id, est[k], { haceDias: 15, variante: v });
    await responder(B.f.salida, B.programa.id, est[k], { haceDias: 2, variante: v });
    await responder(B.f.satisfaccion, B.programa.id, est[k], { haceDias: 2, variante: v });
  }
  // e9: su grupo entregó la presentación final (cierra bitácora y plantilla del grupo).
  await prisma.presentacionFinal.create({
    data: {
      id: randomUUID(),
      grupoId: gEntregado.id,
      programaId: B.programa.id,
      urlPresentacion: 'https://example.com/presentacion-final-demo',
      entregadoPorId: est.e9.id,
      entregadoEn: fecha(-1),
    },
  });

  const programaDe = (p: (typeof PERFILES)[number]) => (p.enCierre ? B.programa.nombre : A.programa.nombre);
  return {
    empresa: empresa.nombre,
    programa: { id: A.programa.id, nombre: A.programa.nombre },
    programas: [A.programa, B.programa].map((p) => ({ id: p.id, nombre: p.nombre })),
    password,
    usuarios: [
      { email: fac1.email!, nombre: fac1.nombre, rol: 'facilitador', caso: 'facilitador', programa: null },
      { email: fac2.email!, nombre: fac2.nombre, rol: 'facilitador', caso: 'facilitador_2', programa: null },
      { email: cliente.email!, nombre: cliente.nombre, rol: 'cliente_admin', caso: 'cliente_admin', programa: null },
      ...PERFILES.map((p) => ({
        email: est[p.clave].email,
        nombre: est[p.clave].nombre,
        rol: 'estudiante' as const,
        caso: p.caso,
        programa: programaDe(p),
      })),
    ],
  };
}
