/**
 * Los archivos de metodología se comparten por referencia entre plantilla,
 * versiones y actividades. Borrarlos desde un registro rompía a los demás
 * (prompt de Mapa de Oportunidades borrado en prod, 2026-12).
 */
import { describe, it, expect, vi } from 'vitest';
import { borrarArchivoMetodologiaSiHuerfano } from '../../apps/api/src/modules/methodology/infrastructure/borrarArchivoMetodologiaSiHuerfano';

function mocks(referencias = 0) {
  const count = vi.fn().mockResolvedValue(0);
  const prisma = {
    preguntaPlantilla: { count: vi.fn().mockResolvedValue(referencias) },
    preguntaActividad: { count },
    pasoPlantilla: { count },
    pasoActividad: { count },
  };
  const s3 = { deleteObject: vi.fn().mockResolvedValue(undefined) };
  return { prisma: prisma as any, s3: s3 as any };
}

describe('borrarArchivoMetodologiaSiHuerfano', () => {
  it('nunca borra archivos de plantilla, aunque no tengan referencias', async () => {
    const { prisma, s3 } = mocks(0);
    const r = await borrarArchivoMetodologiaSiHuerfano(
      prisma, s3, 'prod/plantillas/17205ba4/paso_3/pregunta_1/prompt/mapa-0c15.md', 'test');
    expect(r).toBe('conservado');
    expect(s3.deleteObject).not.toHaveBeenCalled();
  });

  it('conserva un archivo de actividad que otro registro aún referencia', async () => {
    const { prisma, s3 } = mocks(1);
    const r = await borrarArchivoMetodologiaSiHuerfano(
      prisma, s3, 'prod/vestas/mapa/paso_3/pregunta_1/prompt/p-1.md', 'test');
    expect(r).toBe('conservado');
    expect(s3.deleteObject).not.toHaveBeenCalled();
  });

  it('borra un archivo de actividad sin referencias', async () => {
    const { prisma, s3 } = mocks(0);
    const key = 'prod/vestas/mapa/paso_3/pregunta_1/prompt/p-1.md';
    const r = await borrarArchivoMetodologiaSiHuerfano(prisma, s3, key, 'test');
    expect(r).toBe('borrado');
    expect(s3.deleteObject).toHaveBeenCalledWith(key);
  });

  it('ignora paths estáticos y valores vacíos', async () => {
    const { prisma, s3 } = mocks(0);
    expect(await borrarArchivoMetodologiaSiHuerfano(prisma, s3, '/templates/x.md', 'test')).toBe('conservado');
    expect(await borrarArchivoMetodologiaSiHuerfano(prisma, s3, null, 'test')).toBe('conservado');
    expect(s3.deleteObject).not.toHaveBeenCalled();
  });

  it('no lanza si S3 falla', async () => {
    const { prisma, s3 } = mocks(0);
    s3.deleteObject.mockRejectedValue(new Error('AccessDenied'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await borrarArchivoMetodologiaSiHuerfano(prisma, s3, 'prod/e/a/p.md', 'test');
    expect(r).toBe('conservado');
  });
});
