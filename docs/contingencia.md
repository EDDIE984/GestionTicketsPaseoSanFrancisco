# Modo de contingencia sin internet

Permite seguir registrando facturas e imprimiendo tickets en cada PC cuando el centro comercial pierde internet. Al volver la conexión, el administrador sube los registros y el sistema integra facturas, clientes y saldos.

Propuesta aceptada por el cliente: `docs/propuesta-contingencia-sin-internet.pdf`. Diseño técnico: `docs/superpowers/specs/2026-12-08-contingencia-offline-design.md`. Respaldo para volver a la versión anterior: `docs/respaldo-pre-contingencia.md`.

## Piezas

| Pieza | Archivo |
|---|---|
| SQL (bloqueo, estado, lotes, importación) | `supabase_contingencia.sql` |
| SQL de vuelta atrás | `supabase_contingencia_rollback.sql` |
| Bloqueo / desbloqueo (solo supervisor) | `api/contingencia-bloqueo.js` |
| Configuración del día sellada (Ed25519) | `api/config-contingencia.js` |
| Importación de registros (Admin) | `api/importar-contingencia.js` |
| Utilidades comunes de las funciones | `api/_contingencia.js` |
| Generar claves | `scripts/generar-claves-contingencia.js` (`npm run contingencia:claves`) |
| Rutas del conector | `printer-connector/contingencia.js` (montado en `server.js`) |
| Aplicativo local | `src/contingencia/*`, `contingencia.html`, `vite.contingencia.config.ts` (`npm run build:contingencia`) |
| Cálculo de tickets compartido | `src/lib/calculo-tickets.ts` (lo usan Registro y el aplicativo local) |
| Pantalla de bloqueo (solo supervisor) | `/configuracion/contingencia/bloqueo` (`ContingenciaBloqueo.tsx`, `ContingenciaRespaldo.tsx`) |
| Pantalla de subida (Admin) | `/configuracion/contingencia` (`ContingenciaSubida.tsx`) |
| Banner y pantallas bloqueadas | `src/app/components/ContingenciaContext.tsx` |

## Quién hace qué

- **Supervisor (`edison.sosa@onewayec.com`):** activa y desactiva el bloqueo y genera el archivo de respaldo de configuración. La pantalla solo aparece para ese correo. Además, el servidor vuelve a validar el correo y la contraseña en cada acción. Se puede cambiar con la variable `CONTINGENCIA_SUPERVISOR_EMAIL` (Vercel); también hay que cambiar `email_supervisor_contingencia()` en el SQL y `SUPERVISOR_CONTINGENCIA_EMAIL` en `src/lib/api/contingencia.ts`.
- **Administrador:** carga el archivo de respaldo en una PC si hace falta, sube los registros de todas las PC y revisa las incidencias.
- **Usuarios de registro:** usan el acceso directo "Tickets - Contingencia" del escritorio, con su mismo usuario y contraseña.

## Operación

### Antes del corte (automático)

Cada vez que alguien inicia sesión en la web, y luego cada 15 minutos, `Layout.tsx`:

1. Pide a `/api/config-contingencia` la configuración del día.
2. Se la entrega al conector local (`POST http://127.0.0.1:3010/contingencia/config`).

La configuración contiene:

- Campañas vigentes hoy, con sus reglas, locales y cupones.
- Locales, categorías y métodos de pago.
- Usuarios activos con su hash de contraseña.
- La clave del día para firmar los registros.

Va firmada con Ed25519 y **solo vale para la fecha de Ecuador en que se generó**.

### Durante el corte

1. El administrador avisa al supervisor, y el supervisor activa el bloqueo en `/configuracion/contingencia/bloqueo`. Mientras está activo:
   - La base de datos rechaza escrituras en facturas, saldos, campañas, cupones, locales y métodos de pago (triggers).
   - La web muestra un banner rojo y bloquea Registro, Facturas y los CRUD afectados.
   - Reportería y Tráfico siguen funcionando.
2. En cada PC se abre "Tickets - Contingencia" (`http://127.0.0.1:3010/contingencia`).
3. Si la PC no tiene la configuración de hoy:
   - El supervisor genera el archivo de respaldo desde su pantalla (necesita internet en algún equipo, por ejemplo un celular).
   - El administrador lo carga en el aplicativo con "Cargar archivo de respaldo".
4. Se registran las facturas y se imprimen los tickets. No hay saldos durante el corte: cada factura se calcula con saldo 0.
5. Cada registro se agrega a `registros-<PC>-<fecha>.jsonl` con una cadena HMAC, que permite detectar si se edita o se borra una línea.

Datos en cada PC (fuera de la carpeta de instalación, así que sobreviven a una reinstalación):

- **Windows:** `%LOCALAPPDATA%\PaseoTicketPrinterData\contingencia`
- **macOS:** `~/Library/Application Support/PaseoTicketPrinterData/contingencia`

Si alguien atrasa el reloj de la PC más de 5 minutos, o la configuración no es de hoy, el aplicativo bloquea el registro.

### Al volver internet

1. En cada PC, pestaña "Registros", se descarga el archivo `.jsonl` del día.
2. El administrador entra a `/configuracion/contingencia`, sube todos los archivos y pulsa **Revisar registros**. Esto hace una simulación que no escribe nada.
3. Revisa el resumen y las incidencias, y pulsa **Confirmar e integrar**. El sistema:
   - Crea o completa el cliente por cédula (solo llena campos vacíos).
   - Crea la factura con `origen='contingencia'` y los tickets como ya impresos.
   - Suma al saldo actual el sobrante calculado en la PC. El saldo nunca queda negativo.
   - Envía el correo de consentimiento a los clientes que aún no lo aceptaron.
4. Se descarga el reporte de incidencias en Excel. Se rechazan las facturas duplicadas, las de campaña no vigente y las de líneas alteradas. El administrador decide si se descartan o se reingresan a mano.
5. Para reingresar a mano una factura cuyos tickets ya se entregaron, el Admin usa en Registro el botón **Registrar sin imprimir (tickets ya entregados en contingencia)**. La factura y el saldo se guardan como siempre, y no se envía nada a la impresora.
6. El supervisor desactiva el bloqueo:
   - Si no se subió ningún lote desde la activación, el sistema pide forzar con un motivo.
   - Subir el mismo archivo dos veces es seguro: la segunda vez todo sale como duplicado y los saldos no cambian.

## Puesta en marcha (una sola vez)

1. **Claves:** `npm run contingencia:claves`.
   - Crea `printer-connector/contingencia-clave-publica.pem`. Este archivo **sí** va al repositorio; sin él, los instaladores no se generan.
   - Imprime `CONTINGENCIA_PRIVATE_KEY` y `CONTINGENCIA_SECRET`. Son secretos: no se suben al repositorio y nunca llevan el prefijo `VITE_`.
2. **Vercel:** en Project Settings › Environment Variables, agregar `CONTINGENCIA_PRIVATE_KEY` y `CONTINGENCIA_SECRET`, y opcionalmente `CONTINGENCIA_SUPERVISOR_EMAIL`. Agregarlas también al `.env` local para usar `npx vercel dev`.
3. **Supabase:**
   - Descargar un backup.
   - Ejecutar `supabase_contingencia.sql` en el SQL Editor.
4. **Web:** publicar en Vercel.
5. **Instaladores:** regenerarlos (`docs/instaladores-impresora.md`). Los scripts compilan el aplicativo local (`build:contingencia`) y fallan si falta la clave pública. Luego reinstalar el conector en cada PC y verificar:
   - Que aparece el acceso directo "Tickets - Contingencia".
   - Que, después de iniciar sesión en la web, `config.json` aparece en la carpeta de datos.

Si se cambian las claves, hay que reinstalar el conector en todas las PC, porque la clave pública va dentro del instalador.

## Desarrollo local

```bash
npm run printer:server        # conector en modo file (spool en printer-connector/data)
npm run build:contingencia    # compila el aplicativo dentro de printer-connector/public/contingencia
npm run dev:contingencia      # aplicativo con recarga en caliente (proxy al conector en :3010)
npx vercel dev                # web + funciones /api
```

## Vuelta atrás

Ver `docs/respaldo-pre-contingencia.md`. En resumen:

1. Desbloquear.
2. Volver al deployment anterior en Vercel.
3. Ejecutar `supabase_contingencia_rollback.sql`. Conserva las facturas importadas y sus columnas si existen.
4. Reinstalar el conector anterior.
