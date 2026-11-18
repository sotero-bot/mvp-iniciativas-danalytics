---
name: s3-key-naming
description: Convención del proyecto para construir keys de S3. Úsalo cada vez que generes una key S3 (uploads de ejemplos, plantillas, respuestas, evidencias, etc.) o expongas un prefijo nuevo. Aplica a todo código que invoque `S3Service.generateKey`, `getPresignedPutUrl`, o construya `Key` para `PutObjectCommand`.
---

# Convención de nombres en S3

## Regla

Cada segmento de un path S3 (lo que está entre `/`) debe ser:

- **minúsculas**
- **sin tildes ni diacríticos** (`á → a`, `ñ → n`)
- **espacios y cualquier caracter no `[a-z0-9]` → `_`**
- **sin `_` duplicados ni al inicio/fin**

Los `/` se usan únicamente como separadores de "carpeta", nunca dentro de un segmento.

## Cómo aplicarla

Usar siempre el helper `S3Service.slugifyPathSegment` (en `apps/api/src/modules/storage/S3Service.ts`). No re-implementar el regex en cada controlador.

```ts
import { S3Service } from '../../storage/S3Service';

const empresa = S3Service.slugifyPathSegment(empresaNombre) || 'empresa';
const actividad = S3Service.slugifyPathSegment(actividadNombre) || 'actividad';
const prefix = `${empresa}/${actividad}/paso_${paso.orden}/ejemplo`;
const key = this.s3.generateKey(prefix, body.filename);
```

Slugifica por segmento, nunca el path completo (los `/` se romperían).

Si el slug resulta vacío (ej. nombre de empresa solo con caracteres especiales), usar un fallback razonable (`'empresa'`, `'actividad'`, etc.) para evitar `//` en la key.

## Convención de paths

Las keys S3 se organizan por tipo de archivo:

### Archivo de ejemplo (admin sube por paso)

`<empresa>/<actividad>/paso_<orden>/ejemplo/<archivo>`

Usa el nombre de la **actividad** (ese flujo siempre está sobre una actividad concreta, no sobre una plantilla).

Ejemplo: `acme_corp/mapa_de_oportunidades/paso_3/ejemplo/1716928000-845.xlsx`

### Respuesta de usuario (file uploaded en el runner)

`<empresa>/<plantilla|actividad>/respuesta/<archivo>`

- Si la actividad viene de una plantilla (`plantillaOrigen`), usar el nombre de la **plantilla**.
- Si no, usar el nombre de la **actividad**.

Notas:
- **No** incluye iniciativa.
- **No** incluye paso, área, ni preguntaId. Todas las respuestas de la actividad/plantilla van bajo el mismo `respuesta/` y se distinguen por el sufijo único de `generateKey`.

Ejemplo: `metrocali/taller_mapa_oportunidades_analiticas/respuesta/1716928200-12345.xlsx`

### Prompt por pasos (admin sube por pregunta)

**Actividad:** `<empresa>/<actividad>/paso_<orden>/pregunta_<orden>/prompt/<archivo>`

Ejemplo: `acme_corp/mapa_de_oportunidades/paso_2/pregunta_1/prompt/instrucciones-<uuid>.pdf`

**Plantilla:** `plantillas/<plantilla.id>/paso_<orden>/pregunta_<orden>/prompt/<archivo>`

Usa el **ID** de la plantilla (no el nombre slugificado) para que la ruta sea estable aunque la plantilla se renombre.

Ejemplo: `plantillas/cm9x1234abcd/paso_1/pregunta_3/prompt/guia-<uuid>.docx`

### Foto de perfil de usuario (HU-18)

`<usuarios>/<usuarioId>/foto_perfil/<archivo>`, es decir, `[<S3_ROOT_PREFIX>/]usuarios/<usuarioId>/foto_perfil/<slug>-<uuid>.<ext>`

- Cuelga de `usuarios/` y **no** de `<empresa>/`: el facilitador no tiene empresa, y así sirve igual para cualquier rol si mañana se pide foto para otros.
- `<usuarioId>` va **sin slugificar** (los IDs no se slugifican). `usuarios` y `foto_perfil` son literales fijos en minúscula con `_`.
- Se construye con `generateKey`; cada subida genera una key nueva (sin problemas de caché):

```ts
const key = this.s3.generateKey(`usuarios/${usuario.id}/foto_perfil`, body.filename);
```

- Al **confirmar** la key en el `PATCH`, el servidor exige que empiece por `this.s3.withRoot(`usuarios/${id}/foto_perfil`) + '/'`: así un admin no puede apuntar a archivos de otro usuario ni a otro entorno.
- Solo `image/jpeg`, `image/png` y `image/webp`, máximo 2 MB. La URL firmada de PUT **no limita el tamaño**: el servidor lo comprueba con `S3Service.headObject` y borra el objeto si se pasa.
- Se guarda **solo la key** (`Usuario.fotoKey`). El bucket es privado: la foto se sirve con una URL firmada GET de 3600 s (`storage/foto-usuario.ts`) y `fotoKey` nunca sale fuera del admin.
- Al cambiar o quitar la foto se borra el objeto anterior (`deleteObject`).

Ejemplo: `dev/usuarios/3f1c9a52-7d1e-4b8e-9c44-0a1b2c3d4e5f/foto_perfil/retrato-<uuid>.jpg`

## Qué NO va por este flujo

- IDs/tokens (UUIDs, `accessToken`): no slugifies, son únicos por construcción.
- Nombres de archivo (`filename` del usuario): `generateKey` ya les añade un sufijo único y solo conserva la extensión, así que no necesitan slug aparte.
- Prefijos literales en código (`'ejemplos/plantillas'`): si son fijos, escríbelos directamente en lowercase con `_`.

## Carpeta raíz por entorno (`S3_ROOT_PREFIX`)

Cuando dev y prod comparten el mismo bucket, define la variable de entorno `S3_ROOT_PREFIX`:

```env
# .env (dev)
S3_ROOT_PREFIX=dev

# .env (prod)
S3_ROOT_PREFIX=prod
```

`generateKey` antepone automáticamente el prefijo: `dev/empresa/actividad/...`. Las keys guardadas en BD ya incluyen el prefijo — los demás métodos del servicio las usan tal cual. Backward-compatible: keys antiguas sin prefijo siguen funcionando.

## Por qué

- Compatibilidad: algunos clientes S3 son case-sensitive y los espacios complican URLs/CLI.
- Visibilidad: paths legibles al navegar el bucket desde consola.
- Idempotencia: dos nombres "Acme" y "ACME" no deben crear carpetas distintas.
