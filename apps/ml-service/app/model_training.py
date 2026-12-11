import hashlib
import json
import math
import os
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import numpy as np
import psycopg2
from psycopg2.extras import Json
from sklearn.linear_model import LogisticRegression

MODEL_STATE_ID = "friend-acceptance-v1"
MODEL_CODE_VERSION = "promexa-friend-acceptance-logreg-v1"
MIN_TRAINING_SAMPLES = int(os.getenv("ML_TRAIN_MIN_SAMPLES", "30"))
MIN_CLASS_SAMPLES = int(os.getenv("ML_TRAIN_MIN_CLASS_SAMPLES", "5"))
MIN_NEW_SAMPLES = int(os.getenv("ML_TRAIN_MIN_NEW_SAMPLES", "10"))
MAX_TRAINING_SAMPLES = int(os.getenv("ML_TRAIN_MAX_SAMPLES", "50000"))
ADVISORY_LOCK_ID = 731904211


def feature_vector(mutual_count: int, tag_similarity: float, location_match: bool, is_verified: bool) -> list[float]:
    return [
        math.log1p(max(0, mutual_count)),
        max(0.0, min(1.0, tag_similarity)),
        float(location_match),
        float(is_verified),
    ]


def train_model(
    rows: list[dict[str, Any]],
    has_existing_model: bool = False,
    new_labeled_count: int = MIN_NEW_SAMPLES,
) -> dict[str, Any] | None:
    if len(rows) < MIN_TRAINING_SAMPLES or (has_existing_model and new_labeled_count < MIN_NEW_SAMPLES):
        return None

    positive_count = sum(row["outcome"] == "ACCEPTED" for row in rows)
    negative_count = sum(row["outcome"] == "REJECTED" for row in rows)
    if min(positive_count, negative_count) < MIN_CLASS_SAMPLES:
        return None

    features = np.asarray([
        feature_vector(row["mutual_count"], row["tag_similarity"], row["location_match"], row["is_verified"])
        for row in rows
    ])
    labels = np.asarray([int(row["outcome"] == "ACCEPTED") for row in rows])
    estimator = LogisticRegression(C=0.5, max_iter=1000, random_state=0)
    estimator.fit(features, labels)
    coefficients = estimator.coef_[0].tolist()
    intercept = float(estimator.intercept_[0])
    fingerprint = hashlib.sha256(
        json.dumps([coefficients, intercept], separators=(",", ":")).encode(),
    ).hexdigest()[:12]
    return {
        "model_version": f"{MODEL_CODE_VERSION}-{fingerprint}",
        "coefficients": coefficients,
        "intercept": intercept,
        "trained_samples": len(rows),
        "positive_samples": positive_count,
        "negative_samples": negative_count,
    }


def predict_acceptance_probability(
    model: dict[str, Any],
    mutual_count: int,
    tag_similarity: float,
    location_match: bool,
    is_verified: bool,
) -> float:
    linear_score = model["intercept"] + sum(
        weight * value
        for weight, value in zip(
            model["coefficients"],
            feature_vector(mutual_count, tag_similarity, location_match, is_verified),
        )
    )
    if linear_score >= 0:
        return 1.0 / (1.0 + math.exp(-linear_score))
    exp_score = math.exp(linear_score)
    return exp_score / (1.0 + exp_score)


def _connect(database_url: str):
    parsed = urlsplit(database_url)
    query = [(key, value) for key, value in parse_qsl(parsed.query) if key != "schema"]
    normalized_url = urlunsplit((parsed.scheme, parsed.netloc, parsed.path, urlencode(query), parsed.fragment))
    return psycopg2.connect(normalized_url, connect_timeout=3)


def load_model(database_url: str) -> dict[str, Any] | None:
    connection = _connect(database_url)
    try:
        with connection.cursor() as cursor:
            cursor.execute(
                """
                SELECT model_version, coefficients, intercept, trained_samples,
                       positive_samples, negative_samples
                FROM recommendation_model_state
                WHERE id = %s
                """,
                (MODEL_STATE_ID,),
            )
            row = cursor.fetchone()
    finally:
        connection.close()
    if row is None:
        return None
    return {
        "model_version": row[0],
        "coefficients": row[1],
        "intercept": row[2],
        "trained_samples": row[3],
        "positive_samples": row[4],
        "negative_samples": row[5],
    }


def retrain_from_database(database_url: str) -> dict[str, Any] | None:
    connection = _connect(database_url)
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_try_advisory_xact_lock(%s)", (ADVISORY_LOCK_ID,))
            if not cursor.fetchone()[0]:
                connection.rollback()
                return None

            cursor.execute(
                """
                SELECT mutual_count, tag_similarity, location_match, is_verified, outcome
                FROM recommendation_impressions
                WHERE outcome IN ('ACCEPTED', 'REJECTED')
                ORDER BY labeled_at DESC
                LIMIT %s
                """,
                (MAX_TRAINING_SAMPLES,),
            )
            rows = [
                {
                    "mutual_count": row[0],
                    "tag_similarity": row[1],
                    "location_match": row[2],
                    "is_verified": row[3],
                    "outcome": row[4],
                }
                for row in cursor.fetchall()
            ]

            cursor.execute(
                "SELECT updated_at FROM recommendation_model_state WHERE id = %s",
                (MODEL_STATE_ID,),
            )
            prior = cursor.fetchone()
            new_labeled_count = 0
            if prior:
                cursor.execute(
                    """
                    SELECT COUNT(*)
                    FROM recommendation_impressions
                    WHERE outcome IN ('ACCEPTED', 'REJECTED') AND labeled_at > %s
                    """,
                    (prior[0],),
                )
                new_labeled_count = cursor.fetchone()[0]
            model = train_model(rows, has_existing_model=bool(prior), new_labeled_count=new_labeled_count)
            if model is None:
                connection.rollback()
                return None

            cursor.execute(
                """
                INSERT INTO recommendation_model_state
                    (id, model_version, coefficients, intercept, trained_samples,
                     positive_samples, negative_samples, updated_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, CURRENT_TIMESTAMP)
                ON CONFLICT (id) DO UPDATE SET
                    model_version = EXCLUDED.model_version,
                    coefficients = EXCLUDED.coefficients,
                    intercept = EXCLUDED.intercept,
                    trained_samples = EXCLUDED.trained_samples,
                    positive_samples = EXCLUDED.positive_samples,
                    negative_samples = EXCLUDED.negative_samples,
                    updated_at = CURRENT_TIMESTAMP
                """,
                (
                    MODEL_STATE_ID,
                    model["model_version"],
                    Json(model["coefficients"]),
                    model["intercept"],
                    model["trained_samples"],
                    model["positive_samples"],
                    model["negative_samples"],
                ),
            )
        connection.commit()
        return model
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()
