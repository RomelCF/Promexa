import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from fastapi.testclient import TestClient
from opentelemetry import metrics
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import InMemoryMetricReader
from app.main import app, HEURISTIC_MODEL_VERSION, WEIGHTS

reader = InMemoryMetricReader()
metrics.set_meter_provider(MeterProvider(metric_readers=[reader]))


def _points(name):
    data = reader.get_metrics_data()
    return [point for rm in data.resource_metrics for sm in rm.scope_metrics
            for metric in sm.metrics if metric.name == name for point in metric.data.data_points]


def test_model_weights_are_a_valid_distribution():
    assert abs(sum(WEIGHTS.values()) - 1.0) < 1e-9


def test_recommendation_exports_drift_signals_tagged_with_model_version():
    # Arrange: un candidato completo y otro sin tags ni ubicación.
    body = {'user_id': 'me', 'user_features': {'id': 'me', 'tags': ['cafe'], 'location': 'Lima'},
            'candidates': [{'id': 'ana', 'name': 'Ana', 'mutual_count': 3, 'tags': ['cafe'], 'location': 'Lima'},
                           {'id': 'beto', 'name': 'Beto', 'mutual_count': 0}]}
    # Act
    response = TestClient(app).post('/recommendations/users', json=body,
        headers={'x-internal-token': 'internal_ml_service_token'})
    # Assert
    assert response.status_code == 200
    assert response.json()['model_version'] == HEURISTIC_MODEL_VERSION
    assert response.json()['model_mode'] == 'cold_start'

    scores = [p for p in _points('ml.recommendation.score') if p.attributes['model_mode'] == 'cold_start']
    assert scores and all(p.attributes['model_version'] == HEURISTIC_MODEL_VERSION for p in scores)
    assert sum(p.count for p in scores) >= 2

    mutual = _points('ml.candidate.mutual_count')
    assert sum(p.count for p in mutual) >= 2 and max(p.max for p in mutual) >= 3

    missing = {p.attributes['feature']: p.value for p in _points('ml.candidate.missing_features')}
    assert missing.get('tags', 0) >= 1 and missing.get('location', 0) >= 1
