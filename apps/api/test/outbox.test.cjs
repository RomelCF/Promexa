require('ts-node/register/transpile-only');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { retryDelay, outboxSetting } = require('../src/modules/outbox/outbox.processor');
const { OutboxWorker } = require('../src/modules/outbox/outbox.worker');
const { setTimeout: delay } = require('node:timers/promises');

test('retry backoff grows exponentially, includes jitter and remains bounded', () => {
  assert.equal(retryDelay(1, 0), 1000);
  assert.equal(retryDelay(2, 0), 2000);
  assert.equal(retryDelay(1, 1), 1200);
  assert.equal(retryDelay(10000, 1), 300000);
  assert.equal(outboxSetting('OUTBOX_TEST_SETTING', 20, 1, 100), 20);
  process.env.OUTBOX_TEST_SETTING = '-1';
  try { assert.throws(() => outboxSetting('OUTBOX_TEST_SETTING', 20, 1, 100)); }
  finally { delete process.env.OUTBOX_TEST_SETTING; }
});

test('worker does not overlap batches, survives failures and waits for shutdown', { timeout: 5000 }, async () => {
  const previous = process.env.OUTBOX_POLL_INTERVAL_MS;
  process.env.OUTBOX_POLL_INTERVAL_MS = '50';
  let calls = 0, active = 0, peak = 0;
  let secondStarted;
  const recovered = new Promise(resolve => { secondStarted = resolve; });
  const worker = new OutboxWorker({ processBatch: async () => {
    calls++; active++; peak = Math.max(peak, active);
    if (calls === 2) secondStarted();
    try { await delay(70); if (calls === 1) throw new Error('temporary failure'); }
    finally { active--; }
  } });
  try {
    worker.onApplicationBootstrap();
    await recovered;
    await worker.onApplicationShutdown();
    const stoppedAt = calls;
    await delay(70);
    assert.ok(calls >= 2);
    assert.equal(calls, stoppedAt);
    assert.equal(active, 0);
    assert.equal(peak, 1);
  } finally {
    await worker.onApplicationShutdown();
    if (previous === undefined) delete process.env.OUTBOX_POLL_INTERVAL_MS; else process.env.OUTBOX_POLL_INTERVAL_MS = previous;
  }
});

test('disabled worker leaves events for another process or later recovery', async () => {
  const previous = process.env.OUTBOX_ENABLED;
  process.env.OUTBOX_ENABLED = 'false';
  let calls = 0;
  const worker = new OutboxWorker({ processBatch: async () => { calls++; } });
  try {
    worker.onApplicationBootstrap();
    await delay(60);
    assert.equal(calls, 0);
  } finally {
    await worker.onApplicationShutdown();
    if (previous === undefined) delete process.env.OUTBOX_ENABLED; else process.env.OUTBOX_ENABLED = previous;
  }
});
