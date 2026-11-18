/**
 * HU-10 — helper de URL externa (API) y su espejo web.
 * Lo reutilizan HU-19 (herramientas del programa) y HU-09 (video guía).
 */

import { describe, it, expect } from 'vitest';

import { validarUrlHttp, proveedorEnlace } from '../../apps/api/src/shared/utils/url-externa';
import {
  esUrlHttpValida,
  normalizarUrlHttp,
  proveedorEnlace as proveedorWeb,
} from '../../apps/web/src/shared/urlExterna';

describe('validarUrlHttp (API)', () => {
  it("'' / espacios / null / undefined → null", () => {
    expect(validarUrlHttp('', 'urlRecursos')).toBeNull();
    expect(validarUrlHttp('   ', 'urlRecursos')).toBeNull();
    expect(validarUrlHttp(null, 'urlRecursos')).toBeNull();
    expect(validarUrlHttp(undefined, 'urlRecursos')).toBeNull();
  });

  it('acepta http y https y recorta espacios', () => {
    expect(validarUrlHttp('  https://drive.google.com/drive/folders/abc  ', 'x')).toBe(
      'https://drive.google.com/drive/folders/abc',
    );
    expect(validarUrlHttp('http://ejemplo.com/a', 'x')).toBe('http://ejemplo.com/a');
  });

  it.each(['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'ftp://host/a', 'data:text/html,<b>', 'file:///etc/passwd'])(
    'rechaza el esquema no http(s): %s',
    (valor) => {
      expect(() => validarUrlHttp(valor, 'urlRecursos')).toThrowError(
        expect.objectContaining({ code: 'URL_INVALIDA', details: { campo: 'urlRecursos' } }),
      );
    },
  );

  it('rechaza texto suelto y URLs sin host', () => {
    expect(() => validarUrlHttp('hola mundo', 'urlGrabacion')).toThrowError(
      expect.objectContaining({ code: 'URL_INVALIDA', details: { campo: 'urlGrabacion' } }),
    );
    expect(() => validarUrlHttp('https://', 'x')).toThrowError(expect.objectContaining({ code: 'URL_INVALIDA' }));
  });

  it('el estado HTTP es 400', () => {
    try {
      validarUrlHttp('javascript:1', 'x');
    } catch (e: any) {
      expect(e.statusCode).toBe(400);
    }
  });
});

describe('proveedorEnlace (API)', () => {
  it.each([
    ['https://drive.google.com/drive/folders/abc', 'google_drive'],
    ['https://docs.google.com/spreadsheets/d/abc', 'google_drive'],
    ['https://acme.sharepoint.com/sites/x/Shared%20Documents', 'sharepoint'],
    ['https://acme-my.sharepoint.com/:f:/g/personal/x', 'sharepoint'],
    ['https://onedrive.live.com/?id=1', 'onedrive'],
    ['https://1drv.ms/f/s!abc', 'onedrive'],
    ['https://ejemplo.com/carpeta', 'otro'],
    ['https://evil.com/drive.google.com', 'otro'],
    ['https://drive.google.com.evil.com/x', 'otro'],
    ['no es url', 'otro'],
  ])('%s → %s', (url, esperado) => {
    expect(proveedorEnlace(url)).toBe(esperado);
  });
});

describe('espejo web', () => {
  it('se comporta igual que el de la API', () => {
    expect(normalizarUrlHttp('  https://acme.sharepoint.com/x ')).toBe('https://acme.sharepoint.com/x');
    expect(normalizarUrlHttp('')).toBeNull();
    expect(esUrlHttpValida('')).toBe(true); // vacío = campo opcional sin valor
    expect(esUrlHttpValida('https://x.com/a')).toBe(true);
    expect(esUrlHttpValida('javascript:alert(1)')).toBe(false);
    expect(esUrlHttpValida('ftp://x.com')).toBe(false);
    expect(esUrlHttpValida('hola mundo')).toBe(false);
    expect(proveedorWeb('https://acme.sharepoint.com/x')).toBe('sharepoint');
    expect(proveedorWeb('https://1drv.ms/f/abc')).toBe('onedrive');
    expect(proveedorWeb('https://docs.google.com/d/1')).toBe('google_drive');
    expect(proveedorWeb('https://otro.com')).toBe('otro');
  });
});
