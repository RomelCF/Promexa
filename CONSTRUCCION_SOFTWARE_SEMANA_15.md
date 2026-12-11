# Evolución de Software con IA y MLOps — Promexa (Semana 15)

Documento complementario a [CONSTRUCCION_SOFTWARE.md](CONSTRUCCION_SOFTWARE.md), [CONSTRUCCION_SOFTWARE_SEMANAS_12_13.md](CONSTRUCCION_SOFTWARE_SEMANAS_12_13.md) y [CONSTRUCCION_SOFTWARE_SEMANA_14.md](CONSTRUCCION_SOFTWARE_SEMANA_14.md). Se aplicaron los temas de la **Sesión 15 (*Evolución de Software con IA y MLOps*)** sobre el repositorio real: ingeniería inversa con métricas medidas, reingeniería progresiva, clasificación del mantenimiento según ISO/IEC 14764, uso supervisado de IA generativa y monitoreo de *drift* del modelo de recomendaciones.

> **Resumen ejecutivo:** La ingeniería inversa del repositorio encontró que la documentación prometía Neo4j sin que existiera en el código, que el "modelo" usaba ubicación e intereses fijos y que había dependencias sin uso. A partir de eso se hizo una **reingeniería progresiva** de las recomendaciones de amigos (amigos de amigos y luego Neo4j como modelo de lectura, detrás de un flag y con *fallback*). Ahora la API registra las características de las recomendaciones y enlaza las decisiones de amistad; el ml-service reentrena una **regresión logística** con solicitudes aceptadas/rechazadas y conserva el ranking heurístico durante el arranque en frío. El modelo y métricas se versionan y persisten en PostgreSQL. El trabajo se hizo con un asistente de IA (Claude Code) bajo supervisión del equipo, y el pipeline de CI detectó y bloqueó un error introducido por la IA antes de publicarse.

---

## Resumen de cobertura frente a la Sesión 15

| Tema de la Sesión 15 | Estado | Evidencia en el repositorio |
|---|---|---|
| **Ingeniería inversa** (sistemas sin documentación fiable) | **Aplicado** | Sección 1: hallazgos README vs. código |
| **Métricas: complejidad ciclomática, acoplamiento, cohesión** | **Medido** | Sección 1.2: `radon` (Python) y `madge` (TypeScript) |
| **Reingeniería y migración progresiva** | **Aplicado** | Sección 2: recomendaciones Postgres → Neo4j con flag y *fallback* |
| **ISO/IEC 14764** (correctivo, adaptativo, preventivo, perfectivo) | **Clasificado** | Sección 3: commits reales del proyecto |
| **IA Generativa en el mantenimiento** | **Aplicado con supervisión** | Sección 4: Claude Code + caso del CI que detuvo un error de la IA |
| **MLOps: entrenamiento, versionado y reproducibilidad** | **Implementado (con arranque en frío)** | Exposiciones y etiquetas en PostgreSQL; regresión logística periódica; versión del modelo y CI/CD |
| **Observabilidad de modelos: Data Drift y Concept Drift** | **Implementado** | `_record_model_metrics` en `apps/ml-service/app/main.py` + `tests/test_model_monitoring.py` |
| **Agentes inteligentes** | **Usado, no construido** | Sección 7 |
| RAG, bases vectoriales, DVC, MLflow, LangChain/LangGraph | No implementado (no forzado) | Sección 8 |

---

## 1. Ingeniería inversa

### 1.1 Hallazgos: lo que decía la documentación vs. lo que hacía el código

Se recorrió el código de `apps/api`, `apps/ml-service` y `apps/web` y se contrastó con `README.md` y `docs/`. Estos fueron los hallazgos (deuda técnica y dependencias ocultas):

| Hallazgo | Evidencia | Acción tomada |
|---|---|---|
| El README y la arquitectura mostraban **Neo4j** como base del grafo social, pero ningún archivo de la API ni del ml-service lo usaba | `grep -ri neo4j apps/api/src apps/ml-service/app` → sin resultados; solo existía el contenedor en `docker-compose.yml` | Primero se corrigió la documentación (`25b5084`); después se implementó (`2780898`) |
| Las recomendaciones tomaban **30 usuarios arbitrarios** (`take: 30` sin orden), no amigos de amigos | `UsersService.getRecommendedFriends` | Reescrito: candidatos de 2º grado ordenados por amigos en común (`25b5084`) |
| **Ubicación e intereses fijos** en el código: `'Lima, Perú'` y `['comunidad','promexa','negocios']` para todos los usuarios | `users.service.ts` | Ahora salen de las publicaciones del usuario y de cada candidato |
| El scoring original era una **fórmula de pesos fijos** (45/35/20), no un modelo entrenado | `apps/ml-service/app/main.py` antes de esta modificación | Reemplazado por regresión logística supervisada, manteniendo la fórmula solo para el arranque en frío (sección 5) |
| **Dependencias declaradas sin uso** en la revisión inicial del ml-service: `pandas`, `scikit-learn`, `numpy`, `neo4j`, `psycopg2-binary` | Imports de `apps/ml-service/app/` antes de esta modificación | `scikit-learn`, `numpy` y `psycopg2-binary` ahora se usan para entrenamiento/persistencia; revisar las restantes (sección 9) |
| Carpetas de módulos vacías | `modules/notifications/`, `modules/recommendation-client/` (solo `.gitkeep`) | Documentado como deuda (sección 9) |

### 1.2 Métricas medidas

**Complejidad ciclomática (Python, `radon cc`).** Se midió el endpoint de recomendaciones antes y después del refactor *Extract Method* de la Semana 12:

| Función | Antes (`0e43f39^`) | Ahora |
|---|---|---|
| `get_user_recommendations` | **D (24)** | **B (9)** |
| Complejidad promedio de `app/` | — | **A (3.18)**, 22 bloques analizados |
| Índice de mantenibilidad (`radon mi`) de `main.py` | A (49.71) | A (45.35) |

El refactor bajó la complejidad del endpoint de 24 a 9: la lógica se repartió en funciones puras (`_tag_similarity`, `_graph_affinity`, `_location_proximity`, `_recommendation_reason`, `_score_candidate`), todas de nivel A. El índice de mantenibilidad bajó un poco porque el archivo creció con las métricas de drift, pero sigue en nivel A.

**Acoplamiento entre módulos (TypeScript, `madge`).** Se generó el grafo de dependencias de `apps/api/src` (61 archivos) y se calculó por módulo el acoplamiento aferente (Ca: quién depende de él), eferente (Ce: de quién depende) y la inestabilidad `I = Ce / (Ca + Ce)`:

| Módulo | Ca | Ce | I | Lectura |
|---|---|---|---|---|
| `database` | 9 | 0 | 0.00 | Base estable: muchos dependen de él y él de nadie (correcto) |
| `observability` | 7 | 0 | 0.00 | Transversal y estable (correcto) |
| `auth` | 8 | 2 | 0.20 | Estable, como debe ser un módulo de seguridad |
| `users` | 3 | 6 | 0.67 | El más acoplado de los módulos de negocio |
| `recommendations` | 1 | 5 | 0.83 | Inestable; ver deuda abajo |
| `chat`, `marketplace` | 1 | 4 | 0.80 | Módulos hoja, esperable |

- **Dependencias circulares:** `madge --circular` → **ninguna**.
- **Cohesión:** `users.service.ts` tiene **758 líneas y 26 métodos** que mezclan perfil, contraseña, amistades, seguidores de negocios, recomendaciones y administración. Es la clase con menor cohesión del backend y la candidata natural a dividirse (por ejemplo, como ya se hizo con `friend-requests/`).
- **Deuda detectada en código nuevo:** `recommendations/social-graph.service.ts` importa `outboxSetting` desde `outbox/` solo para leer una variable de entorno. Es acoplamiento innecesario entre módulos; la helper debería moverse a `common/`.

---

## 2. Reingeniería y migración progresiva

La reingeniería de las recomendaciones de amigos se hizo en pasos pequeños, cada uno desplegable y verificado por CI, en lugar de reescribir todo de una vez:

1. **Reestructuración** (`25b5084`): la consulta de candidatos pasó a ser "amigos de amigos" en PostgreSQL, con datos reales del usuario.
2. **Migración de la lectura a una base de grafos** (`2780898`): `SocialGraphService` copia las amistades aceptadas de PostgreSQL a Neo4j como `(:User)-[:FRIEND]-(:User)` y resuelve amigos de amigos con Cypher.
   - PostgreSQL sigue siendo la **fuente de verdad**; Neo4j es un **modelo de lectura** con consistencia eventual (sincronización cada `NEO4J_SYNC_INTERVAL_MS`).
   - Activación gradual con **`NEO4J_ENABLED`**: apagado por defecto.
   - **Fallback**: si Neo4j falla (comprobado: error en 18 ms con el contenedor detenido) o está desactualizado, PostgreSQL decide.
3. **Verificación en entorno efímero**: el job `neo4j-graph-integration` de CI levanta Neo4j 5 real en cada ejecución.

Otros ejemplos de reingeniería ya presentes: *Extract Method* del scoring (Semana 12), `friend-requests/` reorganizado en capas `domain/application/infrastructure/presentation`, y el ml-service separado como microservicio.

---

## 3. Mantenimiento según ISO/IEC 14764

Clasificación de commits reales del repositorio:

| Tipo | Definición | Commits |
|---|---|---|
| **Correctivo** | Corregir defectos descubiertos | `92acd63` *resolve application errors* · `a1b3786` cliente Socket.IO faltante en pruebas · `c35c715` fixture del benchmark PC3 que devolvía 500 en CI |
| **Adaptativo** | Adaptarse a cambios del entorno | `c24dff3` Dockerfiles y CD a GitHub Container Registry · `2780898` integración con Neo4j y driver oficial · `7f03886` OpenTelemetry/Prometheus/Jaeger |
| **Preventivo** | Evitar fallos futuros y reducir deuda | `0e43f39` *Extract Method* y pruebas AAA · `7f03886` *Transactional Outbox* (evita perder notificaciones) · `25b5084` corrección de la documentación de Neo4j · este documento: captura de etiquetas, entrenamiento reproducible y monitoreo |
| **Perfectivo** | Mejorar funcionalidad o rendimiento | `25b5084` recomendaciones de amigos de amigos con datos reales · `ae89512` intranet de métricas · `d26dff2` métricas comerciales |

---

## 4. IA generativa aplicada al mantenimiento

Las tareas de esta etapa se hicieron con **Claude Code** (asistente de IA en la terminal) con el equipo decidiendo cada paso:

| Uso de la IA | Ejemplo en este repositorio |
|---|---|
| Comprender código y recuperar conocimiento | Análisis del repositorio y hallazgos de la sección 1 |
| Detectar problemas | Datos fijos, dependencias sin uso, documentación que no coincidía con el código |
| Generar documentación | Actualización de README y `docs/`; este documento |
| Proponer e implementar cambios | Amigos de amigos, integración con Neo4j, métricas de drift |
| Verificar | Ejecutar tests, levantar Neo4j en Docker, vigilar el pipeline de GitHub Actions |

**Trazabilidad:** los commits generados con IA llevan la línea `Co-Authored-By: Claude`, de modo que el historial distingue qué cambios tuvieron asistencia.

### Caso: la IA propone, las pruebas garantizan

El 4 de diciembre de 2026 la IA cambió la selección de candidatos (`25b5084`) sin ejecutar el benchmark de PC3, que usaba un repositorio sintético armado para el flujo anterior:

1. **16:43** — Push a `main`. `Promexa CI` falla en el job *PC3 (NestJS to FastAPI and OTLP)*: `/recommendations` respondía **500**.
2. **CD no se ejecutó** (`Promexa CD` → *skipped*): ninguna imagen con el defecto se publicó en `ghcr.io`.
3. Se diagnosticó con el log del CI, se corrigió el fixture y **se ejecutó el benchmark localmente antes de volver a subir** (0 errores en 200 peticiones).
4. `c35c715` → CI **6/6 en verde** → CD publicó las 3 imágenes.

**Conclusión:** la IA aceleró el análisis y la implementación, pero el error lo encontró la batería de pruebas automatizadas, no la IA. Es la idea central de la sesión: **la IA es apoyo del ingeniero, no su sustituto**, y la red de seguridad son las pruebas, el pipeline y la revisión humana.

---

## 5. MLOps: versión y reproducibilidad del modelo

El servicio ahora sí usa **Machine Learning supervisado** cuando hay suficientes resultados observados. Aprende a estimar si una solicitud relacionada con una recomendación será aceptada, usando una regresión logística de `scikit-learn`. La captura de datos y el entrenamiento funcionan así:

1. **Descubrimiento de candidatos:** la API busca primero amigos de amigos (Neo4j si está habilitado; PostgreSQL como fuente de verdad/fallback). Completa hasta 30 perfiles personales con una ventana que rota diariamente, para no mostrar siempre los perfiles más recientes. El servicio ML ordena estos candidatos; no inventa perfiles fuera de esa lista.
2. **Registro de exposición:** por cada lista devuelta, la API guarda en `recommendation_impressions` una instantánea minimizada: cantidad de amigos en común, similitud de etiquetas, coincidencia de ubicación, verificación y versión/modo del ranking. La tarjeta conserva el identificador de esa exposición y lo envía junto con la solicitud de amistad; el backend comprueba que corresponde a ese usuario y candidato.
3. **Etiquetas observadas:** al aceptar o rechazar la solicitud, se actualiza la exposición enlazada con `ACCEPTED` o `REJECTED`. Una solicitud pendiente o una sugerencia sin acción queda **sin etiqueta**; no se inventa un rechazo por falta de respuesta. Solicitudes anteriores a este cambio tampoco se usan porque no guardaban esta relación ni las características originales.
4. **Entrenamiento por lotes:** cada instancia del ml-service consulta PostgreSQL cada 15 minutos. Entrena cuando hay al menos **30 resultados**, con al menos **5 de cada clase**, y vuelve a ajustar después de cada **10 nuevas etiquetas**. Un *advisory lock* coordina varias instancias y los coeficientes/versionado se guardan en `recommendation_model_state`, no en el disco efímero del contenedor.
5. **Características y predicción:** el modelo global (no personalizado por persona) usa `log1p(amigos en común)`, similitud Jaccard de etiquetas, coincidencia de ubicación y verificación. La regresión logística estima la aceptación entre las solicitudes atribuibles a recomendaciones y usa esa puntuación para ordenar candidatos.

**Arranque en frío y límites:** antes de alcanzar los umbrales, el servicio sigue funcionando con las reglas heurísticas originales; `model_mode` indica `cold_start` o `trained`. El score entrenado es una estimación del modelo **todavía no calibrada ni validada en un conjunto temporal separado**, por lo que orienta el orden y no debe presentarse como una probabilidad fiable. El aprendizaje comienza con las nuevas decisiones que se produzcan después de aplicar la migración.

**Reproducibilidad:** la migración crea las tablas de exposiciones y estado del modelo; el dataset etiquetado y los coeficientes persisten en PostgreSQL. La versión de cada modelo entrenado incluye una huella de sus coeficientes, y las imágenes siguen publicándose como `ghcr.io/...-ml-service:sha-<commit>`. Para habilitar el entrenamiento en despliegue, configurar `ML_DATABASE_URL` para apuntar a la misma base PostgreSQL de la API.

---

## 6. Observabilidad del modelo: Data Drift y Concept Drift

Un modelo puede degradarse sin que el código cambie, porque cambian los datos. Se agregaron métricas del modelo al ml-service, exportadas por la misma infraestructura de OpenTelemetry → Collector → Prometheus que ya existía desde PC3:

| Métrica | Tipo | Qué detecta |
|---|---|---|
| `ml.candidate.mutual_count` | Histograma | Cambios en la estructura de la red de recomendaciones |
| `ml.candidate.missing_features` (`feature=tags` o `location`) | Contador | Calidad de las características de entrada |
| `ml.recommendation.score` | Histograma | Cambios en la distribución del score del modelo o del ranking heurístico |

Todas llevan las etiquetas `model_version` y `model_mode`. Estas métricas describen entradas y salidas; por sí solas no prueban *data drift* ni *concept drift*. La tabla de exposiciones permite relacionar decisiones aceptadas/rechazadas con la versión que ordenó cada recomendación y evaluar esa tasa posteriormente. Para ver las métricas con el stack de observabilidad levantado (`docker compose -f docker-compose.observability.yml up -d` y `OTEL_ENABLED=true`), consultar en Prometheus (`http://localhost:9090`):

```
{__name__=~"ml_recommendation_score.*|ml_candidate.*"}
```

**Prueba automatizada:** `apps/ml-service/tests/test_model_monitoring.py` llama al endpoint con un candidato completo y otro sin tags ni ubicación, y comprueba con un `InMemoryMetricReader` que se registran los tres tipos de métrica con la versión del modelo.

**Límite:** registrar resultados ya permite comparar aceptación/rechazo por versión, pero todavía faltan evaluación temporal *holdout*, calibración de scores y pruebas A/B para demostrar que el nuevo ranking mejora frente al arranque en frío.

---

## 7. Agentes inteligentes

No se construyó un agente dentro de Promexa, pero el mantenimiento de esta etapa se hizo **con** uno: Claude Code planifica, lee el código, ejecuta comandos (tests, Docker, `gh`), observa los resultados y corrige. El equipo aprobó cada acción con efectos externos (commits, push) y decidió el alcance. Es el patrón de la sesión: el agente analiza y propone; el ingeniero decide y las pruebas validan.

---

## 8. Aspectos no implementados (no forzados)

- **RAG y bases de datos vectoriales:** el repositorio es pequeño (61 archivos en la API) y cabe completo en el contexto de un asistente; un índice vectorial no aporta todavía.
- **DVC y MLflow:** el primer modelo es pequeño y se entrena desde las etiquetas operativas persistidas en PostgreSQL. Un registro de experimentos y datasets versionados puede añadirse cuando haya volumen para comparar experimentos de forma sistemática.
- **LangChain / LangGraph:** construir un agente propio no resuelve ninguna necesidad actual del producto.

---

## 9. Deuda técnica pendiente (detectada, no resuelta)

- Dividir `users.service.ts` (758 líneas, 26 métodos) por responsabilidades.
- Mover `outboxSetting` a `common/` para quitar la dependencia `recommendations → outbox`.
- Borrar `modules/notifications/` y `modules/recommendation-client/`.
- Definir retención y privacidad para exposiciones sin etiqueta, que no participan en el entrenamiento.
- Medir calibración y calidad en un *holdout* temporal y con una prueba A/B antes de tratar el score como probabilidad.
- Quitar de `apps/ml-service/requirements.txt` dependencias aún sin uso (`pandas`, Neo4j, `requests` y `python-dotenv`, tras confirmar imports).

---

## 10. Estado de verificación

- **ML Service:** `pytest tests -q` → **35 passed**; incluye entrenamiento sintético, ranking aprendido y las [pruebas de monitoreo del modelo](apps/ml-service/tests/test_model_monitoring.py).
- **API:** `npm run build` pasó y las pruebas focalizadas de recomendaciones/solicitudes → **24 passed**. La suite completa reportó **111 passed, 8 canceladas** en pruebas del worker/circuit breaker por temporizadores (`Promise resolution is still pending...`); no reportó fallos de aserción. El caso nuevo de PostgreSQL que verifica el enlace y la etiqueta se ejecutará en el job de integración `test:outbox`.
- **Web:** `npm run build` completó correctamente.
- **CI/CD en GitHub Actions** (commit `c35c715`): `Promexa CI` **6/6** jobs en verde (incluye `Neo4j (grafo social real en contenedor efimero)`) y `Promexa CD` publicó las imágenes de `api`, `web` y `ml-service`.
- **Métricas de la sección 1.2:** `radon 6.x` y `madge 8` ejecutados de forma puntual, sin agregarlos como dependencias del proyecto.
