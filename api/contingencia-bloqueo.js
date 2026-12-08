import { createServerSupabase } from './_supabase.js';
import { responderError, SUPERVISOR_EMAIL, validarSupervisor } from './_contingencia.js';

// GET  -> estado del bloqueo + historial (lectura).
// POST -> { email, password, accion: 'activar' | 'desactivar', motivo, forzar }
//         Solo el supervisor (edison.sosa@onewayec.com) con su contraseña.
export default async function handler(request, response) {
  let supabase;
  try {
    supabase = createServerSupabase();
  } catch (error) {
    return responderError(response, error);
  }

  if (request.method === 'GET') {
    const [{ data: estado, error: estadoError }, { data: historial, error: historialError }] = await Promise.all([
      supabase.from('estado_contingencia').select('*').maybeSingle(),
      supabase
        .from('historial_contingencia')
        .select('id, accion, motivo, forzado, created_at, usuarios(nombre, email)')
        .order('created_at', { ascending: false })
        .limit(50),
    ]);

    if (estadoError || historialError) {
      return response.status(500).json({ message: 'No se pudo consultar el estado de contingencia. ¿Se ejecutó supabase_contingencia.sql?' });
    }

    return response.status(200).json({
      estado: estado ?? { activo: false },
      historial: historial ?? [],
      supervisor: SUPERVISOR_EMAIL,
    });
  }

  if (request.method !== 'POST') {
    return response.status(405).json({ message: 'Método no permitido' });
  }

  try {
    const { email, password, accion, motivo, forzar } = request.body ?? {};
    if (accion !== 'activar' && accion !== 'desactivar') {
      return response.status(400).json({ message: 'Acción inválida' });
    }

    const supervisor = await validarSupervisor(supabase, email, password);

    const { data, error } = accion === 'activar'
      ? await supabase.rpc('activar_contingencia', { p_usuario_id: supervisor.id, p_motivo: motivo ?? null })
      : await supabase.rpc('desactivar_contingencia', {
          p_usuario_id: supervisor.id,
          p_motivo: motivo ?? null,
          p_forzar: forzar === true,
        });

    if (error) {
      const sinLotes = error.message?.includes('SIN_LOTES');
      return response.status(sinLotes ? 409 : 400).json({
        message: sinLotes
          ? 'Todavía no se ha subido ningún registro de contingencia desde la activación.'
          : error.message,
        code: sinLotes ? 'SIN_LOTES' : undefined,
      });
    }

    return response.status(200).json({ estado: data });
  } catch (error) {
    return responderError(response, error);
  }
}
