import crypto from 'node:crypto';
import { createServerSupabase } from './_supabase.js';
import { responderError, validarUsuarioActivo } from './_contingencia.js';

// Subida de registros de contingencia (solo Admin).
// POST { usuario_id, archivos: [{ nombre, contenido }], simular }
//
// 1. Verifica la cadena HMAC de cada archivo (detecta líneas editadas o
//    borradas). Las líneas alteradas no se integran y van al reporte.
// 2. Llama la RPC importar_facturas_contingencia con service role. La RPC
//    ordena todo por fecha_registro, rechaza duplicadas y suma los sobrantes
//    al saldo. Con simular = true no escribe nada.

const HASH_INICIAL = 'INICIO';

function claveRegistros(fecha) {
  const secreto = process.env.CONTINGENCIA_SECRET;
  if (!secreto) throw Object.assign(new Error('Falta CONTINGENCIA_SECRET en el servidor'), { status: 500 });
  return crypto.createHmac('sha256', secreto).update(`registros:${fecha}`).digest('hex');
}

function hmacLinea(clave, hashAnterior, datos) {
  return crypto.createHmac('sha256', clave).update(`${hashAnterior}\n${datos}`, 'utf8').digest('hex');
}

function errorLinea(archivo, linea, motivo, registro = null) {
  return {
    archivo,
    linea,
    pc_id: registro?.pc_id ?? null,
    numero_factura: registro?.numero_factura ?? null,
    usuario: registro?.usuario_nombre ?? null,
    cedula: registro?.cliente?.cedula ?? null,
    cliente: registro ? `${registro.cliente?.nombre ?? ''} ${registro.cliente?.apellido ?? ''}`.trim() : null,
    monto_total: registro?.monto_total ?? null,
    tickets_impresos: registro?.total_entregables ?? null,
    fecha_registro: registro?.fecha_registro ?? null,
    estado: 'error',
    motivo,
    factura_id: null,
  };
}

// Devuelve { registros, errores } de un archivo .jsonl.
export function verificarArchivo(nombre, contenido, obtenerClave = claveRegistros) {
  const registros = [];
  const errores = [];
  const lineas = String(contenido ?? '').split('\n').filter((linea) => linea.trim());
  let hashPrevio = HASH_INICIAL;

  lineas.forEach((texto, indice) => {
    const numeroLinea = indice + 1;
    let linea;
    let registro;
    try {
      linea = JSON.parse(texto);
      registro = JSON.parse(linea.datos);
    } catch {
      errores.push(errorLinea(nombre, numeroLinea, 'Línea ilegible: el archivo fue modificado'));
      hashPrevio = null;
      return;
    }

    if (!registro?.config_fecha || !/^\d{4}-\d{2}-\d{2}$/.test(registro.config_fecha)) {
      errores.push(errorLinea(nombre, numeroLinea, 'Registro sin fecha de configuración válida', registro));
      hashPrevio = linea.hash;
      return;
    }

    const esperado = hmacLinea(obtenerClave(registro.config_fecha), linea.hash_anterior, linea.datos);
    if (esperado !== linea.hash) {
      errores.push(errorLinea(nombre, numeroLinea, 'El registro fue modificado después de imprimirse: no se integra', registro));
      hashPrevio = linea.hash;
      return;
    }

    if (hashPrevio !== null && linea.hash_anterior !== hashPrevio) {
      errores.push(errorLinea(
        nombre,
        numeroLinea,
        indice === 0
          ? 'Faltan registros al inicio del archivo (se borraron líneas)'
          : 'Se borró al menos un registro justo antes de esta línea',
        null,
      ));
    }

    registros.push({ archivo: nombre, linea: numeroLinea, registro });
    hashPrevio = linea.hash;
  });

  return { registros, errores, lineas: lineas.length };
}

export function aFormatoRpc({ archivo, linea, registro }) {
  return {
    archivo,
    linea,
    id_local: registro.id_local,
    pc_id: registro.pc_id,
    usuario_id: registro.usuario_id,
    evento_id: registro.evento_id,
    local_id: registro.local_id,
    numero_factura: registro.numero_factura,
    monto_total: registro.monto_total,
    fecha_emision: registro.fecha_emision,
    fecha_registro: registro.fecha_registro,
    total_entregables: registro.total_entregables,
    cliente: registro.cliente,
    regla: registro.regla,
    metodos: registro.metodos,
  };
}

export default async function handler(request, response) {
  if (request.method !== 'POST') {
    return response.status(405).json({ message: 'Método no permitido' });
  }

  try {
    const supabase = createServerSupabase();
    const { usuario_id: usuarioId, archivos, simular = true } = request.body ?? {};
    const admin = await validarUsuarioActivo(supabase, usuarioId, { soloAdmin: true });

    if (!Array.isArray(archivos) || archivos.length === 0) {
      return response.status(400).json({ message: 'Selecciona al menos un archivo de registros' });
    }

    const registros = [];
    const errores = [];
    const resumenArchivos = [];
    const vistos = new Set();

    for (const archivo of archivos) {
      const nombre = String(archivo?.nombre ?? 'registros.jsonl');
      const resultado = verificarArchivo(nombre, archivo?.contenido);
      resumenArchivos.push({ nombre, lineas: resultado.lineas });
      errores.push(...resultado.errores);
      for (const item of resultado.registros) {
        // El mismo archivo subido dos veces en el mismo lote no cuenta doble.
        if (vistos.has(item.registro.id_local)) continue;
        vistos.add(item.registro.id_local);
        registros.push(aFormatoRpc(item));
      }
    }

    const { data, error } = await supabase.rpc('importar_facturas_contingencia', {
      p_registros: registros,
      p_usuario_id: admin.id,
      p_archivos: resumenArchivos,
      p_simular: simular !== false,
      p_errores_previos: errores,
    });

    if (error) return response.status(400).json({ message: error.message });
    return response.status(200).json(data);
  } catch (error) {
    return responderError(response, error);
  }
}
