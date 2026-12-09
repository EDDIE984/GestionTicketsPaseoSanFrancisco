export interface DatosCedula {
  cedula?: string;
  nombre?: string;
  genero?: string;
  lugarDomicilio?: string;
  calleDomicilio?: string;
  numeracionDomicilio?: string;
}

const consultaCedulaUrl = (import.meta.env.VITE_CONSULTA_CEDULA_URL as string | undefined) ?? '/api/consulta-cedula';

/** Errores que Registro distingue para mostrar el mensaje adecuado. */
export const CONSULTA_CEDULA_TIMEOUT = 'ConsultaCedulaTimeout';
export const CONSULTA_CEDULA_CANCELADA = 'ConsultaCedulaCancelada';

interface ConsultarCedulaOptions {
  /** Tiempo máximo de espera; al vencer se lanza ConsultaCedulaTimeout. */
  timeoutMs?: number;
  /** Señal externa (botón "Ingresar manualmente"); al abortar se lanza ConsultaCedulaCancelada. */
  signal?: AbortSignal;
}

export async function consultarCedula(
  cedula: string,
  { timeoutMs = 5000, signal }: ConsultarCedulaOptions = {}
): Promise<DatosCedula | null> {
  if (!consultaCedulaUrl) {
    throw new Error('ConsultaCedulaConfigMissing');
  }
  if (signal?.aborted) throw new Error(CONSULTA_CEDULA_CANCELADA);

  const url = new URL(consultaCedulaUrl, window.location.origin);
  url.searchParams.set('Cedula', cedula);

  const controller = new AbortController();
  let vencido = false;
  const timer = window.setTimeout(() => {
    vencido = true;
    controller.abort();
  }, timeoutMs);
  const cancelar = () => controller.abort();
  signal?.addEventListener('abort', cancelar, { once: true });

  try {
    const response = await fetch(url.toString(), { signal: controller.signal });
    if (!response.ok) {
      throw new Error(response.status === 504 ? CONSULTA_CEDULA_TIMEOUT : 'ConsultaCedulaRequestFailed');
    }

    const data = (await response.json()) as DatosCedula | { data?: DatosCedula } | null;
    if (!data) return null;

    return 'data' in data ? data.data ?? null : data;
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(vencido ? CONSULTA_CEDULA_TIMEOUT : CONSULTA_CEDULA_CANCELADA);
    }
    throw error;
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener('abort', cancelar);
  }
}
