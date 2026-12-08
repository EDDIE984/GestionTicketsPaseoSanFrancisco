# Modo de contingencia sin internet — Plan de implementación

## Contexto
Paseo San Francisco **aceptó** la propuesta del 30/11/2026 (`docs/propuesta-contingencia-sin-internet.pdf`, fuente `.html`). Objetivo: si el centro comercial pierde internet, cada PC de registro sigue registrando facturas e imprimiendo tickets por su cuenta. Al volver la conexión, el administrador sube los registros y el sistema integra facturas, clientes y saldos.

Hoy todo depende de internet: la app está en Vercel y los datos en Supabase. Lo único local es el conector de impresora (`printer-connector/server.js`, Node puro, puerto 3010), ya instalado en cada PC.

La propuesta aceptada manda sobre el diseño técnico anterior (`~/.claude/plans/el-cliente-me-solicita-clever-sonnet-…md`). Diferencias clave:
- La configuración se guarda **sola cada día** en cada PC, mientras hay internet.
- La configuración **solo vale para la fecha actual**, y se detecta si alguien atrasa el reloj.
- Bloquear y desbloquear la plataforma es **exclusivo del usuario `edison.sosa@onewayec.com`**, desde una pantalla propia.
- Edison genera el archivo de respaldo y el administrador lo carga en la PC.
- El administrador sube los registros.
- En Registro se agrega la opción "registrar sin imprimir".

**Primer paso:** guardar este diseño en `docs/superpowers/specs/2026-12-08-contingencia-offline-design.md`.

## Hallazgos del código que condicionan el diseño
- **El instalador borra `data/`:** `install-windows.ps1` borra `%LOCALAPPDATA%\PaseoTicketPrinter` completo en cada reinstalación, y con eso `data/`. Los registros de contingencia deben vivir **fuera** de esa carpeta.
- **El token no sirve para la página local:** con `PRINTER_TOKEN`, el conector exige `X-Printer-Token` en todas las rutas y responde con CORS `*`. Las rutas `/contingencia/*` necesitan su propia autenticación (sesión del login offline) y no deben exponer datos a otros orígenes.
- **No hay sesión en el servidor:** el login es del lado del cliente (`Login.tsx` compara SHA-256 contra `usuarios.password_hash` con la anon key), y las tablas tienen RLS deshabilitado. Por eso las operaciones sensibles (bloqueo, respaldo e importación) pasan por **funciones serverless con service role**, y las RPC correspondientes se revocan para `anon`.
- **El cálculo de tickets está dentro del componente:** `resolverParametrosCalculo` y `calcularResultadoMetodos` están en `src/app/pages/Registro.tsx:384-495`. El número de ticket se arma como `${numeroFactura}-0001` en `Registro.tsx:1098`.
- **Patrón para el saldo:** las RPC `registrar_movimiento_saldo` (`supabase_saldo_acumulado.sql`) y `eliminar_factura_admin` (verificación de Admin y `p_simular`) sirven de modelo.

## Fase 0 — Respaldo para volver a la versión anterior (antes de tocar código)
El objetivo es que, si la contingencia no funciona, se pueda regresar exactamente a la versión que hoy está en producción (commit `6fb4be0`).
1. **Código (git):**
   - Crear la etiqueta anotada `respaldo-pre-contingencia-2026-12-08` sobre `6fb4be0` y la rama `respaldo/pre-contingencia`.
   - Subir ambas a GitHub (`git push origin <tag> <rama>`).
   - Todo el desarrollo se hace en la rama `feature/contingencia-offline`. A `main` solo llega cuando esté probado.
2. **Base de datos:**
   - Todo el SQL nuevo es incremental (columnas con `DEFAULT`, tablas y funciones nuevas). No se modifica ni se borra nada existente.
   - Se escribe además `supabase_contingencia_rollback.sql`, que quita triggers, funciones, tablas y columnas nuevas y deja el esquema como está hoy. Antes de quitar `facturas.origen` y `pc_id`, verifica que no existan facturas con `origen='contingencia'`; si existen, avisa y no las borra.
   - Antes de ejecutar el SQL nuevo, descargar un backup de Supabase (Dashboard › Database › Backups) o exportar las tablas con `pg_dump`.
3. **Conector de impresora:**
   - Copiar el instalador actual `public/installers/paseo-ticket-printer-windows.zip` a `public/installers/respaldo/paseo-ticket-printer-windows-pre-contingencia.zip`.
   - Si hay que volver atrás, se reinstala ese zip en cada PC. Los datos de contingencia quedan en `PaseoTicketPrinterData` y no estorban.
4. **Vercel:** anotar el deployment actual de producción (commit `6fb4be0`). Para volver atrás: Vercel › Deployments › ese deployment › "Promote to Production" (Instant Rollback), o hacer `git revert` del merge.
5. **Documento y memoria:**
   - Crear `docs/respaldo-pre-contingencia.md` con los nombres de la etiqueta, la rama y el zip, y los pasos exactos de vuelta atrás (código, Vercel, SQL de rollback, conector).
   - Guardar la memoria `project_respaldo_pre_contingencia.md` con la etiqueta, la rama, el zip y el enlace a ese documento, y agregar su línea en `MEMORY.md`.

## Fase 1 — Base de datos y bloqueo de la plataforma
**`supabase_contingencia.sql` (nuevo):**
- **Columnas nuevas:**
  - `facturas.origen TEXT DEFAULT 'registro'` (`'registro' | 'contingencia'`).
  - `facturas.pc_id TEXT`.
  - `facturas.lote_contingencia_id UUID`.
- **Tabla `estado_contingencia`** (una sola fila): `activo`, `activado_por`, `activado_en`, `motivo`, `desactivado_por`, `desactivado_en`, `motivo_desactivacion`.
- **Tabla `lotes_contingencia`** (auditoría de subidas): `usuario_id`, `archivos`, `resultado JSONB`, `created_at`.
- **Tabla `historial_contingencia`**: registra cada activación y desactivación.
- **Función `contingencia_activa()`** y triggers `BEFORE INSERT/UPDATE/DELETE`:
  - Lanzan `'Sistema en modo contingencia: operación bloqueada'`.
  - Aplican a `facturas`, `factura_metodos_pago`, `saldo_clientes`, `historial_saldo`, `eventos_campanas`, `evento_reglas_calculo`, `evento_regla_locales`, `evento_cupones`, `cupones`, `locales` y `metodos_pago`.
  - Solo se permite la operación si `current_setting('app.importando_contingencia', true) = 'on'`.
- **RPC `activar_contingencia(p_motivo)` y `desactivar_contingencia(p_motivo, p_forzar)`:**
  - Sin `p_forzar`, la desactivación exige que exista al menos un lote subido desde la activación.
  - Tienen `REVOKE EXECUTE FROM anon, authenticated`: solo se llaman con service role.
- **RPC `importar_facturas_contingencia(p_registros JSONB, p_usuario_id, p_archivos, p_simular)`:** también revocada para anon. Se detalla en la Fase 4.

**Serverless `api/contingencia-bloqueo.js` (nuevo):**
- Recibe `{ email, password, accion: 'activar' | 'desactivar', motivo, forzar }`.
- Verifica que `email === 'edison.sosa@onewayec.com'` (constante `CONTINGENCIA_SUPERVISOR_EMAIL`, configurable por env), que el usuario esté activo y que `sha256(password)` coincida.
- Luego llama la RPC con service role. Se reutiliza `api/_supabase.js`.
- `GET` devuelve el estado público (activo, desde cuándo, motivo), para el banner.

**Web:**
- **Pantalla nueva `src/app/pages/crud/ContingenciaBloqueo.tsx`** en `/configuracion/contingencia/bloqueo`:
  - La ruta y la tarjeta de `ConfigDashboard` aparecen **solo si `user.email === edison.sosa@onewayec.com`**.
  - Muestra el estado actual, el botón "Activar modo contingencia" o "Desactivar", el motivo y la reconfirmación de contraseña. Así, aunque alguien fuerce la ruta, el servidor rechaza la acción.
  - Muestra el historial de activaciones.
- **Banner rojo en `Layout.tsx`:** "Sistema en modo contingencia" en todas las pantallas. Consulta el estado cada 30 s.
- **Pantalla "Bloqueado por contingencia"** en `Registro`, `FacturasAdmin` y los CRUD de eventos, cupones, locales y métodos de pago, con un hook `useEstadoContingencia()` compartido.
- `Reportería` y `Tráfico` siguen operando con normalidad.

## Fase 2 — Configuración del día (sellada)
- **Claves:** `scripts/generar-claves-contingencia.js` genera el par Ed25519.
  - La privada va en Vercel como `CONTINGENCIA_PRIVATE_KEY`.
  - La pública queda embebida en el conector.
  - El secreto `CONTINGENCIA_SECRET` deriva la clave diaria de registros.
- **Serverless `api/config-contingencia.js` (nuevo):** construye el JSON del día:
  - `fecha` (día de Ecuador), `generado_en`, `version`.
  - Eventos vigentes hoy con reglas, locales de regla y cupones.
  - `locales`, `categorias`, `metodos_pago`.
  - Usuarios activos (`id`, `email`, `nombre`, `rol`, `password_hash`).
  - `clave_registros = HMAC(CONTINGENCIA_SECRET, fecha)`.
  - Lo firma con `crypto.sign(null, …)` (Ed25519 nativo de Node).
  - Requiere un `usuario_id` activo. La variante "respaldo" exige además las credenciales de Edison.
- **Guardado automático en `Layout.tsx`:** con un usuario logueado y en línea, al cargar y cada 15 min llama a `/api/config-contingencia` y hace `POST` a `${printerUrl}/contingencia/config` (función nueva en `src/lib/api/pos-printer.ts`). Si no hay conector, falla en silencio.
- **Archivo de respaldo:** el botón "Generar archivo de respaldo" en la pantalla de Edison descarga el `.json` firmado del día.

## Fase 3 — Aplicativo de contingencia en el conector
**`printer-connector/server.js`:**
- **Carpeta de datos persistente** `CONTINGENCIA_DIR`:
  - Windows: `%LOCALAPPDATA%\PaseoTicketPrinterData\contingencia`. La escribe el instalador en `.env`.
  - Desarrollo: `printer-connector/data/contingencia` por defecto.
- **Rutas `/contingencia/*`:** quedan fuera de `X-Printer-Token`. Solo `POST /contingencia/config` lleva CORS, y su seguridad es la firma.
  - `GET /contingencia` sirve los estáticos de `printer-connector/public/contingencia/`.
  - `POST /contingencia/config` verifica la firma Ed25519, que `fecha` sea hoy (hora de Ecuador) y que `generado_en` no sea del futuro. Guarda `config.json` solo si es más reciente que la actual.
  - `GET /contingencia/estado` informa si hay configuración del día, si el reloj es válido y cuántas facturas hay registradas.
  - `POST /contingencia/login` valida SHA-256 contra los usuarios de la config y crea un token de sesión en memoria.
  - `POST /contingencia/facturas` (con sesión):
    - Valida que la factura no esté repetida en la PC (número + local + evento).
    - Agrega una línea al `.jsonl` con `datos` (string JSON), `hash_anterior` y `hash = HMAC(clave_registros, hash_anterior + datos)`.
    - Encola la impresión con el `createJob` existente, `source: 'contingencia'`.
  - `GET /contingencia/registros` (con sesión) descarga `registros-<hostname>.jsonl`.
- **Detección de reloj atrasado:** `estado.json` guarda la mayor hora vista (se actualiza en cada petición y cada minuto). Si la hora actual es menor a esa marca menos 5 min, o si la config es de otra fecha, se bloquea el registro con un aviso.

**UI de contingencia:**
- **Nueva entrada Vite:** `contingencia.html` + `src/contingencia/main.tsx` + `vite.contingencia.config.ts` (`base: './'`, `outDir: printer-connector/public/contingencia`). Script nuevo `build:contingencia`. Reutiliza los componentes `@/app/components/ui/*`.
- **Pantallas:**
  - Estado o falta de config, con el botón "Cargar archivo de respaldo".
  - Login.
  - Registro simplificado: campaña, local, número de factura con el formato de Registro, monto, fecha de emisión, métodos de pago y cupón, y cédula, nombre, apellido, teléfono y correo a mano.
  - Vista previa de tickets y confirmación.
  - Lista de facturas del día y botón "Descargar registros".
- **Banner fijo:** "MODO CONTINGENCIA · Sin conexión · Configuración del dd/mm/aaaa".

**Cálculo compartido:** extraer a `src/lib/calculo-tickets.ts` las funciones puras `resolverParametrosCalculo(evento, locales, localId)` y `calcularResultadoMetodos(...)`, y la generación del número de ticket. `Registro.tsx` pasa a importarlas sin cambiar su comportamiento. La contingencia las llama con saldos `{}`.

**Instalador (`install-windows.ps1`):**
- Crea `PaseoTicketPrinterData` si no existe y nunca lo borra.
- Escribe `CONTINGENCIA_DIR` en `.env`.
- Crea el acceso directo de escritorio "Tickets — Contingencia.url" hacia `http://127.0.0.1:3010/contingencia`.
- `make-printer-windows-zip.sh` ejecuta `build:contingencia` antes de empaquetar e incluye `public/contingencia`.

## Fase 4 — Subida de registros e integración
**Serverless `api/importar-contingencia.js`:**
- Recibe `{ usuario_id, archivos: [{ nombre, contenido }], simular }` y verifica que el usuario sea Admin activo.
- Por cada archivo, recorre la cadena HMAC. Las líneas con la cadena rota o alterada se marcan como error y no se integran.
- Une las facturas de todos los archivos, las ordena por `fecha_registro` y llama la RPC con service role.

**RPC `importar_facturas_contingencia`** (patrón de `eliminar_factura_admin`, `p_simular` devuelve el resumen sin escribir):
- Activa `set_config('app.importando_contingencia','on', true)`.
- Procesa cada factura en su propio bloque `BEGIN … EXCEPTION`:
  - **Rechazos:**
    - `(numero_factura, local_id, evento_id)` ya existe en la BD o en el lote: rechazada como duplicada.
    - Evento, local o método de pago inexistente: rechazada.
    - Evento no vigente en su `fecha_registro`: rechazada.
  - **Si se integra:**
    - Upsert del cliente por cédula, completando solo los campos vacíos.
    - Insert en `facturas` (`origen='contingencia'`, `tickets_impresos=true`, `tickets_impresos_at=fecha_registro`, `pc_id`, `usuario_id`, regla aplicada) y en `factura_metodos_pago`.
  - **Saldo**, por cada método con `acumula_saldo`:
    - Bloquea el saldo (mismo advisory lock).
    - `saldo_nuevo = saldo_actual + sobrante`, donde sobrante es el `saldoNuevo` calculado en la PC con saldo 0.
    - Upsert de `saldo_clientes` y registro en `historial_saldo` con los tickets impresos.
    - Nunca negativo, conforme a la regla de nov 2026.
- Guarda el lote en `lotes_contingencia` y devuelve `{ integradas, duplicadas, errores, detalle[] }`.

**Pantalla `src/app/pages/crud/ContingenciaSubida.tsx`** en `/configuracion/contingencia` (Admin):
- Subida de varios `.jsonl`, revisión previa (simulación) y confirmación.
- Reporte de incidencias descargable en Excel con `xlsx`: factura, PC, usuario, tickets impresos y motivo.
- Historial de lotes.
- Al confirmar, envía los consentimientos pendientes con `enviarConsentimientoCliente` (`src/lib/api/consentimientos.ts`), agrupados por cliente sin `fecha_aceptacion`.
- Esta pantalla y su RPC siguen funcionando con la contingencia activa.

## Fase 5 — "Registrar sin imprimir" en Registro
- Casilla solo para Admin en el diálogo final de `Registro.tsx`: "Registrar sin imprimir (tickets ya entregados en contingencia)".
- Guarda la factura y los movimientos de saldo como siempre, y la marca con `marcarFacturasComoImpresas` (`src/lib/api/facturas.ts`) sin enviar nada a la impresora.

## Fase 6 — Documentación y despliegue
- **Documentación:** `docs/contingencia.md` con la operación, las claves y el despliegue, y una sección corta en `CLAUDE.md` con las rutas, `api/` y las variables `CONTINGENCIA_PRIVATE_KEY`, `CONTINGENCIA_SECRET` y `CONTINGENCIA_SUPERVISOR_EMAIL`.
- **Memoria:** actualizar `project_contingencia_offline.md`: aprobada y en implementación.
- **Despliegue:**
  1. Ejecutar `supabase_contingencia.sql`.
  2. Configurar las variables en Vercel.
  3. Publicar la web.
  4. Regenerar el instalador y reinstalar el conector en cada PC.
  5. Verificar el acceso directo y que la configuración del día se guarde.

## Archivos críticos
- **Conector:** `printer-connector/server.js`, `printer-connector/install-windows.ps1`, `scripts/make-printer-windows-zip.sh`.
- **SQL:** `supabase_contingencia.sql`.
- **Serverless:** `api/contingencia-bloqueo.js`, `api/config-contingencia.js`, `api/importar-contingencia.js` (reutilizan `api/_supabase.js`).
- **Lógica compartida y app local:** `src/lib/calculo-tickets.ts` (extraído de `Registro.tsx`), `src/contingencia/*`, `contingencia.html`, `vite.contingencia.config.ts`.
- **Web:** `src/app/App.tsx`, `src/app/pages/ConfigDashboard.tsx`, `src/app/components/Layout.tsx`, `src/app/pages/Registro.tsx`, `src/lib/api/pos-printer.ts`, y las páginas nuevas `ContingenciaBloqueo.tsx` y `ContingenciaSubida.tsx`.

## Verificación
1. **Build:** `npm run build` y `npm run build:contingencia` sin errores.
2. **Regresión de Registro:** con la factura de siempre (dos métodos y monto mayor al máximo), comparar tickets y saldos antes y después de extraer `calculo-tickets.ts`.
3. **Bloqueo** (con `npx vercel dev`):
   - Con otro Admin, la pantalla de bloqueo no aparece, y `POST /api/contingencia-bloqueo` responde 403.
   - Con Edison, se activa. El banner aparece, Registro queda bloqueado y un `INSERT` en `facturas` desde el SQL Editor falla. Reportería sigue funcionando.
   - Llamar `activar_contingencia` con la anon key falla.
4. **Configuración del día:**
   - Al iniciar sesión en la web se crea `config.json` en `CONTINGENCIA_DIR`.
   - Si se altera un byte, el conector la rechaza.
   - Una config de ayer se rechaza.
   - Si se atrasa el reloj de la PC más de 5 min, se bloquea el registro.
5. **Registro sin internet:**
   - Con el conector en modo `file` y la red desconectada: login offline, 3 facturas registradas, tickets en el spool, 3 líneas en el `.jsonl`.
   - Si se repite una factura en la misma PC, se rechaza.
6. **Subida:**
   - La simulación muestra el resumen correcto.
   - Al aplicar quedan facturas con `origen='contingencia'` y saldo = saldo previo + sobrante (caso del PDF: $15 + $10 = $25), y se envían los correos de consentimiento.
   - Si se sube otra vez el mismo archivo, todo queda como duplicado y los saldos no cambian.
   - Si se edita una línea, se reporta como alterada.
7. **Desactivación:**
   - Sin lotes, pide forzar con motivo. Con lotes, se desactiva y todo vuelve a operar.
8. **Registrar sin imprimir:** la factura queda guardada con `tickets_impresos=true` y no se crea ningún trabajo en `/jobs` del conector.
9. **Reinstalación:** reinstalar el conector conserva los `.jsonl` y `config.json`.
10. **Respaldo:**
    - `git ls-remote --tags origin` muestra la etiqueta `respaldo-pre-contingencia-2026-12-08`.
    - Existe el zip de respaldo.
    - `supabase_contingencia_rollback.sql`, probado en un proyecto o esquema de prueba, deja el esquema igual al de hoy.
