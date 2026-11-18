/**
 * HU-24 A — `POST execution/:token/presign-ejemplo` era público (el controller del runner no tiene
 * guard), ignoraba el token y devolvía una URL de subida a S3 sin límites. Se eliminó: la subida
 * de ejemplos es solo del admin (`admin/actividades/:id/pasos/:pasoId/presign-ejemplo`).
 * Este test es la red para que nadie lo reintroduzca.
 */
import 'reflect-metadata';
import { describe, it, expect } from 'vitest';

import { ExecutionController } from '../../apps/api/src/modules/execution/interfaces/execution.controller';

describe('ExecutionController — presign-ejemplo eliminado (HU-24 A)', () => {
  it('no tiene el método presignEjemplo', () => {
    expect((ExecutionController.prototype as any).presignEjemplo).toBeUndefined();
  });

  it('ninguna ruta de Nest termina en presign-ejemplo', () => {
    const rutas = Object.getOwnPropertyNames(ExecutionController.prototype)
      .filter((n) => n !== 'constructor')
      .map((n) => Reflect.getMetadata('path', (ExecutionController.prototype as any)[n]))
      .filter((p): p is string => typeof p === 'string');
    expect(rutas.length).toBeGreaterThan(0); // sanity: la metadata se lee bien
    expect(rutas.filter((p) => p.includes('presign-ejemplo'))).toEqual([]);
  });

  it('conserva la descarga legítima del ejemplo (GET :token/pasos/:pasoId/ejemplo-url)', () => {
    expect(typeof ExecutionController.prototype.pasoEjemploUrl).toBe('function');
  });
});
