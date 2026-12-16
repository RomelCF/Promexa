// Run from apps/api: node scripts/pc3-benchmark.cjs
// PC3_PYTHON may point to a Python with the ML service dependencies installed.
require('ts-node/register/transpile-only');
require('reflect-metadata');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { writeFileSync, mkdirSync, existsSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { friendshipIndex } = require('../src/modules/recommendations/friendship-index');

const root = path.resolve(__dirname, '../../..');
const out = path.join(root, 'docs/performance');
const portablePython = path.join(root, '.tools/pc3-python/python.exe');
const python = process.env.PC3_PYTHON || (existsSync(portablePython) ? portablePython : 'python');
const children = [];
const logs = [];
const diagnostics = [];

function child(args, env = {}) {
  const process = spawn(python, args, { cwd: root, windowsHide: true, env: { ...global.process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(process);
  for (const stream of [process.stdout, process.stderr]) {
    let buffer = '';
    stream.on('data', chunk => {
      buffer += chunk.toString();
      const lines = buffer.split(/\r?\n/); buffer = lines.pop();
      for (const line of lines) { try { logs.push(JSON.parse(line)); } catch { diagnostics.push(line); } }
    });
  }
  process.on('error', error => console.error(error.message));
  return process;
}

async function freePort() {
  const server = require('node:net').createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
async function ready(url, process) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (process.exitCode !== null) throw new Error(`Child exited (${process.exitCode}): ${JSON.stringify(logs.slice(-3))}`);
    try { if ((await fetch(url, { signal: AbortSignal.timeout(500) })).ok) return; } catch {}
    await delay(100);
  }
  throw new Error(`Server did not start: ${url}`);
}
function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const percentile = p => +sorted[Math.ceil(sorted.length * p) - 1].toFixed(3);
  return { samples: sorted.length, p50Ms: percentile(0.5), p95Ms: percentile(0.95), maxMs: sorted.at(-1) };
}
function microbenchmark() {
  const candidates = Array.from({ length: 30 }, (_, i) => `candidate-${i}`);
  const edges = Array.from({ length: 30000 }, (_, i) => ({ requesterId: candidates[i % 30], addresseeId: `neighbor-${i % 10000}` }));
  const baseline = () => candidates.map(id => new Set(edges.filter(f => f.requesterId === id || f.addresseeId === id).map(f => f.requesterId === id ? f.addresseeId : f.requesterId)));
  const optimized = () => { const index = friendshipIndex(edges, candidates); return candidates.map(id => index.get(id)); };
  assert.deepEqual(optimized(), baseline());
  for (let i = 0; i < 15; i++) { baseline(); optimized(); }
  const before = [], after = [];
  for (let i = 0; i < 100; i++) {
    // Alternate order to reduce warmup/order bias; include index construction cost.
    for (const [fn, values] of i % 2 ? [[optimized, after], [baseline, before]] : [[baseline, before], [optimized, after]]) {
      const start = performance.now(); fn(); values.push(performance.now() - start);
    }
  }
  return { dataset: { candidates: 30, edges: edges.length }, before: stats(before), after: stats(after), identicalResults: true };
}

async function main() {
  const algorithm = microbenchmark();
  const [collectorPort, mlPort] = await Promise.all([freePort(), freePort()]);
  const collectorUrl = `http://127.0.0.1:${collectorPort}`;
  const collector = child([path.join(__dirname, 'pc3-collector.py'), String(collectorPort)]);
  await ready(collectorUrl, collector);
  const otelEnv = { OTEL_ENABLED: 'true', OTEL_EXPORTER_OTLP_ENDPOINT: collectorUrl,
    OTEL_BSP_SCHEDULE_DELAY: '500', OTEL_METRIC_EXPORT_INTERVAL: '500' };
  const ml = child(['-m', 'uvicorn', 'app.main:app', '--app-dir', path.join(root, 'apps/ml-service'), '--host', '127.0.0.1', '--port', String(mlPort), '--no-access-log'],
    { ...otelEnv, OTEL_SERVICE_NAME: 'promexa-ml', ML_INTERNAL_API_KEY: 'pc3-local-token' });
  await ready(`http://127.0.0.1:${mlPort}/health`, ml);
  Object.assign(process.env, otelEnv, { OTEL_SERVICE_NAME: 'promexa-api', ML_SERVICE_URL: `http://127.0.0.1:${mlPort}`, ML_INTERNAL_API_KEY: 'pc3-local-token' });
  const { startTelemetry } = require('../src/observability/telemetry');
  const sdk = startTelemetry();
  const { NestFactory } = require('@nestjs/core');
  const { Controller, Get, Module } = require('@nestjs/common');
  const { RecommendationClient } = require('../src/modules/recommendations/recommendation.client');
  const { ResilienceService } = require('../src/modules/recommendations/resilience.service');
  const { httpObservability } = require('../src/observability/http-observability');
  const { UsersService } = require('../src/modules/users/users.service');
  const candidates = Array.from({ length: 30 }, (_, i) => ({ id: `candidate-${i}`, name: `Candidate ${i}`, profileType: 'personal', posts: [{ tags: ['comunidad'] }] }));
  const edges = Array.from({ length: 30000 }, (_, i) => ({ requesterId: candidates[i % 30].id, addresseeId: `neighbor-${i % 10000}` }));
  let queries = 0;
  // The viewer is friends with every neighbor, so the friends-of-friends query loads all 30000 edges
  // and the 30 candidates come out as second-degree contacts with mutual-friend counts.
  const viewerEdges = Array.from({ length: 10000 }, (_, i) => ({ requesterId: 'viewer', addresseeId: `neighbor-${i}`, status: 'ACCEPTED' }));
  const prisma = { user: { findUnique: async () => ({ id: 'viewer', profileType: 'personal' }),
      findMany: async ({ where }) => (where.id.in ? candidates.filter(c => where.id.in.includes(c.id)) : []) },
    post: { findMany: async () => [] },
    recommendationImpression: { createManyAndReturn: async ({ data }) => data.map((d, i) => ({ id: `impression-${i}`, candidateId: d.candidateId })) },
    friendship: { findMany: async ({ where }) => {
      if (where.OR[0].requesterId === 'viewer') return viewerEdges;
      queries++; return where.OR[0].requesterId?.in ? edges : [];
    } } };
  const resilience = new ResilienceService();
  const client = new RecommendationClient(resilience);
  const users = new UsersService(prisma, undefined, client);
  class FixtureController { recommended() { return users.getRecommendedFriends('viewer'); } }
  Controller('recommendations')(FixtureController);
  Get()(FixtureController.prototype, 'recommended', Object.getOwnPropertyDescriptor(FixtureController.prototype, 'recommended'));
  class FixtureModule {}
  Module({ controllers: [FixtureController] })(FixtureModule);
  const app = await NestFactory.create(FixtureModule, { logger: false });
  app.use(httpObservability);
  await app.listen(0, '127.0.0.1');
  const url = `${await app.getUrl()}/recommendations`;
  const requestId = 'pc3-cross-service';
  let sdkStopped = false;
  try {
    const smoke = await fetch(url, { headers: { 'x-request-id': requestId } });
    assert.equal(smoke.status, 200);
    assert.equal((await smoke.json()).length, 30);
    const request = async () => { const response = await fetch(url); assert.equal(response.status, 200); const body = await response.json(); assert.equal(body.length, 30); };
    for (let i = 0; i < 20; i++) await request();
    const durations = [];
    let errors = 0;
    const start = performance.now();
    await Promise.all(Array.from({ length: 8 }, async () => {
      for (let i = 0; i < 25; i++) {
        const before = performance.now();
        try { await request(); } catch { errors++; }
        durations.push(performance.now() - before);
      }
    }));
    const elapsed = (performance.now() - start) / 1000;
    // Exercise actual HTTP failure then verify the circuit avoids the next call.
    const healthyUrl = process.env.ML_SERVICE_URL;
    process.env.ML_SERVICE_URL = `http://127.0.0.1:${await freePort()}`;
    resilience.update({ failureThreshold: 1 });
    const failureStart = performance.now();
    assert.equal((await (await fetch(url)).json()).length, 30);
    const failureMs = performance.now() - failureStart;
    assert.equal(resilience.snapshot().state, 'OPEN');
    const shortStart = performance.now();
    assert.equal((await (await fetch(url)).json()).length, 30);
    const shortCircuitMs = performance.now() - shortStart;
    process.env.ML_SERVICE_URL = healthyUrl;
    resilience.update({});
    await sdk.shutdown();
    sdkStopped = true;
    // Python's periodic metric reader exports every five seconds.
    await delay(5500);
    const exported = await (await fetch(collectorUrl)).json();
    const mlLog = logs.find(log => log.event === 'http_request' && log.requestId === requestId);
    assert.ok(mlLog?.traceId, 'ML log must contain a propagated trace');
    // OTLP protobuf JSON conversion represents byte IDs in base64; JS sends hex.
    const hex = id => /^[0-9a-f]{16,32}$/.test(id || '') ? id : Buffer.from(id || '', 'base64').toString('hex');
    const chain = exported.spans.filter(s => hex(s.traceId) === mlLog.traceId).map(s => ({ ...s, traceId: hex(s.traceId), spanId: hex(s.spanId), parentSpanId: hex(s.parentSpanId) }));
    const apiServer = chain.find(s => s.service === 'promexa-api' && s.name === 'GET /recommendations');
    const apiClient = chain.find(s => s.service === 'promexa-api' && s.name === 'POST /recommendations/users');
    const mlServer = chain.find(s => s.service === 'promexa-ml' && s.name === 'POST /recommendations/users');
    assert.ok(apiServer && apiClient && mlServer, 'Collector must receive all three spans');
    assert.equal(apiClient.parentSpanId, apiServer.spanId);
    assert.equal(mlServer.parentSpanId, apiClient.spanId);
    assert.ok(exported.metricNames.includes('http.server.request.duration'));
    assert.ok(exported.metricNames.includes('ml.client.requests'));
    assert.ok(exported.metricsByService['promexa-api'].includes('ml.client.requests'));
    assert.ok(exported.metricsByService['promexa-ml'].includes('http.server.requests'));
    const result = { generatedAt: new Date().toISOString(), environment: { node: process.version, platform: process.platform,
      cpu: os.cpus()[0].model, logicalCpus: os.cpus().length }, algorithm,
      http: { ...stats(durations), concurrency: 8, errors, requestsPerSecond: +(durations.length / elapsed).toFixed(2),
        fixture: 'Real NestJS UsersService and FastAPI over loopback HTTP; synthetic repository, no PostgreSQL', edgeCount: edges.length, queries },
      resilience: { failureMs: +failureMs.toFixed(3), shortCircuitMs: +shortCircuitMs.toFixed(3), fallbackVerified: true },
      telemetry: { verifiedParentChain: chain, metricNames: exported.metricNames,
        metricsByService: exported.metricsByService, services: exported.services, mlLog } };
    mkdirSync(out, { recursive: true });
    writeFileSync(path.join(out, 'pc3-results.json'), JSON.stringify(result, null, 2) + '\n');
    writeFileSync(path.join(out, 'PC3.md'), require('./pc3-report.cjs')(result));
    console.log(JSON.stringify({ event: 'pc3_benchmark_complete', algorithm, http: result.http }));
  } finally { await app.close(); if (!sdkStopped) await sdk.shutdown(); }
}

main().catch(error => { console.error(error, diagnostics.slice(-25)); process.exitCode = 1; }).finally(async () => {
  await Promise.all(children.filter(child => child.exitCode === null).map(async child => {
    const closed = once(child, 'exit'); child.kill(); await closed;
  }));
});
