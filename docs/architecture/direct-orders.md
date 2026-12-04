# Pedidos directos (compra sin carrito ni pasarela)

El comprador pide **un producto** al vendedor; el vendedor decide a quién venderle; el pago ocurre fuera de Promexa (Yape, Plin o transferencia) y se acredita con un **voucher obligatorio**. Cada paso queda registrado y aparece como mensaje en el chat entre ambos.

## Estados

```
REQUESTED --accept (vendedor)--> ACCEPTED --pay (comprador + voucher)--> PAID --complete (vendedor)--> COMPLETED
REQUESTED --reject (vendedor)--> REJECTED
PAID --reject-payment (vendedor)--> ACCEPTED        voucher inválido: el comprador sube otro
REQUESTED | ACCEPTED --cancel (comprador o vendedor)--> CANCELLED
```

Las reglas viven en `apps/api/src/modules/orders/domain/order.ts` (función pura `nextStatus`).

## Decisiones

- **Stock manual:** no hay contador de unidades. Varios pedidos del mismo producto pueden completarse; cuando el vendedor se queda sin stock, pausa el producto (`Reservado`) y nadie puede solicitarlo hasta que lo reactive.
- **Orden de atención:** `GET /orders/sales` devuelve las solicitudes ordenadas por el **primer mensaje** que el comprador envió por ese producto (o la solicitud, si no escribió antes). El vendedor elige libremente; aceptar una no rechaza las demás.
- **Un pedido activo por comprador y producto:** se garantiza con una transacción `Serializable`.
- **Datos congelados:** nombre, imagen y precio unitario (`Decimal(10,2)`) se copian al pedido; si el producto se edita o se borra, el pedido no cambia (`productId` pasa a `NULL`).
- **Voucher:** se sube con `POST /storage/images/voucher` y el API solo acepta URLs de vouchers subidos por el propio comprador.
- **"+N compras":** el marketplace devuelve `purchases` = pedidos `COMPLETED` del producto.

## API

| Método | Ruta | Quién |
|---|---|---|
| `POST` | `/orders` `{ productId, quantity?, note? }` | Comprador (cuenta personal) |
| `GET` | `/orders/purchases` | Comprador |
| `GET` | `/orders/sales` | Vendedor (cuenta de negocio) |
| `PATCH` | `/orders/:id/:action` `{ paymentMethod?, paymentProof?, note? }` | Según la acción |

`action` ∈ `accept`, `reject`, `pay`, `reject-payment`, `complete`, `cancel`.

## Integración futura: facturación electrónica (SUNAT)

El punto de integración es la transición a **`COMPLETED`**: en ese momento el pedido tiene vendedor, comprador, producto, cantidad, precio unitario, total, método de pago y fecha. La propuesta es publicar un evento `order.completed.v1` por el *Transactional Outbox* existente y que un worker llame a la API del otro equipo, con reintentos e idempotencia por `order.id`. Faltaría pedir al comprador su DNI/RUC (boleta o factura) y al vendedor su RUC.

## Pendiente

- Calificación del vendedor después de `COMPLETED`.
- El voucher se sirve por una URL pública no adivinable (UUID). Si se exige privacidad estricta, la lectura debería requerir sesión de comprador o vendedor.
