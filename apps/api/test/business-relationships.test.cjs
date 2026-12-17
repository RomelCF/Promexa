require('ts-node/register/transpile-only');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { UsersService } = require('../src/modules/users/users.service');
const { ChatService } = require('../src/modules/chat/chat.service');
const { ChatGateway } = require('../src/modules/chat/chat.gateway');
const { PrismaFriendRequestRepository } = require('../src/modules/friend-requests/infrastructure/prisma-friend-request.repository');
const { SendFriendRequestUseCase } = require('../src/modules/friend-requests/application/send-friend-request.use-case');
const { RespondFriendRequestUseCase } = require('../src/modules/friend-requests/application/respond-friend-request.use-case');
const { FriendRequestsFacade } = require('../src/modules/friend-requests/presentation/friend-requests.facade');

function fixture() {
  const users = {
    alice: { id: 'alice', name: 'Alice', profileType: 'personal' },
    bob: { id: 'bob', name: 'Bob', profileType: 'personal' },
    store: { id: 'store', name: 'Store', profileType: 'business' },
    shop: { id: 'shop', name: 'Shop', profileType: 'business' },
  };
  const relations = [], messages = [], notifications = [], follows = [];
  const queued = [];
  const matches = (row, where) => Object.entries(where).every(([key, value]) =>
    key === 'OR' ? value.some(part => matches(row, part))
      : key === 'requester' ? users[row.requesterId].profileType === value.profileType
      : key === 'addressee' ? users[row.addresseeId].profileType === value.profileType
      : row[key] === value);
  const prisma = {
    $transaction: async operation => operation(prisma),
    notificationOutbox: { create: async ({ data }) => { queued.push(data); return data; } },
    user: {
      findUnique: async ({ where }) => users[where.id] || null,
      findMany: async ({ where }) => Object.values(users).filter(user => user.id !== where.id.not && where.OR.some(condition => {
        if (condition.profileType && user.profileType !== condition.profileType) return false;
        if (condition.sentFriendRequests) return relations.some(row => row.requesterId === user.id && matches(row, condition.sentFriendRequests.some));
        if (condition.receivedFriendRequests) return relations.some(row => row.addresseeId === user.id && matches(row, condition.receivedFriendRequests.some));
        if (condition.sentMessages) return messages.some(row => row.senderId === user.id && matches(row, condition.sentMessages.some));
        if (condition.receivedMessages) return messages.some(row => row.recipientId === user.id && matches(row, condition.receivedMessages.some));
        return false;
      })),
    },
    friendship: {
      findFirst: async ({ where }) => relations.find(row => matches(row, where)) || null,
      findUnique: async ({ where }) => relations.find(row => row.id === where.id),
      findMany: async ({ where }) => relations.filter(row => matches(row, where)).map(row => ({ ...row, requester: users[row.requesterId], addressee: users[row.addresseeId] })),
      create: async ({ data }) => { const row = { id: `r${relations.length}`, ...data }; relations.push(row); return row; },
      update: async ({ where, data }) => Object.assign(relations.find(row => row.id === where.id), data),
      deleteMany: async ({ where }) => { for (let i = relations.length - 1; i >= 0; i--) if (matches(relations[i], where)) relations.splice(i, 1); },
    },
    follow: {
      create: async ({ data }) => {
        if (follows.some(row => row.followerId === data.followerId && row.followingId === data.followingId)) throw Object.assign(new Error('unique'), { code: 'P2002' });
        const row = { id: `f${follows.length}`, ...data }; follows.push(row); return row;
      },
      findUnique: async ({ where: { followerId_followingId: key } }) => follows.find(row => row.followerId === key.followerId && row.followingId === key.followingId) || null,
      findMany: async ({ where }) => follows.filter(row => Object.entries(where).every(([key, value]) => row[key] === value))
        .map(row => ({ ...row, follower: users[row.followerId], following: users[row.followingId] })),
      deleteMany: async ({ where }) => { for (let i = follows.length - 1; i >= 0; i--) if (follows[i].followerId === where.followerId && follows[i].followingId === where.followingId) follows.splice(i, 1); },
    },
    recommendationImpression: {
      findFirst: async () => null,
      update: async () => null,
      createManyAndReturn: async () => [],
    },
    message: { findFirst: async ({ where }) => messages.find(row => matches(row, where)) || null },
    product: { findFirst: async () => ({ id: 'p', sellerId: 'bob' }) },
    notification: { create: async ({ data }) => { notifications.push(data); return data; }, updateMany: async () => ({ count: 0 }) },
  };
  const repository = new PrismaFriendRequestRepository(prisma);
  const requests = new FriendRequestsFacade(new SendFriendRequestUseCase(repository), new RespondFriendRequestUseCase(repository));
  return { users: new UsersService(prisma, requests), chat: new ChatService(prisma), relations, follows, messages, notifications, queued, prisma };
}

test('personal accounts use pending requests and mutual acceptance', async () => {
  const f = fixture();
  assert.equal((await f.users.sendFriendRequest('alice', 'bob')).status, 'REQUEST_SENT');
  assert.equal(await f.chat.canContact('alice', 'bob'), false);
  await f.users.acceptFriendRequest(f.relations[0].id, 'bob');
  assert.equal((await f.users.getRelationshipStatus('alice', 'bob')).status, 'FRIENDS');
  assert.equal(await f.chat.canContact('alice', 'bob'), true);
  assert.equal((await f.users.getFriends('alice'))[0].id, 'bob');
});

test('following a business is directed, immediate, idempotent and separate from friends', async () => {
  const f = fixture();
  assert.equal((await f.users.follow('alice', 'store')).status, 'FOLLOWING');
  assert.equal((await f.users.follow('alice', 'store')).status, 'FOLLOWING');
  assert.equal(f.follows.length, 1);
  assert.equal(f.relations.length, 0);
  assert.equal(f.queued.length, 1, 'seguir dos veces no notifica dos veces');
  assert.equal(f.queued[0].payload.type, 'NEW_FOLLOWER');
  assert.equal(f.queued[0].payload.friendshipId, f.follows[0].id);
  assert.equal(f.notifications.length, 0);
  assert.deepEqual(await f.users.getFriends('alice'), []);
  assert.deepEqual(await f.users.getFriends('store'), []);
  assert.equal((await f.users.getFollowers('store'))[0].id, 'alice');
  assert.equal((await f.users.getFollowing('alice'))[0].id, 'store');
  const fromStore = await f.users.getRelationshipStatus('store', 'alice');
  assert.equal(fromStore.status, 'FOLLOWER');
  assert.equal(fromStore.followsYou, true);
  assert.equal(fromStore.isFollowing, false);
  await f.users.unfollow('alice', 'store');
  assert.equal((await f.users.getRelationshipStatus('alice', 'store')).status, 'NONE');
});

test('a business profile offers only Seguir; nobody adds a business as a friend', async () => {
  const f = fixture();
  const alice = await f.users.getRelationshipStatus('alice', 'store');
  assert.equal(alice.canFollow, true);
  assert.equal(alice.canRequestFriendship, false);
  await assert.rejects(f.users.sendFriendRequest('alice', 'store'), error => error.status === 400);
  assert.equal(f.relations.length, 0);
});

test('businesses follow businesses and people, but cannot send or accept friend requests', async () => {
  const f = fixture();
  await assert.rejects(f.users.sendFriendRequest('store', 'alice'), error => error.status === 400);
  const toShop = await f.users.getRelationshipStatus('store', 'shop');
  assert.equal(toShop.canFollow, true);
  assert.equal(toShop.canRequestFriendship, false);
  assert.equal((await f.users.follow('store', 'shop')).status, 'FOLLOWING');
  assert.equal((await f.users.follow('store', 'alice')).status, 'FOLLOWING');
  assert.equal((await f.users.follow('shop', 'store')).status, 'FOLLOWING');
  assert.equal((await f.users.getRelationshipStatus('store', 'shop')).status, 'FOLLOWING');
  assert.deepEqual((await f.users.getFollowing('store')).map(u => u.id).sort(), ['alice', 'shop']);
  assert.deepEqual((await f.users.getFollowers('store')).map(u => u.id), ['shop']);
  assert.equal(f.queued.find(e => e.payload.userId === 'alice').payload.message, 'ha comenzado a seguirte');
  assert.equal(f.queued.find(e => e.payload.userId === 'shop').payload.message, 'ha comenzado a seguir tu empresa');
  await assert.rejects(f.users.follow('store', 'store'), error => error.status === 400);
  await assert.rejects(f.users.follow('store', 'missing'), error => error.status === 404);
  f.relations.push({ id: 'old', requesterId: 'alice', addresseeId: 'store', status: 'PENDING' });
  await assert.rejects(f.users.acceptFriendRequest('old', 'store'), error => error.status === 400);
  assert.deepEqual(await f.users.getRecommendedFriends('store'), []);
});

test('people can both befriend and follow each other, independently', async () => {
  const f = fixture();
  const toBob = await f.users.getRelationshipStatus('alice', 'bob');
  assert.equal(toBob.canFollow, true);
  assert.equal(toBob.canRequestFriendship, true);
  await f.users.follow('alice', 'bob');
  let relation = await f.users.getRelationshipStatus('alice', 'bob');
  assert.equal(relation.status, 'NONE', 'seguir no es una solicitud de amistad');
  assert.equal(relation.isFollowing, true);
  assert.equal((await f.users.sendFriendRequest('alice', 'bob')).status, 'REQUEST_SENT');
  relation = await f.users.getRelationshipStatus('alice', 'bob');
  assert.equal(relation.status, 'SENT');
  assert.equal(relation.isFollowing, true);
  await f.users.unfollow('alice', 'bob');
  assert.equal((await f.users.getRelationshipStatus('alice', 'bob')).status, 'SENT', 'dejar de seguir no toca la solicitud');
  assert.deepEqual(await f.users.getFriends('alice'), []);
});

test('person may initiate contact without following; business may reply only after receiving a message', async () => {
  const f = fixture();
  assert.equal(await f.chat.canContact('alice', 'store'), true);
  assert.equal(await f.chat.canContact('store', 'alice'), false);
  await f.users.follow('alice', 'store');
  await f.users.follow('store', 'alice');
  assert.equal(await f.chat.canContact('store', 'alice'), false);
  // Old outbound history and product context must not bypass the rule.
  f.messages.push({ senderId: 'store', recipientId: 'alice' });
  assert.equal(await f.chat.canContact('store', 'alice', 'p'), false);
  f.messages.push({ senderId: 'alice', recipientId: 'store' });
  assert.equal(await f.chat.canContact('store', 'alice'), true);
  assert.equal(await f.chat.canContact('store', 'bob'), false);
  assert.equal(await f.chat.canContact('store', 'store'), false);
  assert.equal(await f.chat.canContact('alice', 'missing'), false);
});

test('gateway cannot use legacy business friendships to bypass send or typing permissions', async () => {
  const f = fixture();
  f.relations.push({ id: 'legacy', requesterId: 'alice', addresseeId: 'store', status: 'ACCEPTED' });
  const gateway = new ChatGateway({}, f.users, f.chat);
  let emitted = 0;
  gateway.server = { to: () => ({ emit: () => emitted++ }) };
  const client = { data: { user: { id: 'store', expiresAt: Date.now() + 60000 } } };
  assert.deepEqual(await gateway.send(client, { recipientId: 'alice', text: 'Promotion' }), { ok: false, code: 'FORBIDDEN' });
  await gateway.typing(client, { recipientId: 'alice', isTyping: true });
  assert.equal(emitted, 0);
});

test('followers do not become chat contacts until a conversation exists; old outbound history stays read-only', async () => {
  const f = fixture();
  await f.users.follow('alice', 'store');
  assert.deepEqual(await f.chat.contacts('store'), []);
  assert.deepEqual(await f.chat.contacts('alice'), []);
  f.messages.push({ senderId: 'store', recipientId: 'alice' });
  const [oldContact] = await f.chat.contacts('store');
  assert.equal(oldContact.id, 'alice');
  assert.equal(oldContact.canMessage, false);
  f.messages.push({ senderId: 'alice', recipientId: 'store' });
  assert.equal((await f.chat.contacts('store'))[0].canMessage, true);
  assert.equal((await f.chat.contacts('alice'))[0].canMessage, true);
});

test('legacy friendship rows with a business are neither friendships nor follows', async () => {
  const f = fixture();
  f.relations.push({ id: 'old', requesterId: 'store', addresseeId: 'alice', status: 'ACCEPTED' });
  assert.equal((await f.users.getRelationshipStatus('alice', 'store')).status, 'NONE');
  assert.deepEqual(await f.users.getFollowers('store'), []);
  await f.users.follow('alice', 'store');
  assert.equal(f.follows[0].followerId, 'alice');
  assert.equal((await f.users.getRelationshipStatus('alice', 'store')).status, 'FOLLOWING');
});


test('personal history and legacy products never bypass friendship; businesses cannot message each other', async () => {
  const f = fixture();
  f.messages.push({ senderId: 'alice', recipientId: 'bob' });
  assert.equal(await f.chat.canContact('alice', 'bob'), false);
  assert.equal(await f.chat.canContact('alice', 'bob', 'p'), false);
  f.messages.push({ senderId: 'shop', recipientId: 'store' });
  assert.equal(await f.chat.canContact('store', 'shop'), false);
});


test('product inquiries require a personal buyer and a business seller even with friendship or prior messages', async () => {
  const f = fixture();
  f.relations.push({ id: 'friends', requesterId: 'alice', addresseeId: 'bob', status: 'ACCEPTED' });
  assert.equal(await f.chat.canContact('alice', 'bob'), true);
  assert.equal(await f.chat.canContact('alice', 'bob', 'legacy-product'), false);
  assert.equal(await f.chat.canContact('alice', 'store', 'p'), true);
  f.messages.push({ senderId: 'alice', recipientId: 'store' });
  assert.equal(await f.chat.canContact('store', 'alice'), true);
  assert.equal(await f.chat.canContact('store', 'alice', 'p'), false);
});
