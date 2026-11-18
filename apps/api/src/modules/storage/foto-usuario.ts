import type { S3Service } from './S3Service';

/** HU-18: vigencia de la URL firmada GET de la foto de perfil (el bucket es privado). */
export const FOTO_URL_EXPIRA_SEG = 3600;

type ConFoto = { fotoKey?: string | null };
type Firmador = Pick<S3Service, 'getPresignedGetUrl'> | undefined | null;

/**
 * Firma, UNA vez por key, las fotos de perfil. La firma es local (no llama a AWS) pero se
 * deduplica igualmente para no repetirla por cada programa/sesión en que aparece un facilitador.
 * Si S3 no está configurado o la firma falla, esa foto queda en `null` (no tumba el listado).
 */
async function firmarKeys(s3: Firmador, keys: Iterable<string | null | undefined>): Promise<Map<string, string | null>> {
  const mapa = new Map<string, string | null>();
  const unicas = new Set<string>();
  for (const k of keys) if (k) unicas.add(k);
  await Promise.all(
    [...unicas].map(async (key) => {
      try {
        mapa.set(key, s3 ? await s3.getPresignedGetUrl(key, FOTO_URL_EXPIRA_SEG) : null);
      } catch {
        mapa.set(key, null);
      }
    }),
  );
  return mapa;
}

function aplicar<T extends ConFoto>(u: T, mapa: Map<string, string | null>, conservarKey: boolean) {
  const { fotoKey, ...resto } = u;
  const fotoUrl = (fotoKey ? mapa.get(fotoKey) : null) ?? null;
  return conservarKey ? { ...resto, fotoKey: fotoKey ?? null, fotoUrl } : { ...resto, fotoUrl };
}

/**
 * Sustituye `fotoKey` por `fotoUrl` firmada. `fotoKey` NUNCA sale de aquí, salvo
 * `conservarKey` (solo para las respuestas del admin).
 */
export async function conFotoUrl<T extends ConFoto>(
  s3: Firmador,
  usuarios: T[],
  opts: { conservarKey?: true } = {},
): Promise<(T extends unknown ? Omit<T, 'fotoKey'> & { fotoUrl: string | null; fotoKey?: string | null } : never)[]> {
  const mapa = await firmarKeys(s3, usuarios.map((u) => u.fotoKey));
  return usuarios.map((u) => aplicar(u, mapa, !!opts.conservarKey)) as any;
}

/**
 * Igual que `conFotoUrl` pero para programas con `facilitadores: [{ usuario }]` (forma de Prisma):
 * junta TODAS las fotos de TODOS los programas y las firma en un solo lote deduplicado.
 */
export async function conFotoUrlEnProgramas<
  P extends { facilitadores?: { usuario: ConFoto & Record<string, any> }[] },
>(
  s3: Firmador,
  programas: P[],
): Promise<
  (Omit<P, 'facilitadores'> &
    (P extends { facilitadores: infer F } ? { facilitadores: any[] } : {}))[]
> {
  const keys: (string | null | undefined)[] = [];
  for (const p of programas) for (const f of p.facilitadores ?? []) keys.push(f.usuario?.fotoKey);
  const mapa = await firmarKeys(s3, keys);
  return programas.map((p) =>
    p.facilitadores
      ? { ...p, facilitadores: p.facilitadores.map((f) => ({ ...f, usuario: aplicar(f.usuario, mapa, false) })) }
      : p,
  ) as any;
}
