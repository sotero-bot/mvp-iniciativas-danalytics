/**
 * HU-24 B.3 — al matricular con `locale`, se rellena `Usuario.idioma` solo si era null
 * (updateMany con `idioma: null` en el WHERE: nunca sobrescribe uno ya fijado).
 */
import { describe, it, expect, vi } from 'vitest';

import { AdminProgramasController } from '../../apps/api/src/modules/programas/interfaces/admin-programas.controller';

function build() {
  const prisma: any = {
    programa: { findUnique: vi.fn().mockResolvedValue({ id: 'p1', empresaId: 'e1' }) },
    usuario: {
      findUnique: vi.fn().mockResolvedValue({ id: 'u1', empresaId: 'e1', role: { slug: 'estudiante' } }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    participantePrograma: { create: vi.fn().mockResolvedValue({ id: 'part1' }) },
  };
  const magicLink: any = { createAndSend: vi.fn().mockResolvedValue(undefined) };
  const controller = new AdminProgramasController(prisma, magicLink, {} as any, {} as any);
  return { controller, prisma, magicLink };
}

describe('matricular → Usuario.idioma', () => {
  it("locale 'pt' rellena idioma solo si es null", async () => {
    const { controller, prisma } = build();
    await controller.matricular('p1', { usuarioId: 'u1', locale: 'pt', enviarInvitacion: false });
    expect(prisma.usuario.updateMany).toHaveBeenCalledWith({
      where: { id: 'u1', idioma: null },
      data: { idioma: 'pt' },
    });
  });

  it('sin locale no toca idioma', async () => {
    const { controller, prisma } = build();
    await controller.matricular('p1', { usuarioId: 'u1', enviarInvitacion: false });
    expect(prisma.usuario.updateMany).not.toHaveBeenCalled();
  });

  it('locale inválido no toca idioma', async () => {
    const { controller, prisma } = build();
    await controller.matricular('p1', { usuarioId: 'u1', locale: 'en' as any, enviarInvitacion: false });
    expect(prisma.usuario.updateMany).not.toHaveBeenCalled();
  });
});
