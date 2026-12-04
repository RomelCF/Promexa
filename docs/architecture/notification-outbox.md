# Transactional Outbox para notificaciones de amistad

## Problema y comportamiento

Antes, el cambio de amistad y la creación de su notificación eran escrituras
separadas. Un fallo entre ellas podía dejar una solicitud aceptada sin avisar al
remitente. Ahora el cambio y un evento durable se confirman juntos; un worker
crea la notificación después.

```mermaid
sequenceDiagram
    participant API as Caso de uso
    participant DB as PostgreSQL
    participant W as Worker Outbox
    API->>DB: Transacción: amistad + marcar leídas + evento
    DB-->>API: Commit
    API-->>API: Responder al cliente
    W->>DB: Reservar evento pendiente
    W->>DB: Transacción: notificación idempotente + confirmación
    DB-->>W: Commit
```

Los endpoints y mensajes de respuesta se conservan. La amistad cambia antes de
responder; la notificación se vuelve visible posteriormente. Ese retraso es una
aplicación concreta de consistencia eventual. Con el worker activo, la entrega
comienza normalmente en el siguiente sondeo, pero puede demorarse por fallos o
acumulación de eventos. Las solicitudes pendientes siguen consultándose desde
la tabla de amistades.

El alcance incluye solicitudes enviadas, aceptadas y rechazadas, y nuevos
seguimientos de negocios. Las notificaciones de posts, comentarios y productos
mantienen su implementación previa.

## Atomicidad y capas

- `FriendRequestRepository.transaction` es un puerto independiente de Prisma.
  Los casos de uso ejecutan sus lecturas y escrituras mediante el repositorio
  transaccional y llaman a `enqueueNotification`.
- `PrismaFriendRequestRepository` usa transacciones SERIALIZABLE. Reintenta hasta
  tres ejecuciones ante conflictos de serialización o creación concurrente.
  Todas las operaciones de cada ejecución usan el mismo cliente transaccional.
- `NotificationOutbox` almacena eventos `friendship.notification.v1`, con payload
  y contexto de correlación. No depende de la disponibilidad del worker.
- `OutboxProcessor` y `OutboxWorker` son infraestructura. El dominio y los casos
  de uso no importan el procesador ni bibliotecas de colas.

Si falla el evento, se revierten el cambio de amistad y los marcadores de lectura.
Si el commit termina y la API se detiene, el evento queda en PostgreSQL para otra
instancia o el siguiente arranque.

## Reserva, recuperación e idempotencia

1. Un UPDATE con `FOR UPDATE SKIP LOCKED` reserva un evento y aumenta sus intentos.
2. La reserva tiene un token único y una fecha de vencimiento. Otra instancia puede
   recuperar el evento cuando venza una reserva abandonada.
3. El consumidor bloquea la fila y verifica que conserva una reserva vigente.
4. En una transacción SERIALIZABLE crea la notificación mediante `upsert` y marca
   el evento como procesado. La clave única `Notification.outboxEventId` evita
   duplicados al repetir la entrega y conserva una notificación ya leída.
5. Si falla la entrega, se libera la reserva y se programa un nuevo intento con
   backoff exponencial: desde 1 segundo, jitter de hasta 20%, límite de 5 minutos.

Los plazos se almacenan como `TIMESTAMPTZ` y se comparan con el reloj de PostgreSQL,
evitando depender de la zona horaria de cada conexión. Un worker cuyo token quedó
obsoleto no puede confirmar ni reprogramar la reserva de otro worker.

Los eventos pueden intentarse más de una vez; el efecto persistido de cada evento
es idempotente. No se promete entrega exactamente una vez hacia servicios externos.
Aquí la notificación y su confirmación comparten PostgreSQL. No hay un broker ni
una transacción distribuida entre servicios, y este flujo no requiere una Saga.

Varias instancias pueden completar eventos fuera de orden. Las notificaciones
conservan la fecha del evento y las solicitudes antiguas se marcan como leídas si
su estado, dirección o versión temporal ya cambiaron. La transacción del consumidor
también protege la carrera entre entrega y aceptación.

## Activación y migración

Desde `apps/api`, con PostgreSQL accesible:

```sh
npx prisma generate
npx prisma migrate deploy
npm run build
npm run start:prod
```

La migración `20261121010000_notification_outbox` añade la cola durable y una
columna nullable y única en las notificaciones; conserva las notificaciones
anteriores. Debe aplicarse antes de iniciar esta versión de la API.

| Variable | Valor inicial | Rango |
|---|---:|---|
| `OUTBOX_ENABLED` | true | false detiene el consumidor |
| `OUTBOX_POLL_INTERVAL_MS` | 1000 | 50–60000 ms |
| `OUTBOX_BATCH_SIZE` | 20 | 1–100 eventos por ciclo |
| `OUTBOX_LEASE_MS` | 30000 | 1000–300000 ms |

Estas variables se leen al arrancar. Desactivar el consumidor no impide guardar
eventos; otra instancia habilitada o un arranque posterior podrá entregarlos.
Cada worker ejecuta un solo lote a la vez y espera la operación activa al apagar.

En esta sesión la base habitual configurada en `127.0.0.1:5433` no estaba disponible.
La migración y las pruebas se ejecutaron en una base temporal separada con
PostgreSQL 18. La base habitual aún necesita `prisma migrate deploy` al estar disponible.

## Observabilidad y operación

Los eventos conservan `traceparent`, `tracestate` y `requestId`. El consumidor
restaura ese contexto y crea un span CONSUMER `outbox.deliver`, enlazado a la
solicitud original aunque ya haya terminado.

- Logs JSON: `outbox_delivery`, `outbox_retry`, `outbox_poll_failed`.
- Métricas: `outbox.deliveries` y `outbox.delivery.duration`, con resultados
  `delivered`, `retry` o `lease_lost`.
- `attempts`, `availableAt`, `lockedUntil` y `lastError` permiten inspeccionar
  pendientes sin guardar mensajes SQL ni credenciales en los errores.

Los fallos permanentes, por ejemplo un destinatario eliminado, también conservan
su evento y siguen reintentándose con el límite de espera. No se descartan
automáticamente. Requieren revisión del operador; no hay interfaz de cuarentena
ni política automática de retención en esta implementación.

Consulta de diagnóstico, sin modificar datos:

```sql
SELECT id, type, attempts, "availableAt", "lockedUntil", "lastError"
FROM notification_outbox
WHERE "processedAt" IS NULL
ORDER BY "createdAt";
```

## Pruebas reproducibles

```sh
# Desde apps/api
npm run build
npm test
```

Las pruebas de integración requieren una base de ensayo cuyo nombre termine en
`_outbox_test`. El script no utiliza implícitamente el DATABASE_URL habitual.
Ejemplo PowerShell después de crear la base de ensayo:

```powershell
$env:DATABASE_URL = 'postgresql://postgres:password@localhost:5432/promexa_outbox_test?schema=public'
npx prisma migrate deploy
$env:OUTBOX_TEST_DATABASE_URL = $env:DATABASE_URL
npm run test:outbox
```

Se verifican rollback real ante fallos del evento y de confirmación, entrega por
un nuevo procesador, reproducción sin duplicados, reservas vencidas, workers
concurrentes, solicitudes concurrentes, lectura frente a aceptación concurrente,
eventos con destinatarios eliminados y restauración de trazas. Los fixtures se
limpian por sus identificadores; no se vacían tablas completas.

CI incluye un job con PostgreSQL 16 que aplica las migraciones y ejecuta estas
pruebas. La ejecución remota de ese job queda sujeta al siguiente push/PR.

Referencias: [transacciones Prisma](https://www.prisma.io/docs/orm/prisma-client/queries/transactions)
y [bloqueos PostgreSQL](https://www.postgresql.org/docs/16/sql-select.html).
