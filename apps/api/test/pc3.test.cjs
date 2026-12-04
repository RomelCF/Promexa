require('ts-node/register/transpile-only');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { ValidationPipe } = require('@nestjs/common');
const { ResilienceService } = require('../src/modules/recommendations/resilience.service');
const { RecommendationClient } = require('../src/modules/recommendations/recommendation.client');
const { UpdateResilienceDto, ResilienceController } = require('../src/modules/recommendations/resilience.controller');
const { friendshipIndex } = require('../src/modules/recommendations/friendship-index');
const { requestContext } = require('../src/observability/request-context');
const { JsonLogger } = require('../src/observability/json.logger');
const { JwtAuthGuard } = require('../src/modules/auth/jwt-auth.guard');
const { AdminGuard } = require('../src/common/guards/admin.guard');

test('circuit opens, short-circuits requests and allows exactly one recovery probe', async () => {
  const service = new ResilienceService();
  service.update({ failureThreshold: 1, resetTimeoutMs: 100 });
  let calls = 0;
  await assert.rejects(service.execute(async () => { calls++; throw new Error('offline'); }));
  await assert.rejects(service.execute(async () => { calls++; }), /ML_CIRCUIT_OPEN/);
  assert.equal(calls, 1);
  await delay(110);
  let release;
  const probe = service.execute(() => new Promise(resolve => { release = resolve; }));
  assert.equal(service.snapshot().state, 'HALF_OPEN');
  await assert.rejects(service.execute(async () => 'unexpected'), /ML_CIRCUIT_OPEN/);
  release('recovered');
  assert.equal(await probe, 'recovered');
  assert.equal(service.snapshot().state, 'CLOSED');
});

test('failed probe reopens; runtime changes reset circuit and apply the new timeout', async () => {
  const service = new ResilienceService();
  service.update({ failureThreshold: 1, resetTimeoutMs: 100 });
  await assert.rejects(service.execute(async () => { throw new Error('offline'); }));
  await delay(110);
  await assert.rejects(service.execute(async () => { throw new Error('still offline'); }));
  assert.equal(service.snapshot().state, 'OPEN');
  service.update({ timeoutMs: 50 });
  assert.equal(service.snapshot().state, 'CLOSED');
  const started = performance.now();
  await assert.rejects(service.execute(signal => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  })), error => error.name === 'TimeoutError');
  assert.ok(performance.now() - started < 1000);
});

test('in-flight results cannot overwrite a newer runtime configuration', async () => {
  const service = new ResilienceService();
  let reject;
  const old = service.execute(() => new Promise((_, fail) => { reject = fail; }));
  service.update({ failureThreshold: 1 });
  reject(new Error('old request'));
  await assert.rejects(old);
  assert.equal(service.snapshot().failures, 0);
  assert.equal(service.snapshot().state, 'CLOSED');
});

test('configuration endpoint requires JWT and admin; DTO rejects invalid fields and nulls', async () => {
  assert.deepEqual(Reflect.getMetadata('__guards__', ResilienceController), [JwtAuthGuard, AdminGuard]);
  const guard = new AdminGuard();
  assert.throws(() => guard.canActivate({ switchToHttp: () => ({ getRequest: () => ({ user: { role: 'USER' } }) }) }));
  assert.equal(guard.canActivate({ switchToHttp: () => ({ getRequest: () => ({ user: { role: 'ADMIN' } }) }) }), true);
  const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
  const validate = body => pipe.transform(body, { type: 'body', metatype: UpdateResilienceDto });
  for (const body of [{ timeoutMs: 0 }, { timeoutMs: null }, { timeoutMs: '50' }, { failureThreshold: 0 },
    { resetTimeoutMs: 99 }, { fallbackEnabled: 'true' }, { fallbackEnabled: null }, { unknown: 1 }]) {
    await assert.rejects(validate(body));
  }
  assert.equal((await validate({ timeoutMs: 200, fallbackEnabled: false })).timeoutMs, 200);
});

test('JSON MDC stays isolated across concurrent asynchronous operations', async () => {
  const lines = [];
  const logger = new JsonLogger(line => lines.push(line));
  await Promise.all(['first', 'second'].map((id, i) => requestContext.run({ requestId: id }, async () => {
    await delay(i === 0 ? 15 : 1);
    logger.log({ event: 'isolation', expected: id });
  })));
  const logs = lines.map(line => JSON.parse(line)).filter(log => log.event === 'isolation');
  assert.equal(logs.length, 2);
  for (const log of logs) assert.equal(log.requestId, log.expected);
  assert.equal(requestContext.getStore(), undefined);
});

test('indexed friendships preserve duplicate, reversed and empty candidate results', () => {
  const edges = [{ requesterId: 'a', addresseeId: 'b' }, { requesterId: 'b', addresseeId: 'a' },
    { requesterId: 'a', addresseeId: 'c' }, { requesterId: 'd', addresseeId: 'b' }];
  const index = friendshipIndex(edges);
  for (const id of ['a', 'b', 'c', 'd', 'missing']) {
    const baseline = new Set(edges.filter(f => f.requesterId === id || f.addresseeId === id)
      .map(f => f.requesterId === id ? f.addresseeId : f.requesterId));
    assert.deepEqual(index.get(id) || new Set(), baseline);
  }
  const selected = friendshipIndex(edges, ['a', 'missing']);
  assert.deepEqual(selected.get('a'), index.get('a'));
  assert.equal(selected.has('b'), false);
  assert.equal(selected.has('missing'), false);
});

test('real HTTP timeout, fallback and dynamic fallback disable work with RecommendationClient', async () => {
  const { createServer } = require('node:http');
  const server = createServer(async (req, res) => {
    await delay(100);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ recommended_users: [] }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const previous = process.env.ML_SERVICE_URL;
  process.env.ML_SERVICE_URL = `http://127.0.0.1:${server.address().port}`;
  try {
    const service = new ResilienceService();
    service.update({ timeoutMs: 50, failureThreshold: 1 });
    const client = new RecommendationClient(service);
    assert.deepEqual(await client.recommend({}), []);
    assert.equal(service.snapshot().state, 'OPEN');
    service.update({ timeoutMs: 50, fallbackEnabled: false });
    await assert.rejects(client.recommend({}), error => error.getStatus() === 503);
    service.update({ timeoutMs: 1000 });
    assert.deepEqual(await client.recommend({}), []);
    assert.equal(service.snapshot().state, 'CLOSED');
  } finally {
    if (previous === undefined) delete process.env.ML_SERVICE_URL; else process.env.ML_SERVICE_URL = previous;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
