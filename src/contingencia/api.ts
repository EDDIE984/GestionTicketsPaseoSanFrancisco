// Cliente de la API local del conector (mismo origen: 127.0.0.1:3010).
import type { ReglaCalculo } from '@/lib/calculo-tickets';

const BASE = '/contingencia';
const CLAVE_SESION = 'contingencia_sesion';

export interface UsuarioContingencia {
  id: string;
  nombre: string;
  email: string;
  rol: 'Admin' | 'Usuario';
}

export interface EventoContingencia {
  id: string;
  nombre: string;
  fecha_inicio: string;
  fecha_fin: string;
  valor_minimo: number;
  valor_maximo: number;
  activo: boolean;
  evento_categorias: Array<{ categoria_id: string }>;
  evento_reglas_calculo: ReglaCalculo[];
  evento_cupones: Array<{
    cupon_id: string;
    metodo_pago_id: string | null;
    cupones: { id: string; nombre: string; numero: number } | null;
  }>;
}

export interface Catalogo {
  fecha: string;
  generado_en: string;
  tipo: string;
  pc_id: string;
  usuario: UsuarioContingencia;
  eventos: EventoContingencia[];
  locales: Array<{ id: string; nombre: string; categoria_id: string; activo: boolean }>;
  categorias: Array<{ id: string; nombre: string }>;
  metodos_pago: Array<{ id: string; nombre: string; activo: boolean }>;
}

export interface EstadoLocal {
  pc_id: string;
  hoy: string;
  reloj_ok: boolean;
  bloqueo: string | null;
  config: { fecha: string; generado_en: string; tipo: string; eventos: number } | null;
  facturas_hoy: number;
}

export interface FacturaRegistrada {
  id_local: string;
  numero_factura: string;
  local_id: string;
  evento_id: string;
  monto_total: number;
  fecha_registro: string;
  total_entregables: number;
  usuario_nombre: string;
  cliente: { cedula: string; nombre: string; apellido: string };
}

export interface ArchivoRegistros {
  nombre: string;
  fecha: string | null;
  facturas: number;
}

export function leerSesion(): { token: string; usuario: UsuarioContingencia } | null {
  try {
    const valor = sessionStorage.getItem(CLAVE_SESION);
    return valor ? JSON.parse(valor) : null;
  } catch {
    return null;
  }
}

function guardarSesion(sesion: { token: string; usuario: UsuarioContingencia } | null) {
  try {
    if (sesion) sessionStorage.setItem(CLAVE_SESION, JSON.stringify(sesion));
    else sessionStorage.removeItem(CLAVE_SESION);
  } catch {
    // Sin almacenamiento: la sesión dura mientras la pestaña esté abierta.
  }
}

export class SesionExpiradaError extends Error {}

async function pedir<T>(ruta: string, opciones: RequestInit = {}): Promise<T> {
  const sesion = leerSesion();
  const response = await fetch(`${BASE}${ruta}`, {
    ...opciones,
    headers: {
      'Content-Type': 'application/json',
      ...(sesion ? { 'X-Contingencia-Token': sesion.token } : {}),
      ...opciones.headers,
    },
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && ruta !== '/api/login') {
    guardarSesion(null);
    throw new SesionExpiradaError(data.message || 'Tu sesión expiró');
  }
  if (!response.ok) throw new Error(data.message || 'No se pudo completar la operación');
  return data as T;
}

export const obtenerEstado = () => pedir<EstadoLocal>('/api/estado');

export async function iniciarSesion(email: string, password: string) {
  const sesion = await pedir<{ token: string; usuario: UsuarioContingencia }>('/api/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  guardarSesion(sesion);
  return sesion;
}

export async function cerrarSesion() {
  try {
    await pedir('/api/logout', { method: 'POST' });
  } finally {
    guardarSesion(null);
  }
}

export const obtenerCatalogo = () => pedir<Catalogo>('/api/catalogo');

export const registrarFactura = (factura: unknown) =>
  pedir<{ registrado: boolean; id_local: string; jobId: string | null; total_entregables: number }>('/api/facturas', {
    method: 'POST',
    body: JSON.stringify(factura),
  });

export const listarFacturas = (fecha?: string) =>
  pedir<{ fecha: string; facturas: FacturaRegistrada[] }>(`/api/facturas${fecha ? `?fecha=${fecha}` : ''}`);

export const listarArchivos = () => pedir<{ pc_id: string; archivos: ArchivoRegistros[] }>('/api/archivos');

export async function cargarArchivoRespaldo(archivo: File) {
  const texto = await archivo.text();
  let sobre: unknown;
  try {
    sobre = JSON.parse(texto);
  } catch {
    throw new Error('El archivo no es una configuración de contingencia válida');
  }
  return pedir<{ guardada: boolean; fecha: string; motivo?: string }>('/config', {
    method: 'POST',
    body: JSON.stringify(sobre),
  });
}

// Descarga con la sesión (el endpoint exige el token en el header).
export async function descargarRegistros(fecha: string) {
  const sesion = leerSesion();
  const response = await fetch(`${BASE}/api/registros?fecha=${fecha}`, {
    headers: sesion ? { 'X-Contingencia-Token': sesion.token } : {},
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.message || 'No se pudieron descargar los registros');
  }
  const nombre = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] ?? `registros-${fecha}.jsonl`;
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = nombre;
  document.body.appendChild(enlace);
  enlace.click();
  enlace.remove();
  URL.revokeObjectURL(url);
}
