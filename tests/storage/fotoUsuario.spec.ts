/**
 * HU-18: `conFotoUrl` firma las fotos de perfil en lote, sin duplicados y sin exponer `fotoKey`.
 */

import { describe, it, expect, vi } from 'vitest';

import {
  conFotoUrl,
  conFotoUrlEnProgramas,
} from '../../apps/api/src/modules/storage/foto-usuario';

function s3Mock() {
  return { getPresignedGetUrl: vi.fn(async (key: string, exp: number) => `https://s3.test/${key}?exp=${exp}`) };
}

describe('conFotoUrl', () => {
  it('firma con 3600 s, devuelve fotoUrl y NO expone fotoKey', async () => {
    const s3 = s3Mock();
    const [u] = await conFotoUrl(s3 as any, [{ id: 'a', nombre: 'Ana', fotoKey: 'k/a.jpg' }]);
    expect(s3.getPresignedGetUrl).toHaveBeenCalledWith('k/a.jpg', 3600);
    expect(u.fotoUrl).toBe('https://s3.test/k/a.jpg?exp=3600');
    expect(u).not.toHaveProperty('fotoKey');
    expect(u).toMatchObject({ id: 'a', nombre: 'Ana' });
  });

  it('sin foto → fotoUrl null y no firma', async () => {
    const s3 = s3Mock();
    const r = await conFotoUrl(s3 as any, [{ id: 'a', fotoKey: null }, { id: 'b' }]);
    expect(r.map((x) => x.fotoUrl)).toEqual([null, null]);
    expect(s3.getPresignedGetUrl).not.toHaveBeenCalled();
  });

  it('firma una sola vez por key aunque se repita el usuario', async () => {
    const s3 = s3Mock();
    const r = await conFotoUrl(s3 as any, [
      { id: 'a', fotoKey: 'k/a.jpg' },
      { id: 'a', fotoKey: 'k/a.jpg' },
      { id: 'b', fotoKey: 'k/b.jpg' },
    ]);
    expect(s3.getPresignedGetUrl).toHaveBeenCalledTimes(2);
    expect(r[0].fotoUrl).toBe(r[1].fotoUrl);
  });

  it('conservarKey mantiene fotoKey (solo para el admin)', async () => {
    const s3 = s3Mock();
    const [u] = await conFotoUrl(s3 as any, [{ id: 'a', fotoKey: 'k/a.jpg' }], { conservarKey: true });
    expect(u.fotoKey).toBe('k/a.jpg');
    expect(u.fotoUrl).toContain('k/a.jpg');
  });

  it('si firmar falla (S3 sin configurar) → fotoUrl null, no rompe el listado', async () => {
    const s3 = { getPresignedGetUrl: vi.fn().mockRejectedValue(new Error('S3 no configurado')) };
    const [u] = await conFotoUrl(s3 as any, [{ id: 'a', fotoKey: 'k/a.jpg' }]);
    expect(u.fotoUrl).toBeNull();
  });

  it('sin servicio S3 → fotoUrl null', async () => {
    const [u] = await conFotoUrl(undefined, [{ id: 'a', fotoKey: 'k/a.jpg' }]);
    expect(u.fotoUrl).toBeNull();
    expect(u).not.toHaveProperty('fotoKey');
  });
});

describe('conFotoUrlEnProgramas', () => {
  it('firma una vez por facilitador aunque esté en varios programas', async () => {
    const s3 = s3Mock();
    const fac = (id: string) => ({ usuario: { id, nombre: id, fotoKey: `k/${id}.jpg` } });
    const programas = [
      { id: 'p1', facilitadores: [fac('a'), fac('b')] },
      { id: 'p2', facilitadores: [fac('a')] },
      { id: 'p3', facilitadores: [] },
    ];
    const r = await conFotoUrlEnProgramas(s3 as any, programas);
    expect(s3.getPresignedGetUrl).toHaveBeenCalledTimes(2);
    expect(r[0].facilitadores[0].usuario.fotoUrl).toContain('k/a.jpg');
    expect(r[1].facilitadores[0].usuario.fotoUrl).toContain('k/a.jpg');
    expect(JSON.stringify(r)).not.toContain('fotoKey');
    expect(r[2].facilitadores).toEqual([]);
  });

  it('un programa sin la relación facilitadores pasa intacto', async () => {
    const s3 = s3Mock();
    const r = await conFotoUrlEnProgramas(s3 as any, [{ id: 'p1' } as any]);
    expect(r).toEqual([{ id: 'p1' }]);
  });
});
