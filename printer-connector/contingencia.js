// Modo de contingencia sin internet.
//
// Sirve el aplicativo local en http://127.0.0.1:3010/contingencia y guarda,
// en una carpeta que la reinstalación NO borra:
//   config.json                         configuración sellada del día
//   estado.json                         mayor hora vista (detecta reloj atrasado)
//   registros-<PC>-<AAAA-MM-DD>.jsonl   facturas registradas sin internet
//
// Cada línea del .jsonl es { datos, hash_anterior, hash } donde
// hash = HMAC-SHA256(clave_registros_del_día, hash_anterior + "\n" + datos).
// El servidor (api/importar-contingencia.js) recalcula la cadena al subir el
// archivo: si alguien edita o borra una línea, se detecta.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ZONA = 'America/Guayaquil';
const TOLERANCIA_RELOJ_MS = 5 * 60 * 1000;
const DURACION_SESION_MS = 12 * 60 * 60 * 1000;
const HASH_INICIAL = 'INICIO';
const FACTURA_FORMAT_REGEX = /^\d{3}-\d{3}-\d{9}$/;

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

export function fechaEcuador(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONA,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function sha256Hex(texto) {
  return crypto.createHash('sha256').update(String(texto), 'utf8').digest('hex');
}

export function hmacLinea(clave, hashAnterior, datos) {
  return crypto.createHmac('sha256', clave).update(`${hashAnterior}\n${datos}`, 'utf8').digest('hex');
}

function ocultarCedula(cedula) {
  const valor = String(cedula ?? '');
  if (valor.length <= 3) return valor;
  return 'X'.repeat(valor.length - 3) + valor.slice(-3);
}

function formatearFechaHoraTicket(iso) {
  return new Date(iso).toLocaleString('es-EC', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function leerJson(archivo, porDefecto) {
  try {
    return JSON.parse(fs.readFileSync(archivo, 'utf8'));
  } catch {
    return porDefecto;
  }
}

function escribirJsonSeguro(archivo, valor) {
  const temporal = `${archivo}.tmp`;
  fs.writeFileSync(temporal, JSON.stringify(valor, null, 2));
  fs.renameSync(temporal, archivo);
}

function responder(response, status, payload, extraHeaders = {}) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  response.end(JSON.stringify(payload));
}

// Solo POST /contingencia/config se puede llamar desde la plataforma web
// (otro origen). Su seguridad es la firma Ed25519, no el origen.
const CORS_CONFIG = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Private-Network': 'true',
};

export function crearContingencia({ dataDir, publicDir, clavePublicaPath, createJob, readBody, log = console }) {
  fs.mkdirSync(dataDir, { recursive: true });

  const pcId = os.hostname();
  const archivoConfig = path.join(dataDir, 'config.json');
  const archivoEstado = path.join(dataDir, 'estado.json');
  const sesiones = new Map();

  let clavePublica = null;
  try {
    clavePublica = crypto.createPublicKey(fs.readFileSync(clavePublicaPath, 'utf8'));
  } catch {
    log.warn?.(`Contingencia: no se encontró la clave pública (${clavePublicaPath}). No se aceptarán configuraciones.`);
  }

  // ---------- Reloj ----------
  let estado = leerJson(archivoEstado, { max_visto: 0 });
  let ultimoGuardadoEstado = 0;

  function registrarHora() {
    const ahora = Date.now();
    if (ahora > (estado.max_visto ?? 0)) {
      estado.max_visto = ahora;
      if (ahora - ultimoGuardadoEstado > 60_000) {
        escribirJsonSeguro(archivoEstado, estado);
        ultimoGuardadoEstado = ahora;
      }
    }
  }

  function relojAtrasado() {
    return Date.now() < (estado.max_visto ?? 0) - TOLERANCIA_RELOJ_MS;
  }

  registrarHora();
  setInterval(registrarHora, 60_000).unref?.();

  // ---------- Configuración ----------
  function verificarSobre(sobre) {
    if (!clavePublica) throw new Error('El conector no tiene la clave pública de contingencia. Reinstala la consola POS.');
    if (!sobre || sobre.formato !== 'paseo-contingencia-config' || typeof sobre.datos !== 'string' || typeof sobre.firma !== 'string') {
      throw new Error('El archivo no es una configuración de contingencia válida');
    }
    const valida = crypto.verify(null, Buffer.from(sobre.datos, 'utf8'), clavePublica, Buffer.from(sobre.firma, 'base64'));
    if (!valida) throw new Error('La configuración fue modificada o no fue generada por el sistema');
    return JSON.parse(sobre.datos);
  }

  function cargarConfig() {
    const sobre = leerJson(archivoConfig, null);
    if (!sobre) return null;
    try {
      return verificarSobre(sobre);
    } catch {
      return null;
    }
  }

  // Motivo por el que no se puede registrar, o null si todo está bien.
  function motivoBloqueo(config = cargarConfig()) {
    if (relojAtrasado()) {
      return 'La fecha u hora de esta PC fue atrasada. Corrige la fecha y hora de Windows para continuar.';
    }
    if (!config) return 'Esta PC no tiene la configuración de contingencia. Carga el archivo de respaldo.';
    if (config.fecha !== fechaEcuador()) {
      return `La configuración guardada es del ${config.fecha.split('-').reverse().join('/')} y solo vale para ese día. Carga el archivo de respaldo de hoy.`;
    }
    if (new Date(config.generado_en).getTime() > Date.now() + TOLERANCIA_RELOJ_MS) {
      return 'La hora de esta PC es anterior a la de la configuración. Corrige la fecha y hora de Windows.';
    }
    return null;
  }

  function guardarConfig(sobre) {
    const config = verificarSobre(sobre);
    const hoy = fechaEcuador();
    if (config.fecha !== hoy) {
      throw new Error(`La configuración es del ${config.fecha} y hoy es ${hoy}. Solo se acepta la configuración del día.`);
    }
    if (new Date(config.generado_en).getTime() > Date.now() + TOLERANCIA_RELOJ_MS) {
      throw new Error('La fecha u hora de esta PC está atrasada respecto a la configuración.');
    }

    const actual = cargarConfig();
    if (actual && actual.fecha === config.fecha && new Date(actual.generado_en) >= new Date(config.generado_en)) {
      return { guardada: false, fecha: config.fecha, motivo: 'Ya hay una configuración igual o más reciente' };
    }

    escribirJsonSeguro(archivoConfig, sobre);
    return { guardada: true, fecha: config.fecha };
  }

  // ---------- Registros ----------
  function archivoRegistros(fecha) {
    const pcSeguro = pcId.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(dataDir, `registros-${pcSeguro}-${fecha}.jsonl`);
  }

  function leerLineas(fecha) {
    const archivo = archivoRegistros(fecha);
    if (!fs.existsSync(archivo)) return [];
    return fs
      .readFileSync(archivo, 'utf8')
      .split('\n')
      .filter((linea) => linea.trim())
      .map((linea) => JSON.parse(linea));
  }

  function listarArchivos() {
    return fs
      .readdirSync(dataDir)
      .filter((nombre) => nombre.startsWith('registros-') && nombre.endsWith('.jsonl'))
      .map((nombre) => {
        const ruta = path.join(dataDir, nombre);
        const lineas = fs.readFileSync(ruta, 'utf8').split('\n').filter((l) => l.trim()).length;
        const fecha = nombre.match(/(\d{4}-\d{2}-\d{2})\.jsonl$/)?.[1] ?? null;
        return { nombre, fecha, facturas: lineas };
      })
      .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  }

  function validarFactura(body, config) {
    const evento = (config.eventos ?? []).find((item) => item.id === body.evento_id);
    if (!evento) return 'Selecciona una campaña válida';
    const ahora = Date.now();
    if (ahora < new Date(evento.fecha_inicio).getTime() || ahora > new Date(evento.fecha_fin).getTime()) {
      return 'La campaña no está vigente en este momento';
    }
    if (!(config.locales ?? []).some((item) => item.id === body.local_id)) return 'Selecciona un local válido';

    const numero = String(body.numero_factura ?? '').trim();
    if (!FACTURA_FORMAT_REGEX.test(numero)) return 'El número de factura debe tener el formato 001-001-000000397';

    const monto = Number(body.monto_total);
    if (!Number.isFinite(monto) || monto <= 0) return 'Ingresa un monto válido';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.fecha_emision ?? ''))) return 'Ingresa la fecha de emisión';

    const cedula = String(body.cliente?.cedula ?? '').trim();
    if (!cedula) return 'Ingresa la cédula del cliente';
    if (!String(body.cliente?.nombre ?? '').trim()) return 'Ingresa el nombre del cliente';

    const metodos = Array.isArray(body.metodos) ? body.metodos : [];
    if (metodos.length === 0) return 'Agrega al menos un método de pago';
    const metodosValidos = new Set((config.metodos_pago ?? []).map((item) => item.id));
    if (metodos.some((m) => !metodosValidos.has(m.metodo_pago_id))) return 'Método de pago no válido';
    const totalMetodos = metodos.reduce((suma, m) => suma + Number(m.monto || 0), 0);
    if (Math.abs(totalMetodos - monto) > 0.009) return 'El total de los métodos de pago debe ser igual al monto de la factura';

    const totalEntregables = Number(body.total_entregables);
    const sumaEntregables = metodos.reduce((suma, m) => suma + Number(m.entregables_calculados || 0), 0);
    if (!Number.isInteger(totalEntregables) || totalEntregables < 0 || totalEntregables !== sumaEntregables) {
      return 'El cálculo de tickets no es consistente. Vuelve a calcular la factura.';
    }
    if (totalEntregables > 5000) return 'Cantidad de tickets fuera de rango';

    return null;
  }

  function registrarFactura(body, usuario) {
    const config = cargarConfig();
    const bloqueo = motivoBloqueo(config);
    if (bloqueo) throw Object.assign(new Error(bloqueo), { status: 409 });

    const error = validarFactura(body, config);
    if (error) throw Object.assign(new Error(error), { status: 400 });

    const fecha = config.fecha;
    const lineas = leerLineas(fecha);
    const numero = String(body.numero_factura).trim();
    const clave = `${numero}|${body.local_id}|${body.evento_id}`;
    const repetida = lineas.some((linea) => {
      const d = JSON.parse(linea.datos);
      return `${d.numero_factura}|${d.local_id}|${d.evento_id}` === clave;
    });
    if (repetida) {
      throw Object.assign(new Error(`La factura ${numero} ya fue registrada en esta PC para el mismo local y campaña`), { status: 409 });
    }

    const fechaRegistro = new Date().toISOString();
    const cliente = {
      cedula: String(body.cliente.cedula).trim(),
      nombre: String(body.cliente.nombre ?? '').trim(),
      apellido: String(body.cliente.apellido ?? '').trim(),
      direccion: String(body.cliente.direccion ?? '').trim(),
      telefono: String(body.cliente.telefono ?? '').trim(),
      correo: String(body.cliente.correo ?? '').trim(),
      genero: body.cliente.genero ? String(body.cliente.genero) : null,
    };

    const registro = {
      version: 1,
      id_local: crypto.randomUUID(),
      pc_id: pcId,
      config_fecha: config.fecha,
      config_generado_en: config.generado_en,
      usuario_id: usuario.id,
      usuario_nombre: usuario.nombre,
      evento_id: body.evento_id,
      local_id: body.local_id,
      numero_factura: numero,
      monto_total: Number(Number(body.monto_total).toFixed(2)),
      fecha_emision: body.fecha_emision,
      fecha_registro: fechaRegistro,
      total_entregables: Number(body.total_entregables),
      cliente,
      regla: {
        regla_calculo_id: body.regla?.regla_calculo_id ?? null,
        categoria_id_aplicada: body.regla?.categoria_id_aplicada ?? null,
        valor_minimo_aplicado: Number(body.regla?.valor_minimo_aplicado ?? 0),
        valor_maximo_aplicado: Number(body.regla?.valor_maximo_aplicado ?? 0),
        regla_calculo_origen: body.regla?.regla_calculo_origen ?? 'general',
        acumula_saldo_aplicado: body.regla?.acumula_saldo_aplicado !== false,
      },
      metodos: body.metodos.map((m) => ({
        metodo_pago_id: m.metodo_pago_id,
        metodo_pago_nombre: m.metodo_pago_nombre ?? null,
        monto: Number(Number(m.monto).toFixed(2)),
        cupon_id: m.cupon_id ?? null,
        cupon_nombre: m.cupon_nombre ?? null,
        cupon_numero: m.cupon_numero ?? null,
        entregables_calculados: Number(m.entregables_calculados ?? 0),
        sobrante: Number(Number(m.sobrante ?? 0).toFixed(2)),
      })),
    };

    const datos = JSON.stringify(registro);
    const hashAnterior = lineas.length ? lineas[lineas.length - 1].hash : HASH_INICIAL;
    const hash = hmacLinea(config.clave_registros, hashAnterior, datos);
    const archivo = archivoRegistros(fecha);

    const descriptor = fs.openSync(archivo, 'a');
    try {
      fs.writeSync(descriptor, `${JSON.stringify({ datos, hash_anterior: hashAnterior, hash })}\n`);
      fs.fsyncSync(descriptor);
    } finally {
      fs.closeSync(descriptor);
    }

    // Impresión: mismo formato de ticket que Registro.
    let jobId = null;
    if (registro.total_entregables > 0) {
      const nombre = `${cliente.nombre} ${cliente.apellido}`.trim();
      const tickets = Array.from({ length: registro.total_entregables }, (_, indice) => ({
        ticketNumero: `${numero}-${String(indice + 1).padStart(4, '0')}`,
        cedula: ocultarCedula(cliente.cedula),
        nombre,
        telefono: cliente.telefono,
        fechaHora: formatearFechaHoraTicket(fechaRegistro),
      }));
      jobId = createJob({ source: 'contingencia', tickets }).id;
    }

    return { registrado: true, id_local: registro.id_local, jobId, total_entregables: registro.total_entregables };
  }

  // ---------- Sesiones ----------
  function crearSesion(usuario) {
    const token = crypto.randomBytes(24).toString('hex');
    sesiones.set(token, { usuario, expira: Date.now() + DURACION_SESION_MS });
    return token;
  }

  function sesionDe(request) {
    const token = request.headers['x-contingencia-token'];
    if (!token || typeof token !== 'string') return null;
    const sesion = sesiones.get(token);
    if (!sesion || sesion.expira < Date.now()) {
      sesiones.delete(token);
      return null;
    }
    return sesion;
  }

  // El login solo exige una configuración auténtica (de cualquier fecha):
  // así, aunque la configuración ya no sea de hoy, se pueden descargar los
  // registros pendientes. Registrar facturas sí exige la configuración del día.
  function login({ email, password }) {
    const config = cargarConfig();
    if (!config) {
      throw Object.assign(new Error('Esta PC no tiene la configuración de contingencia. Carga el archivo de respaldo.'), { status: 409 });
    }

    const correo = String(email ?? '').trim().toLowerCase();
    const clave = String(password ?? '').trim();
    const usuario = (config.usuarios ?? []).find((item) => String(item.email).toLowerCase() === correo);
    if (!usuario || !clave || usuario.password_hash !== sha256Hex(clave)) {
      throw Object.assign(new Error('Correo o contraseña incorrectos'), { status: 401 });
    }

    const publico = { id: usuario.id, nombre: usuario.nombre, email: usuario.email, rol: usuario.rol };
    return { token: crearSesion(publico), usuario: publico };
  }

  // ---------- Estáticos ----------
  function servirEstatico(response, rutaRelativa) {
    const base = path.resolve(publicDir);
    const indice = path.join(base, 'contingencia.html');
    const destino = path.resolve(base, rutaRelativa || 'contingencia.html');
    if (destino !== base && !destino.startsWith(`${base}${path.sep}`)) {
      return responder(response, 403, { message: 'Ruta no permitida' });
    }
    const archivo = fs.existsSync(destino) && fs.statSync(destino).isFile() ? destino : indice;
    if (!fs.existsSync(archivo)) {
      response.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
      return response.end('El aplicativo de contingencia no está instalado en esta consola. Reinstala la consola POS.');
    }
    response.writeHead(200, {
      'Content-Type': TIPOS[path.extname(archivo)] ?? 'application/octet-stream',
      'Cache-Control': archivo === indice ? 'no-store' : 'public, max-age=31536000, immutable',
    });
    fs.createReadStream(archivo).pipe(response);
  }

  // ---------- Router ----------
  // Devuelve true si la ruta pertenece a contingencia (y ya respondió).
  async function handle(request, response, url) {
    if (url.pathname !== '/contingencia' && !url.pathname.startsWith('/contingencia/')) return false;
    registrarHora();

    const ruta = url.pathname.replace(/^\/contingencia\/?/, '');
    const metodo = request.method;

    try {
      if (ruta === 'config') {
        if (metodo === 'OPTIONS') {
          response.writeHead(204, CORS_CONFIG);
          response.end();
          return true;
        }
        if (metodo === 'POST') {
          const resultado = guardarConfig(await readBody(request));
          responder(response, 200, resultado, CORS_CONFIG);
          return true;
        }
      }

      // El resto solo se usa desde la propia página local (mismo origen).
      if (metodo === 'OPTIONS') {
        responder(response, 403, { message: 'No permitido' });
        return true;
      }

      if (metodo === 'GET' && ruta === 'api/estado') {
        const config = cargarConfig();
        const hoy = fechaEcuador();
        responder(response, 200, {
          pc_id: pcId,
          hoy,
          reloj_ok: !relojAtrasado(),
          bloqueo: motivoBloqueo(config),
          config: config
            ? { fecha: config.fecha, generado_en: config.generado_en, tipo: config.tipo, eventos: config.eventos?.length ?? 0 }
            : null,
          facturas_hoy: leerLineas(hoy).length,
        });
        return true;
      }

      if (metodo === 'POST' && ruta === 'api/login') {
        responder(response, 200, login(await readBody(request)));
        return true;
      }

      if (ruta.startsWith('api/')) {
        const sesion = sesionDe(request);
        if (!sesion) {
          responder(response, 401, { message: 'Tu sesión expiró. Ingresa de nuevo.' });
          return true;
        }

        if (metodo === 'POST' && ruta === 'api/logout') {
          sesiones.delete(request.headers['x-contingencia-token']);
          responder(response, 200, { ok: true });
          return true;
        }

        if (metodo === 'GET' && ruta === 'api/catalogo') {
          const config = cargarConfig();
          const bloqueo = motivoBloqueo(config);
          if (bloqueo) {
            responder(response, 409, { message: bloqueo });
            return true;
          }
          const { usuarios, clave_registros, ...catalogo } = config;
          responder(response, 200, { ...catalogo, usuario: sesion.usuario, pc_id: pcId });
          return true;
        }

        if (metodo === 'POST' && ruta === 'api/facturas') {
          responder(response, 201, registrarFactura(await readBody(request), sesion.usuario));
          return true;
        }

        if (metodo === 'GET' && ruta === 'api/facturas') {
          const fecha = url.searchParams.get('fecha') || fechaEcuador();
          const facturas = leerLineas(fecha).map((linea) => JSON.parse(linea.datos));
          responder(response, 200, { fecha, facturas });
          return true;
        }

        if (metodo === 'GET' && ruta === 'api/archivos') {
          responder(response, 200, { pc_id: pcId, archivos: listarArchivos() });
          return true;
        }

        if (metodo === 'GET' && ruta === 'api/registros') {
          const fecha = url.searchParams.get('fecha') || fechaEcuador();
          if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
            responder(response, 400, { message: 'Fecha inválida' });
            return true;
          }
          const archivo = archivoRegistros(fecha);
          if (!fs.existsSync(archivo)) {
            responder(response, 404, { message: 'No hay registros de esa fecha en esta PC' });
            return true;
          }
          response.writeHead(200, {
            'Content-Type': 'application/x-ndjson; charset=utf-8',
            'Content-Disposition': `attachment; filename="${path.basename(archivo)}"`,
            'Cache-Control': 'no-store',
          });
          fs.createReadStream(archivo).pipe(response);
          return true;
        }

        responder(response, 404, { message: 'Ruta no encontrada' });
        return true;
      }

      if (metodo === 'GET') {
        servirEstatico(response, ruta);
        return true;
      }

      responder(response, 404, { message: 'Ruta no encontrada' });
      return true;
    } catch (error) {
      const status = Number(error?.status) || 400;
      responder(response, status, { message: error instanceof Error ? error.message : 'Error en contingencia' }, ruta === 'config' ? CORS_CONFIG : {});
      return true;
    }
  }

  return { handle, pcId };
}
