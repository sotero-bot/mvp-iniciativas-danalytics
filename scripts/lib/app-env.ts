/**
 * Re-exporta la resolución del entorno (APP_ENV) que vive en el API, para que scripts y servidor
 * usen exactamente la misma regla. Ver apps/api/src/shared/config/app-env.ts.
 */
export * from '../../apps/api/src/shared/config/app-env';
