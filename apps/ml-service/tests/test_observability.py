import asyncio
import io
import json
import logging
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from fastapi.testclient import TestClient
from opentelemetry import trace
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
from app.main import app
from app.observability import JsonFormatter, request_id


def test_remote_trace_and_request_context_are_preserved():
    exporter = InMemorySpanExporter()
    provider = TracerProvider()
    provider.add_span_processor(SimpleSpanProcessor(exporter))
    trace.set_tracer_provider(provider)
    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    handler.setFormatter(JsonFormatter())
    logger = logging.getLogger('promexa.ml')
    logger.addHandler(handler)
    try:
        client = TestClient(app)
        response = client.post('/recommendations/users', headers={
            'traceparent': '00-12345678901234567890123456789012-1234567890123456-01',
            'x-request-id': 'pc3-smoke',
            'x-internal-token': 'internal_ml_service_token',
        }, json={'user_id': 'alice', 'candidates': []})
        assert response.status_code == 200
        assert response.headers['x-request-id'] == 'pc3-smoke'
        span = next(s for s in exporter.get_finished_spans() if s.name == 'POST /recommendations/users')
        assert format(span.context.trace_id, '032x') == '12345678901234567890123456789012'
        assert format(span.parent.span_id, '016x') == '1234567890123456'
        log = next(json.loads(line) for line in stream.getvalue().splitlines() if json.loads(line).get('event') == 'http_request')
        assert log['traceId'] == '12345678901234567890123456789012'
        assert log['requestId'] == 'pc3-smoke'
        assert request_id.get() is None
    finally:
        logger.removeHandler(handler)


def test_contextvar_is_isolated_across_concurrent_tasks():
    async def scenario():
        async def task(value):
            token = request_id.set(value)
            try:
                await asyncio.sleep(0.001)
                assert request_id.get() == value
            finally:
                request_id.reset(token)
        await asyncio.gather(task('first'), task('second'))
    asyncio.run(scenario())
    assert request_id.get() is None


def test_invalid_request_id_is_replaced():
    response = TestClient(app).get('/health', headers={'x-request-id': 'invalid/id'})
    assert response.status_code == 200
    assert response.headers['x-request-id'] != 'invalid/id'
    assert len(response.headers['x-request-id']) == 36
