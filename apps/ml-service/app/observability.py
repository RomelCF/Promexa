"""JSON logging with ContextVar MDC and explicit cross-service OTel spans."""
import json
import logging
import os
import re
import time
import uuid
from contextvars import ContextVar
from datetime import datetime, timezone

from opentelemetry import metrics, trace
from opentelemetry.propagate import extract
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import PeriodicExportingMetricReader
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.exporter.otlp.proto.http.metric_exporter import OTLPMetricExporter
from opentelemetry.trace import SpanKind, Status, StatusCode

request_id = ContextVar("request_id", default=None)
logger = logging.getLogger("promexa.ml")


class JsonFormatter(logging.Formatter):
    def format(self, record):
        span = trace.get_current_span().get_span_context()
        fields = record.msg if isinstance(record.msg, dict) else {"message": record.getMessage()}
        return json.dumps({**fields, "timestamp": datetime.now(timezone.utc).isoformat(),
                           "level": record.levelname.lower(), "service": os.getenv("OTEL_SERVICE_NAME", "promexa-ml"),
                           "requestId": request_id.get(),
                           "traceId": format(span.trace_id, "032x") if span.is_valid else None,
                           "spanId": format(span.span_id, "016x") if span.is_valid else None}, ensure_ascii=False)


def configure_logging():
    handler = logging.StreamHandler()
    handler.setFormatter(JsonFormatter())
    # Route application and uvicorn logs through the same JSON formatter.
    root = logging.getLogger()
    root.handlers = [handler]
    root.setLevel(logging.INFO)
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        target = logging.getLogger(name)
        target.handlers = []
        target.propagate = True


def start_telemetry():
    if os.getenv("OTEL_ENABLED") != "true":
        return None
    resource = Resource.create({"service.name": os.getenv("OTEL_SERVICE_NAME", "promexa-ml")})
    traces = TracerProvider(resource=resource)
    traces.add_span_processor(BatchSpanProcessor(OTLPSpanExporter()))
    meters = MeterProvider(resource=resource, metric_readers=[PeriodicExportingMetricReader(OTLPMetricExporter(), export_interval_millis=5000)])
    trace.set_tracer_provider(traces)
    metrics.set_meter_provider(meters)
    return traces, meters


class ObservabilityMiddleware:
    """Pure ASGI middleware preserves context across FastAPI's async boundary."""
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = {k.decode("latin1"): v.decode("latin1") for k, v in scope["headers"]}
        incoming = headers.get("x-request-id", "")
        rid = incoming if re.fullmatch(r"[a-zA-Z0-9_-]{1,100}", incoming) else str(uuid.uuid4())
        token = request_id.set(rid)
        status = 500
        started = time.perf_counter()

        async def observed_send(message):
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                message = {**message, "headers": [*message.get("headers", []), (b"x-request-id", rid.encode())]}
            await send(message)

        try:
            with trace.get_tracer("promexa-ml").start_as_current_span("HTTP request", context=extract(headers), kind=SpanKind.SERVER) as span:
                try:
                    await self.app(scope, receive, observed_send)
                finally:
                    route = getattr(scope.get("route"), "path", "unmatched")
                    attrs = {"http.route": route, "http.request.method": scope["method"], "http.response.status_code": status}
                    span.update_name(f"{scope['method']} {route}")
                    span.set_attributes(attrs)
                    if status >= 500:
                        span.set_status(Status(StatusCode.ERROR))
                    duration = time.perf_counter() - started
                    meter = metrics.get_meter("promexa-ml")
                    meter.create_counter("http.server.requests").add(1, attrs)
                    meter.create_histogram("http.server.request.duration", unit="s").record(duration, attrs)
                    logger.info({"event": "http_request", "method": scope["method"], "route": route,
                                 "status": status, "durationMs": round(duration * 1000, 3)})
        finally:
            request_id.reset(token)
