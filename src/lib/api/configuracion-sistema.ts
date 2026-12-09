import { supabase } from '@/lib/supabase';
import type { ConfiguracionSistema } from '@/lib/types';

const SELECT_COLUMNS = 'consulta_cedula_activa, consulta_cedula_timeout_segundos, updated_at';

export const TIMEOUT_CEDULA_MIN_SEGUNDOS = 2;
export const TIMEOUT_CEDULA_MAX_SEGUNDOS = 15;

export const CONFIGURACION_SISTEMA_DEFAULT: ConfiguracionSistema = {
  consulta_cedula_activa: false,
  consulta_cedula_timeout_segundos: 5,
  updated_at: null,
};

/**
 * Lee la configuración general. Si la tabla aún no existe o la consulta falla,
 * devuelve los valores por defecto (consulta de cédula desactivada) para que
 * Registro siga funcionando.
 */
export async function fetchConfiguracionSistema(): Promise<ConfiguracionSistema> {
  const { data, error } = await supabase
    .from('configuracion_sistema')
    .select(SELECT_COLUMNS)
    .eq('id', 1)
    .maybeSingle();

  if (error || !data) return { ...CONFIGURACION_SISTEMA_DEFAULT };
  return data as ConfiguracionSistema;
}

export async function saveConfiguracionSistema(
  values: Pick<ConfiguracionSistema, 'consulta_cedula_activa' | 'consulta_cedula_timeout_segundos'>,
  usuarioId?: string
): Promise<ConfiguracionSistema> {
  const { data, error } = await supabase
    .from('configuracion_sistema')
    .upsert({
      id: 1,
      ...values,
      updated_at: new Date().toISOString(),
      updated_by: usuarioId ?? null,
    })
    .select(SELECT_COLUMNS)
    .single();

  if (error) throw error;
  return data as ConfiguracionSistema;
}
