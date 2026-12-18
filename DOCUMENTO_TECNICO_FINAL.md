# Documento técnico final — Promexa (v2.0)

Construcción de Software II · SW707. Sigue la estructura del §18 de la rúbrica. Cada sección enlaza a la evidencia detallada; aquí solo va el resumen y lo nuevo.

| Documento de detalle | Qué cubre |
|---|---|
| [CONSTRUCCION_SOFTWARE.md](CONSTRUCCION_SOFTWARE.md) | Parcial: semanas 1 a 7, dependencias transitivas, pruebas |
| [docs/PC3.md](docs/PC3.md) y [docs/performance/PC3.md](docs/performance/PC3.md) | Microservicio, observabilidad, resiliencia, rendimiento |
| [CONSTRUCCION_SOFTWARE_SEMANAS_12_13.md](CONSTRUCCION_SOFTWARE_SEMANAS_12_13.md) | Extract Method, pruebas AAA y FIRST |
| [CONSTRUCCION_SOFTWARE_SEMANA_14.md](CONSTRUCCION_SOFTWARE_SEMANA_14.md) | CI/CD y contenedores |
| [CONSTRUCCION_SOFTWARE_SEMANA_15.md](CONSTRUCCION_SOFTWARE_SEMANA_15.md) | Ingeniería inversa, reingeniería, ISO/IEC 14764, MLOps |
| [docs/billing-flowfacture.md](docs/billing-flowfacture.md) | Integración con FlowFacture |

---

## 1. Resumen de la evolución desde el parcial

| Versión | Commit | Estado |
|---|---|---|
| v1.0 Parcial | `be69736` (30-10-2026) | Red social, marketplace y chat; contratos, defensiva, errores, concurrencia y resiliencia; 36 pruebas de API |
| v1.x | `ae89512` … `82bd30d` | Estados, outbox, observabilidad, rendimiento, CI/CD, MLOps, pedidos, facturación |
| v2.0 Final | tag `v2.0` | 148 pruebas de API, 6 jobs de CI, desplegado en Vercel + Render + Supabase, integrado con FlowFacture |

Los tags `v1.0` y `v2.0` marcan ambas versiones en Git; el detalle por versión está en [CHANGELOG.md](CHANGELOG.md).

La evolución siguió la línea de la rúbrica: **funcionar → verificarse → fallar correctamente → resistir fallas → soportar concurrencia → observarse → optimizarse → refactorizarse → mantenerse → evolucionar**.

## 2. Arquitectura inicial y arquitectura evolucionada

**Inicial (parcial):** web Next.js → API NestJS → PostgreSQL. El ml-service existía, pero aplicaba una fórmula fija (45/35/20). El README anunciaba Neo4j y Redis, pero ningún archivo los usaba (hallazgo de la [ingeniería inversa](#9-ingeniería-inversa)).

**Evolucionada (final):**

```
Web (Next.js, Vercel) ──REST/WSS──▶ API (NestJS, Render) ──▶ PostgreSQL (fuente de verdad)
                                      │ ├──HTTP + circuit breaker──▶ ml-service (FastAPI, modelo entrenado)
                                      │ ├──S3──▶ Supabase Storage (imágenes, vouchers privados)
                                      │ ├──outbox + Idempotency-Key──▶ FlowFacture API (otro equipo)
                                      │ └──(opcional, flag) Neo4j: amigos de amigos · Redis: broker Socket.IO
                                      └──OpenTelemetry──▶ Prometheus / Jaeger (local)
```

Decisión: en producción solo corre PostgreSQL. Neo4j y Redis se apagan por *feature flag*, con *fallback* a PostgreSQL. Con una sola instancia de API, Redis no aporta nada, y en el plan gratuito Neo4j añadía un punto de falla sin beneficio visible.

## 3. Estados, tablas y configuración

- **Máquina de estados table-driven:** `apps/api/src/modules/orders/domain/order.ts`. La tabla `RULES` define, para cada acción del pedido, desde qué estados se permite (`from`), a qué estado lleva (`to`), quién puede ejecutarla (`by`) y con qué modalidad de entrega (`method`). Agregar una transición es agregar una fila, sin tocar `if`s.
- **Patrón State:** solicitudes de amistad, `friend-requests/domain/friend-request.ts` ([detalle](docs/architecture/friend-requests.md)).
- **Configuración externalizada:** todo sale de variables de entorno (`.env.example`; en producción, `render.yaml` y Vercel). No hay secretos en el repositorio.
- **Feature flags:** `NEO4J_ENABLED`, `REDIS_WS_ENABLED`, `OSRM_ENABLED`, `OTEL_ENABLED`, `OUTBOX_ENABLED`. La **configuración en tiempo de ejecución** de la resiliencia (timeout, umbral del circuit breaker, fallback) se cambia con `PATCH /admin/resilience/ml`, sin reiniciar.

### Internacionalización: decisión justificada

**i18n (varios idiomas): no se implementa, por decisión.** Promexa atiende a un solo mercado: emprendedores y clientes de **Lima, Perú**, que usan un solo idioma. Extraer todos los textos a catálogos tendría costo (más indirección, claves que mantener, pruebas por idioma) sin ningún usuario que lo necesite.

**l10n (localización): sí se aplica, porque el dominio lo exige:**

| Aspecto | Implementación |
|---|---|
| Idioma del documento | `<html lang="es">` (`apps/web/src/app/layout.tsx`) |
| Fechas y números | `Intl.NumberFormat('es-PE')`, `toLocaleString('es-PE')` en métricas, pedidos y administración |
| Zona horaria | `America/Lima` para métricas diarias (`METRICS_TIME_ZONE`, `analytics.service.ts`) y fechas de pedidos |
| Moneda | Soles (`S/`) en el marketplace y los pedidos; IGV incluido en la facturación |
| Documentos de identidad | DNI de 8 dígitos y RUC con dígito verificador de SUNAT (`billing/flowfacture.ts`) |
| Geografía | Distritos de Lima (`marketplace/districts.ts`) |

**Cómo se agregaría si el producto se expande:** `next-intl` en la web, con los textos movidos a `messages/es.json`, y el locale y la moneda guardados en el perfil del negocio. Las piezas localizadas ya están aisladas (formato con `Intl`, distritos en una tabla), así que el cambio sería incremental.

## 4. Distribución e integración

- **REST** entre web y API, y entre la API y el ml-service (`POST /recommendations/users`, con token interno).
- **WebSockets** (Socket.IO) para el chat y los avisos de pedidos.
- **Integración con otro sistema, FlowFacture.** Promexa vende y FlowFacture emite el comprobante electrónico. El pedido pasa a `COMPLETED` y en la **misma transacción** se escribe `order.completed.v1` en el **Transactional Outbox**. Un worker llama a `POST /api/v1/comprobantes/libre` con `X-API-Key` e `Idempotency-Key: promexa-order-<id>`. Los errores de red y los 5xx se reintentan con backoff; los 4xx se guardan en el pedido. Probado contra la API real: factura **F001-1 ACEPTADA, S/ 51.00**.
- **Contenedores:** `apps/{api,web,ml-service}/Dockerfile`, `docker-compose.yml`. El CD publica las imágenes en `ghcr.io` y Render despliega la API y el ml-service desde Docker.

## 5. Observabilidad

Logs JSON con contexto por solicitud (`AsyncLocalStorage` en Node y `ContextVar` en Python), trazas OpenTelemetry con propagación W3C entre NestJS y FastAPI, métricas OTLP en Prometheus y métricas del modelo para detectar *drift* (`model_version`, `model_mode`, datos faltantes, distribución de puntajes). Detalle en [docs/PC3.md](docs/PC3.md) y [semana 15 §6](CONSTRUCCION_SOFTWARE_SEMANA_15.md).

## 6. Profiling y optimización

**Línea base → cuello de botella → optimización → medición**, en [docs/performance/PC3.md](docs/performance/PC3.md):
- Cuello de botella: para cada candidato se filtraban todas las relaciones, con costo O(C × E).
- Optimización: un índice `friendshipIndex` que se construye una sola vez, con costo O(E + C + D).
- Resultado: p50 de **9.589 → 3.024 ms** (3.17 veces más rápido) y p95 de 12.807 → 4.561 ms. Carga HTTP: 200 solicitudes, concurrencia 8, 0 errores.
- Se comprueba que ambas implementaciones devuelven el mismo resultado antes de medir. El benchmark corre en el CI (job PC3).
- Límite conocido: la comparación antes/después es del algoritmo aislado. La carga HTTP solo se midió después de optimizar, así que no se afirma una mejora equivalente del endpoint completo.

## 7. Refactorización y deuda técnica

| Refactorización | Smell | Respaldo con pruebas | Resultado |
|---|---|---|---|
| **Extract Method** (semana 12), `ml-service/app/main.py` | Método largo, complejidad D (24) | Pruebas AAA de los helpers extraídos | Complejidad **B (9)** |
| **Extract Class** (final), `users.service.ts` → `recommendations/recommended-friends.ts` | *Large Class / God Class*: 905 líneas y baja cohesión (perfil, amistades, admin y recomendaciones juntos) | **Pruebas de caracterización** escritas y aprobadas **antes** de mover el código (ver §8 y §11) | `users.service.ts`: **905 → 715 líneas**; las recomendaciones (≈190 líneas) quedan en su propia clase |

En el *Extract Class*, `UsersService.getRecommendedFriends` conserva su firma y delega en `RecommendedFriends.forUser`. Así no cambian ni el controlador, ni la web, ni el benchmark PC3, ni las pruebas existentes. El código movido se copió sin modificaciones.

**Seguridad (registrada):** hasta `24710f4`, la clave del administrador estaba escrita en el código (`admin123`). Hoy sale de `ADMIN_PASSWORD` y sin ella la cuenta queda bloqueada. El valor antiguo sigue en el historial de Git, pero no da acceso a nada. No se reescribió el historial para no romper los clones del equipo.

**Deuda pendiente:** `users.service.ts` todavía mezcla perfil y administración (siguiente candidato: `AdminUsersService`); faltan un lock de dependencias Python, linters, SAST y *coverage gates* en el CI.

## 8. Mantenimiento y análisis de impacto

### Cambios clasificados (ISO/IEC 14764)

| Tipo | Cambio | Commit |
|---|---|---|
| Correctivo | Migración que creaba un índice sin su columna y rompía el CI | `8cacdc6` |
| Correctivo | Recargar una página expulsaba al login | `2091f22` |
| Adaptativo | Despliegue en Render y Vercel: puerto `PORT`, migraciones al arrancar, envíos sin OSRM | `563cb03`, `9645cb2` |
| Adaptativo | Integración con la API de FlowFacture | `7a5e8fb` |
| Preventivo | Clave del admin fuera del código (`ADMIN_PASSWORD`) | `24710f4` |
| Preventivo | Pruebas de caracterización + Extract Class de recomendaciones | este cambio |
| Perfectivo | Seguimiento del envío con mapa; el negocio prepara y despacha | `82bd30d` |
| Perfectivo | Likes y guardados por usuario; reseñas con compra verificada | `572dfa2`, `c658c7a` |

La clasificación previa de la semana 15 está en [CONSTRUCCION_SOFTWARE_SEMANA_15.md §3](CONSTRUCCION_SOFTWARE_SEMANA_15.md).

### Análisis de impacto: Extract Class de `getRecommendedFriends`

Antes del cambio se buscaron **todos** los usos del método y de las piezas movidas (`secondDegree`, `recommendationTagSimilarity`, `friendshipIndex`):

| Elemento afectado | Cómo depende | Impacto | Verificación |
|---|---|---|---|
| `users.controller.ts` → `GET /users/recommended` | Llama a `usersService.getRecommendedFriends` | Ninguno: la firma no cambia | Compilación con `tsc --noEmit` |
| Web: `/amigos`, inicio, `api/users/recommended/route.ts` | Consumen el JSON del endpoint | Ninguno: misma respuesta, campo por campo | Pruebas de caracterización (respuesta completa) |
| ml-service | Recibe el payload de candidatos | Ninguno: mismo payload | Caracterización del payload enviado |
| Tabla `recommendation_impressions` (reentrenamiento) | Recibe las exposiciones | Ninguno: mismos datos | Caracterización de las exposiciones |
| `scripts/pc3-benchmark.cjs` (job PC3 del CI) | Instancia `UsersService` y llama al método público | Ninguno | Usa solo la API pública |
| `test/recommendations.test.cjs`, `business-relationships.test.cjs` | Construyen `UsersService` con el mismo constructor | Ninguno | 148/148 pruebas en verde |
| Neo4j / fallback | `secondDegree` se movió con su try/catch | Ninguno | Pruebas "con Neo4j activo" y "si Neo4j falla" |

**Riesgo residual:** bajo. Es un movimiento de código sin cambios de lógica y no tiene migración de base de datos. **Reversión:** revertir un solo commit.

## 9. Ingeniería reversa

Recuperación de la arquitectura y las dependencias a partir del código, sin confiar en la documentación ([semana 15 §1](CONSTRUCCION_SOFTWARE_SEMANA_15.md)):
- Comparación README vs. código: Neo4j anunciado y no usado, "modelo ML" que era una fórmula fija, ubicación e intereses escritos a mano.
- `madge` sobre 61 archivos: grafo de módulos, inestabilidad I por módulo y **cero dependencias circulares**.
- `radon`: complejidad ciclomática por función, que sirvió para elegir el objetivo del Extract Method.
- Resultado: [docs/architecture/ARCHITECTURE.md](docs/architecture/ARCHITECTURE.md), reconstruido desde el código.

## 10. Reingeniería y estrategia de modernización

Estrategia **incremental, sin reescritura total**, con *feature flags* y *fallback* en cada paso:
1. Recomendaciones: de 30 usuarios arbitrarios → amigos de amigos en PostgreSQL → Neo4j como modelo de lectura (`NEO4J_ENABLED`), con PostgreSQL como fuente de verdad y fallback → test de CI con Neo4j real.
2. Modelo: de la fórmula fija 45/35/20 → regresión logística que se reentrena con decisiones reales, con versión reproducible y arranque en frío heurístico.
3. Infraestructura: de un sistema solo local → contenedores → CI/CD → despliegue en la nube, apagando por flag lo que no aporta (Neo4j, Redis).

## 11. Pruebas y regresión

| Suite | Cantidad | Cómo correrla |
|---|---:|---|
| API (unitarias + caracterización) | 148 | `cd apps/api && npm test` |
| API: integración con PostgreSQL real | outbox, pedidos, vistas, métricas | `npm run test:outbox`, `npm run test:orders` |
| API: integración con Neo4j real | 1 suite | `npm run test:neo4j` |
| ml-service (pytest) | 35 | `cd apps/ml-service && pytest` |
| CI (GitHub Actions) | 6 jobs | Cada push a `main` / `develop` |

**Pruebas de caracterización** (`apps/api/test/recommendations.characterization.test.cjs`): son un *golden master* del componente legado `getRecommendedFriends`. Fijan la respuesta completa (puntaje, motivo, estado de la relación, versión del modelo, orden), el payload enviado al ml-service y las exposiciones guardadas, en tres escenarios: ml-service caído, respuesta parcial del modelo y usuario negocio.
- Se escribieron y aprobaron **antes** del Extract Class y siguen en verde **después**.
- **Prueba de mutación:** al cambiar la constante de la fórmula heurística (65 → 66), fallan 2 de las 3 pruebas. Esto demuestra que detectan cambios de comportamiento.
- Si el cambio es intencional, `GOLDEN=print` imprime el nuevo golden master para revisarlo.

## 12. Métricas antes/después

| Métrica | Antes | Después |
|---|---:|---:|
| Pruebas automáticas de la API | 36 (parcial) | **148** |
| Jobs de CI | 3 | **6** (+ CD) |
| Complejidad de `get_user_recommendations` (ml-service) | D (24) | **B (9)** |
| Líneas de `users.service.ts` | 905 | **715** |
| Cálculo de amigos en común, p50 | 9.589 ms | **3.024 ms** |
| Dependencias circulares (`madge`) | 0 | 0 |
| Recomendaciones | fórmula fija | modelo entrenado y versionado, con fallback |
| Entornos | solo local | local + producción (Vercel, Render, Supabase) |

## 13. Conclusiones y lecciones aprendidas

- **Cumplimos el alcance prometido** y sumamos la facturación electrónica real integrándonos con FlowFacture: dos proyectos del curso que se complementan por API, sin compartir base de datos.
- **Las pruebas son lo que permite cambiar con confianza.** El CI detuvo errores introducidos con IA, y las pruebas de caracterización nos dejaron reestructurar código sin miedo.
- **Simplificar también es evolucionar.** Apagar Neo4j y Redis en producción, con flags y fallbacks, redujo costo y puntos de falla sin perder funciones.
- **Documentar desde el código.** La ingeniería inversa mostró que la documentación inicial prometía tecnologías que no existían; hoy cada afirmación de este documento apunta a un archivo o a un commit.
- **Uso de IA:** Claude Code se usó como asistente. Todo cambio pasó por las pruebas y el CI, y el equipo lo revisó (commits con `Co-Authored-By`).
