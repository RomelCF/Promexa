require('ts-node/register/transpile-only');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { PrismaFriendRequestRepository } = require('../../src/modules/friend-requests/infrastructure/prisma-friend-request.repository');
const { SendFriendRequestUseCase } = require('../../src/modules/friend-requests/application/send-friend-request.use-case');
const { RespondFriendRequestUseCase } = require('../../src/modules/friend-requests/application/respond-friend-request.use-case');
const { OutboxProcessor } = require('../../src/modules/outbox/outbox.processor');
const { requestContext } = require('../../src/observability/request-context');

const url = process.env.OUTBOX_TEST_DATABASE_URL;
test('PostgreSQL transactional outbox', { skip: !url }, async t => {
  // Never silently fall back to the application's database.
  assert.match(new URL(url).pathname, /_outbox_test$/);
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  const ids = [];
  const run = randomUUID();
  const pair = async () => {
    const create = async () => {
      const user = await prisma.user.create({ data: { name: 'Outbox integration', email: `${randomUUID()}@example.invalid`, passwordHash: 'test-only' } });
      ids.push(user.id); return user;
    };
    return [await create(), await create()];
  };
  const repository = new PrismaFriendRequestRepository(prisma);
  const send = new SendFriendRequestUseCase(repository);
  const respond = new RespondFriendRequestUseCase(repository);
  const processor = new OutboxProcessor(prisma);
  const eventFor = actorId => prisma.notificationOutbox.findFirst({ where: { payload: { path: ['actorId'], equals: actorId } }, orderBy: { createdAt: 'desc' } });
  const makeDue = id => prisma.notificationOutbox.update({ where: { id }, data: { availableAt: new Date(0), lockedUntil: null, leaseToken: null } });
  try {
    await t.test('business write rolls back when persisting the event fails', async () => {
      const [alice, bob] = await pair();
      const broken = prisma.$extends({ query: { notificationOutbox: { create: async () => { throw new Error('simulated outbox failure'); } } } });
      const useCase = new SendFriendRequestUseCase(new PrismaFriendRequestRepository(broken));
      await assert.rejects(useCase.execute(alice.id, bob.id), /simulated outbox failure/);
      assert.equal(await prisma.friendship.count({ where: { requesterId: alice.id } }), 0);
      assert.equal(await eventFor(alice.id), null);
    });

    await t.test('pending event survives producer completion and a new processor delivers it', async () => {
      const [alice, bob] = await pair();
      const result = await requestContext.run({ requestId: 'outbox-integration' }, () => send.execute(alice.id, bob.id));
      const event = await eventFor(alice.id);
      assert.equal(event.type, 'friendship.notification.v1');
      assert.equal(event.context.requestId, 'outbox-integration');
      assert.equal(event.payload.friendshipId, result.friendship.id);
      assert.equal(await prisma.notification.count({ where: { friendshipId: result.friendship.id } }), 0);
      await new OutboxProcessor(prisma).processBatch();
      const notification = await prisma.notification.findUnique({ where: { outboxEventId: event.id } });
      assert.equal(notification.type, 'FRIEND_REQUEST');
      assert.equal(notification.read, false);
      assert.equal(notification.createdAt.getTime(), event.createdAt.getTime());
      assert.ok((await prisma.notificationOutbox.findUnique({ where: { id: event.id } })).processedAt);
    });

    await t.test('recommendation impressions are linked and labeled by the eventual request decision', async () => {
      const [alice, bob] = await pair();
      const impression = await prisma.recommendationImpression.create({
        data: {
          viewerId: alice.id, candidateId: bob.id, mutualCount: 2, tagSimilarity: 0.5,
          locationMatch: true, isVerified: true, modelVersion: 'promexa-heuristic-v1', modelMode: 'cold_start',
        },
      });
      const sent = await send.execute(alice.id, bob.id, impression.id);
      assert.equal(sent.friendship.recommendationImpressionId, impression.id);
      await respond.execute(sent.friendship.id, bob.id, 'accept');
      const labeled = await prisma.recommendationImpression.findUnique({ where: { id: impression.id } });
      assert.equal(labeled.outcome, 'ACCEPTED');
      assert.ok(labeled.labeledAt);
    });

    await t.test('replaying a delivered event cannot duplicate or unread a dismissed notification', async () => {
      const [alice, bob] = await pair();
      await send.execute(alice.id, bob.id);
      const event = await eventFor(alice.id);
      await processor.processBatch();
      await prisma.notification.update({ where: { outboxEventId: event.id }, data: { read: true } });
      await prisma.notificationOutbox.update({ where: { id: event.id }, data: { processedAt: null, availableAt: new Date(0) } });
      await processor.processBatch();
      assert.equal(await prisma.notification.count({ where: { outboxEventId: event.id } }), 1);
      assert.equal((await prisma.notification.findUnique({ where: { outboxEventId: event.id } })).read, true);
    });

    await t.test('notification and acknowledgement roll back together; retry completes after recovery', async () => {
      const [alice, bob] = await pair();
      await send.execute(alice.id, bob.id);
      const event = await eventFor(alice.id);
      const broken = prisma.$extends({ query: { notificationOutbox: { update: async () => { throw new Error('simulated acknowledgement failure'); } } } });
      await new OutboxProcessor(broken).processBatch(1);
      assert.equal(await prisma.notification.count({ where: { outboxEventId: event.id } }), 0);
      const pending = await prisma.notificationOutbox.findUnique({ where: { id: event.id } });
      assert.equal(pending.processedAt, null);
      assert.equal(pending.lastError, 'DELIVERY_FAILED');
      assert.equal(pending.attempts, 1);
      assert.ok(pending.availableAt > new Date());
      await makeDue(event.id);
      await new OutboxProcessor(prisma).processBatch();
      assert.equal(await prisma.notification.count({ where: { outboxEventId: event.id } }), 1);
      assert.equal((await prisma.notificationOutbox.findUnique({ where: { id: event.id } })).attempts, 2);
    });

    await t.test('competing workers claim each event once', async () => {
      const [alice, bob] = await pair();
      await send.execute(alice.id, bob.id);
      const event = await eventFor(alice.id);
      await Promise.all([new OutboxProcessor(prisma).processBatch(), new OutboxProcessor(prisma).processBatch()]);
      const delivered = await prisma.notificationOutbox.findUnique({ where: { id: event.id } });
      assert.equal(delivered.attempts, 1);
      assert.ok(delivered.processedAt);
      assert.equal(await prisma.notification.count({ where: { outboxEventId: event.id } }), 1);
    });

    await t.test('expired claim is recovered and stale worker cannot acknowledge a newer lease', async () => {
      const [alice, bob] = await pair();
      await send.execute(alice.id, bob.id);
      const event = await eventFor(alice.id);
      const stale = await prisma.notificationOutbox.update({ where: { id: event.id }, data: {
        leaseToken: 'dead-worker', lockedUntil: new Date(0), attempts: 1,
      } });
      await processor.processBatch();
      await processor.deliver(stale);
      const delivered = await prisma.notificationOutbox.findUnique({ where: { id: event.id } });
      assert.equal(delivered.attempts, 2);
      assert.ok(delivered.processedAt);
      assert.equal(await prisma.notification.count({ where: { outboxEventId: event.id } }), 1);
    });

    await t.test('concurrent duplicate sends and accepts enqueue a single event per effective transition', async () => {
      const [alice, bob] = await pair();
      await Promise.all([send.execute(alice.id, bob.id), send.execute(alice.id, bob.id)]);
      const friendship = await prisma.friendship.findFirst({ where: { requesterId: alice.id } });
      assert.equal(await prisma.friendship.count({ where: { requesterId: alice.id } }), 1);
      await Promise.all([respond.execute(friendship.id, bob.id, 'accept'), respond.execute(friendship.id, bob.id, 'accept')]);
      assert.equal(await prisma.notificationOutbox.count({ where: { payload: { path: ['friendshipId'], equals: friendship.id } } }), 2);
      await processor.processBatch();
      const notifications = await prisma.notification.findMany({ where: { friendshipId: friendship.id } });
      assert.equal(notifications.length, 2);
      assert.equal(notifications.find(n => n.type === 'FRIEND_REQUEST').read, true);
      assert.equal(notifications.find(n => n.type === 'FRIEND_ACCEPTED').read, false);
    });

    await t.test('failed response transaction also rolls back existing notification read markers', async () => {
      const [alice, bob] = await pair();
      const sent = await send.execute(alice.id, bob.id);
      await processor.processBatch();
      const broken = prisma.$extends({ query: { notificationOutbox: { create: async () => { throw new Error('queue unavailable'); } } } });
      const useCase = new RespondFriendRequestUseCase(new PrismaFriendRequestRepository(broken));
      await assert.rejects(useCase.execute(sent.friendship.id, bob.id, 'accept'), /queue unavailable/);
      assert.equal((await prisma.friendship.findUnique({ where: { id: sent.friendship.id } })).status, 'PENDING');
      assert.equal((await prisma.notification.findFirst({ where: { friendshipId: sent.friendship.id } })).read, false);
    });

    await t.test('delivery racing with acceptance cannot leave an obsolete request unread', async () => {
      for (let i = 0; i < 5; i++) {
        const [alice, bob] = await pair();
        const sent = await send.execute(alice.id, bob.id);
        await Promise.all([processor.processBatch(), respond.execute(sent.friendship.id, bob.id, 'accept')]);
        // Complete any delivery retried due to serializable transaction contention.
        await prisma.notificationOutbox.updateMany({ where: {
          processedAt: null, payload: { path: ['friendshipId'], equals: sent.friendship.id },
        }, data: { availableAt: new Date(0), lockedUntil: null, leaseToken: null } });
        await processor.processBatch();
        const notification = await prisma.notification.findFirst({ where: { friendshipId: sent.friendship.id, type: 'FRIEND_REQUEST' } });
        assert.equal(notification.read, true);
      }
    });

    await t.test('a deleted recipient leaves a durable retry instead of losing the event', async () => {
      const [alice, bob] = await pair();
      await send.execute(alice.id, bob.id);
      const event = await eventFor(alice.id);
      await prisma.user.delete({ where: { id: bob.id } });
      await processor.processBatch(1);
      const pending = await prisma.notificationOutbox.findUnique({ where: { id: event.id } });
      assert.equal(pending.processedAt, null);
      assert.equal(pending.lastError, 'P2003');
      assert.equal(pending.leaseToken, null);
    });

    await t.test('background delivery restores the originating trace and request ID', async () => {
      const { NodeSDK } = require('@opentelemetry/sdk-node');
      const { InMemorySpanExporter, SimpleSpanProcessor } = require('@opentelemetry/sdk-trace-base');
      const { trace } = require('@opentelemetry/api');
      const exporter = new InMemorySpanExporter();
      const spans = new SimpleSpanProcessor(exporter);
      const sdk = new NodeSDK({ serviceName: 'outbox-test', spanProcessors: [spans],
        metricReaders: [], logRecordProcessors: [] });
      sdk.start();
      try {
        const [alice, bob] = await pair();
        let parent;
        await requestContext.run({ requestId: 'outbox-trace-test' }, () => trace.getTracer('test').startActiveSpan('friendship.send', async span => {
          parent = span.spanContext();
          try { await send.execute(alice.id, bob.id); } finally { span.end(); }
        }));
        const event = await eventFor(alice.id);
        assert.ok(event.context.traceparent.includes(parent.traceId));
        assert.equal(event.context.requestId, 'outbox-trace-test');
        await processor.processBatch();
        await spans.forceFlush();
        const delivery = exporter.getFinishedSpans().find(span => span.name === 'outbox.deliver' && span.spanContext().traceId === parent.traceId);
        assert.ok(delivery);
        assert.equal(delivery.parentSpanContext.spanId, parent.spanId);
      } finally { await sdk.shutdown(); }
    });
  } finally {
    await prisma.notificationOutbox.deleteMany({ where: { OR: [
      ...ids.map(id => ({ payload: { path: ['actorId'], equals: id } })),
      { payload: { path: ['testRun'], equals: run } },
    ] } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  }
});
