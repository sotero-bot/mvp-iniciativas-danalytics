/**
 * HU-24 B.1: el cron `material-disponible` corre UNA vez al día (vercel.json, "0 8 * * *"), no cada
 * hora. Ventana = 24 h + 2 h de solape (por si una ejecución se retrasa o se relanza a mano); el
 * solape lo cubre el dedupe por sesión (`NotificacionEmail.sesionId`).
 */
export const VENTANA_MS = 26 * 60 * 60 * 1000;

/** Sesiones cuyo `materialDesbloqueoEn` cae en `[now - ventanaMs, now]`. Función pura. */
export function sesionesADesbloquearEnVentana<T extends { materialDesbloqueoEn: Date | null }>(
  sesiones: T[],
  now: Date,
  ventanaMs: number = VENTANA_MS,
): T[] {
  const desde = now.getTime() - ventanaMs;
  const hasta = now.getTime();
  return sesiones.filter((s) => {
    if (!s.materialDesbloqueoEn) return false;
    const t = s.materialDesbloqueoEn.getTime();
    return t >= desde && t <= hasta;
  });
}
