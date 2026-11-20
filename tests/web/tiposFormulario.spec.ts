/**
 * HU-25 §A — catálogo web de tipos de formulario
 * (apps/web/src/features/admin/tiposFormulario.ts): lista del form builder, tipos del
 * snapshot del programa (TIPOS_SNAPSHOT), obligatorios y múltiples (quiz), selección por
 * defecto al crear un programa y etiquetas i18n `formularios:tipos.*` en es/pt.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { TipoFormulario } from '@prisma/client';

import {
  TIPOS_FORMULARIO,
  TIPOS_SNAPSHOT,
  TIPOS_SNAPSHOT_MULTIPLES,
  TIPOS_SNAPSHOT_OBLIGATORIOS,
  defaultPlantillaSeleccion,
} from '../../apps/web/src/features/admin/tiposFormulario';
import { TIPOS_SNAPSHOT as TIPOS_SNAPSHOT_REEXPORT } from '../../apps/web/src/features/admin/programas.types';
import { TIPOS_OBLIGATORIOS_UNICOS, TIPOS_MULTIPLES_POR_PROGRAMA } from '../../apps/api/src/modules/formularios/application/copiar-plantilla';

const LOCALES = join(__dirname, '../../apps/web/src/i18n/locales');
const tipos = (lng: string) =>
  JSON.parse(readFileSync(join(LOCALES, lng, 'formularios.json'), 'utf8')).tipos as Record<string, string>;

const NUEVOS = ['descubrimiento', 'quiz', 'reto_ia', 'satisfaccion'];

describe('catálogo web de tipos de formulario (HU-25 §A)', () => {
  it('el form builder ofrece exactamente los valores del enum TipoFormulario de Prisma', () => {
    expect([...TIPOS_FORMULARIO].sort()).toEqual(Object.values(TipoFormulario).sort());
  });

  it('TIPOS_SNAPSHOT incluye los tipos nuevos y se re-exporta desde programas.types', () => {
    expect(TIPOS_SNAPSHOT).toEqual(expect.arrayContaining(NUEVOS));
    expect(TIPOS_SNAPSHOT_REEXPORT).toBe(TIPOS_SNAPSHOT);
  });

  it('obligatorios y múltiples coinciden con la copia por programa del backend', () => {
    expect([...TIPOS_SNAPSHOT_OBLIGATORIOS].sort()).toEqual([...TIPOS_OBLIGATORIOS_UNICOS].sort());
    expect([...TIPOS_SNAPSHOT_MULTIPLES].sort()).toEqual([...TIPOS_MULTIPLES_POR_PROGRAMA].sort());
  });

  it.each(['es', 'pt'])('locale %s tiene etiqueta tipos.* para cada tipo', (lng) => {
    const t = tipos(lng);
    for (const tipo of TIPOS_FORMULARIO) {
      expect({ tipo, etiqueta: typeof t[tipo] === 'string' && t[tipo].length > 0 }).toEqual({ tipo, etiqueta: true });
    }
  });
});

describe('defaultPlantillaSeleccion (HU-25 §A)', () => {
  const g = (id: string, tipoFormulario: string, version: number, activa: boolean) => ({
    id, tipoFormulario, nombre: id, version, activa,
  });

  it('elige la versión activa (o la más reciente) por tipo y nunca selecciona quiz (se copian todos)', () => {
    const sel = defaultPlantillaSeleccion([
      g('ini-v2', 'diagnostico_inicial', 2, false),
      g('ini-v1', 'diagnostico_inicial', 1, true),
      g('desc', 'descubrimiento', 1, true),
      g('sat-v2', 'satisfaccion', 2, false),
      g('sat-v1', 'satisfaccion', 1, false),
      g('quiz-a', 'quiz', 1, true),
      g('quiz-b', 'quiz', 1, true),
    ]);
    expect(sel).toEqual({ diagnostico_inicial: 'ini-v1', descubrimiento: 'desc', satisfaccion: 'sat-v2' });
  });
});
