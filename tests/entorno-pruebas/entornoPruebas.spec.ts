/**
 * Entorno de pruebas — botón "Resetear datos de prueba" del admin.
 * El reset SOLO corre con APP_ENV=development|test y nunca con VERCEL_ENV=production; exige la
 * palabra de confirmación; conserva admins, catálogos globales y el log de auditoría.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import 'reflect-metadata';

import { EntornoPruebasController, CONFIRMACION_RESET } from '../../apps/api/src/modules/entorno-pruebas/interfaces/entorno-pruebas.controller';
import { borrarDatosDeNegocio } from '../../apps/api/src/modules/entorno-pruebas/application/borrar-datos';
import { permiteResetDePruebas } from '../../apps/api/src/shared/config/app-env';
import { ROLES_KEY } from '../../apps/api/src/modules/auth/guards';

const ADMIN = { sub: 'admin1', userId: 'admin1', role: 'danalytics_admin' as const, empresaId: null };

const ENV_ORIGINAL = { APP_ENV: process.env.APP_ENV, VERCEL_ENV: process.env.VERCEL_ENV };
function entorno(appEnv: string | undefined, vercelEnv?: string) {
  if (appEnv === undefined) delete process.env.APP_ENV;
  else process.env.APP_ENV = appEnv;
  if (vercelEnv === undefined) delete process.env.VERCEL_ENV;
  else process.env.VERCEL_ENV = vercelEnv;
}
afterEach(() => entorno(ENV_ORIGINAL.APP_ENV, ENV_ORIGINAL.VERCEL_ENV));

describe('permiteResetDePruebas', () => {
  it.each([
    ['development', undefined, true],
    ['test', 'preview', true],
    ['TEST', undefined, true],
    ['production', undefined, false],
    [undefined, undefined, false],
    ['staging', undefined, false],
    // Segunda barrera: aunque APP_ENV diga test, el deploy de producción de Vercel nunca resetea.
    ['test', 'production', false],
    ['development', 'production', false],
  ])('APP_ENV=%s VERCEL_ENV=%s → %s', (app, vercel, esperado) => {
    entorno(app, vercel);
    expect(permiteResetDePruebas()).toBe(esperado);
  });
});

describe('EntornoPruebasController', () => {
  function build() {
    const prisma = { $transaction: vi.fn() };
    return { controller: new EntornoPruebasController(prisma as any), prisma };
  }

  it('solo danalytics_admin', () => {
    expect(Reflect.getMetadata(ROLES_KEY, EntornoPruebasController)).toEqual(['danalytics_admin']);
  });

  it('GET informa si el botón se puede mostrar', () => {
    entorno('development');
    expect(build().controller.estado()).toEqual({ habilitado: true, appEnv: 'development' });
    entorno('production');
    expect(build().controller.estado()).toEqual({ habilitado: false, appEnv: 'production' });
    entorno(undefined);
    expect(build().controller.estado()).toEqual({ habilitado: false, appEnv: null });
  });

  it.each([['production'], [undefined]])('APP_ENV=%s → ENTORNO_NO_PERMITIDO sin tocar la BD', async (app) => {
    entorno(app);
    const { controller, prisma } = build();
    await expect(controller.reset({ confirmacion: CONFIRMACION_RESET }, ADMIN)).rejects.toMatchObject({ code: 'ENTORNO_NO_PERMITIDO', statusCode: 403 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('VERCEL_ENV=production aunque APP_ENV=test → ENTORNO_NO_PERMITIDO', async () => {
    entorno('test', 'production');
    const { controller, prisma } = build();
    await expect(controller.reset({ confirmacion: CONFIRMACION_RESET }, ADMIN)).rejects.toMatchObject({ code: 'ENTORNO_NO_PERMITIDO' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([[undefined], ['resetear'], ['RESET'], ['']])('confirmación %s → CONFIRMACION_INVALIDA sin tocar la BD', async (confirmacion) => {
    entorno('development');
    const { controller, prisma } = build();
    await expect(controller.reset({ confirmacion }, ADMIN)).rejects.toMatchObject({ code: 'CONFIRMACION_INVALIDA', statusCode: 400 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('borrarDatosDeNegocio', () => {
  let llamadas: string[];
  let tx: any;

  beforeEach(() => {
    llamadas = [];
    const modelo = (nombre: string, extra: Record<string, unknown> = {}) =>
      new Proxy(extra, {
        get: (obj, op: string) =>
          (obj[op] ??= vi.fn().mockImplementation((args?: unknown) => {
            llamadas.push(`${nombre}.${op}`);
            return Promise.resolve(op === 'findMany' ? [] : { count: 2, args });
          })),
      });
    tx = new Proxy(
      {
        usuario: modelo('usuario', {
          findMany: vi.fn().mockResolvedValue([{ id: 'admin1' }, { id: 'admin2' }]),
          deleteMany: vi.fn().mockImplementation((args: unknown) => (llamadas.push('usuario.deleteMany'), Promise.resolve({ count: 9, args }))),
          updateMany: vi.fn().mockImplementation((args: unknown) => (llamadas.push('usuario.updateMany'), Promise.resolve({ count: 2, args }))),
        }),
        programa: modelo('programa', {
          findMany: vi.fn().mockResolvedValue([{ id: 'p1' }, { id: 'p2' }]),
        }),
      } as Record<string, unknown>,
      { get: (obj, m: string) => (obj[m] ??= modelo(m)) },
    );
  });

  it('borra usuarios que no son admin y conserva a los admins', async () => {
    const r = await borrarDatosDeNegocio(tx);
    expect(tx.usuario.deleteMany).toHaveBeenCalledWith({ where: { id: { notIn: ['admin1', 'admin2'] } } });
    expect(tx.usuario.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['admin1', 'admin2'] } }, data: { empresaId: null, areaId: null } });
    expect(r).toEqual({ usuarios: 9, empresas: 2, programas: 2 });
  });

  it('solo borra las copias de plantillas por programa: las globales se conservan', async () => {
    await borrarDatosDeNegocio(tx);
    expect(tx.plantillaFormulario.deleteMany).toHaveBeenCalledWith({ where: { programaId: { not: null } } });
  });

  it('nunca toca el log de auditoría (append-only) ni los catálogos', async () => {
    await borrarDatosDeNegocio(tx);
    const tocados = new Set(llamadas.filter((l) => /deleteMany|updateMany/.test(l)).map((l) => l.split('.')[0]));
    for (const intocable of ['registroAcceso', 'role', 'plantillaActividad', 'pasoPlantilla', 'preguntaPlantilla', 'configuracionNotificacion', 'campoFormulario']) {
      expect(tocados.has(intocable)).toBe(false);
    }
  });

  it('respeta las FK: hijos antes que padres', async () => {
    await borrarDatosDeNegocio(tx);
    const pos = (l: string) => llamadas.indexOf(l);
    const antes = (a: string, b: string) => expect(pos(a), `${a} antes que ${b}`).toBeLessThan(pos(b));
    antes('respuestaFormulario.deleteMany', 'plantillaFormulario.deleteMany');
    antes('miembroGrupo.deleteMany', 'grupo.deleteMany');
    antes('sesionFormulario.deleteMany', 'sesion.deleteMany');
    antes('sesion.deleteMany', 'programa.deleteMany');
    antes('iniciativa.deleteMany', 'empresa.deleteMany');
    antes('programa.deleteMany', 'usuario.deleteMany');
    antes('usuarioCliente.deleteMany', 'usuario.deleteMany');
    antes('usuario.deleteMany', 'empresa.deleteMany');
    antes('usuario.updateMany', 'empresa.deleteMany');
  });
});
