# Despliegue en producción (plan gratuito)

| Pieza | Dónde | Por qué |
|---|---|---|
| Web (Next.js) | **Vercel** | Plataforma nativa de Next.js |
| API (NestJS) y ml-service (FastAPI) | **Render**, contenedores Docker (`render.yaml`) | Procesos siempre activos: chat por Socket.IO, worker del outbox (facturas y notificaciones) y reentrenamiento del modelo |
| PostgreSQL | **Render** (lo crea `render.yaml`) | Se conecta solo a la API y al ml-service. La base gratuita vence a los 30 días: para un uso más largo, cambiar `DATABASE_URL` por una base de Supabase (Session pooler) |
| Imágenes | **Supabase Storage** (compatible con S3) | El disco de Render gratuito se borra al reiniciar |

Neo4j y Redis no se despliegan: las recomendaciones usan PostgreSQL como respaldo (`NEO4J_ENABLED=false`) y con una sola instancia el chat no necesita Redis.

Los mapas (OSRM y Nominatim) tampoco se despliegan: con `OSRM_ENABLED=false` los envíos estiman distancia y hora de llegada por cálculo aproximado. El nombre de la dirección no se completa solo: el negocio lo escribe y el comprador usa el punto del mapa.

Las tres cuentas se crean con "Continue with GitHub". El repositorio debe ser visible para Render y Vercel. Vercel Hobby solo importa repositorios propios: despliega el dueño del repositorio o se usa un fork.

## 1. Supabase: imágenes

1. Crear el proyecto `promexa`.
2. *Storage* → crear el bucket `promexa` (privado: la API sirve las imágenes y protege los vouchers).
3. *Storage → Settings → S3 Connection*: copiar *Endpoint* y *Region*, y crear un *access key* (ID y secreto).

## 2. Render: base, API y ml-service

1. *New → Blueprint* → elegir el repositorio. Render lee `render.yaml` y crea `promexa-db`, `promexa-api` y `promexa-ml`, con la base ya conectada.
2. Completar las variables que pide:

| Variable | Valor |
|---|---|
| `ADMIN_PASSWORD` | Clave de `adminpromexa`, de 12 a 72 caracteres |
| `FLOWFACTURE_API_KEY` | Key de FlowFacture |
| `AWS_S3_ENDPOINT`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Datos de *S3 Connection* de Supabase |
| `ML_SERVICE_URL` | `https://<promexa-ml>.onrender.com` (URL que Render muestra en el servicio) |
| `CORS_ORIGIN` | URL de Vercel (paso 3); se puede completar después |

`JWT_SECRET` y `ML_INTERNAL_API_KEY` los genera Render, y la API toma su URL pública de Render (`RENDER_EXTERNAL_URL`). Al arrancar ejecuta `prisma migrate deploy`: la base queda con todas las tablas sin pasos manuales.

## 3. Vercel: web

1. *Add New → Project* → importar el repositorio. **Root Directory: `apps/web`** (framework Next.js detectado). **Install Command: `npm ci`**, porque hay lockfiles de npm y de pnpm.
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
- La base gratuita de Render vence a los 30 días. Los proyectos gratuitos de Supabase se pausan tras una semana sin actividad; se reactivan desde su panel.
- Una sola instancia de API (sin Redis ni Neo4j).
