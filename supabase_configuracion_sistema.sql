-- ============================================================
-- Configuración general del sistema (una sola fila, id = 1)
-- Ejecutar en: Supabase Dashboard -> SQL Editor
--
-- consulta_cedula_activa: si es true, Registro consulta el webservice
--   de cédulas cuando el cliente no existe en la base.
-- consulta_cedula_timeout_segundos: tiempo máximo de espera antes de
--   pedir al usuario que ingrese los datos manualmente.
-- ============================================================

CREATE TABLE IF NOT EXISTS configuracion_sistema (
  id                                SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  consulta_cedula_activa            BOOLEAN NOT NULL DEFAULT false,
  consulta_cedula_timeout_segundos  INTEGER NOT NULL DEFAULT 5
    CHECK (consulta_cedula_timeout_segundos BETWEEN 2 AND 15),
  updated_at                        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by                        UUID REFERENCES usuarios(id)
);

INSERT INTO configuracion_sistema (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
