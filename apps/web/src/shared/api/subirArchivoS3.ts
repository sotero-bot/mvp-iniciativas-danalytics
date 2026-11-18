import { ApiError, fetchWithErrorMapping } from './fetchWithErrorMapping';

/**
 * Subida directa a S3 en tres pasos: presign (POST al API) → PUT del navegador → devuelve la key.
 * El llamador confirma luego la key con su propio PATCH.
 *
 * HU-18: solo lo usa la foto de perfil. Las otras copias del patrón (presentación de sesión, etc.)
 * se migrarán en un refactor aparte.
 *
 * El `Content-Type` del PUT debe coincidir con el firmado en el presign (S3 lo rechaza si no).
 */
export async function subirArchivoS3({
  presignUrl,
  file,
  extraBody,
}: {
  presignUrl: string;
  file: File;
  extraBody?: Record<string, unknown>;
}): Promise<{ key: string }> {
  const contentType = file.type || 'application/octet-stream';
  const presign = await fetchWithErrorMapping(presignUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...extraBody, filename: file.name, contentType }),
  }).then((r) => r.json() as Promise<{ uploadUrl: string; key: string }>);

  let put: Response;
  try {
    put = await fetch(presign.uploadUrl, { method: 'PUT', headers: { 'Content-Type': contentType }, body: file });
  } catch (err) {
    throw new ApiError({ code: 'S3_UPLOAD_FAILED', message: (err as Error)?.message }, 0);
  }
  if (!put.ok) throw new ApiError({ code: 'S3_UPLOAD_FAILED' }, put.status);
  return { key: presign.key };
}
