# Facturación electrónica con FlowFacture

FlowFacture es el sistema de facturación de otro equipo (portal `https://flowfacture.vercel.app`, API `https://flowfacture-api.fly.dev`). Promexa emite una boleta o factura por cada pedido completado.

## Configuración

En `.env` y `apps/api/.env` (nunca en Git):

```env
FLOWFACTURE_URL=https://flowfacture-api.fly.dev
FLOWFACTURE_API_KEY=ff_...
```

La key se crea con la cuenta de desarrollador en `/developers/api-keys` (scopes `comprobantes:write` y `comprobantes:read`). El emisor es la empresa dueña de la key; en pruebas, EMPRESA DEMO UNO S.A.C., RUC 20999900012, con series B001 y F001. Sin key, Promexa funciona igual y no emite comprobantes.

## Flujo

1. Al subir el voucher, el comprador elige **Boleta (DNI de 8 dígitos)** o **Factura (RUC con dígito verificador de SUNAT)** y su nombre o razón social.
2. Cuando el vendedor confirma el pago, la misma transacción que marca el pedido COMPLETED inserta el evento `order.completed.v1` en `notification_outbox`.
3. El worker del outbox llama a `POST /api/v1/comprobantes/libre` con `X-API-Key` e `Idempotency-Key: promexa-order-<id>`; reintentar nunca duplica el comprobante.
   - Red caída, 401/403, 429 (respeta `Retry-After`) o 5xx: se reintenta con backoff.
   - 400/409/422 (datos rechazados): se guarda el motivo en `orders.invoiceError` y se muestra en Pedidos.
4. El pedido guarda `invoiceId` e `invoiceNumber` (`F001-1`). En Pedidos aparece "Ver comprobante": `GET /orders/:id/invoice` trae el PDF de FlowFacture, solo para comprador y vendedor.

## Límites conocidos

- Todo se emite como **gravado con IGV incluido** en el precio (verificado: S/ 51.00 = 43.22 + 7.78).
- No se consulta el estado después de emitir; en las pruebas FlowFacture respondió ACEPTADO de inmediato. Sus webhooks (aceptado, rechazado, observado, anulado) no están conectados.
- No hay anulación ni notas de crédito desde Promexa.
- El PDF de FlowFacture muestra mal las tildes ("DescripciÃ³n"); es de su generador, reportarlo a su equipo.
