# Changelog

Cambios relevantes de Promexa por versión, reconstruidos desde el historial de Git. Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/).

## [2.0] — 2026-12-18 · Examen final

### Agregado
- Máquina de estados table-driven para pedidos (`orders/domain/order.ts`) y patrón State con Clean Architecture en las solicitudes de amistad (`7f03886`, `a556bca`).
- Transactional Outbox para notificaciones y facturación, con workers en competencia, reintentos con backoff e idempotencia (`7f03886`).
- Circuit breaker hacia el ml-service, con timeout y fallback configurables en tiempo de ejecución (`PATCH /admin/resilience/ml`) (`7f03886`).
- Observabilidad: logs JSON con contexto por solicitud, trazas y métricas OpenTelemetry entre NestJS y FastAPI (`7f03886`).
- Recomendaciones: amigos de amigos con datos reales; Neo4j como modelo de lectura con flag y fallback a PostgreSQL (`25b5084`, `2780898`).
- MLOps: el modelo se reentrena con decisiones reales, tiene versión reproducible y métricas de drift (`e3666bb`, `ad7ea4b`).
- Pedidos directos con recojo o envío, voucher privado, seguimiento del reparto en mapa y confirmación de entrega (`a556bca`, `f56c026`, `3c68fdb`, `aa20223`, `82bd30d`).
- Facturación electrónica con **FlowFacture**: boleta o factura al completar el pedido (`7a5e8fb`, `746a618`).
- Moderación real de denuncias, sanciones de usuarios, reseñas con compra verificada, seguir negocios en tabla propia (`3251e19`, `3ee4757`, `c658c7a`, `82d3ad8`).
- Contenedores (Dockerfiles) y CD a `ghcr.io` (`c24dff3`); despliegue en Vercel + Render + Supabase (`563cb03`, `8deb7f6`, `9645cb2`).
- Pruebas de caracterización (golden master) de las recomendaciones (`b3b1320`).
- Documento técnico final (`242c886`).

### Cambiado
- Refactorización con *Extract Method* en el ml-service: complejidad 24 → 9 (`0e43f39`).
- Optimización del cálculo de amigos en común: p50 de 9.6 → 3.0 ms (`7f03886`).
- Refactorización con *Extract Class*: las recomendaciones salen de `users.service.ts` (905 → 715 líneas) (`b3b1320`).
- Likes y guardados pasan a ser por usuario (`572dfa2`).

### Corregido
- Migración incompleta que rompía el CI (`8cacdc6`); fixture del benchmark PC3 (`c35c715`); OpenTelemetry fijado a <1.46 (`0e29dd1`).
- Recargar una página expulsaba al login (`2091f22`).

### Seguridad
- Vouchers privados, solo visibles para comprador y vendedor (`3c68fdb`).
- La clave de `adminpromexa` sale de `ADMIN_PASSWORD`; antes estaba escrita en el código y cualquier usuario con ese nombre quedaba como ADMIN (`24710f4`).

### Eliminado
- Dependencias sin uso del ml-service (`pandas`, `neo4j`, `requests`, `python-dotenv`) y carpetas vacías (`8918bb1`).
- Datos inventados del panel de administración (`3ee4757`).

## [1.0] — 2026-10-30 · Examen parcial

### Agregado
- Red social (perfiles, feed, amistades), marketplace y chat en tiempo real con historial persistente, con Prisma y PostgreSQL (`d25cb6f`).
- Pantallas de administración (`f7d3e80`).
- Contratos (DTOs), programación defensiva (`ValidationPipe`, validación de WebSockets y archivos), filtro global de excepciones, concurrencia (bloqueo optimista, idempotencia del chat) y resiliencia hacia el ml-service (timeout de 1.5 s y fallback heurístico). Detalle en `CONSTRUCCION_SOFTWARE.md`.
- CI con 3 jobs y 36 pruebas de la API.

[2.0]: https://github.com/RomelCF/Promexa/compare/v1.0...v2.0
[1.0]: https://github.com/RomelCF/Promexa/releases/tag/v1.0
