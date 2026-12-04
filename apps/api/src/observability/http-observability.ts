import { randomUUID } from 'node:crypto';
import { context, metrics, propagation, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { Request, Response, NextFunction } from 'express';
import { JsonLogger } from './json.logger';
import { requestContext } from './request-context';

export function httpObservability(req: Request, res: Response, next: NextFunction) {
  const incoming = req.headers['x-request-id'];
  const requestId = typeof incoming === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(incoming) ? incoming : randomUUID();
  const parent = propagation.extract(context.active(), req.headers);
  const span = trace.getTracer('promexa-http').startSpan('HTTP request', {
    kind: SpanKind.SERVER, attributes: { 'http.request.method': req.method },
  }, parent);
  const active = trace.setSpan(parent, span);
  res.setHeader('x-request-id', requestId);
  const started = performance.now();
  let finished = false;
  const complete = () => context.with(active, () => requestContext.run({ requestId }, () => {
    if (finished) return;
    finished = true;
    // Route templates prevent user IDs and arbitrary URLs from becoming metric labels.
    const route = req.route?.path ? `${req.baseUrl || ''}${req.route.path}` : 'unmatched';
    const status = res.writableFinished ? res.statusCode : 499;
    const attributes = { 'http.route': route, 'http.request.method': req.method, 'http.response.status_code': status };
    span.updateName(`${req.method} ${route}`);
    span.setAttributes(attributes);
    if (status >= 500 || status === 499) span.setStatus({ code: SpanStatusCode.ERROR });
    const duration = (performance.now() - started) / 1000;
    const meter = metrics.getMeter('promexa-http');
    meter.createCounter('http.server.requests').add(1, attributes);
    meter.createHistogram('http.server.request.duration', { unit: 's' }).record(duration, attributes);
    new JsonLogger().log({ event: 'http_request', method: req.method, route, status, durationMs: Math.round(duration * 1000) });
    span.end();
  }));
  res.once('finish', complete);
  res.once('close', complete);
  context.with(active, () => requestContext.run({ requestId }, next));
}
