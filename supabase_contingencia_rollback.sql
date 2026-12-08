-- ============================================================
-- ROLLBACK del modo de contingencia sin internet
-- Deshace supabase_contingencia.sql y deja el esquema como antes.
-- Ejecutar en: Supabase Dashboard -> SQL Editor
-- Ver docs/respaldo-pre-contingencia.md
--
-- Seguridad: si ya existen facturas integradas desde contingencia
-- (origen = 'contingencia'), NO se borran las columnas de facturas ni la
-- tabla lotes_contingencia: esas facturas y saldos son reales. El script
-- avisa y quita solo el bloqueo y las funciones.
-- ============================================================

-- 1. Quitar triggers de bloqueo
DO $$
DECLARE
  v_tabla TEXT;
BEGIN
  FOREACH v_tabla IN ARRAY ARRAY[
    'facturas', 'factura_metodos_pago', 'saldo_clientes', 'historial_saldo',
    'eventos_campanas', 'evento_reglas_calculo', 'evento_regla_locales',
    'evento_cupones', 'cupones', 'locales', 'metodos_pago'
  ]
  LOOP
    IF to_regclass('public.' || v_tabla) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_bloqueo_contingencia ON %I', v_tabla);
    END IF;
  END LOOP;
END;
$$;

-- 2. Quitar funciones
DROP FUNCTION IF EXISTS importar_facturas_contingencia(JSONB, UUID, JSONB, BOOLEAN, JSONB);
DROP FUNCTION IF EXISTS desactivar_contingencia(UUID, TEXT, BOOLEAN);
DROP FUNCTION IF EXISTS activar_contingencia(UUID, TEXT);
DROP FUNCTION IF EXISTS validar_supervisor_contingencia(UUID);
DROP FUNCTION IF EXISTS bloquear_si_contingencia();
DROP FUNCTION IF EXISTS contingencia_activa();
DROP FUNCTION IF EXISTS email_supervisor_contingencia();

-- 3. Tablas de estado e historial del bloqueo
DROP TABLE IF EXISTS historial_contingencia;
DROP TABLE IF EXISTS estado_contingencia;

-- 4. Columnas de facturas y lotes: solo si no hay facturas de contingencia
DO $$
DECLARE
  v_cantidad INTEGER := 0;
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'facturas' AND column_name = 'origen'
  ) THEN
    EXECUTE 'SELECT count(*) FROM facturas WHERE origen = ''contingencia''' INTO v_cantidad;
  END IF;

  IF v_cantidad > 0 THEN
    RAISE NOTICE 'Hay % facturas integradas desde contingencia. Se conservan las columnas origen, pc_id, lote_contingencia_id y la tabla lotes_contingencia. Decide qué hacer con ellas antes de borrarlas manualmente.', v_cantidad;
  ELSE
    ALTER TABLE facturas DROP CONSTRAINT IF EXISTS facturas_lote_contingencia_id_fkey;
    ALTER TABLE facturas DROP CONSTRAINT IF EXISTS facturas_origen_check;
    DROP INDEX IF EXISTS idx_facturas_origen;
    ALTER TABLE facturas DROP COLUMN IF EXISTS lote_contingencia_id;
    ALTER TABLE facturas DROP COLUMN IF EXISTS pc_id;
    ALTER TABLE facturas DROP COLUMN IF EXISTS origen;
    DROP TABLE IF EXISTS lotes_contingencia;
    RAISE NOTICE 'Rollback de contingencia completo: el esquema quedó como antes.';
  END IF;
END;
$$;
