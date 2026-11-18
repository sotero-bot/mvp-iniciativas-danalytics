/**
 * HU-24 B.1 — `sesionesADesbloquearEnVentana`: el cron corre una vez al día (vercel.json), así que
 * la ventana es de 26 h (24 h + 2 h de solape), no de 1 h.
 */
import { describe, it, expect } from 'vitest';

import {
  VENTANA_MS,
  sesionesADesbloquearEnVentana,
} from '../../apps/api/src/modules/notificaciones/application/material-ventana';

const HORA = 60 * 60 * 1000;
const now = new Date('2026-11-17T08:00:00Z');
const haceHoras = (h: number) => new Date(now.getTime() - h * HORA);

describe('sesionesADesbloquearEnVentana', () => {
  it('la ventana es de 26 h', () => {
    expect(VENTANA_MS).toBe(26 * HORA);
  });

  it('desbloqueada hace 3 h → entra', () => {
    const r = sesionesADesbloquearEnVentana([{ id: 'a', materialDesbloqueoEn: haceHoras(3) }], now);
    expect(r.map((s) => s.id)).toEqual(['a']);
  });

  it('desbloqueada hace 25 h → entra (solape)', () => {
    const r = sesionesADesbloquearEnVentana([{ id: 'a', materialDesbloqueoEn: haceHoras(25) }], now);
    expect(r).toHaveLength(1);
  });

  it('desbloqueada hace 27 h → no entra', () => {
    const r = sesionesADesbloquearEnVentana([{ id: 'a', materialDesbloqueoEn: haceHoras(27) }], now);
    expect(r).toHaveLength(0);
  });

  it('desbloqueo futuro → no entra', () => {
    const r = sesionesADesbloquearEnVentana([{ id: 'a', materialDesbloqueoEn: haceHoras(-1) }], now);
    expect(r).toHaveLength(0);
  });

  it('sin fecha de desbloqueo → no entra; el límite exacto (now) sí', () => {
    const r = sesionesADesbloquearEnVentana(
      [
        { id: 'sin', materialDesbloqueoEn: null },
        { id: 'ahora', materialDesbloqueoEn: now },
      ],
      now,
    );
    expect(r.map((s) => s.id)).toEqual(['ahora']);
  });
});
