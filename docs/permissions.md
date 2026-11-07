# Permisos por tipo de cuenta

`profileType` define las funciones personales o comerciales. `role` controla la administracion de la plataforma. El registro publico siempre asigna `USER`, incluso a negocios. El valor historico `BUSINESS` se conserva por compatibilidad de datos; no concede privilegios administrativos ni determina las funciones comerciales.

| Accion | Personal | Negocio |
| --- | --- | --- |
| Editar perfil propio, publicar, comentar, reaccionar y guardar publicaciones | Si | Si |
| Solicitar y aceptar amistad entre personas | Si | No |
| Seguir negocios | Si | No |
| Recibir seguidores personales | No | Si |
| Explorar marketplace | Si | Si |
| Guardar productos favoritos | Si | No |
| Iniciar consultas comerciales | Si | No |
| Crear, cambiar estado y eliminar productos propios | No | Si |
| Promocionar un producto real del catalogo propio en una publicacion | No | Si |
| Responder consultas recibidas de personas | No aplica | Si |
| Consultar metricas de interes del catalogo propio | No | Si |
| Acceder a endpoints administrativos | Solo ADMIN | Solo ADMIN |

## Reglas de seguridad

- La API consulta el tipo de perfil actual en la base de datos para autorizar la gestion de productos. Una cuenta personal recibe HTTP 403 aunque envie solicitudes manuales o conserve productos antiguos.
- Cambiar el estado o eliminar un producto exige tambien que pertenezca al usuario autenticado. Promocionar un producto exige la misma propiedad.
- Los productos antiguos de vendedores personales se conservan en la base de datos, pero no aparecen en el marketplace ni se pueden consultar por ID.
- Entre personas, solo una amistad aceptada autoriza mensajes nuevos. El historial y los productos antiguos no evitan esta regla.
- Una persona puede escribir a un negocio sin seguirlo. El negocio solo responde tras recibir un mensaje de esa persona. No hay mensajes entre negocios. Los controles se aplican tambien a eventos de escritura de WebSocket.
- Seguir un negocio no concede acceso a conversaciones ni autoriza publicidad por mensaje directo.
- La identidad del autor y vendedor se obtiene de la sesion. El editor de perfil no permite cambiar `profileType`, `role` ni verificacion. El registro publico no acepta privilegios adicionales.
- Los favoritos de productos se almacenan en PostgreSQL por usuario. La API y la interfaz los restringen a cuentas personales; las listas locales anteriores se importan al abrir el marketplace.

## Alcance

Las metricas generales de administracion requieren ADMIN. Cada negocio puede consultar exclusivamente las visitas, consultas, guardados y primera respuesta de su propio catalogo en el marketplace. Ver [registro de vistas](product-views.md). Las ventas y los pagos quedan fuera de esta etapa.

Los endpoints administrativos existentes conservan la gestion de cuentas. Una conversion de tipo de cuenta por parte del usuario no forma parte de esta version.

## Validacion

Ejecutar `npm test` y `npm run build` en `apps/api`, y `npm run build` en `apps/web`. Las pruebas incluyen intentos de venta de cuentas personales, propiedad de productos, ofertas comerciales, registro sin privilegios y restricciones de chat.
