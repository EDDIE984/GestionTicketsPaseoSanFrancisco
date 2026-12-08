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

export async function fetchBloqueoContingencia() {
  const response = await fetch('/api/contingencia-bloqueo');
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || 'No se pudo consultar el estado de contingencia');
  return data as { estado: EstadoContingencia; historial: HistorialContingencia[]; supervisor: string };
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
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || 'No se pudo generar la configuración de contingencia');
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

export class ContingenciaSinLotesError extends Error {}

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
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (data.code === 'SIN_LOTES') throw new ContingenciaSinLotesError(data.message);
    throw new Error(data.message || 'No se pudo cambiar el estado de contingencia');
  }
  return data as { estado: EstadoContingencia };
}
