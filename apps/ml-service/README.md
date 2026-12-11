# ML Recommendation Service (Python)

Servicio privado de recomendaciones de personas, consumido por el backend NestJS.

## Arquitectura del servicio

- NestJS genera candidatos: prioriza amigos de amigos y completa la lista con otros perfiles personales, rotando diariamente ese grupo.
- Al devolver recomendaciones, la API registra una instantánea minimizada de las características (amigos en común, similitud de etiquetas, coincidencia de ubicación y verificación). La tarjeta envía su identificador al crear una solicitud, de modo que solo se atribuyen al modelo las decisiones relacionadas con esa recomendación.
- Cuando la solicitud atribuida se acepta o rechaza, esa decisión se guarda como etiqueta. Solicitudes pendientes y recomendaciones sin acción son datos sin etiqueta, no ejemplos negativos.
- Scikit-learn entrena una regresión logística binaria para estimar la aceptación de una solicitud atribuida a una recomendación. Usa `log1p(amigos en común)`, similitud Jaccard, coincidencia de ubicación y verificación. El entrenamiento es global, no personalizado por usuario.
- El servicio revisa PostgreSQL cada 15 minutos. Empieza a entrenar al reunir al menos 30 resultados etiquetados, incluyendo un mínimo de 5 aceptaciones y 5 rechazos; vuelve a entrenar tras cada 10 nuevas etiquetas. La coordinación usa un advisory lock de PostgreSQL y el estado (coeficientes/versionado) queda persistido en la base de datos.
- Hasta que haya datos suficientes se conserva el ranking heurístico de arranque. `model_mode` indica `cold_start` o `trained`. El score entrenado es una estimación no calibrada: todavía no debe interpretarse como una probabilidad fiable.

## Configuración

El servicio necesita acceso de lectura/escritura a la misma base PostgreSQL que usa la API mediante `ML_DATABASE_URL` (también reconoce `DATABASE_URL` y `POSTGRES_URL`). Primero aplica la migración desde `apps/api` con `npx prisma migrate deploy`.

Parámetros opcionales:

| Variable | Predeterminado | Uso |
|---|---:|---|
| `ML_TRAIN_INTERVAL_SECONDS` | `900` | Segundos entre revisiones del conjunto de entrenamiento (mínimo 60). |
| `ML_TRAIN_MIN_SAMPLES` | `30` | Resultados etiquetados mínimos para entrenar. |
| `ML_TRAIN_MIN_CLASS_SAMPLES` | `5` | Mínimo por clase (aceptada y rechazada). |
| `ML_TRAIN_MIN_NEW_SAMPLES` | `10` | Nuevas etiquetas requeridas entre reentrenamientos. |
| `ML_TRAIN_MAX_SAMPLES` | `50000` | Máximo de resultados recientes usados en cada ajuste. |

## Ejecución local

```bash
python -m venv .venv
source .venv/bin/activate  # En Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```
