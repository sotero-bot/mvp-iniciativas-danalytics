/**
 * HU-25 §A — catálogo de tipos de formulario
 * (apps/api/src/modules/formularios/application/tipos-formulario.ts).
 *
 * Todo valor del enum `TipoFormulario` debe estar clasificado como individual o grupal, para
 * que un tipo nuevo no quede fuera de los listados del estudiante, los pendientes, la ficha y
 * los recordatorios sin que nadie lo note.
 */

import { describe, it, expect } from 'vitest';
import { TipoFormulario } from '@prisma/client';

import {
  TIPOS_GRUPALES,
  TIPOS_INDIVIDUALES,
} from '../../apps/api/src/modules/formularios/application/tipos-formulario';

describe('Catálogo de tipos de formulario (HU-25 §A)', () => {
  it('el enum incluye los tipos nuevos de HU-25', () => {
    expect(Object.values(TipoFormulario)).toEqual(
      expect.arrayContaining(['descubrimiento', 'quiz', 'reto_ia', 'satisfaccion']),
    );
  });

  it('descubrimiento, quiz, reto_ia y satisfaccion son individuales (una respuesta por estudiante)', () => {
    for (const tipo of ['descubrimiento', 'quiz', 'reto_ia', 'satisfaccion'] as const) {
      expect(TIPOS_INDIVIDUALES).toContain(tipo);
      expect(TIPOS_GRUPALES).not.toContain(tipo);
    }
  });

  it('cada valor del enum es individual o grupal, nunca ambos ni ninguno', () => {
    for (const tipo of Object.values(TipoFormulario)) {
      const enIndividual = TIPOS_INDIVIDUALES.includes(tipo);
      const enGrupal = TIPOS_GRUPALES.includes(tipo);
      expect({ tipo, clasificado: enIndividual !== enGrupal }).toEqual({ tipo, clasificado: true });
    }
  });

  it('bitacora y plantilla_proyecto siguen siendo grupales', () => {
    expect([...TIPOS_GRUPALES].sort()).toEqual(['bitacora', 'plantilla_proyecto']);
  });
});
