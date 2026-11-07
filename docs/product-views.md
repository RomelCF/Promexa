# Metricas de interes y atencion comercial

El panel privado del marketplace muestra visitas, consultas, favoritos y primera respuesta. No crea pedidos ni registra ventas, ingresos, conversion a compra o pagos. El estado Reservado sigue siendo solo disponibilidad del producto.

## Definiciones

- **Personas que vieron:** cuentas personales distintas que abrieron al menos un detalle en el periodo. Ver tarjetas, buscar, guardar o abrir el chat no registra visitas.
- **Vistas unicas de productos:** parejas persona/producto con una visita en el periodo. Se registra como maximo una visita diaria en hora de Lima, y se vuelve a deduplicar al consultar un periodo o el acumulado. Una persona que visita dos productos aporta dos parejas y una persona.
- **Personas que consultaron:** personas distintas cuya primera consulta por algun producto pertenece al periodo.
- **Primeras consultas por producto:** primer mensaje realmente persistido de cada pareja persona/producto. Se usa `productId` y destinatario vendedor; mensajes repetidos y reintentos no aumentan la cifra. Las consultas sin producto no se atribuyen. Se aprovecha el historial existente y solo se consideran remitentes personales que no sean ADMIN.
- **Tasa de consulta:** parejas persona/producto que tuvieron una vista y su primera consulta posterior dentro del mismo periodo, divididas entre las parejas con visitas. Incluye solo la interseccion: consultas directas sin vista y consultas anteriores a la vista no inflan el porcentaje. Sin visitas se devuelve null y se muestra Sin visitas. No es conversion a compra.
- **Guardados actuales:** favoritos activos de personas, excluidos administradores. La misma cuenta cuenta una vez por producto. Quitar el favorito disminuye el total. Es una fotografia actual en todos los periodos; no tiene comparacion historica.
- **Primera respuesta:** primer mensaje del negocio a la persona posterior a su primera consulta del producto, medido en minutos. El promedio incluye solo consultas respondidas hasta el momento de generar el informe. Como las respuestas no tienen producto vinculado, se atribuyen por conversacion: una respuesta puede atender consultas de varios productos. No se afirma conocer el contenido de la respuesta. Las consultas pendientes se muestran aparte y no aportan cero al promedio.

No se contabilizan visitas del propietario, de cuentas comerciales o de administradores. Una cuenta no permite identificar personas fisicas entre varias cuentas. Solo se entregan cifras agregadas y los datos del catalogo propio; nunca identidades de visitantes o consultantes.

## Periodos y comparacion

El selector admite Acumulado, Ultimos 7 dias y Ultimos 30 dias. Los periodos empiezan a medianoche de Lima e incluyen hoy en curso, hasta la generacion del informe. La comparacion usa los 7 o 30 dias completos inmediatamente anteriores. La interfaz indica que el periodo actual incluye un dia parcial. Una base anterior cero se muestra como Sin base de comparacion, no como un crecimiento del 100 %. Las diferencias de tasas se expresan en puntos porcentuales.

Las consultas se agrupan por primera fecha historica antes de filtrar el periodo, por lo que repetir una consulta antigua no la convierte en una nueva. Las respuestas a esas consultas se calculan hasta el momento actual, aunque hayan llegado despues del periodo de la consulta.

Las visitas anteriores a la ampliacion diaria conservan su fecha original. No es posible reconstruir reaperturas antiguas no registradas. Los favoritos antiguos se importan cuando la persona abre el marketplace en el navegador donde estaban guardados. No se inventa una fecha historica para ellos.

Al borrar un producto o visitante se eliminan en cascada sus visitas y favoritos. Los mensajes conservan su historial, pero las metricas solo usan productos que siguen en el catalogo del negocio. Los totales no son un registro contable inmutable.

## Favoritos sincronizados

Los favoritos ahora viven en PostgreSQL, por usuario, y se cargan al entrar al marketplace. PUT guarda y DELETE quita de forma idempotente. La interfaz espera confirmacion antes de cambiar el corazon y permite reintentar si falla la carga.

La importacion del almacenamiento anterior se hace en lotes de hasta 200, ignora productos inexistentes y duplicados, y conserva la copia local si falla la sincronizacion. Solo borra esa copia despues de obtener correctamente los favoritos del servidor. Cada navegador migra su propia lista al abrirse.

## API autenticada

- `POST /api/v1/marketplace/products/:id/view`: registra actividad diaria elegible usando la identidad JWT.
- `GET /api/v1/marketplace/products/metrics?days=all|7|30`: exclusivo del negocio autenticado. Devuelve cifras actuales, productos, periodo y comparacion anterior (null en acumulado). No acepta identidad de vendedor proporcionada por el cliente.
- `GET /api/v1/marketplace/products/favorites`: IDs guardados por la persona autenticada.
- `PUT /api/v1/marketplace/products/:id/favorite`: guardar producto.
- `DELETE /api/v1/marketplace/products/:id/favorite`: quitarlo.
- `POST /api/v1/marketplace/products/favorites/import`: cuerpo `{ productIds: [...] }`, maximo 200 IDs. No acepta identidad ni campos extra.

Los endpoints de favoritos rechazan cuentas comerciales con 403. Las lecturas de productos no registran visitas implicitamente. Las consultas se derivan de mensajes persistidos y no tienen un endpoint para incrementar contadores manualmente.

## Base de datos y pruebas

Migraciones: `20261107120000_add_product_views` y `20261107140000_product_interest_metrics`. La segunda conserva las vistas existentes y amplia la clave a producto/persona/dia, incorpora favoritos e indexa las consultas por producto. Ambas estan aplicadas en la base local de esta sesion.

Desde `apps/api`:

```sh
npx prisma migrate deploy
npx prisma generate
npm test
node --test test/integration/*.test.cjs
npm run build
```

En Windows puede ser necesario detener brevemente el backend antes de regenerar Prisma si mantiene bloqueada su DLL. Reiniciarlo al terminar. Las pruebas de integracion requieren PostgreSQL y las migraciones aplicadas; revierten todos sus datos mediante una transaccion.

Desde `apps/web`: `npm run build`.
