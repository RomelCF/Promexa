from fastapi import FastAPI, HTTPException, Header, Depends
from typing import List, Optional
from pydantic import BaseModel
import os
from contextlib import asynccontextmanager
from opentelemetry import metrics
from app.observability import ObservabilityMiddleware, configure_logging, start_telemetry

configure_logging()

@asynccontextmanager
async def lifespan(app):
    providers = start_telemetry()
    try:
        yield
    finally:
        if providers:
            for provider in providers:
                provider.shutdown()

app = FastAPI(
    lifespan=lifespan,
    # The explicit middleware owns HTTP instrumentation, avoiding duplicate spans
    # in FastAPI versions that also provide native telemetry.
    telemetry={"tracing": False, "metrics": False},
    title="Promexa ML Recommendation Service",
    description="Servicio interno de Machine Learning para cálculo de recomendaciones y afinidad de usuarios.",
    version="1.0.0"
)
app.add_middleware(ObservabilityMiddleware)

# Identidad del modelo. Cambiar un peso o una regla de scoring exige subir MODEL_VERSION:
# así cada métrica y cada respuesta indican qué versión la produjo (trazabilidad MLOps).
MODEL_VERSION = "promexa-graph-v1"
WEIGHTS = {"graph": 0.45, "tags": 0.35, "location": 0.20}

class CandidateUser(BaseModel):
    id: str
    name: str
    avatar: Optional[str] = None
    profile_type: Optional[str] = "personal"
    is_verified: Optional[bool] = False
    location: Optional[str] = None
    mutual_count: Optional[int] = 0
    tags: Optional[List[str]] = []

class UserFeatures(BaseModel):
    id: str
    tags: Optional[List[str]] = []
    location: Optional[str] = None

class RecommendationRequest(BaseModel):
    user_id: str
    limit: Optional[int] = 12
    user_features: Optional[UserFeatures] = None
    candidates: Optional[List[CandidateUser]] = []

class RecommendedUserItem(BaseModel):
    id: str
    score: float
    mutual_count: int
    recommendation_reason: str
    model_version: str = MODEL_VERSION

class RecommendationResponse(BaseModel):
    user_id: str
    recommended_users: List[RecommendedUserItem]
    model_version: str

def verify_internal_token(x_internal_token: Optional[str] = Header(None)):
    expected_token = os.getenv("ML_INTERNAL_API_KEY", "internal_ml_service_token")
    if x_internal_token and x_internal_token != expected_token:
        raise HTTPException(status_code=403, detail="Invalid internal token")
    return True

@app.get("/health")
def health_check():
    return {"status": "ok", "service": "ml-recommendation-engine"}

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

    final_score = (_graph_affinity(mutual_count) * WEIGHTS["graph"]) + (tag_similarity * WEIGHTS["tags"]) + (location_score * WEIGHTS["location"])
    final_percentage = round(min(99.0, max(55.0, final_score * 100)), 1)

    return RecommendedUserItem(
        id=candidate.id,
        score=final_percentage,
        mutual_count=mutual_count,
        recommendation_reason=_recommendation_reason(mutual_count, tag_similarity, candidate.is_verified),
        model_version=MODEL_VERSION
    )


def _record_model_metrics(candidates: List[CandidateUser], items: List[RecommendedUserItem]) -> None:
    """Señales de drift exportadas por OpenTelemetry a Prometheus, etiquetadas por versión del modelo.

    - Entradas (data drift): amigos en común por candidato y candidatos sin tags o sin ubicación.
    - Salidas (concept drift): distribución de scores; si se desplaza sin cambiar la versión, algo cambió en los datos.
    """
    meter = metrics.get_meter("promexa-ml")
    attrs = {"model_version": MODEL_VERSION}
    mutual = meter.create_histogram("ml.candidate.mutual_count", unit="{friend}")
    missing = meter.create_counter("ml.candidate.missing_features", unit="{candidate}")
    for candidate in candidates:
        mutual.record(candidate.mutual_count or 0, attrs)
        if not candidate.tags:
            missing.add(1, {**attrs, "feature": "tags"})
        if not candidate.location:
            missing.add(1, {**attrs, "feature": "location"})
    score = meter.create_histogram("ml.recommendation.score", unit="%")
    for item in items:
        score.record(item.score, attrs)


@app.post("/recommendations/users", response_model=RecommendationResponse, dependencies=[Depends(verify_internal_token)])
def get_user_recommendations(req: RecommendationRequest):
    candidates = req.candidates or []
    scored_items = []

    user_tags = set(t.lower() for t in (req.user_features.tags if req.user_features and req.user_features.tags else []))
    user_location = (req.user_features.location or "").lower() if req.user_features else ""

    for candidate in candidates:
        scored_items.append(_score_candidate(candidate, user_tags, user_location))

    _record_model_metrics(candidates, scored_items)

    # Ordenar por afinidad ML descendente
    scored_items.sort(key=lambda x: x.score, reverse=True)
    limit = req.limit or 12

    return RecommendationResponse(
        user_id=req.user_id,
        recommended_users=scored_items[:limit],
        model_version=MODEL_VERSION
    )
