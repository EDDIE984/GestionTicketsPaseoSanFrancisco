-- ============================================================
-- Eliminación de facturas desde Configuración > Facturas (solo Admin)
-- Recalcula la cadena de saldos del cliente por campaña y método de pago.
-- Ejecutar en: Supabase Dashboard -> SQL Editor
-- ============================================================

-- La tabla de auditoría ya existe si se ejecutó supabase_reversos_facturas.sql.
CREATE TABLE IF NOT EXISTS reversos_facturas (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  factura_ids      UUID[] NOT NULL,
  numeros_factura  TEXT[] NOT NULL,
  usuario_id       UUID REFERENCES usuarios(id),
  motivo           TEXT,
  snapshot         JSONB NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE reversos_facturas DISABLE ROW LEVEL SECURITY;

ALTER TABLE reversos_facturas
  ADD COLUMN IF NOT EXISTS origen TEXT NOT NULL DEFAULT 'registro';

-- p_simular = true: valida y devuelve el cálculo de saldos sin modificar nada.
-- p_simular = false: aplica el recálculo, guarda auditoría y elimina la factura.
CREATE OR REPLACE FUNCTION eliminar_factura_admin(
  p_factura_id UUID,
  p_usuario_id UUID,
  p_motivo TEXT DEFAULT NULL,
  p_simular BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_factura facturas%ROWTYPE;
  v_evento eventos_campanas%ROWTYPE;
  v_cliente_nombre TEXT;
  v_motivo TEXT := NULLIF(BTRIM(COALESCE(p_motivo, '')), '');
  v_par RECORD;
  v_post RECORD;
  v_running NUMERIC(10,2);
  v_delta NUMERIC(10,2);
  v_nuevo NUMERIC(10,2);
  v_saldo_actual NUMERIC(10,2);
  v_posteriores JSONB;
  v_posteriores_snapshot JSONB := '[]'::JSONB;
  v_metodos JSONB := '[]'::JSONB;
  v_snapshot JSONB;
  v_reverso_id UUID;
BEGIN
  -- 0. Solo administradores activos
  IF p_usuario_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM usuarios WHERE id = p_usuario_id AND rol = 'Admin' AND activo = true
  ) THEN
    RAISE EXCEPTION 'Solo un usuario administrador puede eliminar facturas';
  END IF;

  -- 1. Factura
  IF p_simular THEN
    SELECT * INTO v_factura FROM facturas WHERE id = p_factura_id;
  ELSE
    SELECT * INTO v_factura FROM facturas WHERE id = p_factura_id FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'La factura ya no existe';
  END IF;

  -- 2. Campaña vigente
  SELECT * INTO v_evento FROM eventos_campanas WHERE id = v_factura.evento_id;
  IF NOT FOUND
     OR v_evento.activo IS DISTINCT FROM true
     OR now() < v_evento.fecha_inicio
     OR now() > v_evento.fecha_fin THEN
    RAISE EXCEPTION 'Solo se pueden eliminar facturas de campañas vigentes';
  END IF;

  -- 3. Motivo obligatorio para eliminar
  IF NOT p_simular AND v_motivo IS NULL THEN
    RAISE EXCEPTION 'Debes indicar el motivo de la eliminación';
  END IF;

  SELECT BTRIM(nombre || ' ' || COALESCE(apellido, ''))
  INTO v_cliente_nombre
  FROM clientes
  WHERE id = v_factura.cliente_id;

  -- 4-6. Recálculo por método de pago
  FOR v_par IN
    SELECT
      g.metodo_pago_id,
      COALESCE(mp.nombre, 'Saldo histórico sin clasificar') AS metodo_nombre,
      g.saldo_anterior,
      g.saldo_nuevo,
      g.tickets,
      g.min_created_at,
      g.first_id
    FROM (
      SELECT
        h.metodo_pago_id,
        (array_agg(h.saldo_anterior ORDER BY h.created_at, h.id))[1] AS saldo_anterior,
        (array_agg(h.saldo_nuevo ORDER BY h.created_at DESC, h.id DESC))[1] AS saldo_nuevo,
        SUM(h.tickets_generados)::INTEGER AS tickets,
        MIN(h.created_at) AS min_created_at,
        (array_agg(h.id ORDER BY h.created_at, h.id))[1] AS first_id
      FROM historial_saldo h
      WHERE h.factura_id = p_factura_id
      GROUP BY h.metodo_pago_id
    ) g
    LEFT JOIN metodos_pago mp ON mp.id = g.metodo_pago_id
    ORDER BY metodo_nombre
  LOOP
    v_saldo_actual := NULL;

    IF p_simular THEN
      SELECT saldo INTO v_saldo_actual
      FROM saldo_clientes
      WHERE cliente_id = v_factura.cliente_id
        AND evento_id = v_factura.evento_id
        AND metodo_pago_id IS NOT DISTINCT FROM v_par.metodo_pago_id;
    ELSE
      -- Mismo bloqueo que registrar_movimiento_saldo para evitar choques con cajas activas
      IF v_par.metodo_pago_id IS NOT NULL THEN
        PERFORM pg_advisory_xact_lock(hashtextextended(
          v_factura.cliente_id::text || ':' || v_factura.evento_id::text || ':' || v_par.metodo_pago_id::text,
          0
        ));
      END IF;

      SELECT saldo INTO v_saldo_actual
      FROM saldo_clientes
      WHERE cliente_id = v_factura.cliente_id
        AND evento_id = v_factura.evento_id
        AND metodo_pago_id IS NOT DISTINCT FROM v_par.metodo_pago_id
      FOR UPDATE;
    END IF;

    v_saldo_actual := COALESCE(v_saldo_actual, 0.00);
    v_running := v_par.saldo_anterior;
    v_posteriores := '[]'::JSONB;

    FOR v_post IN
      SELECT
        h.id,
        h.factura_id,
        h.saldo_anterior,
        h.saldo_nuevo,
        h.tickets_generados,
        h.created_at,
        f.numero_factura,
        f.fecha_registro
      FROM historial_saldo h
      JOIN facturas f ON f.id = h.factura_id
      WHERE h.cliente_id = v_factura.cliente_id
        AND h.evento_id = v_factura.evento_id
        AND h.metodo_pago_id IS NOT DISTINCT FROM v_par.metodo_pago_id
        AND h.factura_id <> p_factura_id
        AND (h.created_at, h.id) > (v_par.min_created_at, v_par.first_id)
      ORDER BY h.created_at, h.id
    LOOP
      v_delta := v_post.saldo_nuevo - v_post.saldo_anterior;
      v_nuevo := GREATEST(v_running + v_delta, 0.00);

      v_posteriores := v_posteriores || jsonb_build_array(jsonb_build_object(
        'numero_factura', v_post.numero_factura,
        'fecha', v_post.fecha_registro,
        'saldo_anterior', jsonb_build_object('antes', v_post.saldo_anterior, 'despues', v_running),
        'saldo_nuevo', jsonb_build_object('antes', v_post.saldo_nuevo, 'despues', v_nuevo),
        'tickets', v_post.tickets_generados,
        'ajustado_a_cero', (v_running + v_delta) < 0
      ));

      IF NOT p_simular THEN
        v_posteriores_snapshot := v_posteriores_snapshot || jsonb_build_array(jsonb_build_object(
          'historial_id', v_post.id,
          'factura_id', v_post.factura_id,
          'saldo_anterior', v_post.saldo_anterior,
          'saldo_nuevo', v_post.saldo_nuevo
        ));

        UPDATE historial_saldo
        SET saldo_anterior = v_running,
            saldo_nuevo = v_nuevo
        WHERE id = v_post.id;
      END IF;

      v_running := v_nuevo;
    END LOOP;

    IF NOT p_simular THEN
      UPDATE saldo_clientes
      SET saldo = v_running,
          updated_at = now()
      WHERE cliente_id = v_factura.cliente_id
        AND evento_id = v_factura.evento_id
        AND metodo_pago_id IS NOT DISTINCT FROM v_par.metodo_pago_id;
    END IF;

    v_metodos := v_metodos || jsonb_build_array(jsonb_build_object(
      'metodo_pago_id', v_par.metodo_pago_id,
      'metodo_pago_nombre', v_par.metodo_nombre,
      'saldo_actual', v_saldo_actual,
      'factura', jsonb_build_object(
        'saldo_anterior', v_par.saldo_anterior,
        'saldo_nuevo', v_par.saldo_nuevo,
        'aporte', v_par.saldo_nuevo - v_par.saldo_anterior,
        'tickets', v_par.tickets
      ),
      'posteriores', v_posteriores,
      'saldo_final', v_running
    ));
  END LOOP;

  IF NOT p_simular THEN
    -- 5. Auditoría
    SELECT jsonb_build_object(
      'factura', to_jsonb(v_factura),
      'metodos_pago', COALESCE((
        SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id)
        FROM factura_metodos_pago m
        WHERE m.factura_id = p_factura_id
      ), '[]'::JSONB),
      'historial_saldo', COALESCE((
        SELECT jsonb_agg(to_jsonb(h) ORDER BY h.created_at, h.id)
        FROM historial_saldo h
        WHERE h.factura_id = p_factura_id
      ), '[]'::JSONB),
      'historial_posterior_original', v_posteriores_snapshot,
      'calculo', v_metodos
    )
    INTO v_snapshot;

    INSERT INTO reversos_facturas (
      factura_ids, numeros_factura, usuario_id, motivo, snapshot, origen
    ) VALUES (
      ARRAY[p_factura_id],
      ARRAY[v_factura.numero_factura],
      p_usuario_id,
      v_motivo,
      v_snapshot,
      'admin'
    )
    RETURNING id INTO v_reverso_id;

    -- 7. Formularios de consentimiento
    UPDATE formularios_consentimiento fc
    SET factura_ids = COALESCE(
          ARRAY(
            SELECT item.factura_id
            FROM unnest(fc.factura_ids) AS item(factura_id)
            WHERE item.factura_id <> p_factura_id
          ),
          ARRAY[]::UUID[]
        ),
        updated_at = now()
    WHERE p_factura_id = ANY(fc.factura_ids);

    -- 8. Eliminar (cascada: factura_metodos_pago, historial_saldo)
    DELETE FROM facturas WHERE id = p_factura_id;
  END IF;

  RETURN jsonb_build_object(
    'simulacion', p_simular,
    'numero_factura', v_factura.numero_factura,
    'cliente', v_cliente_nombre,
    'monto_total', v_factura.monto_total,
    'total_entregables', v_factura.total_entregables,
    'tickets_impresos', v_factura.tickets_impresos,
    'metodos', v_metodos,
    'reverso_id', v_reverso_id
  );
END;
$$;
