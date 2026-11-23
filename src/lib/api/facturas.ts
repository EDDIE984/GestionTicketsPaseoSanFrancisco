import { supabase } from '@/lib/supabase';
import type { Factura, FacturaMetodoPago, FacturaVista } from '@/lib/types';

export async function createFactura(
  facturaData: Omit<Factura, 'id' | 'fecha_registro' | 'tickets_impresos' | 'tickets_impresos_at'>,
  metodosPago: Array<Omit<FacturaMetodoPago, 'id' | 'factura_id'>>
): Promise<Factura> {
  const { data: factura, error: facturaError } = await supabase
    .from('facturas')
    .insert(facturaData)
    .select()
    .single();
  if (facturaError) throw facturaError;

  if (metodosPago.length > 0) {
    const rows = metodosPago.map((m) => ({ ...m, factura_id: factura.id }));
    const { error: metodosError } = await supabase
      .from('factura_metodos_pago')
      .insert(rows);
    if (metodosError) throw metodosError;
  }

  return factura;
}

export async function marcarFacturasComoImpresas(facturaIds: string[]): Promise<void> {
  if (facturaIds.length === 0) return;

  const { data: impresas, error: fetchError } = await supabase
    .from('facturas')
    .select('numero_factura')
    .in('id', facturaIds)
    .eq('tickets_impresos', true);

  if (fetchError) throw fetchError;

  if (impresas && impresas.length > 0) {
    const numeros = impresas.map((factura) => factura.numero_factura).join(', ');
    throw new Error(`Los tickets de la factura ${numeros} ya fueron impresos`);
  }

  const { error } = await supabase
    .from('facturas')
    .update({
      tickets_impresos: true,
      tickets_impresos_at: new Date().toISOString(),
    })
    .in('id', facturaIds);

  if (error) throw error;
}

export async function marcarFacturasComoNoImpresas(facturaIds: string[]): Promise<void> {
  if (facturaIds.length === 0) return;

  const { error } = await supabase
    .from('facturas')
    .update({
      tickets_impresos: false,
      tickets_impresos_at: null,
    })
    .in('id', facturaIds);

  if (error) throw error;
}

export async function reversarFacturasRegistro(params: {
  facturaIds: string[];
  usuarioId: string;
  motivo?: string;
}): Promise<{
  reverso_id: string;
  facturas_reversadas: number;
  numeros_factura: string[];
}> {
  const { facturaIds, usuarioId, motivo } = params;
  if (facturaIds.length === 0) throw new Error('No hay facturas para reversar');

  const { data, error } = await supabase.rpc('reversar_facturas_registro', {
    p_factura_ids: facturaIds,
    p_usuario_id: usuarioId,
    p_motivo: motivo?.trim() || null,
  });

  if (error) throw error;
  return data as {
    reverso_id: string;
    facturas_reversadas: number;
    numeros_factura: string[];
  };
}

export async function existsFacturaByNumero(
  numeroFactura: string,
  localId: string,
  eventoId: string
): Promise<boolean> {
  const { data, error } = await supabase
    .from('facturas')
    .select('id')
    .eq('numero_factura', numeroFactura)
    .eq('local_id', localId)
    .eq('evento_id', eventoId)
    .maybeSingle();

  if (error) throw error;
  return Boolean(data);
}

export async function countFacturasByEventoId(eventoId: string): Promise<number> {
  const { count, error } = await supabase
    .from('facturas')
    .select('id', { count: 'exact', head: true })
    .eq('evento_id', eventoId);

  if (error) throw error;
  return count ?? 0;
}

export async function deleteFacturasByEventoId(eventoId: string): Promise<number> {
  const { data, error } = await supabase
    .from('facturas')
    .delete()
    .eq('evento_id', eventoId)
    .select('id');

  if (error) throw error;
  return (data ?? []).length;
}

export async function fetchFacturasDelDia(): Promise<FacturaVista[]> {
  const today = new Date().toISOString().split('T')[0];
  const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0];

  const { data, error } = await supabase
    .from('facturas')
    .select(`
      *,
      clientes(*),
      eventos_campanas(nombre, valor_minimo),
      locales(nombre),
      usuarios(nombre, email),
      factura_metodos_pago(
        *,
        metodos_pago(nombre),
        cupones(nombre)
      )
    `)
    .gte('fecha_registro', `${today}T00:00:00`)
    .lt('fecha_registro', `${tomorrow}T00:00:00`)
    .order('fecha_registro', { ascending: false });

  if (error) throw error;
  return data as FacturaVista[];
}

export async function fetchEventosActivos() {
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from('eventos_campanas')
    .select(`
      id, nombre, fecha_inicio, fecha_fin, valor_minimo, valor_maximo, activo,
      evento_categorias(categoria_id),
      evento_reglas_calculo(id, categoria_id, aplica_todos, acumula_saldo, valor_minimo, valor_maximo, activo, evento_regla_locales(local_id)),
      evento_cupones(cupon_id, metodo_pago_id, cupones(id, nombre, numero))
    `)
    .eq('activo', true)
    .lte('fecha_inicio', now)
    .gte('fecha_fin', now)
    .order('nombre');
  if (error) throw error;
  return data as Array<{
    id: string;
    nombre: string;
    fecha_inicio: string;
    fecha_fin: string;
    valor_minimo: number;
    valor_maximo: number;
    activo: boolean;
    evento_categorias: Array<{
      categoria_id: string;
    }>;
    evento_reglas_calculo: Array<{
      id: string;
      categoria_id: string;
      aplica_todos: boolean;
      acumula_saldo: boolean;
      evento_regla_locales: Array<{ local_id: string }>;
      valor_minimo: number;
      valor_maximo: number;
      activo: boolean;
    }>;
    evento_cupones: Array<{
      cupon_id: string;
      metodo_pago_id: string | null;
      cupones: { id: string; nombre: string; numero: number };
    }>;
  }>;
}

// ============================================================
// Administración de facturas (Configuración > Facturas)
// ============================================================

export interface EventoVigencia {
  activo: boolean;
  fecha_inicio: string;
  fecha_fin: string;
}

export function esCampaniaVigente(evento: EventoVigencia | null | undefined, ahora = new Date()): boolean {
  if (!evento || !evento.activo) return false;
  const inicio = new Date(evento.fecha_inicio).getTime();
  const fin = new Date(evento.fecha_fin).getTime();
  const now = ahora.getTime();
  return Number.isFinite(inicio) && Number.isFinite(fin) && now >= inicio && now <= fin;
}

export const LIMITE_FACTURAS_ADMIN = 500;

export interface FiltrosFacturasAdmin {
  eventoId?: string;
  localId?: string;
  /** Fecha local YYYY-MM-DD (inclusive) */
  desde?: string;
  /** Fecha local YYYY-MM-DD (inclusive) */
  hasta?: string;
  ticketsImpresos?: boolean;
}

export interface FacturaAdmin extends Factura {
  clientes: { nombre: string; apellido: string; cedula: string } | null;
  eventos_campanas: ({ nombre: string } & EventoVigencia) | null;
  locales: { nombre: string } | null;
  usuarios: { nombre: string } | null;
  factura_metodos_pago: Array<{
    id: string;
    monto: number;
    metodos_pago: { nombre: string } | null;
    cupones: { nombre: string } | null;
  }>;
}

function inicioDiaLocalISO(fecha: string, diasExtra = 0): string {
  const [anio, mes, dia] = fecha.split('-').map(Number);
  return new Date(anio, mes - 1, dia + diasExtra).toISOString();
}

export async function fetchFacturasAdmin(filtros: FiltrosFacturasAdmin): Promise<FacturaAdmin[]> {
  let query = supabase
    .from('facturas')
    .select(`
      *,
      clientes(nombre, apellido, cedula),
      eventos_campanas(nombre, activo, fecha_inicio, fecha_fin),
      locales(nombre),
      usuarios(nombre),
      factura_metodos_pago(
        id,
        monto,
        metodos_pago(nombre),
        cupones(nombre)
      )
    `)
    .order('fecha_registro', { ascending: false })
    .limit(LIMITE_FACTURAS_ADMIN);

  if (filtros.eventoId) query = query.eq('evento_id', filtros.eventoId);
  if (filtros.localId) query = query.eq('local_id', filtros.localId);
  if (filtros.desde) query = query.gte('fecha_registro', inicioDiaLocalISO(filtros.desde));
  if (filtros.hasta) query = query.lt('fecha_registro', inicioDiaLocalISO(filtros.hasta, 1));
  if (filtros.ticketsImpresos !== undefined) query = query.eq('tickets_impresos', filtros.ticketsImpresos);

  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as FacturaAdmin[];
}

export interface CalculoSaldoPosterior {
  numero_factura: string;
  fecha: string;
  saldo_anterior: { antes: number; despues: number };
  saldo_nuevo: { antes: number; despues: number };
  tickets: number;
  ajustado_a_cero: boolean;
}

export interface CalculoSaldoMetodo {
  metodo_pago_id: string | null;
  metodo_pago_nombre: string;
  saldo_actual: number;
  factura: { saldo_anterior: number; saldo_nuevo: number; aporte: number; tickets: number };
  posteriores: CalculoSaldoPosterior[];
  saldo_final: number;
}

export interface CalculoEliminacionFactura {
  simulacion: boolean;
  numero_factura: string;
  cliente: string | null;
  monto_total: number;
  total_entregables: number;
  tickets_impresos: boolean;
  metodos: CalculoSaldoMetodo[];
  reverso_id: string | null;
}

async function llamarEliminarFacturaAdmin(params: {
  facturaId: string;
  usuarioId: string;
  motivo?: string;
  simular: boolean;
}): Promise<CalculoEliminacionFactura> {
  const { data, error } = await supabase.rpc('eliminar_factura_admin', {
    p_factura_id: params.facturaId,
    p_usuario_id: params.usuarioId,
    p_motivo: params.motivo?.trim() || null,
    p_simular: params.simular,
  });
  if (error) throw new Error(error.message);
  return data as CalculoEliminacionFactura;
}

export function simularEliminacionFactura(facturaId: string, usuarioId: string) {
  return llamarEliminarFacturaAdmin({ facturaId, usuarioId, simular: true });
}

export function eliminarFacturaAdmin(params: { facturaId: string; usuarioId: string; motivo: string }) {
  return llamarEliminarFacturaAdmin({ ...params, simular: false });
}
