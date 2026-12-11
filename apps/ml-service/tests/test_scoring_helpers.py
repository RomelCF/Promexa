"""
Pruebas unitarias de las reglas puras de scoring — Promexa.

Semana 13: patrón AAA (Arrange / Act / Assert) aplicado de forma explícita.
Son pruebas rápidas, aisladas, repetibles, autovalidadas y creadas junto al código
que verifican (FIRST); no levantan la app ni usan TestClient.
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.main import (
    CandidateUser,
    _graph_affinity,
    _location_proximity,
    _recommendation_reason,
    _score_candidate,
    _tag_similarity,
)


def test_tag_similarity_jaccard_total():
    # Arrange
    user_tags = {"tech", "music"}
    candidate_tags = {"tech", "music"}

    # Act
    result = _tag_similarity(user_tags, candidate_tags)

    # Assert
    assert result == 1.0


def test_tag_similarity_jaccard_parcial():
    # Arrange
    user_tags = {"tech", "music"}
    candidate_tags = {"tech", "art"}

    # Act
    result = _tag_similarity(user_tags, candidate_tags)

    # Assert
    assert round(result, 3) == 0.333  # intersección 1 / unión 3


def test_tag_similarity_solo_candidato_conserva_regla_historica():
    # Arrange
    user_tags = set()
    candidate_tags = {"tech"}

    # Act
    result = _tag_similarity(user_tags, candidate_tags)

    # Assert
    assert result == 0.35


def test_graph_affinity_sin_amigos():
    # Arrange
    mutual_count = 0

    # Act
    result = _graph_affinity(mutual_count)

    # Assert
    assert result == 0.2


def test_graph_affinity_topado_en_uno():
    # Arrange
    mutual_count = 10

    # Act
    result = _graph_affinity(mutual_count)

    # Assert
    assert result == 1.0


def test_location_proximity_ignora_mayusculas():
    # Arrange
    user_location = "lima"
    candidate_location = "Lima, Perú"

    # Act
    result = _location_proximity(user_location, candidate_location.lower())

    # Assert
    assert result == 1.0


def test_location_proximity_sin_ubicacion_comparable():
    # Arrange
    user_location = ""
    candidate_location = "lima"

    # Act
    result = _location_proximity(user_location, candidate_location)

    # Assert
    assert result == 0.6


def test_reason_prioriza_amigos_en_comun():
    # Arrange
    mutual_count, tag_similarity, is_verified = 3, 1.0, False

    # Act
    result = _recommendation_reason(mutual_count, tag_similarity, is_verified)

    # Assert
    assert result == "3 amigos en común · Alta afinidad en red"


def test_reason_intereses_compartidos():
    # Arrange
    mutual_count, tag_similarity, is_verified = 1, 0.4, False

    # Act
    result = _recommendation_reason(mutual_count, tag_similarity, is_verified)

    # Assert
    assert result == "Intereses compartidos y publicaciones afines"


def test_reason_miembro_destacado():
    # Arrange
    mutual_count, tag_similarity, is_verified = 1, 0.1, True

    # Act
    result = _recommendation_reason(mutual_count, tag_similarity, is_verified)

    # Assert
    assert result == "Miembro destacado de la comunidad local"


def test_reason_conexion_sugerida_por_defecto():
    # Arrange
    mutual_count, tag_similarity, is_verified = 0, 0.0, False

    # Act
    result = _recommendation_reason(mutual_count, tag_similarity, is_verified)

    # Assert
    assert result == "Conexión sugerida en tu área"


def test_score_candidate_formula_ponderada():
    # Arrange
    candidate = CandidateUser(id="bob", name="Bob", tags=["tech"], mutual_count=2)

    # Act
    result = _score_candidate(candidate, {"tech"}, "")

    # Assert: grafo 0.4*0.45 + tags 1.0*0.35 + ubicación 0.6*0.20 = 0.65
    assert result.score == 65.0
    assert result.mutual_count == 2
    assert result.model_version == "promexa-heuristic-v1"


def test_score_candidate_topado_en_99():
    # Arrange
    candidate = CandidateUser(id="bob", name="Bob", tags=["tech"], mutual_count=5, location="Lima")

    # Act
    result = _score_candidate(candidate, {"tech"}, "lima")

    # Assert
    assert result.score == 99.0


def test_score_candidate_piso_en_55_y_normaliza_mutual_count():
    # Arrange
    candidate = CandidateUser(id="bob", name="Bob", tags=[], mutual_count=None)

    # Act
    result = _score_candidate(candidate, set(), "")

    # Assert
    assert result.score == 55.0
    assert result.mutual_count == 0
    assert result.recommendation_reason == "Conexión sugerida en tu área"
