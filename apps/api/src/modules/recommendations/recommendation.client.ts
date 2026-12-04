import { Injectable } from '@nestjs/common';
import { context, metrics, propagation, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { ResilienceService } from './resilience.service';
import { requestContext } from '../../observability/request-context';
import { JsonLogger } from '../../observability/json.logger';

@Injectable()
export class RecommendationClient {
  constructor(private readonly resilience: ResilienceService) {}
  async recommend(payload: unknown): Promise<any[]> {
    return trace.getTracer('promexa-recommendations').startActiveSpan('POST /recommendations/users', { kind: SpanKind.CLIENT }, async span => {
      const started = performance.now();
      let outcome = 'success';
      try {
        return await this.resilience.execute(async signal => {
          const headers: Record<string, string> = { 'Content-Type': 'application/json',
            'x-internal-token': process.env.ML_INTERNAL_API_KEY || 'internal_ml_service_token' };
          propagation.inject(context.active(), headers);
          const requestId = requestContext.getStore()?.requestId;
          if (requestId) headers['x-request-id'] = requestId;
          const response = await fetch(`${process.env.ML_SERVICE_URL || 'http://localhost:8000'}/recommendations/users`, {
            method: 'POST', headers, body: JSON.stringify(payload), signal,
          });
          span.setAttribute('http.response.status_code', response.status);
          if (!response.ok) throw new Error('ML_HTTP_ERROR');
          const data = await response.json();
          if (!Array.isArray(data.recommended_users)) throw new Error('ML_INVALID_RESPONSE');
          return data.recommended_users;
        });
      } catch (error) {
        outcome = 'fallback';
        span.setStatus({ code: SpanStatusCode.ERROR });
        span.addEvent('ml_unavailable');
        new JsonLogger().warn({ event: 'ml_fallback', circuit: this.resilience.snapshot().state });
        try { this.resilience.assertFallbackAllowed(); }
        catch (failure) { outcome = 'unavailable'; throw failure; }
        return [];
      } finally {
        const meter = metrics.getMeter('promexa-recommendations');
        meter.createCounter('ml.client.requests').add(1, { outcome });
        meter.createHistogram('ml.client.duration', { unit: 's' }).record((performance.now() - started) / 1000, { outcome });
        span.end();
      }
    });
  }
}
