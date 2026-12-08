# Eliminación de facturas (Configuración → Facturas)

Pantalla solo para administradores que lista las facturas ingresadas, permite filtrarlas y eliminar una factura recalculando los saldos acumulados del cliente.

- Pantalla: `src/app/pages/FacturasAdmin.tsx` (ruta `/configuracion/facturas`)
- API: `src/lib/api/facturas.ts` (`fetchFacturasAdmin`, `simularEliminacionFactura`, `eliminarFacturaAdmin`)
- Base de datos: `supabase_eliminar_factura_admin.sql` (RPC `eliminar_factura_admin`, ejecutada en Supabase en noviembre de 2026)

## Reglas

| Regla | Detalle |
|---|---|
| Quién puede eliminar | Solo usuarios con `rol = 'Admin'` y `activo = true`. Se valida en las rutas, en la pantalla y en la RPC. |
| Qué facturas | Solo de campañas vigentes: `activo = true` y fecha actual entre `fecha_inicio` y `fecha_fin`. |
| Tickets impresos | Se permite eliminar, con una advertencia roja: los tickets físicos no se recuperan. |
| Motivo | Obligatorio. |
| Confirmación | Antes de eliminar, la RPC se ejecuta con `p_simular = true` y devuelve el cálculo de saldos sin modificar nada. El diálogo lo muestra; después de eliminar se muestra el resultado real. |
| Auditoría | Cada eliminación se guarda en `reversos_facturas` con `origen = 'admin'`, usuario, motivo y un snapshot (factura, métodos de pago, historial de saldo, valores originales de las facturas posteriores y cálculo aplicado). |

Limitación de seguridad: la app usa login propio sobre la tabla `usuarios`, no Supabase Auth. La RPC confía en el `p_usuario_id` que envía el navegador, que es el mismo nivel de seguridad del resto de la app.

## Recálculo de saldos

Los saldos se encadenan por **cliente + campaña + método de pago** en `historial_saldo`: cada factura parte del saldo que dejó la anterior.

Al eliminar una factura, para cada método de pago:

1. Se toma como punto de partida el `saldo_anterior` de la factura eliminada.
2. Se recorren las facturas posteriores del mismo cliente, campaña y método, en orden. Cada una **conserva sus tickets** y su aporte neto (`saldo_nuevo − saldo_anterior`); solo se recalculan sus saldos:
   `saldo_anterior = saldo que viene`, `saldo_nuevo = MAX(saldo que viene + aporte neto, 0)`.
3. El saldo final queda en `saldo_clientes`.

Las facturas registradas con reglas que **no acumulan saldo** tienen aporte neto 0: eliminarlas no cambia el saldo del cliente ni recalcula otras facturas.

## Decisión: el saldo nunca queda negativo (Opción 1)

**Decidido con el cliente en noviembre de 2026.** El cliente indicó que el caso es raro y se da sobre todo en facturas grandes que no acumulan saldo.

### El caso

Se elimina una factura antigua cuyo saldo el cliente **ya usó** para ganar tickets en una compra posterior. Ese ticket ya fue entregado y no se puede recuperar.

Ejemplo (1 ticket por cada $20):

| Factura | Compra | Saldo que trae | Tickets | Saldo que queda |
|---|---|---|---|---|
| A | $15 | $0 | 0 | $15 |
| B | $10 | $15 | 1 | $5 |
| C | $8 | $5 | 0 | $13 |

Al eliminar A, el ticket de B se ganó en parte con el saldo de A.

### Opciones evaluadas

| | Opción 1 (elegida): ajustar a $0 | Opción 2: saldo negativo |
|---|---|---|
| Ticket ya entregado | Se mantiene | Se mantiene |
| Resultado del ejemplo | B → $0, C → **$8** | B → −$10, C → **−$2** |
| Saldo del cliente | Nunca negativo | Puede quedar negativo (el cliente "debe" saldo) |
| Exactitud | Se perdona la parte del ticket que salió del saldo eliminado | Se descuenta exactamente el aporte de la factura eliminada |
| Cambios adicionales | Ninguno | Adaptar Registro para manejar saldos negativos |

Con la Opción 1, el diálogo marca las facturas afectadas con el aviso ámbar "ajustado a $0.00", y cada fila del cálculo trae `ajustado_a_cero = true`.

Caso real verificado con una simulación (sin cambios en la base): un cliente con 10 facturas en EFECTIVO. Al eliminar la primera, que aportó $6.15, el saldo bajaría solo $2.25 (de $9.20 a $6.95), porque dos facturas posteriores ya habían usado ese saldo para ganar tickets.

### Si en el futuro se quiere la Opción 2

1. En `eliminar_factura_admin` (`supabase_eliminar_factura_admin.sql`), cambiar
   `v_nuevo := GREATEST(v_running + v_delta, 0.00);` por `v_nuevo := v_running + v_delta;`.
2. Revisar que `saldo_clientes.saldo` e `historial_saldo` acepten valores negativos (hoy no hay CHECK que lo impida).
3. Adaptar el cálculo de `Registro.tsx` (`calcularResultadoMetodos`) para que un saldo negativo se descuente de la compra antes de calcular tickets y se muestre claramente en pantalla y en el ticket.
4. Ajustar en `FacturasAdmin.tsx` los textos del aviso "ajustado a $0.00".
