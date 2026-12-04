# PC3: microservicios, observabilidad, resiliencia y rendimiento

## Evidencia por requisito

| Requisito | Implementación | Evidencia |
|---|---|---|
| Microservicio REST distribuido | NestJS consume `POST /recommendations/users` en FastAPI | `RecommendationClient`, benchmark con dos procesos reales |
| Logs JSON con MDC | `AsyncLocalStorage` en Node y `ContextVar` en Python | Aislamiento concurrente y correlación por `requestId`, `traceId`, `spanId` |
| OpenTelemetry | Spans SERVER/CLIENT, propagación W3C y métricas OTLP/HTTP en ambos servicios | Cadena de padres y métricas por servicio en `performance/pc3-results.json` |
| Resiliencia en ejecución | Timeout, circuit breaker y fallback configurables | Endpoint administrativo y pruebas de apertura, recuperación y timeout real |
| Análisis de rendimiento | Comparación antes/después y carga HTTP | [Informe](performance/PC3.md), resultados y script reproducible |

El flujo de amistad también implementa [Transactional Outbox](architecture/notification-outbox.md),
con notificaciones eventualmente consistentes, recuperación automática y entrega idempotente.

MDC es el patrón de contexto diagnóstico asociado a una solicitud. Aquí se
implementa con los mecanismos propios de Node.js y Python, no con la API MDC de
Java. El contexto se conserva a través de operaciones asíncronas y se aísla entre
solicitudes concurrentes. `x-request-id` se propaga por HTTP; los IDs de trazas
provienen del contexto activo de OpenTelemetry.

## Iniciar los servicios y el visor

Instalar las dependencias con `npm ci` en `apps/api` y con
`python -m pip install -r requirements.txt -r requirements-dev.txt` en
`apps/ml-service`, usando un entorno virtual de CPython. La aplicación principal
conserva los requisitos de PostgreSQL y JWT de la guía de instalación.

Desde la raíz:

```sh
docker compose -f docker-compose.observability.yml up -d
```

Configurar el `.env` de la raíz:

```dotenv
OTEL_ENABLED=true
OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318
ML_SERVICE_URL=http://127.0.0.1:8000
```

En terminales separadas:

```sh
# Desde apps/ml-service
python -m uvicorn app.main:app --env-file ../../.env --host 127.0.0.1 --port 8000 --no-access-log

# Desde apps/api
npm run build
npm run start:prod
```

Los nombres predeterminados son `promexa-api` y `promexa-ml`. Para cambiarlos,
usar `OTEL_SERVICE_NAME` por proceso, con un valor distinto para cada servicio.
Con `OTEL_ENABLED=false` se desactiva la exportación; los logs JSON y el
`requestId` siguen disponibles, pero no se generan IDs válidos de trazas.

- Jaeger: `http://localhost:16686`, buscar el servicio `promexa-api`.
- Prometheus: `http://localhost:9090`, consultar `{__name__=~"http_server.*|ml_client.*"}`.
- Collector: `docker compose -f docker-compose.observability.yml logs otel-collector`.

El Collector recibe OTLP/HTTP, envía trazas a Jaeger y expone métricas para
Prometheus. La instrumentación de ambos servicios crea `http.server.requests` y
`http.server.request.duration` (segundos). El cliente añade `ml.client.requests`
y `ml.client.duration`, con resultados `success`, `fallback` o `unavailable`.
Las etiquetas utilizan rutas normalizadas y valores acotados; no usan IDs de
usuarios, tokens ni URLs arbitrarias. La cobertura inicial es HTTP y la llamada
ML; no instrumenta consultas individuales de Prisma ni WebSockets.

## Demostrar la correlación

Con un token válido de una cuenta personal, desde PowerShell:

```powershell
Invoke-RestMethod -Uri http://localhost:3001/api/v1/users/recommended -Headers @{
  Authorization = "Bearer $env:PROMEXA_USER_TOKEN"
  'X-Request-Id' = 'pc3-demo'
}
```

Debe haber candidatos en la base de datos para que se invoque ML. Buscar
`pc3-demo` en los logs de ambos servicios y abrir su `traceId` en Jaeger. La
cadena esperada es servidor HTTP NestJS → cliente HTTP ML → servidor FastAPI.
Las pruebas también verifican que solicitudes concurrentes conservan contextos
distintos y que un ID de solicitud no válido se sustituye por uno generado.

## Cambiar la resiliencia sin reiniciar

`GET /api/v1/admin/resilience/ml` consulta la configuración y estado.
`PATCH` en la misma ruta requiere JWT válido y rol ADMIN obtenido de la cuenta.
Ejemplo PowerShell con un token administrativo:

```powershell
Invoke-RestMethod -Method Patch -Uri http://localhost:3001/api/v1/admin/resilience/ml `
  -Headers @{ Authorization = "Bearer $env:PROMEXA_ADMIN_TOKEN" } `
  -ContentType 'application/json' `
  -Body '{"timeoutMs":500,"failureThreshold":2,"resetTimeoutMs":5000,"fallbackEnabled":true}'
```

| Parámetro | Inicial | Rango |
|---|---|---|
| `timeoutMs` | 1500 | 50–30000 ms |
| `failureThreshold` | 3 | 1–100 fallos |
| `resetTimeoutMs` | 10000 | 100–300000 ms |
| `fallbackEnabled` | true | booleano |

- **CLOSED:** se consulta ML; los fallos consecutivos abren el circuito.
- **OPEN:** se evita la llamada durante el periodo de recuperación.
- **HALF_OPEN:** se permite una sola prueba; éxito cierra, fallo vuelve a abrir.

Detener FastAPI y solicitar recomendaciones permite observar `ml_circuit_open`
y `ml_fallback`. Con fallback activo se usa el cálculo local; al desactivarlo,
una indisponibilidad devuelve HTTP 503. Reiniciar FastAPI y esperar el periodo
configurado permite observar la recuperación.

Un PATCH reinicia el estado del circuito y registra `resilience_config_updated`.
Los cambios afectan solicitudes nuevas, no cancelan las que ya estaban en curso.
La política vive en memoria por proceso: se reinicia con la API y no se replica
automáticamente entre instancias. El timeout cubre la llamada y lectura de ML;
no es un límite para las consultas de PostgreSQL ni para toda la petición HTTP.

## Reproducir la evidencia automatizada

```sh
# Desde apps/api
npm run build
npm test
npm run benchmark:pc3

# Desde apps/ml-service
python -m pytest tests -q
```

El benchmark necesita un Python con las dependencias ML instaladas. Puede
indicarse su ejecutable mediante `PC3_PYTHON`. En esta máquina también detecta
el Python portátil local en `.tools/pc3-python/python.exe` (ignorado por Git).

El script abre puertos temporales de loopback, inicia FastAPI y una aplicación
NestJS de prueba con el `UsersService` real y un repositorio sintético, ejecuta
la carga y termina sus procesos. No usa ni modifica PostgreSQL. Su receptor OTLP
local decodifica las exportaciones reales para verificar los padres de los spans
y las métricas por servicio; no reemplaza al Collector de despliegue.

El archivo `performance/pc3-results.json` y el informe se actualizan con cada ejecución. El stack
Docker está configurado, pero no se ejecutó en esta máquina porque Docker no
estaba disponible; la exportación OTLP sí fue verificada con el receptor local.

## Referencias técnicas

- [Instrumentación JavaScript de OpenTelemetry](https://opentelemetry.io/docs/languages/js/instrumentation/)
- [Instrumentación Python de OpenTelemetry](https://opentelemetry.io/docs/languages/python/instrumentation/)
