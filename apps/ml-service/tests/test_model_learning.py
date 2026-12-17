from fastapi.testclient import TestClient

from app import main
from app.model_training import (
    MIN_TRAINING_SAMPLES,
    predict_acceptance_probability,
    train_model,
)


def _training_rows():
    rows = []
    for _ in range(MIN_TRAINING_SAMPLES // 2):
        rows.append({
            "mutual_count": 5,
            "tag_similarity": 1.0,
            "location_match": True,
            "is_verified": True,
            "outcome": "ACCEPTED",
        })
        rows.append({
            "mutual_count": 0,
            "tag_similarity": 0.0,
            "location_match": False,
            "is_verified": False,
            "outcome": "REJECTED",
        })
    return rows


def test_training_waits_for_enough_labeled_outcomes_and_learns_ranking():
    rows = _training_rows()
    assert train_model(rows[: MIN_TRAINING_SAMPLES - 1]) is None

    model = train_model(rows)
    assert model is not None
    accepted = predict_acceptance_probability(model, 5, 1.0, True, True)
    rejected = predict_acceptance_probability(model, 0, 0.0, False, False)
    assert accepted > rejected
    assert model["positive_samples"] == model["negative_samples"]


def test_retraining_waits_for_ten_new_labeled_outcomes():
    rows = _training_rows()
    assert train_model(rows, has_existing_model=True, new_labeled_count=9) is None
    assert train_model(rows, has_existing_model=True, new_labeled_count=10) is not None


def test_endpoint_uses_learned_model_and_reports_trained_mode():
    previous_model = main.ACTIVE_MODEL
    main.ACTIVE_MODEL = {
        "model_version": "test-logistic-v1",
        "coefficients": [0.0, 4.0, 0.0, 0.0],
        "intercept": -2.0,
    }
    try:
        body = {
            "user_id": "viewer",
            "user_features": {"id": "viewer", "tags": ["art"]},
            "candidates": [
                {"id": "no-match", "name": "No match"},
                {"id": "match", "name": "Match", "tags": ["art"]},
            ],
        }
        response = TestClient(main.app).post("/recommendations/users", json=body,
            headers={"x-internal-token": "internal_ml_service_token"})
    finally:
        main.ACTIVE_MODEL = previous_model

    assert response.status_code == 200
    data = response.json()
    assert data["model_mode"] == "trained"
    assert data["model_version"] == "test-logistic-v1"
    assert data["recommended_users"][0]["id"] == "match"
    assert data["recommended_users"][0]["score"] > data["recommended_users"][1]["score"]
