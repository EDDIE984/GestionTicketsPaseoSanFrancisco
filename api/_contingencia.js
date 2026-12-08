import crypto from 'node:crypto';

// Único usuario autorizado para bloquear/desbloquear la plataforma y generar
// el archivo de respaldo. Debe coincidir con email_supervisor_contingencia()
// en supabase_contingencia.sql.
export const SUPERVISOR_EMAIL = (
  process.env.CONTINGENCIA_SUPERVISOR_EMAIL || 'edison.sosa@onewayec.com'
).trim().toLowerCase();

export function sha256Hex(text) {
  return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
}

function igualesSeguros(a, b) {
  const bufA = Buffer.from(String(a ?? ''), 'utf8');
  const bufB = Buffer.from(String(b ?? ''), 'utf8');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

// Valida correo + contraseña del supervisor contra la tabla usuarios.
// Devuelve el usuario o lanza un error con status.
export async function validarSupervisor(supabase, email, password) {
  const correo = String(email ?? '').trim().toLowerCase();
  const clave = String(password ?? '').trim();

  if (correo !== SUPERVISOR_EMAIL) {
    throw Object.assign(new Error(`Solo el usuario ${SUPERVISOR_EMAIL} puede realizar esta acción`), { status: 403 });
  }
  if (!clave) {
    throw Object.assign(new Error('Ingresa tu contraseña para confirmar'), { status: 400 });
  }

  const { data: usuario, error } = await supabase
    .from('usuarios')
    .select('id, nombre, email, password_hash, activo')
    .ilike('email', correo)
    .maybeSingle();

  if (error) throw Object.assign(new Error('No se pudo validar el usuario'), { status: 500 });
  if (!usuario || !usuario.activo || !igualesSeguros(usuario.password_hash, sha256Hex(clave))) {
    throw Object.assign(new Error('Contraseña incorrecta'), { status: 401 });
  }

  return usuario;
}

// Valida que el usuario exista, esté activo y (opcional) sea Admin.
export async function validarUsuarioActivo(supabase, usuarioId, { soloAdmin = false } = {}) {
  if (!usuarioId || typeof usuarioId !== 'string') {
    throw Object.assign(new Error('Sesión inválida'), { status: 401 });
  }

  const { data: usuario, error } = await supabase
    .from('usuarios')
    .select('id, nombre, email, rol, activo')
    .eq('id', usuarioId)
    .maybeSingle();

  if (error) throw Object.assign(new Error('No se pudo validar el usuario'), { status: 500 });
  if (!usuario || !usuario.activo) throw Object.assign(new Error('Usuario no autorizado'), { status: 401 });
  if (soloAdmin && usuario.rol !== 'Admin') {
    throw Object.assign(new Error('Solo un usuario administrador puede realizar esta acción'), { status: 403 });
  }

  return usuario;
}

export function responderError(response, error, fallback = 'Error interno') {
  const status = Number(error?.status) || 500;
  const message = error instanceof Error && error.message ? error.message : fallback;
  return response.status(status).json({ message });
}
