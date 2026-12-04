# State y Clean Architecture en solicitudes de amistad

El módulo `apps/api/src/modules/friend-requests` implementa el envío y la
respuesta a solicitudes con separación de dependencias. También conserva el
seguimiento inmediato de negocios que comparte el endpoint de envío.

## Flujo y dependencias

```text
UsersController → UsersService → FriendRequestsFacade
                                   ↓
                  SendFriendRequestUseCase / RespondFriendRequestUseCase
                                   ↓
                  FriendRequest + FriendRequestState

Casos de uso → FriendRequestRepository (puerto de aplicación)
                                   ↑
                  PrismaFriendRequestRepository → PostgreSQL
```

- **Dominio:** `domain/friend-request.ts` define el modelo, los estados y los
  errores propios. No importa NestJS ni Prisma.
- **Aplicación:** `application/` coordina perfiles, persistencia y notificaciones
  mediante el puerto `FriendRequestRepository`. Puede ejecutarse con un
  repositorio en memoria, sin framework ni base de datos.
- **Infraestructura:** `infrastructure/prisma-friend-request.repository.ts`
  implementa el puerto mediante Prisma.
- **Presentación:** `presentation/friend-requests.facade.ts` convierte errores
  propios a excepciones HTTP. Los controladores existentes conservan sus rutas.
- **Composición:** `friend-requests.module.ts` conecta el puerto con Prisma y
  construye los casos de uso mediante inyección de dependencias.

La implementación concreta depende del puerto de aplicación. Los casos de uso
no importan esa implementación: esa inversión de dependencias es la diferencia
entre esta separación y organizar únicamente carpetas.

## Patrón State y consulta por tabla

`FriendRequest` delega las operaciones a una implementación de
`FriendRequestState`: `PendingState`, `AcceptedState` o `RejectedState`.
El registro `states` selecciona el objeto por el estado persistido, sin una
cadena de condiciones para seleccionar la clase.

| Estado actual | Enviar solicitud | Aceptar | Rechazar |
|---|---|---|---|
| PENDING | Informa pendiente enviada o recibida | ACCEPTED | REJECTED |
| ACCEPTED | Informa que ya son amigos | Sin escritura ni notificación | REJECTED |
| REJECTED | PENDING, con la dirección del nuevo envío | ACCEPTED | REJECTED |

Estas transiciones conservan el comportamiento previo, incluyendo aceptar una
solicitud rechazada y rechazar una aceptada. Rechazar de nuevo también conserva
la escritura y la notificación existentes. Endurecer esas reglas requiere un
cambio funcional separado.

Antes de responder se comprueba que el actor sea el destinatario. Para aceptar,
ambos perfiles deben ser personales. El envío a negocios sigue produciendo
una relación aceptada inmediata y una notificación `NEW_FOLLOWER`.

## Alcance y validación

Esta arquitectura se aplica al envío, aceptación y rechazo; las consultas de
relaciones, listados, eliminación de seguimientos y otros módulos aún usan la
organización anterior. No se afirma que toda Promexa implemente Clean Architecture.

El flujo ahora usa [Transactional Outbox](notification-outbox.md): los cambios
de amistad y sus eventos se guardan en la misma transacción; un consumidor crea
las notificaciones con reintentos e idempotencia. Requiere aplicar la migración
`20261121010000_notification_outbox` antes de iniciar la API.

Desde `apps/api`:

```sh
npm run build
npm test
```

`test/friend-requests.test.cjs` verifica transiciones, reenvíos, permisos,
notificaciones, errores y casos de uso con un puerto en memoria.
`test/business-relationships.test.cjs` verifica la integración del servicio
existente con el adaptador Prisma y los flujos de amistad, negocios y chat.
