import { supabase } from '@/lib/supabase';
import { guardarConfigContingenciaEnConector } from '@/lib/api/pos-printer';

// Único usuario que puede bloquear/desbloquear la plataforma y generar el
// archivo de respaldo. El servidor lo vuelve a validar con su contraseña.
export const SUPERVISOR_CONTINGENCIA_EMAIL = 'edison.sosa@onewayec.com';

export function esSupervisorContingencia(email: string | null | undefined) {
  return (email ?? '').trim().toLowerCase() === SUPERVISOR_CONTINGENCIA_EMAIL;
}

export interface EstadoContingencia {
  activo: boolean;
  activado_por?: string | null;
  activado_en?: string | null;
  motivo?: string | null;
  desactivado_por?: string | null;
  desactivado_en?: string | null;
  motivo_desactivacion?: string | null;
}

export interface HistorialContingencia {
  id: string;
  accion: 'activar' | 'desactivar';
  motivo: string | null;
  forzado: boolean;
  created_at: string;
  usuarios: { nombre: string; email: string } | null;
}

// Lectura directa (RLS permite SELECT). Si la tabla aún no existe (SQL sin
// ejecutar), se asume que no hay contingencia para no bloquear la operación.
export async function fetchEstadoContingencia(): Promise<EstadoContingencia> {
  const { data, error } = await supabase.from('estado_contingencia').select('*').maybeSingle();
  if (error || !data) return { activo: false };
  return data as EstadoContingencia;
}

export class ContingenciaSinLotesError extends Error {}

export const MENSAJE_API_NO_DISPONIBLE =
  'Las funciones del servidor (/api) no están disponibles. En local ejecuta "npx vercel dev" en lugar de "npm run dev".';

// Con "npm run dev" Vite no ejecuta /api: responde 404, o 200 con el código
// fuente del archivo. Solo se acepta una respuesta JSON real.
async function leerRespuestaApi(response: Response): Promise<Record<string, any>> {
  const tipo = response.headers.get('content-type') ?? '';
  if (!tipo.includes('application/json')) throw new Error(MENSAJE_API_NO_DISPONIBLE);
  const data = await response.json().catch(() => null);
  if (!data || typeof data !== 'object') throw new Error(MENSAJE_API_NO_DISPONIBLE);
  return data;
}

export async function fetchBloqueoContingencia() {
  const response = await fetch('/api/contingencia-bloqueo');
  const data = await leerRespuestaApi(response);
  if (!response.ok) throw new Error(data.message || 'No se pudo consultar el estado de contingencia');
  return {
    estado: (data.estado ?? { activo: false }) as EstadoContingencia,
    historial: (Array.isArray(data.historial) ? data.historial : []) as HistorialContingencia[],
    supervisor: String(data.supervisor ?? SUPERVISOR_CONTINGENCIA_EMAIL),
  };
}

export interface ConfigContingenciaSellada {
  formato: 'paseo-contingencia-config';
  version: number;
  fecha: string;
  generado_en: string;
  datos: string;
  firma: string;
}

async function pedirConfigContingencia(body: Record<string, unknown>) {
  const response = await fetch('/api/config-contingencia', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await leerRespuestaApi(response);
  if (!response.ok) throw new Error(data.message || 'No se pudo generar la configuración de contingencia');
  if (!data.datos || !data.firma) throw new Error('La configuración recibida del servidor no es válida');
  return data as ConfigContingenciaSellada;
}

// Guardado automático: pide la configuración del día y la entrega al conector
// de impresora de esta PC. Si no hay conector o no hay internet, no hace nada.
export async function sincronizarConfigContingencia(usuarioId: string) {
  const config = await pedirConfigContingencia({ tipo: 'diaria', usuario_id: usuarioId });
  return guardarConfigContingenciaEnConector(config);
}

// Archivo de respaldo (solo supervisor): se descarga para enviarlo al
// administrador, que lo carga en la PC desde el aplicativo de contingencia.
export async function descargarRespaldoContingencia(email: string, password: string) {
  const config = await pedirConfigContingencia({ tipo: 'respaldo', email, password });
  const blob = new Blob([JSON.stringify(config)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = `contingencia-configuracion-${config.fecha}.json`;
  document.body.appendChild(enlace);
  enlace.click();
  enlace.remove();
  URL.revokeObjectURL(url);
  return config;
}

export interface DetalleImportacion {
  archivo: string | null;
  linea: number | null;
  pc_id: string | null;
  numero_factura: string | null;
  local?: string | null;
  evento?: string | null;
  usuario: string | null;
  cedula: string | null;
  cliente: string | null;
  monto_total: number | null;
  tickets_impresos: number | null;
  fecha_registro: string | null;
  estado: 'integrada' | 'duplicada' | 'error';
  motivo: string | null;
  factura_id: string | null;
}

export interface ResultadoImportacion {
  simulacion: boolean;
  lote_id: string | null;
  integradas: number;
  duplicadas: number;
  errores: number;
  detalle: DetalleImportacion[];
  facturas_por_cliente: Record<string, string[]>;
}

export async function importarRegistrosContingencia(params: {
  usuarioId: string;
  archivos: Array<{ nombre: string; contenido: string }>;
  simular: boolean;
}) {
  const response = await fetch('/api/importar-contingencia', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ usuario_id: params.usuarioId, archivos: params.archivos, simular: params.simular }),
  });
  const data = await leerRespuestaApi(response);
  if (!response.ok) throw new Error(data.message || 'No se pudieron procesar los registros');
  return data as unknown as ResultadoImportacion;
}

export interface LoteContingencia {
  id: string;
  created_at: string;
  integradas: number;
  duplicadas: number;
  errores: number;
  archivos: Array<{ nombre: string; lineas: number }>;
  resultado: DetalleImportacion[];
  usuarios: { nombre: string } | null;
}

export async function fetchLotesContingencia(): Promise<LoteContingencia[]> {
  const { data, error } = await supabase
    .from('lotes_contingencia')
    .select('id, created_at, integradas, duplicadas, errores, archivos, resultado, usuarios(nombre)')
    .order('created_at', { ascending: false })
    .limit(30);
  if (error) return [];
  return (data ?? []) as unknown as LoteContingencia[];
}


export async function cambiarBloqueoContingencia(params: {
  email: string;
  password: string;
  accion: 'activar' | 'desactivar';
  motivo?: string;
  forzar?: boolean;
}) {
  const response = await fetch('/api/contingencia-bloqueo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await leerRespuestaApi(response);
  if (!response.ok) {
    if (data.code === 'SIN_LOTES') throw new ContingenciaSinLotesError(data.message);
    throw new Error(data.message || 'No se pudo cambiar el estado de contingencia');
  }
  return { estado: (data.estado ?? { activo: false }) as EstadoContingencia };
}
