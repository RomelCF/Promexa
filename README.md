# Promexa

Plataforma social, Marketplace y mensajería en tiempo real con motor de recomendaciones inteligente.

---

## Arquitectura del Sistema

El sistema implementa un modelo **cliente-servidor desacoplado** apoyado en APIs REST y canales WebSocket:

```mermaid
graph TD
    Client["Frontend (Next.js / TypeScript)"]

    subgraph "Core Backend"
        API["NestJS Backend (REST & WebSockets)"]
    end

    subgraph "Internal Intelligence"
        ML["ML Service (Python / FastAPI / Scikit-learn)"]
    end

    subgraph "Data & Persistence Layer"
        PG[("PostgreSQL\n(Transaccional: Usuarios, Posts, Chat, Marketplace)")]
        NEO[("Neo4j (opcional, NEO4J_ENABLED)\n(Grafo social: amigos de amigos)")]
        REDIS[("Redis (opcional, REDIS_WS_ENABLED)\n(Broker de Socket.IO)")]
        S3[("Amazon S3\n(Media: Imágenes, Videos, Docs)")]
    end

    Client -->|REST API / HTTPS| API
    Client -->|WebSockets / WSS| API
    API -->|Consultas Transaccionales| PG
    API -->|Cypher: amigos de amigos + sync| NEO
    API -->|Broker WS & Caché| REDIS
    API -->|Subida / Firma Presigned URLs| S3
    API -->|HTTP Interno / Recomendaciones| ML
    ML -.->|Extracción de Métricas| PG
```

Neo4j y Redis son opcionales: en producción están apagados por *feature flag*, las recomendaciones salen de PostgreSQL y el chat corre con una sola instancia. Documento técnico final: [DOCUMENTO_TECNICO_FINAL.md](DOCUMENTO_TECNICO_FINAL.md).

---

## Estructura del Repositorio

```
Promexa/
├── apps/
│   ├── web/                          # Frontend Next.js (TypeScript)
│   │   ├── src/
│   │   │   ├── app/                  # App Router (auth, feed, marketplace, chat, profile)
│   │   │   ├── components/           # Componentes UI reutilizables
│   │   │   ├── hooks/                # Custom React Hooks
│   │   │   ├── lib/                  # Clientes API REST y WebSocket
│   │   │   ├── types/                # Tipos TypeScript
│   │   │   └── styles/               # Estilos globales y tokens
│   │   └── public/                   # Recursos estáticos
│   │
│   ├── api/                          # Backend NestJS (TypeScript)
│   │   ├── src/
│   │   │   ├── common/               # Guards, decoradores, filtros, interceptores
│   │   │   ├── config/               # Manejo de variables de entorno y validación
│   │   │   ├── database/             # Conector PostgreSQL (Prisma)
│   │   │   ├── cache/                # Integración Redis
│   │   │   ├── websockets/           # Gateways y socket adapters en tiempo real
│   │   │   └── modules/
│   │   │       ├── auth/             # Autenticación y JWT
│   │   │       ├── users/            # Usuarios, perfiles, amistades y seguidores
│   │   │       ├── friend-requests/  # Solicitudes de amistad (State + Clean Architecture)
│   │   │       ├── posts/            # Feed social, comentarios, me gusta y guardados por usuario
│   │   │       ├── marketplace/      # Productos, reseñas, favoritos y métricas de interés
│   │   │       ├── orders/           # Pedidos directos con voucher privado y ruta estimada
│   │   │       ├── reports/          # Denuncias de contenido y bandeja de moderación
│   │   │       ├── chat/             # Mensajería en tiempo real (Socket.IO)
│   │   │       ├── outbox/           # Transactional Outbox para notificaciones
│   │   │       ├── recommendations/  # Cliente del ML Service, grafo Neo4j y circuit breaker
│   │   │       ├── analytics/        # Métricas de la intranet admin
│   │   │       └── storage/          # Imágenes en disco local o S3/MinIO
│   │   └── test/                     # Tests unitarios y de integración
│   │
│   └── ml-service/                   # Servicio de Recomendaciones (Python)
│       ├── app/
│       │   ├── main.py               # Endpoints FastAPI y ranking de recomendaciones
│       │   ├── model_training.py     # Entrenamiento con las decisiones registradas (scikit-learn)
│       │   └── observability.py      # Trazas y métricas OpenTelemetry
│       ├── tests/                    # Tests de modelos y endpoints
│       └── requirements.txt          # Dependencias Python
│
├── docker/                           # Scripts y configuraciones Docker
│   ├── postgres/
│   ├── neo4j/
│   └── redis/
│
├── infra/                            # Infraestructura como código y guías
│   └── aws/                          # Configuraciones para AWS (ECS, S3, RDS, ElastiCache)
│
├── .github/
│   └── workflows/                    # Pipelines de CI/CD (GitHub Actions)
│       ├── ci.yml
│       └── cd.yml
│
├── docs/
│   ├── architecture/                 # ARCHITECTURE.md, pedidos, outbox, solicitudes de amistad
│   ├── images.md                     # Guía de configuración de almacenamiento de imágenes
│   └── team-setup.md                 # Guía de configuración para nuevos desarrolladores
│
├── CONSTRUCCION_SOFTWARE.md          # Documento técnico del curso (7 semanas + evidencia)
├── CONSTRUCCION_SOFTWARE_SEMANAS_12_13.md # Refactorización y verificación (semanas 12-13)
├── docker-compose.yml                # Orquestación de servicios para desarrollo local
├── .env.example                      # Plantilla de variables de entorno
└── .gitignore                        # Reglas de exclusión para Git
```

---

## Inicio Rápido (Entorno Local)

### 1. Clonar y configurar variables de entorno

```bash
cp .env.example .env
```

### 2. Levantar bases de datos y servicios con Docker

```bash
docker-compose up -d postgres redis neo4j
```

- **PostgreSQL**: `localhost:5432`
- **Neo4j Browser UI**: `http://localhost:7474` (Bolt: `localhost:7687`). Se activa con `NEO4J_ENABLED=true`; si está apagado o falla, las recomendaciones se calculan en PostgreSQL.
- **Redis**: `localhost:6379`

### 3. Crear las tablas y arrancar

```bash
cd apps/api && npm ci && npx prisma generate && npx prisma migrate deploy && npm run start:dev
cd apps/web && npm ci && npm run dev
```

Después de cada `git pull`, repetir `npx prisma migrate deploy` en `apps/api`. No usar `prisma db push`. Pasos completos, respaldos y publicación de versiones: [guía del equipo](docs/team-setup.md).

### 4. Correr las pruebas

```bash
cd apps/api && npm test            # unitarias y de caracterización
npm run test:outbox                # integración con PostgreSQL real (también test:orders y test:neo4j)
cd apps/ml-service && pytest       # ml-service
```

El CI (`.github/workflows/ci.yml`) corre todo esto en cada push.

---

## Imágenes de perfil y posts

Subida de JPG, PNG y WebP con validación y procesamiento en el backend. Almacenamiento local por defecto, S3/MinIO configurable. Ver [guía de imágenes](docs/images.md).

---

## Trabajo en equipo y transferencia de datos

Ver [guía para otro desarrollador](docs/team-setup.md): configuración local, Prisma, respaldo/restauración de PostgreSQL, imágenes y commit/push.

## Permisos de cuentas

Las notificaciones de amistad usan [Transactional Outbox](docs/architecture/notification-outbox.md). Aplica las migraciones Prisma antes de iniciar la API actualizada.

Para la práctica PC3, ver [microservicios, observabilidad y resiliencia](docs/PC3.md), con pruebas y análisis de rendimiento reproducibles.

La implementación de State y Clean Architecture para solicitudes de amistad se describe en [la guía del módulo](docs/architecture/friend-requests.md).

Ver la [matriz de permisos personales y comerciales](docs/permissions.md).

## Despliegue

Web en Vercel, API y ml-service en Render (`render.yaml`), PostgreSQL e imágenes en Supabase, todo en planes gratuitos. Ver [guía de despliegue](docs/deployment.md).

## Pedidos y facturación electrónica

Los pedidos directos (solicitud, pago con voucher privado, confirmación y calificación) emiten una boleta o factura electrónica en **FlowFacture**, el sistema de facturación de otro equipo, mediante el outbox con reintentos e idempotencia. Ver [facturación](docs/billing-flowfacture.md). La cuenta `adminpromexa` toma su clave de `ADMIN_PASSWORD` en el `.env`.

Estado del proyecto y trabajo reciente: [bitácora del 16 de diciembre](docs/BITACORA_2026-12-16.md).

## Vistas de productos

El marketplace incluye [estadisticas privadas de interes para negocios](docs/product-views.md), con visitas unicas, consultas, tasa de consulta, guardados sincronizados y tiempo de primera respuesta. Incluye periodos de 7 y 30 dias y comparacion anterior.

## Identidad visual

El logo original se conserva en `assets/brand/promexa-logo-1.png`. La web lo sirve desde `apps/web/public/brand/promexa-logo-1.png` mediante el componente compartido `BrandLogo`, utilizado en acceso, registro, navegacion, pie de pagina e intranet. El mismo arte identifica el icono de la aplicacion.
