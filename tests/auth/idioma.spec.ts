/**
 * HU-24 B.3 — `PATCH auth/idioma`: cada usuario autenticado guarda SU idioma ('es' | 'pt').
 */
import 'reflect-metadata';
import { describe, it, expect, vi } from 'vitest';
import { GUARDS_METADATA } from '@nestjs/common/constants';

import { AuthController } from '../../apps/api/src/modules/auth/infrastructure/auth.controller';
import { AuthService } from '../../apps/api/src/modules/auth/application/auth.service';
import { JwtAuthGuard } from '../../apps/api/src/modules/auth/guards';

function build() {
  const prisma: any = { usuario: { update: vi.fn().mockResolvedValue({}) } };
  const authService = new AuthService(prisma, {} as any);
  const controller = new AuthController(authService, {} as any);
  return { controller, prisma };
}

const actor = { sub: 'u1', role: 'estudiante', empresaId: 'e1' } as any;

describe('PATCH auth/idioma', () => {
  it('guarda el idioma solo en actor.sub', async () => {
    const { controller, prisma } = build();
    const r = await controller.setIdioma(actor, { idioma: 'pt' });
    expect(prisma.usuario.update).toHaveBeenCalledTimes(1);
    expect(prisma.usuario.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { idioma: 'pt' } });
    expect(r).toEqual({ idioma: 'pt' });
  });

  it('ignora cualquier id que venga en el body: solo cuenta el JWT', async () => {
    const { controller, prisma } = build();
    await controller.setIdioma(actor, { idioma: 'es', usuarioId: 'otro' } as any);
    expect(prisma.usuario.update.mock.calls[0][0].where).toEqual({ id: 'u1' });
  });

  it.each(['en', '', undefined, null, 5])('idioma %s → VALIDATION_ERROR y no escribe', async (v) => {
    const { controller, prisma } = build();
    await expect(controller.setIdioma(actor, { idioma: v } as any)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    expect(prisma.usuario.update).not.toHaveBeenCalled();
  });

  it('exige JwtAuthGuard (sin JWT → 401)', () => {
    const guards: unknown[] = Reflect.getMetadata(GUARDS_METADATA, AuthController.prototype.setIdioma) ?? [];
    expect(guards).toContain(JwtAuthGuard);
  });
});
