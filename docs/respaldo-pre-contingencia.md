# Respaldo antes del modo de contingencia sin internet

**Fecha del respaldo:** 08/12/2026.
**Versión respaldada:** la que estaba en producción ese día, commit `6fb4be0` ("Mostrar el rango consultado en el recuadro verde de Reportería").

Este documento sirve para volver exactamente a esa versión si el modo de contingencia no funciona y se decide retirarlo.

## Qué quedó respaldado

| Elemento | Dónde está |
|---|---|
| Código completo | Etiqueta git `respaldo-pre-contingencia-2026-12-08` y rama `respaldo/pre-contingencia`, ambas en GitHub, sobre `6fb4be0` |
| Deployment de Vercel en producción | `https://vercel.com/onewayec81s-projects/punto-de-canje-paseo-san-francisco/EDRUg4GdXrQcZyhZrcGXnM9L2DqZ` |
| Instalador Windows del conector | `public/installers/respaldo/paseo-ticket-printer-windows-pre-contingencia.zip` (SHA-256 `3a7f7828…36434a`) |
| Instalador macOS del conector | `public/installers/respaldo/paseo-ticket-printer-mac-pre-contingencia.dmg` (SHA-256 `f8573ce5…50f378`) |
| Base de datos | `supabase_contingencia_rollback.sql` deshace todo lo que agrega `supabase_contingencia.sql` |

Los instaladores también están versionados dentro de la etiqueta, en `public/installers/`.

El desarrollo de la contingencia se hace en la rama `feature/contingencia-offline` y solo se fusiona a `main` cuando esté probado.

## Antes de ejecutar el SQL de contingencia

Descarga un backup de la base de datos: Supabase Dashboard › Database › Backups. Como alternativa, exporta con `pg_dump` las tablas `facturas`, `factura_metodos_pago`, `clientes`, `saldo_clientes` e `historial_saldo`.

## Cómo volver a la versión anterior

Haz los pasos en este orden.

### 1. Desbloquear la plataforma

Si el modo contingencia quedó activo, Edison lo desactiva desde su pantalla. Si la pantalla no funciona, ejecuta en el SQL Editor de Supabase:

```sql
UPDATE estado_contingencia SET activo = false, desactivado_en = now(), motivo_desactivacion = 'Rollback';
```

### 2. Web (Vercel)

Usa una de estas dos opciones:

- **Inmediata:** en Vercel › Deployments, abre el deployment indicado en la tabla y elige **"Promote to Production"** (Instant Rollback).
- **Definitiva en git:**
  - Si la contingencia ya está en `main`, ejecuta `git revert -m 1 <commit-del-merge>` y luego `git push origin main`.
  - Si es necesario forzar el estado exacto, restaura desde la etiqueta con `git checkout respaldo-pre-contingencia-2026-12-08 -- .`, haz commit y push.

### 3. Base de datos

1. Ejecuta `supabase_contingencia_rollback.sql` en el SQL Editor. Quita los triggers de bloqueo, las funciones, las tablas de contingencia y las columnas nuevas de `facturas`.
2. Si ya se integraron facturas de contingencia (`origen = 'contingencia'`), el script **no borra** las columnas. Las facturas y los saldos integrados son reales, así que debes decidir antes si se conservan.

### 4. Conector de impresora (en cada PC)

1. Descarga `public/installers/respaldo/paseo-ticket-printer-windows-pre-contingencia.zip`.
2. Ejecuta `Instalar.bat`.
3. Verifica la consola en *Configuración › Impresora POS* e imprime un ticket de prueba.

Los registros de contingencia quedan en `%LOCALAPPDATA%\PaseoTicketPrinterData`. El conector anterior no los usa y se pueden conservar como evidencia.

### 5. Variables de Vercel

Puedes borrar `CONTINGENCIA_PRIVATE_KEY`, `CONTINGENCIA_SECRET` y `CONTINGENCIA_SUPERVISOR_EMAIL`. Si se dejan, no afectan a la versión anterior.
