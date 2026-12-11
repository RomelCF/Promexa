require('ts-node/register/transpile-only');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { SendFriendRequestUseCase } = require('../src/modules/friend-requests/application/send-friend-request.use-case');
const { RespondFriendRequestUseCase } = require('../src/modules/friend-requests/application/respond-friend-request.use-case');
const { FriendRequest, FriendRequestError } = require('../src/modules/friend-requests/domain/friend-request');
const { FriendRequestsFacade } = require('../src/modules/friend-requests/presentation/friend-requests.facade');

// An in-memory port verifies application behavior without Prisma or a database.
function fixture(status = 'PENDING') {
  const row = { id: 'request', requesterId: 'alice', addresseeId: 'bob', status };
  const impression = { id: 'impression', outcome: null };
  const notifications = [], reads = [], writes = [];
  const profiles = { alice: { id: 'alice', profileType: 'personal' }, bob: { id: 'bob', profileType: 'personal' } };
  const repository = {
    transaction: async operation => operation(repository),
    profile: async id => profiles[id] || null,
    find: async id => id === row.id ? { ...row } : null,
    between: async () => ({ ...row }),
    recommendationImpression: async (viewer, candidate, impressionId) => impressionId === impression.id ? impression.id : null,
    save: async (data, id) => { writes.push(data); Object.assign(row, data); return { ...row }; },
    changeStatus: async (id, status) => {
      writes.push(status);
      row.status = status;
      if (row.recommendationImpressionId) impression.outcome = status;
      return { ...row };
    },
    enqueueNotification: async data => { notifications.push(data); },
    markRead: async (...args) => { reads.push(args); },
  };
  const send = new SendFriendRequestUseCase(repository), respond = new RespondFriendRequestUseCase(repository);
  return { row, impression, repository, notifications, reads, writes, profiles, send, respond, facade: new FriendRequestsFacade(send, respond) };
}

test('State preserves the transition behavior for all persisted states', () => {
  for (const status of ['PENDING', 'ACCEPTED', 'REJECTED']) {
    const request = new FriendRequest({ id: 'r', requesterId: 'alice', addresseeId: 'bob', status });
    assert.equal(request.accept(), status !== 'ACCEPTED');
    assert.equal(request.reject(), 'REJECTED');
    assert.equal(request.send('alice'), { PENDING: 'REQUEST_SENT', ACCEPTED: 'FRIENDS', REJECTED: 'SEND' }[status]);
    assert.equal(request.send('bob'), { PENDING: 'REQUEST_RECEIVED', ACCEPTED: 'FRIENDS', REJECTED: 'SEND' }[status]);
  }
});

test('duplicate outgoing and incoming requests do not write or notify', async () => {
  const f = fixture();
  assert.equal((await f.send.execute('alice', 'bob')).status, 'REQUEST_SENT');
  assert.deepEqual(await f.send.execute('bob', 'alice'), {
    message: 'Este usuario ya te envió una solicitud', status: 'REQUEST_RECEIVED', friendshipId: 'request',
  });
  assert.equal(f.writes.length, 0);
  assert.equal(f.notifications.length, 0);
});

test('resending a rejected request reverses its direction and notifies the new addressee', async () => {
  const f = fixture('REJECTED');
  const result = await f.send.execute('bob', 'alice');
  assert.equal(result.status, 'REQUEST_SENT');
  assert.equal(f.row.requesterId, 'bob');
  assert.equal(f.row.status, 'PENDING');
  assert.equal(f.notifications[0].userId, 'alice');
  assert.equal(f.notifications[0].type, 'FRIEND_REQUEST');
});

test('a new request is persisted as pending and produces the original response', async () => {
  const f = fixture();
  f.repository.between = async () => null;
  const result = await f.send.execute('alice', 'bob', 'impression');
  assert.equal(result.message, 'Solicitud de amistad enviada con éxito');
  assert.equal(result.friendship.status, 'PENDING');
  assert.equal(result.friendship.recommendationImpressionId, 'impression');
  assert.equal(f.notifications[0].friendshipId, result.friendship.id);
});

test('accept and reject preserve transitions, notification types and read markers', async () => {
  for (const status of ['PENDING', 'ACCEPTED', 'REJECTED']) {
    for (const action of ['accept', 'reject']) {
      const f = fixture(status);
      const result = await f.respond.execute('request', 'bob', action);
      assert.equal(result.friendship.status, action === 'accept' ? 'ACCEPTED' : 'REJECTED');
      assert.equal(f.impression.outcome, null);
      const noop = status === 'ACCEPTED' && action === 'accept';
      assert.equal(f.notifications.length, noop ? 0 : 1);
      assert.equal(f.reads.length, noop ? 0 : 1);
      if (!noop) {
        assert.deepEqual(f.reads[0], ['bob', 'request']);
        assert.equal(f.notifications[0].userId, 'alice');
        assert.equal(f.notifications[0].type, action === 'accept' ? 'FRIEND_ACCEPTED' : 'FRIEND_REJECTED');
      }
    }
  }
});

test('a recommendation impression receives the accepted or rejected request outcome', async () => {
  for (const action of ['accept', 'reject']) {
    const f = fixture();
    f.repository.between = async () => null;
    const sent = await f.send.execute('alice', 'bob', 'impression');
    await f.respond.execute(sent.friendship.id, 'bob', action);
    assert.equal(f.impression.outcome, action === 'accept' ? 'ACCEPTED' : 'REJECTED');
  }
});

test('only the addressee can respond; missing requests and business acceptance preserve HTTP errors', async () => {
  const f = fixture();
  for (const action of ['accept', 'reject']) {
    await assert.rejects(f.facade[action]('request', 'alice'), error => error.getStatus() === 409);
    await assert.rejects(f.facade[action]('missing', 'bob'), error => error.getStatus() === 404);
  }
  f.profiles.bob.profileType = 'business';
  await assert.rejects(f.facade.accept('request', 'bob'), error => error.getStatus() === 400);
  assert.equal(f.writes.length, 0);
  assert.equal(f.notifications.length, 0);
});

test('send validates self requests and missing users without persistence', async () => {
  const f = fixture();
  await assert.rejects(f.facade.send('alice', 'alice'), error => error.getStatus() === 409);
  await assert.rejects(f.facade.send('alice', 'missing'), error => error.getStatus() === 404);
  assert.equal(f.writes.length, 0);
});

test('HTTP adapter translates domain errors and propagates unexpected failures', async () => {
  const f = fixture();
  await assert.rejects(f.send.execute('alice', 'alice'), FriendRequestError);
  const failure = new Error('database unavailable');
  f.repository.find = async () => { throw failure; };
  await assert.rejects(f.facade.accept('request', 'bob'), error => error === failure);
});

test('Nest module wires use cases, repository and HTTP adapter without a database connection', async () => {
  const { Module, Global } = require('@nestjs/common');
  const { NestFactory } = require('@nestjs/core');
  const { PrismaService } = require('../src/database/postgres/prisma.service');
  const { FriendRequestsModule } = require('../src/modules/friend-requests/friend-requests.module');
  class TestDatabaseModule {}
  Global()(TestDatabaseModule);
  Module({ providers: [{ provide: PrismaService, useValue: {} }], exports: [PrismaService] })(TestDatabaseModule);
  class TestModule {}
  Module({ imports: [TestDatabaseModule, FriendRequestsModule] })(TestModule);
  const app = await NestFactory.createApplicationContext(TestModule, { logger: false, abortOnError: false });
  try {
    const facade = app.get(FriendRequestsFacade);
    await assert.rejects(facade.send('alice', 'alice'), error => error.getStatus() === 409);
    assert.ok(app.get(SendFriendRequestUseCase));
    assert.ok(app.get(RespondFriendRequestUseCase));
  } finally { await app.close(); }
});
