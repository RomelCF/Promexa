# Pedidos directos (compra sin carrito ni pasarela)

El comprador solicita unidades de un producto o personas para un servicio; el vendedor decide a quién atender; el pago ocurre fuera de Promexa (Yape, Plin o transferencia) y se acredita con un **voucher obligatorio**. Cada paso queda registrado y aparece como mensaje en el chat entre ambos.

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
| `POST` | `/orders` `{ productId, quantity?, deliveryMethod, pickupAt?, deliveryAddress?, deliveryLatitude?, deliveryLongitude?, note? }` | Comprador (cuenta personal) |
| `GET` | `/orders/purchases` | Comprador |
| `GET` | `/orders/sales` | Vendedor (cuenta de negocio) |
| `PATCH` | `/orders/:id/:action` `{ paymentMethod?, paymentProof?, note? }` | Según la acción |

`action` ∈ `accept`, `reject`, `pay`, `reject-payment`, `complete`, `cancel`.

## Modalidad y estimación de entrega

- `quantity` representa unidades para productos y personas para servicios.
- `deliveryMethod` debe ser una modalidad ofrecida por el producto (`pickup` o `shipping`). Si se ofrece más de una, el comprador elige una.
- Para `pickup` se exige `pickupAt` futuro en formato ISO 8601. Para `shipping` se exigen `deliveryLatitude` y `deliveryLongitude`; `deliveryAddress` es la etiqueta legible, no la fuente del cálculo de ruta.
- Las cuentas de negocio y compradores marcan el punto en un mapa Leaflet con teselas públicas de OpenStreetMap. Las teselas revelan al servidor OSM la zona visible y la IP del visitante; el marcador exacto se envía solo al API de Promexa. El API intenta obtener el nombre de la dirección con el Nominatim autoalojado. Si no puede, el negocio puede escribir el nombre manualmente; la selección de mapa sigue siendo obligatoria para ofertas nuevas.
- Los pedidos de envío guardan el punto del comprador y el punto de negocio en el perfil. El catálogo muestra el nombre de la ubicación configurada por el negocio.
- `POST /locations/reverse` acepta coordenadas y devuelve una etiqueta usando únicamente el Nominatim local.
- Las solicitudes guardan una copia de la modalidad, dirección, tiempo de preparación, distancia, duración y hora estimada; la información no cambia si después se edita la oferta.
- El envío geocodifica ambas direcciones y calcula una ruta en **servicios autoalojados**: `NOMINATIM_BASE_URL` (por defecto `http://localhost:8080`) y `OSRM_BASE_URL` (por defecto `http://localhost:5000`). No se envían direcciones a proveedores externos. La configuración solo acepta hosts locales o nombres de servicio `nominatim`/`osrm`.
- Para que el cálculo funcione, esos servicios deben estar ejecutándose con datos de mapas de Perú. Si no están disponibles o una dirección no se puede ubicar, la compra se rechaza con un error visible; no se guarda una ETA inventada. La ETA aproximada suma la duración de la ruta y el tiempo de preparación, sin incluir tráfico en tiempo real.

- **Sin OSRM (`OSRM_ENABLED=false`, usado en Render):** la ruta se estima dentro del API con la distancia en línea recta × 1.4 a 20 km/h, sin enviar ubicaciones a terceros. Es menos precisa porque no sigue las calles. Los puntos a más de 100 km del negocio se rechazan.

### Preparar rutas locales para Lima

En Windows, desde la raíz del repositorio, ejecutar:

```powershell
.\apps\api\scripts\setup-osrm-lima.ps1
```

El script descarga el extracto PBF de Lima de BBBike, verifica su checksum, prepara el grafo con OSRM y levanta `docker-compose.maps.yml`. Los archivos descargados y generados se guardan bajo `data/osrm-lima/` (excluido de Git); el contenedor publica OSRM solo en `localhost:5000` y limita su memoria a 2 GB. La cobertura se limita al área del extracto de Lima: si un punto queda fuera y no existe ruta, el pedido no se crea y el API muestra el motivo. El mapa de origen es OpenStreetMap; conserva la atribución OSM mostrada en la interfaz.

## Integración futura: facturación electrónica (SUNAT)

El punto de integración es la transición a **`COMPLETED`**: en ese momento el pedido tiene vendedor, comprador, producto, cantidad, precio unitario, total, método de pago y fecha. La propuesta es publicar un evento `order.completed.v1` por el *Transactional Outbox* existente y que un worker llame a la API del otro equipo, con reintentos e idempotencia por `order.id`. Faltaría pedir al comprador su DNI/RUC (boleta o factura) y al vendedor su RUC.

## Pendiente

- Calificación del vendedor después de `COMPLETED`.
- El voucher es privado: la ruta pública `/storage/images/voucher/...` responde 404 y la imagen solo se obtiene con `GET /orders/:id/voucher`, con sesión del comprador o del vendedor del pedido.
