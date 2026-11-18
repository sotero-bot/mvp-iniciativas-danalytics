/**
 * HU-18: perfil del facilitador (título académico, teléfono y foto en S3), solo lo carga el admin.
 * S3 y Prisma van mockeados: no se llama a AWS ni a la base de datos.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import 'reflect-metadata';

import { AdminUsersController } from '../../apps/api/src/modules/users/interfaces/admin-users.controller';
import { S3Service } from '../../apps/api/src/modules/storage/S3Service';
import { ROLES_KEY } from '../../apps/api/src/modules/auth/guards/roles.decorator';

const MB = 1024 * 1024;

function build(opts: { role?: string; fotoKey?: string | null; head?: any } = {}) {
  const existing = {
    id: 'u1',
    nombre: 'Docente',
    email: 'd@x.com',
    username: 'd@x.com',
    empresaId: null,
    fotoKey: opts.fotoKey ?? null,
    role: { slug: opts.role ?? 'facilitador' },
  };
  const prisma = {
    usuario: {
      findUnique: vi.fn().mockResolvedValue(existing),
      update: vi.fn().mockImplementation(({ data }: any) =>
        Promise.resolve({ id: 'u1', role: existing.role, fotoKey: existing.fotoKey, ...data }),
      ),
    },
    role: { findUnique: vi.fn() },
  };
  // S3Service real (sin variables AWS: no tiene cliente) con los métodos de red espiados.
  const s3 = new S3Service();
  vi.spyOn(s3, 'getPresignedPutUrl').mockResolvedValue('https://s3.test/put');
  vi.spyOn(s3, 'getPresignedGetUrl').mockResolvedValue('https://s3.test/get');
  const deleteObject = vi.spyOn(s3, 'deleteObject').mockResolvedValue();
  const headObject = vi
    .spyOn(s3, 'headObject')
    .mockResolvedValue(opts.head === undefined ? { contentLength: 500 * 1024, contentType: 'image/jpeg' } : opts.head);
  const controller = new AdminUsersController(prisma as any, {} as any, undefined, s3);
  return { controller, prisma, s3, deleteObject, headObject };
}

const KEY_PROPIA = 'dev/usuarios/u1/foto_perfil/foto-11111111-1111-1111-1111-111111111111.jpg';

beforeEach(() => {
  process.env.S3_ROOT_PREFIX = 'dev';
});
afterEach(() => {
  delete process.env.S3_ROOT_PREFIX;
  vi.restoreAllMocks();
});

describe('HU-18 autorización', () => {
  it('AdminUsersController es solo danalytics_admin (cualquier otro rol → 403)', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AdminUsersController)).toEqual(['danalytics_admin']);
    // los endpoints nuevos no sobrescriben el rol de la clase
    for (const m of ['presignFoto', 'quitarFoto', 'update'] as const) {
      expect(Reflect.getMetadata(ROLES_KEY, AdminUsersController.prototype[m])).toBeUndefined();
    }
  });
});

describe('POST admin/usuarios/:id/presign-foto', () => {
  it('application/pdf → FOTO_FORMATO_INVALIDO', async () => {
    const { controller } = build();
    await expect(
      controller.presignFoto('u1', { filename: 'cv.pdf', contentType: 'application/pdf' }),
    ).rejects.toMatchObject({ code: 'FOTO_FORMATO_INVALIDO' });
  });

  it('extensión incoherente con el contentType → FOTO_FORMATO_INVALIDO', async () => {
    const { controller } = build();
    await expect(
      controller.presignFoto('u1', { filename: 'foto.pdf', contentType: 'image/jpeg' }),
    ).rejects.toMatchObject({ code: 'FOTO_FORMATO_INVALIDO' });
  });

  it('sobre un usuario estudiante → VALIDATION_ERROR', async () => {
    const { controller } = build({ role: 'estudiante' });
    await expect(
      controller.presignFoto('u1', { filename: 'a.jpg', contentType: 'image/jpeg' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('la key empieza por <root>/usuarios/<id>/foto_perfil/ y devuelve la URL de PUT', async () => {
    const { controller, s3 } = build();
    const r = await controller.presignFoto('u1', { filename: 'Mi Foto.PNG', contentType: 'image/png' });
    expect(r.key.startsWith('dev/usuarios/u1/foto_perfil/')).toBe(true);
    expect(r.key.endsWith('.PNG')).toBe(true);
    expect(r.uploadUrl).toBe('https://s3.test/put');
    expect(s3.getPresignedPutUrl).toHaveBeenCalledWith(r.key, 'image/png', 300);
  });

  it('usuario inexistente → USUARIO_NOT_FOUND', async () => {
    const { controller, prisma } = build();
    prisma.usuario.findUnique.mockResolvedValue(null);
    await expect(
      controller.presignFoto('u1', { filename: 'a.jpg', contentType: 'image/jpeg' }),
    ).rejects.toMatchObject({ code: 'USUARIO_NOT_FOUND' });
  });
});

describe('PATCH admin/usuarios/:id — fotoKey', () => {
  it('fotoKey de OTRO usuario → VALIDATION_ERROR, sin consultar S3 ni guardar', async () => {
    const { controller, prisma, headObject, deleteObject } = build();
    await expect(
      controller.update('u1', { fotoKey: 'dev/usuarios/u2/foto_perfil/x-1.jpg' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(headObject).not.toHaveBeenCalled();
    expect(deleteObject).not.toHaveBeenCalled();
    expect(prisma.usuario.update).not.toHaveBeenCalled();
  });

  it('fotoKey sin el prefijo raíz del entorno → VALIDATION_ERROR', async () => {
    const { controller, prisma } = build();
    await expect(
      controller.update('u1', { fotoKey: 'usuarios/u1/foto_perfil/x-1.jpg' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(prisma.usuario.update).not.toHaveBeenCalled();
  });

  it('objeto inexistente en S3 → VALIDATION_ERROR', async () => {
    const { controller, prisma } = build({ head: null });
    await expect(controller.update('u1', { fotoKey: KEY_PROPIA })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    expect(prisma.usuario.update).not.toHaveBeenCalled();
  });

  it('objeto de 3 MB → borra el objeto y lanza FOTO_DEMASIADO_GRANDE', async () => {
    const { controller, prisma, deleteObject } = build({ head: { contentLength: 3 * MB, contentType: 'image/png' } });
    await expect(controller.update('u1', { fotoKey: KEY_PROPIA })).rejects.toMatchObject({
      code: 'FOTO_DEMASIADO_GRANDE',
    });
    expect(deleteObject).toHaveBeenCalledWith(KEY_PROPIA);
    expect(prisma.usuario.update).not.toHaveBeenCalled();
  });

  it('objeto de exactamente 2 MB es válido', async () => {
    const { controller, prisma } = build({ head: { contentLength: 2 * MB, contentType: 'image/jpeg' } });
    await controller.update('u1', { fotoKey: KEY_PROPIA });
    expect(prisma.usuario.update.mock.calls[0][0].data.fotoKey).toBe(KEY_PROPIA);
  });

  it('el objeto subido no es una imagen permitida → borra y FOTO_FORMATO_INVALIDO', async () => {
    const { controller, deleteObject } = build({ head: { contentLength: 1000, contentType: 'application/pdf' } });
    await expect(controller.update('u1', { fotoKey: KEY_PROPIA })).rejects.toMatchObject({
      code: 'FOTO_FORMATO_INVALIDO',
    });
    expect(deleteObject).toHaveBeenCalledWith(KEY_PROPIA);
  });

  it('PATCH válido con foto previa: guarda la nueva y borra la anterior DESPUÉS de guardar', async () => {
    const anterior = 'dev/usuarios/u1/foto_perfil/vieja-22222222-2222-2222-2222-222222222222.png';
    const { controller, prisma, deleteObject } = build({ fotoKey: anterior });
    const orden: string[] = [];
    prisma.usuario.update.mockImplementation(({ data }: any) => {
      orden.push('update');
      return Promise.resolve({ id: 'u1', role: { slug: 'facilitador' }, ...data });
    });
    deleteObject.mockImplementation(async () => {
      orden.push('delete');
    });
    await controller.update('u1', { fotoKey: KEY_PROPIA });
    expect(prisma.usuario.update.mock.calls[0][0].data.fotoKey).toBe(KEY_PROPIA);
    expect(deleteObject).toHaveBeenCalledTimes(1);
    expect(deleteObject).toHaveBeenCalledWith(anterior);
    expect(orden).toEqual(['update', 'delete']);
  });

  it('si la misma fotoKey ya está guardada no la borra ni consulta S3', async () => {
    const { controller, deleteObject, headObject } = build({ fotoKey: KEY_PROPIA });
    await controller.update('u1', { fotoKey: KEY_PROPIA });
    expect(headObject).not.toHaveBeenCalled();
    expect(deleteObject).not.toHaveBeenCalled();
  });

  it('un fallo al borrar la foto anterior no tumba el PATCH', async () => {
    const { controller, deleteObject } = build({ fotoKey: 'dev/usuarios/u1/foto_perfil/v-1.png' });
    deleteObject.mockRejectedValue(new Error('S3 caído'));
    await expect(controller.update('u1', { fotoKey: KEY_PROPIA })).resolves.toBeDefined();
  });

  it('fotoKey en un usuario que no es facilitador → VALIDATION_ERROR', async () => {
    const { controller } = build({ role: 'estudiante' });
    await expect(controller.update('u1', { fotoKey: KEY_PROPIA })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });

  it('la respuesta incluye fotoUrl firmada (para la vista previa del admin)', async () => {
    const { controller } = build();
    const r: any = await controller.update('u1', { fotoKey: KEY_PROPIA });
    expect(r.fotoUrl).toBe('https://s3.test/get');
  });
});

describe('PATCH admin/usuarios/:id — título y teléfono', () => {
  it('teléfono con letras → VALIDATION_ERROR', async () => {
    const { controller, prisma } = build();
    await expect(controller.update('u1', { telefono: '300 abc 123' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    expect(prisma.usuario.update).not.toHaveBeenCalled();
  });

  it('teléfono de más de 30 caracteres → VALIDATION_ERROR', async () => {
    const { controller } = build();
    await expect(controller.update('u1', { telefono: '1'.repeat(31) })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });

  it('teléfono válido se guarda recortado; vacío → null', async () => {
    const { controller, prisma } = build();
    await controller.update('u1', { telefono: '  +57 (300) 123-4567 ' });
    expect(prisma.usuario.update.mock.calls[0][0].data.telefono).toBe('+57 (300) 123-4567');
    await controller.update('u1', { telefono: '   ' });
    expect(prisma.usuario.update.mock.calls[1][0].data.telefono).toBeNull();
  });

  it('tituloAcademico: recorta, máx. 120 y vacío → null', async () => {
    const { controller, prisma } = build();
    await controller.update('u1', { tituloAcademico: '  MSc. Ciencia de Datos ' });
    expect(prisma.usuario.update.mock.calls[0][0].data.tituloAcademico).toBe('MSc. Ciencia de Datos');
    await expect(controller.update('u1', { tituloAcademico: 'x'.repeat(121) })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await controller.update('u1', { tituloAcademico: '' });
    expect(prisma.usuario.update.mock.calls[1][0].data.tituloAcademico).toBeNull();
  });

  it('si no vienen los campos, no se tocan', async () => {
    const { controller, prisma } = build();
    await controller.update('u1', { nombre: 'Otro' });
    const data = prisma.usuario.update.mock.calls[0][0].data;
    expect(data).not.toHaveProperty('telefono');
    expect(data).not.toHaveProperty('tituloAcademico');
    expect(data).not.toHaveProperty('fotoKey');
  });

  it('el select admin expone tituloAcademico, telefono y fotoKey', async () => {
    const { controller, prisma } = build();
    await controller.update('u1', { nombre: 'Otro' });
    const select = prisma.usuario.update.mock.calls[0][0].select;
    expect(select).toMatchObject({ tituloAcademico: true, telefono: true, fotoKey: true });
  });
});

describe('DELETE admin/usuarios/:id/foto', () => {
  it('borra el objeto en S3 y deja fotoKey = null', async () => {
    const { controller, prisma, deleteObject } = build({ fotoKey: KEY_PROPIA });
    const r: any = await controller.quitarFoto('u1');
    expect(deleteObject).toHaveBeenCalledWith(KEY_PROPIA);
    expect(prisma.usuario.update.mock.calls[0][0].data).toEqual({ fotoKey: null });
    expect(r.fotoUrl).toBeNull();
  });

  it('sin foto no llama a S3', async () => {
    const { controller, deleteObject } = build({ fotoKey: null });
    await controller.quitarFoto('u1');
    expect(deleteObject).not.toHaveBeenCalled();
  });

  it('usuario inexistente → USUARIO_NOT_FOUND', async () => {
    const { controller, prisma } = build();
    prisma.usuario.findUnique.mockResolvedValue(null);
    await expect(controller.quitarFoto('u1')).rejects.toMatchObject({ code: 'USUARIO_NOT_FOUND' });
  });
});
