require('ts-node/register/transpile-only');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { interestRange, summarizeInterest } = require('../src/modules/marketplace/interest-metrics');
const { MarketplaceService } = require('../src/modules/marketplace/marketplace.service');
const products = [{ id: 'a', name: 'A', status: 'Disponible' }, { id: 'b', name: 'B', status: 'Disponible' }];
const date = value => new Date(value);
const view = (productId, viewerId, time) => ({ productId, viewerId, _min: { firstViewedAt: date(time) } });
const question = (productId, senderId, time) => ({ productId, senderId, _min: { createdAt: date(time) } });

test('period boundaries respect Lima midnight and reject invalid input', () => {
  const range = interestRange('7', date('2027-01-02T04:59:59Z'));
  assert.equal(range.start.toISOString(), '2026-12-26T05:00:00.000Z');
  assert.equal(range.previousStart.toISOString(), '2026-12-19T05:00:00.000Z');
  assert.equal(interestRange('all').start, null);
  for (const value of ['0', '90', '7.5', '', '7 OR 1=1']) assert.throws(() => interestRange(value), error => error.status === 400);
});

test('returning visitors remain unique across days, while direct and pre-view inquiries cannot inflate conversion', () => {
  const views = [view('a', 'alice', '2026-11-06T16:00Z'), view('a', 'alice', '2026-11-07T16:00Z'), view('a', 'bob', '2026-11-07T16:00Z'), view('b', 'alice', '2026-11-07T16:00Z')];
  const inquiries = [question('a', 'alice', '2026-11-07T17:00Z'), question('a', 'direct', '2026-11-07T17:00Z'), question('a', 'bob', '2026-11-07T15:00Z')];
  const result = summarizeInterest(products, views, inquiries, [], [], null, date('2026-11-08T00:00Z'));
  assert.equal(result.uniquePeople, 2); assert.equal(result.productViews, 3);
  assert.equal(result.productInquiries, 3); assert.equal(result.consultationRate, 33.3);
  assert.equal(result.products[0].consultationRate, 50);
  assert.equal(result.averageResponseMinutes, null);
});

test('only persisted first inquiries in the selected period count; response averages exclude unanswered inquiries', () => {
  const inquiries = [question('a', 'alice', '2026-11-07T17:00Z'), question('a', 'bob', '2026-11-07T17:00Z'), question('b', 'old', '2026-10-01T17:00Z')];
  const replies = [{ recipientId: 'alice', createdAt: date('2026-11-07T16:00Z') }, { recipientId: 'alice', createdAt: date('2026-11-07T17:30Z') }];
  const result = summarizeInterest(products, [], inquiries, [{ productId: 'b', _count: { _all: 2 } }], replies, date('2026-11-07T05:00Z'), date('2026-11-08T05:00Z'));
  assert.equal(result.productInquiries, 2); assert.equal(result.answeredInquiries, 1);
  assert.equal(result.averageResponseMinutes, 30); assert.equal(result.consultationRate, null);
  assert.equal(result.favorites, 2);
});

function favoritesFixture(profileType = 'personal') {
  const saved = new Set();
  const prisma = {
    user: { findUnique: async () => ({ profileType }) },
    product: {
      findUnique: async ({ where }) => where.id === 'a'
        ? { id: 'a', deliveryOptions: ['shipping'], seller: { name: 'Store' }, createdAt: new Date() }
        : null,
      findMany: async ({ where }) => where.id.in.filter(id => id === 'a').map(id => ({ id })),
    },
    productFavorite: {
      createMany: async ({ data, skipDuplicates }) => { assert.equal(skipDuplicates, true); for (const row of data) saved.add(`${row.userId}:${row.productId}`); return { count: data.length }; },
      deleteMany: async ({ where }) => { saved.delete(`${where.userId}:${where.productId}`); },
      findMany: async ({ where }) => [...saved].filter(key => key.startsWith(`${where.userId}:`)).map(key => ({ productId: key.split(':')[1] })),
    },
  };
  return { service: new MarketplaceService(prisma), saved };
}

test('favorites are idempotent, private to each person and removable without affecting others', async () => {
  const f = favoritesFixture();
  await f.service.setFavorite('alice', 'a', true); await f.service.setFavorite('alice', 'a', true);
  await f.service.setFavorite('bob', 'a', true);
  assert.equal(f.saved.size, 2);
  await f.service.setFavorite('alice', 'a', false); await f.service.setFavorite('alice', 'a', false);
  assert.deepEqual(await f.service.favorites('alice'), { productIds: [] });
  assert.deepEqual(await f.service.favorites('bob'), { productIds: ['a'] });
  await assert.rejects(f.service.setFavorite('alice', 'missing', true), error => error.status === 404);
});

test('legacy imports ignore missing products and duplicates, and business accounts cannot save products', async () => {
  const f = favoritesFixture();
  assert.deepEqual(await f.service.importFavorites('alice', ['a', 'a', 'missing']), { productIds: ['a'] });
  assert.equal(f.saved.size, 1);
  const business = favoritesFixture('business');
  for (const action of [() => business.service.favorites('store'), () => business.service.setFavorite('store', 'a', true), () => business.service.importFavorites('store', ['a'])]) {
    await assert.rejects(action(), error => error.status === 403);
  }
});

const { ValidationPipe } = require('@nestjs/common');
const { ImportFavoritesDto } = require('../src/modules/marketplace/dto/import-favorites.dto');
test('favorite import validates batches and rejects forged identity', async () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  const metadata = { type: 'body', metatype: ImportFavoritesDto };
  for (const body of [{ productIds: Array(201).fill('p') }, { productIds: [42] }, { productIds: ['p'], userId: 'forged' }]) await assert.rejects(pipe.transform(body, metadata));
  assert.deepEqual((await pipe.transform({ productIds: ['p'] }, metadata)).productIds, ['p']);
});
