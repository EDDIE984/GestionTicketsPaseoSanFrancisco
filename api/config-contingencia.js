import crypto from 'node:crypto';
import { createServerSupabase } from './_supabase.js';
import { responderError, validarSupervisor, validarUsuarioActivo } from './_contingencia.js';

// Genera la configuración del día para el modo contingencia, sellada con
// Ed25519. El conector de impresora de cada PC la verifica con la clave
// pública y solo la acepta si es de la fecha actual.
//
// POST { tipo: 'diaria', usuario_id }               -> guardado automático (Layout)
// POST { tipo: 'respaldo', email, password }        -> archivo de respaldo (solo supervisor)
//
// Respuesta: { formato, version, fecha, datos: "<json>", firma: "<base64>" }
// Se firma el string exacto de `datos` para no depender de cómo se serialice.

const ZONA = 'America/Guayaquil';

function fechaEcuador(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONA,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function cargarClavePrivada() {
  const valor = process.env.CONTINGENCIA_PRIVATE_KEY;
  if (!valor) throw Object.assign(new Error('Falta CONTINGENCIA_PRIVATE_KEY en el servidor'), { status: 500 });
  const pem = valor.includes('BEGIN') ? valor.replace(/\\n/g, '\n') : Buffer.from(valor, 'base64').toString('utf8');
  return crypto.createPrivateKey(pem);
}

function claveRegistros(fecha) {
  const secreto = process.env.CONTINGENCIA_SECRET;
  if (!secreto) throw Object.assign(new Error('Falta CONTINGENCIA_SECRET en el servidor'), { status: 500 });
  return crypto.createHmac('sha256', secreto).update(`registros:${fecha}`).digest('hex');
}

export async function construirConfiguracion(supabase, { tipo, generadoPor }) {
  const fecha = fechaEcuador();
  const inicioDia = new Date(`${fecha}T00:00:00-05:00`).toISOString();
  const finDia = new Date(`${fecha}T23:59:59.999-05:00`).toISOString();

  const [eventos, locales, categorias, metodos, usuarios] = await Promise.all([
    supabase
      .from('eventos_campanas')
      .select(`
        id, nombre, fecha_inicio, fecha_fin, valor_minimo, valor_maximo, activo,
        evento_categorias(categoria_id),
        evento_reglas_calculo(id, categoria_id, aplica_todos, acumula_saldo, valor_minimo, valor_maximo, activo, evento_regla_locales(local_id)),
        evento_cupones(cupon_id, metodo_pago_id, cupones(id, nombre, numero))
      `)
      .eq('activo', true)
      .lte('fecha_inicio', finDia)
      .gte('fecha_fin', inicioDia)
      .order('nombre'),
    supabase.from('locales').select('id, nombre, categoria_id, activo').eq('activo', true).order('nombre'),
    supabase.from('categorias').select('id, nombre').order('nombre'),
    supabase.from('metodos_pago').select('id, nombre, activo').eq('activo', true).order('nombre'),
    supabase.from('usuarios').select('id, email, nombre, rol, password_hash').eq('activo', true),
  ]);

  const error = eventos.error || locales.error || categorias.error || metodos.error || usuarios.error;
  if (error) throw Object.assign(new Error('No se pudo leer la configuración del sistema'), { status: 500 });

  return {
    formato: 'paseo-contingencia-config',
    version: 1,
    tipo,
    fecha,
    generado_en: new Date().toISOString(),
    generado_por: generadoPor,
    eventos: eventos.data ?? [],
    locales: locales.data ?? [],
    categorias: categorias.data ?? [],
    metodos_pago: metodos.data ?? [],
    usuarios: usuarios.data ?? [],
    clave_registros: claveRegistros(fecha),
  };
}

export function sellarConfiguracion(config) {
  const datos = JSON.stringify(config);
  const firma = crypto.sign(null, Buffer.from(datos, 'utf8'), cargarClavePrivada()).toString('base64');
  return {
    formato: 'paseo-contingencia-config',
    version: 1,
    fecha: config.fecha,
    generado_en: config.generado_en,
    datos,
    firma,
  };
}

export default async function handler(request, response) {
  if (request.method !== 'POST') {
    return response.status(405).json({ message: 'Método no permitido' });
  }

  try {
    const supabase = createServerSupabase();
    const { tipo = 'diaria', usuario_id: usuarioId, email, password } = request.body ?? {};

    let generadoPor;
    if (tipo === 'respaldo') {
      const supervisor = await validarSupervisor(supabase, email, password);
      generadoPor = { id: supervisor.id, nombre: supervisor.nombre };
    } else if (tipo === 'diaria') {
      const usuario = await validarUsuarioActivo(supabase, usuarioId);
      generadoPor = { id: usuario.id, nombre: usuario.nombre };
    } else {
      return response.status(400).json({ message: 'Tipo de configuración inválido' });
    }

    const config = await construirConfiguracion(supabase, { tipo, generadoPor });
    response.setHeader('Cache-Control', 'no-store');
    return response.status(200).json(sellarConfiguracion(config));
  } catch (error) {
    return responderError(response, error);
  }
}
