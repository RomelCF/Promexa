# Refactorización y Verificación Continua — Promexa (Semanas 12 y 13)

Documento complementario a `CONSTRUCCION_SOFTWARE.md`. Se revisó el estado real del
repositorio y se aplicó **un concepto por semana**, únicamente donde encajaba de forma
natural. El resto de conceptos se mencionan como diagnóstico, sin implementarlos.

| Semana | Concepto elegido | Estado previo en el proyecto | Acción realizada |
|---|---|---|---|
| 12 | **Extract Method** | Parcial: los DTO/Pydantic ya agrupan parámetros (*Introduce Parameter Object* orgánico) y `relationship-policy.ts` ya aísla una regla; pero `get_user_recommendations` concentraba 4 cálculos y una cadena condicional en un solo bucle | 5 funciones puras extraídas en `apps/ml-service/app/main.py` |
| 13 | **Patrón AAA en prueba unitaria** | Verificación continua ya activa (CI con `pytest` y `node:test`; pruebas de API con `TestClient` y pruebas de servicios con dobles de Prisma), pero sin pruebas unitarias aisladas estructuradas explícitamente con AAA | 14 pruebas unitarias nuevas en `apps/ml-service/tests/test_scoring_helpers.py` |

---

## Semana 12 — Extract Method

### Diagnóstico

- Ya existía **Introduce Parameter Object** de forma orgánica: `RecommendationRequest`,
  `UserFeatures`, `UpdateProfileDto` y `ChangePasswordDto` agrupan datos que viajan juntos.
  No se duplicó ese patrón.
- Ya existía una política extraída: `apps/api/src/modules/users/relationship-policy.ts`
  concentra `canMessage(...)`.
- El caso claro de *Bloater* dentro de una unidad pequeña era
  `apps/ml-service/app/main.py`: el endpoint `get_user_recommendations` tenía ~59 líneas
  con cuatro bloques numerados (Jaccard, grafo, ubicación, ponderación) y una cadena
  `if/elif/else` para el motivo, todo dentro del `for`.
- Se detectaron archivos mucho más grandes (`users.service.ts` con 910 líneas, páginas
  de Next.js de 1866 y 1785 líneas), pero **no se tocó ninguno**: no hay intérprete
  disponible en esta sesión para ejecutar la red de pruebas local y una extracción
  masiva allí sería forzar la refactorización sin red de seguridad.

### Antes (fragmento de `apps/ml-service/app/main.py`)

```python
for candidate in candidates:
    candidate_tags = set(t.lower() for t in (candidate.tags or []))

    # 1. Jaccard similarity de intereses/tags
    tag_similarity = 0.0
    if user_tags and candidate_tags:
        intersection = len(user_tags.intersection(candidate_tags))
        union = len(user_tags.union(candidate_tags))
        tag_similarity = (intersection / union) if union > 0 else 0.0
    elif candidate_tags:
        tag_similarity = 0.35

    # 2. Graph mutual friends affinity
    mutual_count = candidate.mutual_count or 0
    graph_score = min(1.0, mutual_count / 5.0) if mutual_count > 0 else 0.2

    # 3. Location proximity score
    cand_location = (candidate.location or "").lower()
    location_score = 1.0 if user_location and cand_location and user_location in cand_location else 0.6

    # 4. Score final ponderado (Grafo: 45%, Tags: 35%, Ubicación: 20%)
    ...
    # Motivo de la recomendación basado en el modelo ML
    if mutual_count >= 2:
        ...
```

### Después: sección aplicada (`apps/ml-service/app/main.py`, líneas 55-128)

```python
# --- Reglas puras de scoring (extraídas del endpoint; sin efectos secundarios) ---

def _tag_similarity(user_tags: set[str], candidate_tags: set[str]) -> float:
    """Jaccard de intereses; 0.35 cuando solo el candidato tiene tags (regla heredada)."""
    if user_tags and candidate_tags:
        intersection = len(user_tags.intersection(candidate_tags))
        union = len(user_tags.union(candidate_tags))
        return (intersection / union) if union > 0 else 0.0
    if candidate_tags:
        return 0.35
    return 0.0


def _graph_affinity(mutual_count: int) -> float:
    """Afinidad de grafo: crece hasta 1.0 con 5 amigos en común; 0.2 si no hay."""
    return min(1.0, mutual_count / 5.0) if mutual_count > 0 else 0.2


def _location_proximity(user_location: str, candidate_location: str) -> float:
    """Coincidencia de ubicación en minúsculas; 0.6 cuando no se puede comparar."""
    return 1.0 if user_location and candidate_location and user_location in candidate_location else 0.6


def _recommendation_reason(mutual_count: int, tag_similarity: float, is_verified: Optional[bool]) -> str:
    """Motivo de la recomendación, con la misma precedencia que antes del refactor."""
    if mutual_count >= 2:
        return f"{mutual_count} amigos en común · Alta afinidad en red"
    if tag_similarity >= 0.3:
        return "Intereses compartidos y publicaciones afines"
    if is_verified:
        return "Miembro destacado de la comunidad local"
    return "Conexión sugerida en tu área"


def _score_candidate(candidate: CandidateUser, user_tags: set[str], user_location: str) -> RecommendedUserItem:
    """Compone el score final (grafo 45%, tags 35%, ubicación 20%) de un candidato."""
    candidate_tags = set(t.lower() for t in (candidate.tags or []))
    tag_similarity = _tag_similarity(user_tags, candidate_tags)
    mutual_count = candidate.mutual_count or 0
    cand_location = (candidate.location or "").lower()
    location_score = _location_proximity(user_location, cand_location)

    final_score = (_graph_affinity(mutual_count) * 0.45) + (tag_similarity * 0.35) + (location_score * 0.20)
    final_percentage = round(min(99.0, max(55.0, final_score * 100)), 1)

    return RecommendedUserItem(
        id=candidate.id,
        score=final_percentage,
        mutual_count=mutual_count,
        recommendation_reason=_recommendation_reason(mutual_count, tag_similarity, candidate.is_verified),
        model_version="promexa-graph-v1"
    )


@app.post("/recommendations/users", response_model=RecommendationResponse, dependencies=[Depends(verify_internal_token)])
def get_user_recommendations(req: RecommendationRequest):
    candidates = req.candidates or []
    scored_items = []

    user_tags = set(t.lower() for t in (req.user_features.tags if req.user_features and req.user_features.tags else []))
    user_location = (req.user_features.location or "").lower() if req.user_features else ""

    for candidate in candidates:
        scored_items.append(_score_candidate(candidate, user_tags, user_location))

    # Ordenar por afinidad ML descendente
    scored_items.sort(key=lambda x: x.score, reverse=True)
    limit = req.limit or 12

    return RecommendationResponse(
        user_id=req.user_id,
        recommended_users=scored_items[:limit],
        model_version="promexa-graph-v1"
    )
```

### Invariantes conservados (comportamiento observable idéntico)

- Pesos `0.45 / 0.35 / 0.20`, redondeo a 1 decimal y topes `[55.0, 99.0]`.
- Regla heredada de `0.35` cuando solo el candidato tiene tags; Jaccard con conjuntos en minúsculas.
- Precedencia y textos exactos de las cuatro razones (`amigos en común`, `Intereses compartidos`, `Miembro destacado`, `Conexión sugerida`).
- Normalización `mutual_count = candidate.mutual_count or 0`, orden descendente por score y `limit` por defecto 12.
- Endpoint, validación del token interno y modelos Pydantic sin cambios.

---

## Semana 13 — Patrón AAA en prueba unitaria

### Diagnóstico

- **Verificación continua**: `.github/workflows/ci.yml` ejecuta `npm test` (backend) y
  `python -m pytest tests -q` (ML) en cada push/PR a `main`/`develop`.
- **Estratificación** ya presente: `apps/ml-service/tests/test_recommendations.py` usa
  `TestClient` (nivel API/integración) y `apps/api/test/*.test.cjs` usa dobles de Prisma.
- Lo que faltaba era una **prueba unitaria** explícitamente organizada con
  **Arrange → Act → Assert** para las funciones puras recién extraídas. Se creó
  `apps/ml-service/tests/test_scoring_helpers.py` (14 pruebas).

### Sección aplicada (`apps/ml-service/tests/test_scoring_helpers.py`, líneas 149-161)

```python
def test_score_candidate_formula_ponderada():
    # Arrange
    candidate = CandidateUser(id="bob", name="Bob", tags=["tech"], mutual_count=2)

    # Act
    result = _score_candidate(candidate, {"tech"}, "")

    # Assert: grafo 0.4*0.45 + tags 1.0*0.35 + ubicación 0.6*0.20 = 0.65
    assert result.score == 65.0
    assert result.mutual_count == 2
    assert result.model_version == "promexa-graph-v1"
```

Otras pruebas del mismo archivo siguen el mismo patrón:

| Función bajo prueba | Casos AAA cubiertos |
|---|---|
| `_tag_similarity` | solapamiento total (1.0), parcial (1/3) y regla histórica de solo candidato (0.35) |
| `_graph_affinity` | sin amigos (0.2) y tope con 10 amigos (1.0) |
| `_location_proximity` | coincidencia ignorando mayúsculas (1.0) y sin ubicación comparable (0.6) |
| `_recommendation_reason` | las 4 ramas, en el mismo orden de precedencia |
| `_score_candidate` | fórmula exacta, techo 99.0, piso 55.0 y normalización de `mutual_count` |

### Verificación FIRST de la nueva prueba unitaria

| Criterio | Cómo se cumple |
|---|---|
| Fast | Funciones puras: sin HTTP, base de datos, red ni `TestClient` |
| Independent | Cada prueba construye sus propios datos; no hay estado compartido |
| Repeatable | Sin reloj, azar ni variables de entorno en las aserciones |
| Self-Validating | Solo `assert`; el resultado no requiere inspección manual |
| Timely | Creada junto con la extracción de las funciones que verifica |

---

## Conceptos revisados pero **no aplicados** (para no forzar)

| Concepto | Motivo |
|---|---|
| Replace Conditional with Polymorphism | La cadena de 4 ramas ya vive en una función pura con nombre; crear una jerarquía de clases para 4 textos añadiría más estructura que valor. |
| Introduce Parameter Object | Ya aplicado en el proyecto (`RecommendationRequest`, DTOs de NestJS). |
| Strangler Fig Pattern | No hay un monolito heredado en migración: la arquitectura ya es modular (API + ML service). |
| Test Harness / Characterization Tests | No se intervino código legacy sin pruebas; las áreas grandes se dejaron intactas por falta de ejecución local. |
| Pruebas de mutación, cobertura y SonarQube | Requieren nuevas herramientas/configuración de infraestructura; la CI ya ejecuta pruebas y build. |

---

## Estado de verificación

- **Cambios**: `apps/ml-service/app/main.py` (refactor), `apps/ml-service/tests/test_scoring_helpers.py` (pruebas), este documento y una línea en `README.md`.
- **Limitación honesta**: en el entorno de esta sesión no hay intérprete de Python ni Node
  instalados, por lo que **no se pudieron ejecutar las pruebas localmente**. La validación
  queda a cargo de la CI existente (`python -m pytest tests -q` dentro de `apps/ml-service`).
- **Comando sugerido para validar localmente**:

```bash
cd apps/ml-service
python -m pytest tests -q
```
