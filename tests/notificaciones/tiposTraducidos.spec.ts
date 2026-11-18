/**
 * HU-06 — todo valor de `TipoNotificacion` tiene traducción en el panel de notificaciones
 * (es y pt) y los 5 tipos nuevos son reenviables desde el panel.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { TipoNotificacion } from '@prisma/client';

const leer = (lng: string) =>
  JSON.parse(readFileSync(`apps/web/src/i18n/locales/${lng}/admin.json`, 'utf8')).notificaciones.tipos as Record<string, string>;

describe('tipos de notificación en el panel admin', () => {
  for (const lng of ['es', 'pt']) {
    it(`${lng}: hay traducción para cada TipoNotificacion`, () => {
      const tipos = leer(lng);
      for (const t of Object.values(TipoNotificacion)) expect(tipos[t], `${lng}:${t}`).toBeTruthy();
    });
  }

  it('REENVIABLES incluye los 5 tipos de HU-06', () => {
    const src = readFileSync('apps/web/src/features/admin/AdminNotificacionesPage.tsx', 'utf8');
    for (const t of ['recordatorio_formularios', 'recordatorio_seguimiento_reto', 'recordatorio_entrega_reto', 'aviso_facilitador_reto_proximo', 'aviso_facilitador_reto_iniciado']) {
      expect(src).toContain(`'${t}'`);
    }
  });
});
