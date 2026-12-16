# Evolución, CI/CD y Verificación Continua — Promexa (Semana 14)

Documento complementario a [CONSTRUCCION_SOFTWARE.md](CONSTRUCCION_SOFTWARE.md) y [CONSTRUCCION_SOFTWARE_SEMANAS_12_13.md](CONSTRUCCION_SOFTWARE_SEMANAS_12_13.md). Se auditó el estado real del repositorio frente a los temas de la **Sesión 14 (*El Motor de la Evolución del Software*)**, distinguiendo lo que **ya estaba implementado** de lo que **se implementó para completar el ciclo CI/CD** en GitHub Actions.

> **Resumen ejecutivo:** Promexa ya contaba con **Integración Continua (CI)** en GitHub Actions (`.github/workflows/ci.yml`), pirámide de pruebas y contenedores Docker para las bases de datos. Sin embargo, faltaba la etapa de **Entrega Continua (CD)** y los `Dockerfile` de las aplicaciones. Se implementaron los `Dockerfile` de los tres servicios y el pipeline `.github/workflows/cd.yml` encadenado a `Promexa CI`, sin forzar despliegues externos a nube que dependan de credenciales no configuradas.

---

## Resumen de cobertura frente a la Sesión 14

| Tema de la Sesión 14 | Estado previo | Estado actual | Evidencia en el repositorio |
|---|---|---|---|
| **1. Integración Continua (CI)** | Implementado | Implementado | `.github/workflows/ci.yml` |
| **1 y 2. Entrega Continua (CD) y *Artifact Publication*** | No implementado | **Implementado** | `.github/workflows/cd.yml` + `Dockerfile`s |
| **2. Regla *Fail-Fast*, Build y Test** | Implementado | Implementado | `.github/workflows/ci.yml` (jobs y `steps` secuenciales) |
| **2 y 3. Linters, Static Analysis, SAST, CVEs y Quality Gates** | No implementado | No implementado (no forzado) | Sin ESLint/Flake8/Ruff, SAST ni SonarQube ejecutados |
| **4. Estrategia de Ramificación y Feature Flags** | Parcial (trabajo en `main`, sin Feature Flags) | Parcial (no forzado) | `git branch -a` (`main`); `ci.yml` escucha `main` y `develop` |
| **5. Pirámide de Pruebas (Unit + Integration)** | Implementado | Implementado | `apps/ml-service/tests/` y `apps/api/test/*.test.cjs` |
| **5. Coverage Gates** | No implementado | No implementado (no forzado) | `pytest` y `node --test` corren sin umbral de cobertura |
| **6. Estandarización del Entorno (Docker + Runners efímeros)** | Parcial (solo BD en Docker + `ubuntu-latest`) | **Ampliado a los 3 servicios** | `docker-compose.yml`, `apps/*/Dockerfile` y `runs-on: ubuntu-latest` |
| **7. Anatomía de un Pipeline (GitHub Actions `.yml`)** | Implementado | **Ampliado (CI + CD)** | `.github/workflows/ci.yml` y `.github/workflows/cd.yml` |

---

## 1. Temas que ya se encontraban implementados

### 1.1 Integración Continua (CI), *Fail-Fast* y Runners efímeros (`.github/workflows/ci.yml`)

El repositorio ya tenía configurado el pipeline `Promexa CI` en `.github/workflows/ci.yml`:

- **Triggers (`on:`):** `push` y `pull_request` hacia `main` y `develop`.
- **Runner (`runs-on:`):** `ubuntu-latest` (máquinas limpias y efímeras — *Efimeridad Total*).
- **Secuencia *Fail-Fast* (`steps:`):** tres jobs independientes que detienen la ejecución ante el primer fallo:
  - **`backend-lint-and-test`** (`apps/api`): `npm ci` → `npx prisma generate` → `npm run build` → `npm test`.
  - **`frontend-lint-and-build`** (`apps/web`): `npm ci` → `npm run build` (`next build`).
  - **`ml-lint-and-test`** (`apps/ml-service`): `pip install -r requirements.txt -r requirements-dev.txt` → `python -m py_compile app/main.py` → `python -m pytest tests -q`.
- **Jobs agregados después (PC3 y semana 15):** el pipeline creció a **seis jobs**:
  - **`pc3-distributed-smoke`**: levanta NestJS y FastAPI y mide la llamada distribuida con OpenTelemetry (benchmark `pc3-benchmark.cjs`).
  - **`outbox-postgres-integration`**: PostgreSQL efímero; aplica todas las migraciones (`prisma migrate deploy`) y prueba el outbox con workers concurrentes y los pedidos directos.
  - **`neo4j-graph-integration`**: Neo4j efímero para la consulta de amigos de amigos.
  - Las imágenes de PostgreSQL y Neo4j se descargan del espejo público `public.ecr.aws/docker/library/...` porque Docker Hub rechazó descargas anónimas desde los runners (16-dic-2026) y bloqueaba el pipeline sin cambios en el código.

### 1.2 Pirámide de Pruebas (Unitarias + Integración)

- **Unit Tests:**
  - `apps/ml-service/tests/test_scoring_helpers.py`: 14 pruebas unitarias aisladas (patrón AAA) sobre las funciones puras de scoring en `apps/ml-service/app/main.py`.
  - `apps/api/test/*.test.cjs`: 10 archivos de prueba con `node:test` (entre ellos `jwt-auth.test.cjs`, `analytics.test.cjs`, `business-relationships.test.cjs`, `chat.test.cjs`, `marketplace.test.cjs`, `password.test.cjs`, `profile.test.cjs`, `avatar-crop.test.cjs`) usando dobles de Prisma.
- **Integration Tests:**
  - `apps/ml-service/tests/test_recommendations.py`: 13 pruebas HTTP sobre FastAPI con `TestClient`.
  - `apps/api/test/realtime.test.cjs` y `apps/api/test/storage.test.cjs`: pruebas reales con NestJS/Socket.IO y subida/lectura HTTP de imágenes.

### 1.3 Estandarización de servicios de respaldo (`docker-compose.yml`)

`docker-compose.yml` ya definía los contenedores estandarizados para `postgres:16-alpine` (con *healthcheck*), `neo4j:5-community` (con APOC) y `redis:7-alpine` (con *healthcheck*) en la red `promexa-network`, además de dejar preparados (comentados) los bloques de `ml-service`, `api` y `web` apuntando a sus respectivos `Dockerfile`.

---

## 2. Temas implementados en esta sesión (Entrega Continua / CD y Contenedores)

Para completar el flujo **CI/CD** en GitHub Actions sin inventar integraciones con secretos externos inexistentes (como AWS ECS), se implementó la etapa de **Entrega Continua (CD) / Publicación de Artefactos Inmutables** y la **contenerización** de los tres servicios de aplicación.

### 2.1 Contenerización de las aplicaciones (`Dockerfile` y `.dockerignore`)

Se crearon las definiciones de imagen faltantes que `docker-compose.yml` ya referenciaba:

- **`apps/api/Dockerfile` (+ `.dockerignore`):** build multietapa sobre `node:24-slim` con `openssl`, generación del cliente Prisma (`npx prisma generate`), compilación NestJS (`npm run build`), instalación de dependencias solo de producción (`npm ci --omit=dev`) y arranque con `node dist/src/main.js` en el puerto `3001`.
- **`apps/web/Dockerfile` (+ `.dockerignore`):** build multietapa sobre `node:24-slim` con argumentos de compilación (`NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`), compilación de producción (`npm run build`), runtime mínimo (`npm ci --omit=dev`) y arranque con `npm run start` en el puerto `3000`.
- **`apps/ml-service/Dockerfile` (+ `.dockerignore`):** imagen sobre `python:3.11-slim` que instala `requirements.txt`, copia `app/` y expone `uvicorn app.main:app` en el puerto `8000` (configurable vía `PORT`).

### 2.2 Pipeline de Entrega Continua en GitHub Actions (`.github/workflows/cd.yml`)

Se creó el workflow **`Promexa CD`** en `.github/workflows/cd.yml`:

```yaml
# .github/workflows/cd.yml (extracto)
on:
  workflow_run:
    workflows: ["Promexa CI"]
    types: [completed]
    branches: [ "main" ]
  workflow_dispatch:

permissions:
  contents: read
  packages: write

jobs:
  publish-images:
    name: Build and Publish (${{ matrix.service }})
    if: ${{ github.event_name == 'workflow_dispatch' || (github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.head_repository.full_name == github.repository) }}
    runs-on: ubuntu-latest
    strategy:
      fail-fast: true
      matrix:
        include:
          - service: api
            context: apps/api
          - service: web
            context: apps/web
          - service: ml-service
            context: apps/ml-service
```

Principios de la Sesión 14 aplicados en este workflow:

1. **Ready for Prod / Gating tras CI:** mediante `workflow_run` sobre `"Promexa CI"` y la condición `conclusion == 'success'`, las imágenes solo se construyen y publican si las pruebas y builds de CI pasaron en `main` (o bajo ejecución manual con `workflow_dispatch`).
2. **Artifact Publication (imágenes inmutables):** autentica contra **GitHub Container Registry (`ghcr.io`)** usando únicamente `GITHUB_TOKEN` (sin requerir secretos manuales) y publica imágenes etiquetadas por commit (`sha-<hash>`) y `latest` en la rama principal mediante `docker/metadata-action@v5` y `docker/build-push-action@v6`.
3. **Fail-Fast y caché reproducible:** usa `fail-fast: true` en la matriz y caché de Buildx (`type=gha`).

---

## 3. Aspectos que siguen sin implementarse (no forzados)

- **Linters en CI, SAST, escaneo de CVEs y Quality Gates:** los jobs en `.github/workflows/ci.yml` aún no ejecutan ESLint/Flake8/Ruff, SonarQube ni escáneres de vulnerabilidades.
- **Coverage Gates:** las suites de prueba aún no bloquean el pipeline por caída de cobertura.
- **Despliegue automático a AWS:** la carpeta `infra/aws/README.md` describe la arquitectura objetivo en AWS ECS, pero el despliegue real requiere credenciales IAM, repositorios/clústeres y secretos configurados en el entorno de GitHub.

---

## 4. Estado de verificación local

- **Sintaxis YAML de workflows:** validada sobre `.github/workflows/ci.yml` y `.github/workflows/cd.yml`.
- **ML Service (`apps/ml-service`):** `py -3 -m pytest tests -q` → **27 passed** (14 unitarias + 13 de integración).
- **Frontend (`apps/web`):** `npm run build` (`next build`) → **exitoso** (33 rutas compiladas).
- **Backend (`apps/api`):** al 16-dic-2026, `npm run build` exitoso y `npm test` → **124 passed, 0 failed** (20 archivos de prueba). La primera medición de esta semana (47 passed, 1 failed) se debía a `socket.io-client` faltante en el `node_modules` local, ya corregido en `a1b3786`.
- **Construcción Docker local:** no se ejecutó `docker build` en esta máquina porque el daemon de Docker Desktop no estaba iniciado (`npipe:////./pipe/dockerDesktopLinuxEngine` no disponible). La construcción y publicación de imágenes queda validada en los runners Linux de GitHub Actions al ejecutarse `Promexa CD`.
