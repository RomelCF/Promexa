# Despliegue en producción (plan gratuito)

| Pieza | Dónde | Por qué |
|---|---|---|
| Web (Next.js) | **Vercel** | Plataforma nativa de Next.js |
| API (NestJS) y ml-service (FastAPI) | **Render**, contenedores Docker (`render.yaml`) | Procesos siempre activos: chat por Socket.IO, worker del outbox (facturas y notificaciones) y reentrenamiento del modelo |
| PostgreSQL e imágenes | **Supabase** (base + Storage compatible con S3) | Gratis y sin vencimiento; el disco de Render gratuito se borra al reiniciar |

Neo4j y Redis no se despliegan: las recomendaciones usan PostgreSQL como respaldo (`NEO4J_ENABLED=false`) y con una sola instancia el chat no necesita Redis.

Las tres cuentas se crean con "Continue with GitHub". El repositorio debe ser visible para Render y Vercel.

## 1. Supabase: base de datos e imágenes

1. Crear el proyecto `promexa` (región cercana, p. ej. São Paulo). Guardar la contraseña de la base en un gestor, no en el repositorio.
2. **Base:** *Connect* → *Session pooler* → copiar la URI (`postgresql://postgres.<ref>:<clave>@aws-0-<region>.pooler.supabase.com:5432/postgres`). Usar el *Session pooler* (no el *Transaction pooler*: Prisma necesita sesión para migrar; no la conexión directa: es solo IPv6 y Render gratuito no la alcanza).
3. **Imágenes:** *Storage* → crear el bucket `promexa` (privado: la API sirve las imágenes y protege los vouchers). *Storage → S3 Connection*: copiar *Endpoint* y *Region*, y crear un *access key* (ID y secreto).

## 2. Render: API y ml-service

1. *New → Blueprint* → elegir el repositorio. Render lee `render.yaml` y crea `promexa-api` y `promexa-ml`.
2. Completar las variables que pide:

| Variable | Valor |
|---|---|
| `DATABASE_URL` (ambos servicios) | URI del Session pooler de Supabase |
| `ADMIN_PASSWORD` | Clave de `adminpromexa`, de 12 a 72 caracteres |
| `FLOWFACTURE_API_KEY` | Key de FlowFacture |
| `AWS_S3_ENDPOINT`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Datos de *S3 Connection* de Supabase |
| `PUBLIC_API_URL` | `https://<promexa-api>.onrender.com/api/v1` (URL que Render muestra en el servicio) |
| `ML_SERVICE_URL` | `https://<promexa-ml>.onrender.com` |
| `CORS_ORIGIN` | URL de Vercel (paso 3); se puede completar después y redesplegar |

`JWT_SECRET` y `ML_INTERNAL_API_KEY` los genera Render. Al arrancar, la API ejecuta `prisma migrate deploy`: la base de Supabase queda con todas las tablas sin pasos manuales.

## 3. Vercel: web

1. *Add New → Project* → importar el repositorio. **Root Directory: `apps/web`** (framework Next.js detectado).
2. Variables de entorno:

| Variable | Valor |
|---|---|
| `NEXT_PUBLIC_API_URL` | `https://<promexa-api>.onrender.com/api/v1` |
| `API_URL` | lo mismo |
| `NEXT_PUBLIC_WS_URL` | `https://<promexa-api>.onrender.com` |

3. Desplegar y copiar la URL (`https://<proyecto>.vercel.app`) en `CORS_ORIGIN` de `promexa-api` en Render.

## Actualizar

Cada push a `main` redespliega solo: Vercel la web y Render la API y el ml-service (las migraciones nuevas se aplican al arrancar). El CI sigue corriendo las pruebas en GitHub Actions.

## Límites del plan gratuito

- Render duerme los servicios tras ~15 minutos sin tráfico; la primera petición tarda cerca de un minuto. **Antes de exponer, abrir la web y la API unos minutos antes.** Mientras duerme, el outbox no corre: una factura pendiente se emite cuando el servicio despierta.
- Los proyectos gratuitos de Supabase se pausan tras una semana sin actividad; se reactivan desde su panel.
- Una sola instancia de API (sin Redis ni Neo4j).
