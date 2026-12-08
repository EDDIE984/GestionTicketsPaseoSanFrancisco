-- ============================================================
-- Modo de contingencia sin internet
-- Ejecutar en: Supabase Dashboard -> SQL Editor
--
-- Todo es incremental: agrega columnas, tablas, funciones y triggers.
-- Para deshacerlo, ejecutar supabase_contingencia_rollback.sql.
-- Ver docs/contingencia.md y docs/respaldo-pre-contingencia.md.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Columnas nuevas en facturas
-- ------------------------------------------------------------
ALTER TABLE facturas
  ADD COLUMN IF NOT EXISTS origen TEXT NOT NULL DEFAULT 'registro';

ALTER TABLE facturas
  DROP CONSTRAINT IF EXISTS facturas_origen_check;

ALTER TABLE facturas
  ADD CONSTRAINT facturas_origen_check CHECK (origen IN ('registro', 'contingencia'));

ALTER TABLE facturas
  ADD COLUMN IF NOT EXISTS pc_id TEXT;

ALTER TABLE facturas
  ADD COLUMN IF NOT EXISTS lote_contingencia_id UUID;

-- ------------------------------------------------------------
-- 2. Tablas de contingencia
-- ------------------------------------------------------------

-- Fila única con el estado actual del bloqueo.
CREATE TABLE IF NOT EXISTS estado_contingencia (
  id                   BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  activo               BOOLEAN NOT NULL DEFAULT false,
  activado_por         UUID REFERENCES usuarios(id),
  activado_en          TIMESTAMPTZ,
  motivo               TEXT,
  desactivado_por      UUID REFERENCES usuarios(id),
  desactivado_en       TIMESTAMPTZ,
  motivo_desactivacion TEXT
);

INSERT INTO estado_contingencia (id, activo)
VALUES (true, false)
ON CONFLICT (id) DO NOTHING;

-- Cada activación y desactivación.
CREATE TABLE IF NOT EXISTS historial_contingencia (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  accion     TEXT NOT NULL CHECK (accion IN ('activar', 'desactivar')),
  usuario_id UUID REFERENCES usuarios(id),
  motivo     TEXT,
  forzado    BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Cada subida de registros de contingencia (auditoría).
CREATE TABLE IF NOT EXISTS lotes_contingencia (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id  UUID REFERENCES usuarios(id),
  archivos    JSONB NOT NULL DEFAULT '[]'::JSONB,
  integradas  INTEGER NOT NULL DEFAULT 0,
  duplicadas  INTEGER NOT NULL DEFAULT 0,
  errores     INTEGER NOT NULL DEFAULT 0,
  resultado   JSONB NOT NULL DEFAULT '[]'::JSONB,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE facturas
  DROP CONSTRAINT IF EXISTS facturas_lote_contingencia_id_fkey;

ALTER TABLE facturas
  ADD CONSTRAINT facturas_lote_contingencia_id_fkey
  FOREIGN KEY (lote_contingencia_id) REFERENCES lotes_contingencia(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_facturas_origen ON facturas(origen);
CREATE INDEX IF NOT EXISTS idx_lotes_contingencia_created_at ON lotes_contingencia(created_at);

-- Estas tablas SÍ llevan RLS. A diferencia del resto del proyecto, nadie debe
-- poder cambiar el estado del bloqueo con la anon key: solo lectura pública;
-- la escritura ocurre dentro de las funciones SECURITY DEFINER, que se ejecutan
-- con service role desde las funciones serverless.
ALTER TABLE estado_contingencia ENABLE ROW LEVEL SECURITY;
ALTER TABLE historial_contingencia ENABLE ROW LEVEL SECURITY;
ALTER TABLE lotes_contingencia ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS estado_contingencia_lectura ON estado_contingencia;
CREATE POLICY estado_contingencia_lectura ON estado_contingencia FOR SELECT USING (true);

DROP POLICY IF EXISTS historial_contingencia_lectura ON historial_contingencia;
CREATE POLICY historial_contingencia_lectura ON historial_contingencia FOR SELECT USING (true);

DROP POLICY IF EXISTS lotes_contingencia_lectura ON lotes_contingencia;
CREATE POLICY lotes_contingencia_lectura ON lotes_contingencia FOR SELECT USING (true);

-- ------------------------------------------------------------
-- 3. Bloqueo de la plataforma
-- ------------------------------------------------------------

-- Único usuario autorizado para activar/desactivar el bloqueo.
CREATE OR REPLACE FUNCTION email_supervisor_contingencia()
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$ SELECT 'edison.sosa@onewayec.com'::TEXT $$;

CREATE OR REPLACE FUNCTION contingencia_activa()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((SELECT activo FROM estado_contingencia WHERE id), false);
$$;

CREATE OR REPLACE FUNCTION bloquear_si_contingencia()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF contingencia_activa()
     AND COALESCE(current_setting('app.importando_contingencia', true), '') <> 'on' THEN
    RAISE EXCEPTION 'Sistema en modo contingencia: la operación está bloqueada hasta que se suban los registros de contingencia y se desactive el bloqueo.'
      USING ERRCODE = 'P0001';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  v_tabla TEXT;
BEGIN
  FOREACH v_tabla IN ARRAY ARRAY[
    'facturas',
    'factura_metodos_pago',
    'saldo_clientes',
    'historial_saldo',
    'eventos_campanas',
    'evento_reglas_calculo',
    'evento_regla_locales',
    'evento_cupones',
    'cupones',
    'locales',
    'metodos_pago'
  ]
  LOOP
    IF to_regclass('public.' || v_tabla) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_bloqueo_contingencia ON %I', v_tabla);
      EXECUTE format(
        'CREATE TRIGGER trg_bloqueo_contingencia BEFORE INSERT OR UPDATE OR DELETE ON %I
           FOR EACH ROW EXECUTE FUNCTION bloquear_si_contingencia()',
        v_tabla
      );
    END IF;
  END LOOP;
END;
$$;

-- ------------------------------------------------------------
-- 4. Activar / desactivar (solo el supervisor, vía service role)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION validar_supervisor_contingencia(p_usuario_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_usuario_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM usuarios
    WHERE id = p_usuario_id
      AND lower(email) = lower(email_supervisor_contingencia())
      AND activo = true
  ) THEN
    RAISE EXCEPTION 'Solo el usuario % puede activar o desactivar el modo contingencia', email_supervisor_contingencia();
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION activar_contingencia(p_usuario_id UUID, p_motivo TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_motivo TEXT := NULLIF(BTRIM(COALESCE(p_motivo, '')), '');
  v_estado estado_contingencia%ROWTYPE;
BEGIN
  PERFORM validar_supervisor_contingencia(p_usuario_id);

  IF v_motivo IS NULL THEN
    RAISE EXCEPTION 'Debes indicar el motivo de la activación';
  END IF;

  SELECT * INTO v_estado FROM estado_contingencia WHERE id FOR UPDATE;
  IF v_estado.activo THEN
    RAISE EXCEPTION 'El modo contingencia ya está activo';
  END IF;

  UPDATE estado_contingencia
  SET activo = true,
      activado_por = p_usuario_id,
      activado_en = now(),
      motivo = v_motivo,
      desactivado_por = NULL,
      desactivado_en = NULL,
      motivo_desactivacion = NULL
  WHERE id;

  INSERT INTO historial_contingencia (accion, usuario_id, motivo)
  VALUES ('activar', p_usuario_id, v_motivo);

  RETURN (SELECT to_jsonb(e) FROM estado_contingencia e WHERE id);
END;
$$;

-- Sin p_forzar, exige que se haya subido al menos un lote desde la activación.
CREATE OR REPLACE FUNCTION desactivar_contingencia(
  p_usuario_id UUID,
  p_motivo TEXT DEFAULT NULL,
  p_forzar BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_motivo TEXT := NULLIF(BTRIM(COALESCE(p_motivo, '')), '');
  v_estado estado_contingencia%ROWTYPE;
  v_lotes INTEGER;
BEGIN
  PERFORM validar_supervisor_contingencia(p_usuario_id);

  SELECT * INTO v_estado FROM estado_contingencia WHERE id FOR UPDATE;
  IF NOT v_estado.activo THEN
    RAISE EXCEPTION 'El modo contingencia no está activo';
  END IF;

  SELECT count(*) INTO v_lotes
  FROM lotes_contingencia
  WHERE created_at >= v_estado.activado_en;

  IF v_lotes = 0 THEN
    IF NOT COALESCE(p_forzar, false) THEN
      RAISE EXCEPTION 'SIN_LOTES: no se ha subido ningún registro de contingencia desde la activación';
    END IF;
    IF v_motivo IS NULL THEN
      RAISE EXCEPTION 'Para desactivar sin registros subidos debes indicar el motivo';
    END IF;
  END IF;

  UPDATE estado_contingencia
  SET activo = false,
      desactivado_por = p_usuario_id,
      desactivado_en = now(),
      motivo_desactivacion = v_motivo
  WHERE id;

  INSERT INTO historial_contingencia (accion, usuario_id, motivo, forzado)
  VALUES ('desactivar', p_usuario_id, v_motivo, v_lotes = 0);

  RETURN (SELECT to_jsonb(e) FROM estado_contingencia e WHERE id);
END;
$$;

-- ------------------------------------------------------------
-- 5. Importación de registros de contingencia (solo Admin, vía service role)
--
-- p_registros: arreglo JSON de facturas ya verificadas (cadena HMAC) por
-- api/importar-contingencia.js. Cada elemento:
-- {
--   archivo, linea, id_local, pc_id, usuario_id, evento_id, local_id,
--   numero_factura, monto_total, fecha_emision, fecha_registro,
--   total_entregables,
--   cliente: { cedula, nombre, apellido, direccion, telefono, correo, genero },
--   regla: { regla_calculo_id, categoria_id_aplicada, valor_minimo_aplicado,
--            valor_maximo_aplicado, regla_calculo_origen, acumula_saldo_aplicado },
--   metodos: [{ metodo_pago_id, monto, cupon_id, cupon_numero, cupon_nombre,
--               entregables_calculados, sobrante }]
-- }
-- p_simular = true: devuelve el resumen sin escribir nada.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION importar_facturas_contingencia(
  p_registros JSONB,
  p_usuario_id UUID,
  p_archivos JSONB DEFAULT '[]'::JSONB,
  p_simular BOOLEAN DEFAULT true,
  p_errores_previos JSONB DEFAULT '[]'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reg JSONB;
  v_met JSONB;
  v_cli JSONB;
  v_regla JSONB;
  v_evento eventos_campanas%ROWTYPE;
  v_fecha_registro TIMESTAMPTZ;
  v_clave TEXT;
  v_claves TEXT[] := ARRAY[]::TEXT[];
  v_motivo TEXT;
  v_estado TEXT;
  v_cliente_id UUID;
  v_factura_id UUID;
  v_lote_id UUID;
  v_saldo_actual NUMERIC(10,2);
  v_saldo_nuevo NUMERIC(10,2);
  v_acumula BOOLEAN;
  v_genero TEXT;
  v_detalle JSONB := COALESCE(p_errores_previos, '[]'::JSONB);
  v_integradas INTEGER := 0;
  v_duplicadas INTEGER := 0;
  v_errores INTEGER := jsonb_array_length(COALESCE(p_errores_previos, '[]'::JSONB));
  v_clientes UUID[] := ARRAY[]::UUID[];
  v_facturas_cliente JSONB := '{}'::JSONB;
BEGIN
  IF p_usuario_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM usuarios WHERE id = p_usuario_id AND rol = 'Admin' AND activo = true
  ) THEN
    RAISE EXCEPTION 'Solo un usuario administrador puede subir registros de contingencia';
  END IF;

  IF jsonb_typeof(COALESCE(p_registros, '[]'::JSONB)) <> 'array' THEN
    RAISE EXCEPTION 'Formato de registros inválido';
  END IF;

  -- Permite escribir aunque el bloqueo esté activo (solo en esta transacción).
  PERFORM set_config('app.importando_contingencia', 'on', true);

  IF NOT p_simular THEN
    INSERT INTO lotes_contingencia (usuario_id, archivos)
    VALUES (p_usuario_id, COALESCE(p_archivos, '[]'::JSONB))
    RETURNING id INTO v_lote_id;
  END IF;

  FOR v_reg IN
    SELECT value
    FROM jsonb_array_elements(COALESCE(p_registros, '[]'::JSONB))
    ORDER BY (value->>'fecha_registro')::TIMESTAMPTZ, value->>'pc_id', (value->>'linea')::INTEGER
  LOOP
    v_motivo := NULL;
    v_estado := NULL;
    v_factura_id := NULL;
    v_cliente_id := NULL;
    v_cli := v_reg->'cliente';
    v_regla := COALESCE(v_reg->'regla', '{}'::JSONB);

    BEGIN
      v_fecha_registro := (v_reg->>'fecha_registro')::TIMESTAMPTZ;
      v_clave := BTRIM(v_reg->>'numero_factura') || '|' || (v_reg->>'local_id') || '|' || (v_reg->>'evento_id');

      -- Validaciones
      SELECT * INTO v_evento FROM eventos_campanas WHERE id = (v_reg->>'evento_id')::UUID;
      IF NOT FOUND THEN
        v_estado := 'error'; v_motivo := 'La campaña ya no existe';
      ELSIF v_fecha_registro < v_evento.fecha_inicio OR v_fecha_registro > v_evento.fecha_fin THEN
        v_estado := 'error'; v_motivo := 'La campaña no estaba vigente en la fecha de registro';
      ELSIF NOT EXISTS (SELECT 1 FROM locales WHERE id = (v_reg->>'local_id')::UUID) THEN
        v_estado := 'error'; v_motivo := 'El local ya no existe';
      ELSIF NOT EXISTS (SELECT 1 FROM usuarios WHERE id = (v_reg->>'usuario_id')::UUID) THEN
        v_estado := 'error'; v_motivo := 'El usuario que registró la factura ya no existe';
      ELSIF EXISTS (
        SELECT 1
        FROM jsonb_array_elements(COALESCE(v_reg->'metodos', '[]'::JSONB)) m
        WHERE NOT EXISTS (SELECT 1 FROM metodos_pago mp WHERE mp.id = (m->>'metodo_pago_id')::UUID)
      ) THEN
        v_estado := 'error'; v_motivo := 'Un método de pago ya no existe';
      ELSIF NULLIF(BTRIM(COALESCE(v_cli->>'cedula', '')), '') IS NULL THEN
        v_estado := 'error'; v_motivo := 'Factura sin cédula de cliente';
      ELSIF v_clave = ANY(v_claves) THEN
        v_estado := 'duplicada'; v_motivo := 'La misma factura fue registrada antes en otra PC durante el corte';
      ELSIF EXISTS (
        SELECT 1 FROM facturas
        WHERE numero_factura = BTRIM(v_reg->>'numero_factura')
          AND local_id = (v_reg->>'local_id')::UUID
          AND evento_id = (v_reg->>'evento_id')::UUID
      ) THEN
        v_estado := 'duplicada'; v_motivo := 'La factura ya estaba registrada en la plataforma';
      END IF;

      IF v_estado IS NULL THEN
        IF p_simular THEN
          v_estado := 'integrada';
          v_claves := array_append(v_claves, v_clave);
        ELSE
          -- Cliente: crea o completa solo los campos vacíos.
          v_genero := lower(NULLIF(BTRIM(COALESCE(v_cli->>'genero', '')), ''));
          IF v_genero IS NOT NULL AND v_genero NOT IN ('masculino', 'femenino') THEN
            v_genero := NULL;
          END IF;

          INSERT INTO clientes (cedula, nombre, apellido, direccion, telefono, correo, genero)
          VALUES (
            BTRIM(v_cli->>'cedula'),
            COALESCE(NULLIF(BTRIM(v_cli->>'nombre'), ''), 'SIN NOMBRE'),
            COALESCE(NULLIF(BTRIM(v_cli->>'apellido'), ''), ''),
            NULLIF(BTRIM(COALESCE(v_cli->>'direccion', '')), ''),
            NULLIF(BTRIM(COALESCE(v_cli->>'telefono', '')), ''),
            NULLIF(BTRIM(COALESCE(v_cli->>'correo', '')), ''),
            v_genero
          )
          ON CONFLICT (cedula) DO UPDATE SET
            nombre    = CASE WHEN BTRIM(COALESCE(clientes.nombre, '')) IN ('', 'SIN NOMBRE') THEN EXCLUDED.nombre ELSE clientes.nombre END,
            apellido  = COALESCE(NULLIF(BTRIM(clientes.apellido), ''), EXCLUDED.apellido),
            direccion = COALESCE(NULLIF(BTRIM(COALESCE(clientes.direccion, '')), ''), EXCLUDED.direccion),
            telefono  = COALESCE(NULLIF(BTRIM(COALESCE(clientes.telefono, '')), ''), EXCLUDED.telefono),
            correo    = COALESCE(NULLIF(BTRIM(COALESCE(clientes.correo, '')), ''), EXCLUDED.correo),
            genero    = COALESCE(clientes.genero, EXCLUDED.genero)
          RETURNING id INTO v_cliente_id;

          v_acumula := COALESCE((v_regla->>'acumula_saldo_aplicado')::BOOLEAN, true);

          INSERT INTO facturas (
            evento_id, cliente_id, local_id, usuario_id, numero_factura, monto_total,
            fecha_emision, total_entregables, tickets_impresos, tickets_impresos_at,
            fecha_registro, regla_calculo_id, categoria_id_aplicada,
            valor_minimo_aplicado, valor_maximo_aplicado, regla_calculo_origen,
            acumula_saldo_aplicado, origen, pc_id, lote_contingencia_id
          ) VALUES (
            (v_reg->>'evento_id')::UUID,
            v_cliente_id,
            (v_reg->>'local_id')::UUID,
            (v_reg->>'usuario_id')::UUID,
            BTRIM(v_reg->>'numero_factura'),
            (v_reg->>'monto_total')::NUMERIC,
            (v_reg->>'fecha_emision')::DATE,
            COALESCE((v_reg->>'total_entregables')::INTEGER, 0),
            true,
            v_fecha_registro,
            v_fecha_registro,
            CASE WHEN EXISTS (SELECT 1 FROM evento_reglas_calculo WHERE id = NULLIF(v_regla->>'regla_calculo_id', '')::UUID)
                 THEN NULLIF(v_regla->>'regla_calculo_id', '')::UUID END,
            CASE WHEN EXISTS (SELECT 1 FROM categorias WHERE id = NULLIF(v_regla->>'categoria_id_aplicada', '')::UUID)
                 THEN NULLIF(v_regla->>'categoria_id_aplicada', '')::UUID END,
            NULLIF(v_regla->>'valor_minimo_aplicado', '')::NUMERIC,
            NULLIF(v_regla->>'valor_maximo_aplicado', '')::NUMERIC,
            NULLIF(v_regla->>'regla_calculo_origen', ''),
            v_acumula,
            'contingencia',
            v_reg->>'pc_id',
            v_lote_id
          )
          RETURNING id INTO v_factura_id;

          FOR v_met IN SELECT value FROM jsonb_array_elements(COALESCE(v_reg->'metodos', '[]'::JSONB))
          LOOP
            INSERT INTO factura_metodos_pago (
              factura_id, metodo_pago_id, monto, cupon_id, cupon_numero, entregables_calculados
            ) VALUES (
              v_factura_id,
              (v_met->>'metodo_pago_id')::UUID,
              (v_met->>'monto')::NUMERIC,
              CASE WHEN EXISTS (SELECT 1 FROM cupones WHERE id = NULLIF(v_met->>'cupon_id', '')::UUID)
                   THEN NULLIF(v_met->>'cupon_id', '')::UUID END,
              NULLIF(v_met->>'cupon_numero', '')::INTEGER,
              COALESCE((v_met->>'entregables_calculados')::INTEGER, 0)
            );

            -- Saldo: saldo actual + sobrante de la factura (calculado en la PC
            -- sin saldo previo). Igual que Registro, deja un movimiento por
            -- método; si la regla no acumula, el saldo no cambia.
            PERFORM pg_advisory_xact_lock(hashtextextended(
              v_cliente_id::text || ':' || (v_reg->>'evento_id') || ':' || (v_met->>'metodo_pago_id'),
              0
            ));

            SELECT saldo INTO v_saldo_actual
            FROM saldo_clientes
            WHERE cliente_id = v_cliente_id
              AND evento_id = (v_reg->>'evento_id')::UUID
              AND metodo_pago_id = (v_met->>'metodo_pago_id')::UUID
            FOR UPDATE;

            v_saldo_actual := COALESCE(v_saldo_actual, 0.00);
            v_saldo_nuevo := v_saldo_actual;
            IF v_acumula THEN
              v_saldo_nuevo := GREATEST(
                ROUND(v_saldo_actual + GREATEST(COALESCE((v_met->>'sobrante')::NUMERIC, 0), 0), 2),
                0
              );
            END IF;

            INSERT INTO saldo_clientes (cliente_id, evento_id, metodo_pago_id, saldo, updated_at)
            VALUES (v_cliente_id, (v_reg->>'evento_id')::UUID, (v_met->>'metodo_pago_id')::UUID, v_saldo_nuevo, now())
            ON CONFLICT (cliente_id, evento_id, metodo_pago_id)
            DO UPDATE SET saldo = EXCLUDED.saldo, updated_at = now();

            INSERT INTO historial_saldo (
              cliente_id, evento_id, factura_id, metodo_pago_id, cupon_aplicado,
              saldo_anterior, saldo_nuevo, tickets_generados
            ) VALUES (
              v_cliente_id,
              (v_reg->>'evento_id')::UUID,
              v_factura_id,
              (v_met->>'metodo_pago_id')::UUID,
              NULLIF(v_met->>'cupon_nombre', ''),
              v_saldo_actual,
              v_saldo_nuevo,
              COALESCE((v_met->>'entregables_calculados')::INTEGER, 0)
            );
          END LOOP;

          v_estado := 'integrada';
          v_claves := array_append(v_claves, v_clave);
          IF NOT (v_cliente_id = ANY(v_clientes)) THEN
            v_clientes := array_append(v_clientes, v_cliente_id);
          END IF;
          v_facturas_cliente := jsonb_set(
            v_facturas_cliente,
            ARRAY[v_cliente_id::text],
            COALESCE(v_facturas_cliente->(v_cliente_id::text), '[]'::JSONB) || to_jsonb(v_factura_id::text)
          );
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_estado := 'error';
      v_motivo := 'Error al integrar: ' || SQLERRM;
      v_factura_id := NULL;
    END;

    IF v_estado = 'integrada' THEN
      v_integradas := v_integradas + 1;
    ELSIF v_estado = 'duplicada' THEN
      v_duplicadas := v_duplicadas + 1;
    ELSE
      v_errores := v_errores + 1;
    END IF;

    v_detalle := v_detalle || jsonb_build_object(
      'archivo', v_reg->>'archivo',
      'linea', (v_reg->>'linea')::INTEGER,
      'pc_id', v_reg->>'pc_id',
      'numero_factura', v_reg->>'numero_factura',
      'local_id', v_reg->>'local_id',
      'local', (SELECT nombre FROM locales WHERE id = NULLIF(v_reg->>'local_id', '')::UUID),
      'evento', (SELECT nombre FROM eventos_campanas WHERE id = NULLIF(v_reg->>'evento_id', '')::UUID),
      'usuario', (SELECT nombre FROM usuarios WHERE id = NULLIF(v_reg->>'usuario_id', '')::UUID),
      'cedula', v_cli->>'cedula',
      'cliente', BTRIM(COALESCE(v_cli->>'nombre', '') || ' ' || COALESCE(v_cli->>'apellido', '')),
      'monto_total', (v_reg->>'monto_total')::NUMERIC,
      'tickets_impresos', COALESCE((v_reg->>'total_entregables')::INTEGER, 0),
      'fecha_registro', v_reg->>'fecha_registro',
      'estado', v_estado,
      'motivo', v_motivo,
      'factura_id', v_factura_id
    );
  END LOOP;

  IF NOT p_simular THEN
    UPDATE lotes_contingencia
    SET integradas = v_integradas,
        duplicadas = v_duplicadas,
        errores = v_errores,
        resultado = v_detalle
    WHERE id = v_lote_id;
  END IF;

  RETURN jsonb_build_object(
    'simulacion', p_simular,
    'lote_id', v_lote_id,
    'integradas', v_integradas,
    'duplicadas', v_duplicadas,
    'errores', v_errores,
    'detalle', v_detalle,
    'facturas_por_cliente', v_facturas_cliente
  );
END;
$$;

-- ------------------------------------------------------------
-- 6. Permisos: las funciones sensibles solo con service role
-- ------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION validar_supervisor_contingencia(UUID) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION activar_contingencia(UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION desactivar_contingencia(UUID, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION importar_facturas_contingencia(JSONB, UUID, JSONB, BOOLEAN, JSONB) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION validar_supervisor_contingencia(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION activar_contingencia(UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION desactivar_contingencia(UUID, TEXT, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION importar_facturas_contingencia(JSONB, UUID, JSONB, BOOLEAN, JSONB) TO service_role;

-- La consulta del estado sí es pública (banner en todas las pantallas).
GRANT EXECUTE ON FUNCTION contingencia_activa() TO anon, authenticated, service_role;
