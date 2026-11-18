/**
 * HU-09 — `parseVideoUrl` (API) y su espejo web. Se construye sobre la validación http(s)
 * de HU-10: no http(s) → null; http(s) no YouTube → enlace; YouTube con ID válido → embed
 * por youtube-nocookie.com.
 */
import { describe, it, expect } from 'vitest';

import { parseVideoUrl as parseApi } from '../../apps/api/src/shared/utils/video-url';
import { parseVideoUrl as parseWeb } from '../../apps/web/src/shared/videoUrl';

const ID = 'dQw4w9WgXcQ';
const EMBED = `https://www.youtube-nocookie.com/embed/${ID}`;

describe.each([
  ['API', parseApi],
  ['web', parseWeb],
])('parseVideoUrl (%s)', (_nombre, parse) => {
  it.each([
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtube.com/watch?v=${ID}`,
    `https://m.youtube.com/watch?v=${ID}`,
    `https://youtu.be/${ID}`,
    `https://www.youtube.com/embed/${ID}`,
    `https://www.youtube-nocookie.com/embed/${ID}`,
    `https://www.youtube.com/shorts/${ID}`,
    `  https://youtu.be/${ID}  `,
  ])('reconoce %s', url => {
    expect(parse(url)).toEqual({ tipo: 'youtube', id: ID, embedUrl: EMBED });
  });

  it.each([
    `https://youtu.be/${ID}?t=42`,
    `https://youtu.be/${ID}?si=abcDEF123`,
    `https://www.youtube.com/watch?v=${ID}&t=10s&list=PL123&si=xyz`,
    `https://www.youtube.com/watch?list=PL123&v=${ID}`,
  ])('ignora parámetros extra: %s', url => {
    expect(parse(url)).toEqual({ tipo: 'youtube', id: ID, embedUrl: EMBED });
  });

  it('un ID que no cumple /^[A-Za-z0-9_-]{11}$/ → enlace, no embed', () => {
    for (const url of [
      'https://youtu.be/corto',
      'https://www.youtube.com/watch?v=demasiadolargo123',
      'https://www.youtube.com/watch?v=abc$%^&*()_',
      'https://www.youtube.com/watch',
      'https://www.youtube.com/embed/"><script>',
    ]) {
      expect(parse(url)).toEqual({ tipo: 'enlace', url });
    }
  });

  it('hosts engañosos → enlace', () => {
    for (const url of [
      `https://youtube.com.evil.com/watch?v=${ID}`,
      `https://evil.com/youtu.be/${ID}`,
      `https://notyoutube.com/watch?v=${ID}`,
      `https://youtu.be.evil.com/${ID}`,
      `https://evil.com/watch?v=${ID}&u=youtube.com`,
    ]) {
      expect(parse(url)).toEqual({ tipo: 'enlace', url });
    }
  });

  it('http(s) que no es YouTube → enlace (URL recortada)', () => {
    expect(parse('  https://drive.google.com/file/d/abc/view  ')).toEqual({
      tipo: 'enlace',
      url: 'https://drive.google.com/file/d/abc/view',
    });
  });

  it.each(['javascript:alert(1)', 'ftp://host/video.mp4', 'data:text/html,<b>', 'texto suelto', '', '   ', null, undefined])(
    'no http(s) → null: %s',
    valor => {
      expect(parse(valor as any)).toBeNull();
    },
  );
});
