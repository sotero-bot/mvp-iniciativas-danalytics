/**
 * HU-06: cadencias de los recordatorios, con override por variable de entorno.
 * (No van en `ConfiguracionNotificacion`: esa tabla guarda listas de correos, no números.)
 */
export interface CadenciasRecordatorios {
  formulariosDias: number;
  seguimientoDias: number;
  entregaDias: number;
  /** Antelación (días) con la que se avisa al facilitador de que el reto empieza. */
  avisoRetoProximoDias: number;
}

function diasDe(valor: string | undefined, porDefecto: number): number {
  const n = Number(valor);
  return valor !== undefined && Number.isFinite(n) && n > 0 ? n : porDefecto;
}

export function leerCadencias(env: Record<string, string | undefined> = process.env): CadenciasRecordatorios {
  return {
    formulariosDias: diasDe(env.RECORDATORIO_FORMULARIOS_DIAS, 3),
    seguimientoDias: diasDe(env.RECORDATORIO_SEGUIMIENTO_DIAS, 7),
    entregaDias: diasDe(env.RECORDATORIO_ENTREGA_DIAS, 3),
    avisoRetoProximoDias: diasDe(env.AVISO_RETO_PROXIMO_DIAS, 7),
  };
}
