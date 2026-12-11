import asyncio
import threading
import psycopg2
from fastapi import FastAPI, HTTPException, Header, Depends
from typing import List, Optional
from pydantic import BaseModel
import os
from contextlib import asynccontextmanager
from opentelemetry import metrics
from app.model_training import load_model, predict_acceptance_probability, retrain_from_database
from app.observability import ObservabilityMiddleware, configure_logging, logger, start_telemetry

configure_logging()
ACTIVE_MODEL = None
MODEL_LOCK = threading.Lock()


def _database_url() -> str | None:
    return os.getenv("ML_DATABASE_URL") or os.getenv("DATABASE_URL") or os.getenv("POSTGRES_URL")


async def _retrain_periodically(database_url: str) -> None:
    interval = max(60, int(os.getenv("ML_TRAIN_INTERVAL_SECONDS", "900")))
    while True:
        try:
            model = await asyncio.to_thread(retrain_from_database, database_url)
            if model:
                logger.info({"event": "recommendation_model_trained", **{
                    key: model[key] for key in ("model_version", "trained_samples", "positive_samples", "negative_samples")
                }})
            latest_model = await asyncio.to_thread(load_model, database_url)
            if latest_model:
                global ACTIVE_MODEL
                with MODEL_LOCK:
                    ACTIVE_MODEL = latest_model
        except psycopg2.Error as error:
            logger.error({"event": "recommendation_model_training_failed", "message": str(error)})
        await asyncio.sleep(interval)

@asynccontextmanager
async def lifespan(app):
    providers = start_telemetry()
    database_url = _database_url()
    training_task = None
    if database_url:
        try:
            model = await asyncio.to_thread(load_model, database_url)
            if model:
                global ACTIVE_MODEL
                with MODEL_LOCK:
                    ACTIVE_MODEL = model
        except psycopg2.Error as error:
            logger.error({"event": "recommendation_model_load_failed", "message": str(error)})
        training_task = asyncio.create_task(_retrain_periodically(database_url))
    else:
        logger.info({"event": "recommendation_model_training_disabled", "reason": "database_url_missing"})
    try:
        yield
    finally:
        if training_task:
            training_task.cancel()
            try:
                await training_task
            except asyncio.CancelledError:
                pass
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

# Cold-start scoring remains active until PostgreSQL contains enough labeled outcomes.
HEURISTIC_MODEL_VERSION = "promexa-heuristic-v1"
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
    tag_similarity: float
    location_match: bool
    is_verified: bool
    recommendation_reason: str
    model_version: str
    model_mode: str

class RecommendationResponse(BaseModel):
    user_id: str
    recommended_users: List[RecommendedUserItem]
    model_version: str
    model_mode: str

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


def _score_candidate(candidate: CandidateUser, user_tags: set[str], user_location: str, model=None) -> RecommendedUserItem:
    candidate_tags = set(t.lower() for t in (candidate.tags or []))
    tag_similarity = _tag_similarity(user_tags, candidate_tags)
    mutual_count = candidate.mutual_count or 0
    cand_location = (candidate.location or "").lower()
    location_match = bool(user_location and cand_location and user_location in cand_location)

    if model:
        score = round(100 * predict_acceptance_probability(
            model, mutual_count, tag_similarity, location_match, bool(candidate.is_verified),
        ), 1)
        model_version = model["model_version"]
        model_mode = "trained"
    else:
        location_score = _location_proximity(user_location, cand_location)
        final_score = (_graph_affinity(mutual_count) * WEIGHTS["graph"]) + (tag_similarity * WEIGHTS["tags"]) + (location_score * WEIGHTS["location"])
        score = round(min(99.0, max(55.0, final_score * 100)), 1)
        model_version = HEURISTIC_MODEL_VERSION
        model_mode = "cold_start"

    return RecommendedUserItem(
        id=candidate.id,
        score=score,
        mutual_count=mutual_count,
        tag_similarity=tag_similarity,
        location_match=location_match,
        is_verified=bool(candidate.is_verified),
        recommendation_reason=_recommendation_reason(mutual_count, tag_similarity, candidate.is_verified),
        model_version=model_version,
        model_mode=model_mode,
    )


def _record_model_metrics(candidates: List[CandidateUser], items: List[RecommendedUserItem]) -> None:
    """Señales de drift exportadas por OpenTelemetry a Prometheus, etiquetadas por versión del modelo.

    - Entradas: amigos en común por candidato y candidatos sin tags o sin ubicación.
    - Salidas: distribución de scores; estas métricas solas no demuestran drift.
    """
    meter = metrics.get_meter("promexa-ml")
    attrs = {
        "model_version": items[0].model_version if items else HEURISTIC_MODEL_VERSION,
        "model_mode": items[0].model_mode if items else "cold_start",
    }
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
    with MODEL_LOCK:
        model = ACTIVE_MODEL

    for candidate in candidates:
        scored_items.append(_score_candidate(candidate, user_tags, user_location, model))

    _record_model_metrics(candidates, scored_items)

    # Rank by the trained acceptance estimate, or cold-start heuristics before training.
    scored_items.sort(key=lambda x: x.score, reverse=True)
    limit = req.limit or 12

    return RecommendationResponse(
        user_id=req.user_id,
        recommended_users=scored_items[:limit],
        model_version=model["model_version"] if model else HEURISTIC_MODEL_VERSION,
        model_mode="trained" if model else "cold_start",
    )
