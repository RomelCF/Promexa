require('ts-node/register/transpile-only');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { MarketplaceService } = require('../src/modules/marketplace/marketplace.service');
const { MarketplaceController } = require('../src/modules/marketplace/marketplace.controller');
const { JwtAuthGuard } = require('../src/modules/auth/jwt-auth.guard');

function fixture({ profileType = 'personal', role = 'USER', sellerId = 'store' } = {}) {
  const views = new Set();
  const prisma = {
    user: { findUnique: async () => ({ profileType, role }) },
    product: { findUnique: async query => {
      assert.deepEqual(query.where, { id: 'p', seller: { profileType: 'business' } });
      return { sellerId };
    } },
    productView: { createMany: async query => {
      assert.equal(query.skipDuplicates, true);
      const { productId, viewerId, day } = query.data[0];
      const key = `${productId}:${viewerId}:${day.toISOString()}`;
      if (views.has(key)) return { count: 0 };
      views.add(key); return { count: 1 };
    } },
  };
  return { service: new MarketplaceService(prisma), prisma, views };
}

test('detail views are deduplicated across retries and concurrent requests', async () => {
  const f = fixture();
  const responses = await Promise.all(Array.from({ length: 8 }, () => f.service.recordView('alice', 'p')));
  assert.equal(responses.filter(response => response.recorded).length, 1);
  assert.equal(f.views.size, 1);
  assert.deepEqual(await f.service.recordView('bob', 'p'), { recorded: true });
  assert.equal(f.views.size, 2);
});

test('owner, business and admin visits never affect the indicator', async () => {
  for (const options of [{ sellerId: 'alice' }, { profileType: 'business' }, { role: 'ADMIN' }]) {
    const f = fixture(options);
    assert.deepEqual(await f.service.recordView('alice', 'p'), { recorded: false });
    assert.equal(f.views.size, 0);
  }
});

test('missing products and missing viewers cannot create a view', async () => {
  const f = fixture();
  f.prisma.product.findUnique = async () => null;
  await assert.rejects(f.service.recordView('alice', 'p'), error => error.status === 404);
  f.prisma.product.findUnique = async () => ({ sellerId: 'store' });
  f.prisma.user.findUnique = async () => null;
  await assert.rejects(f.service.recordView('alice', 'p'), error => error.status === 404);
  assert.equal(f.views.size, 0);
});

test('metrics are business-only and queries are scoped to the authenticated seller', async () => {
  const personal = fixture();
  await assert.rejects(personal.service.metrics('alice'), error => error.status === 403);
  const f = fixture({ profileType: 'business' });
  f.prisma.product.findMany = async query => {
    assert.deepEqual(query.where, { sellerId: 'store' });
    return [{ id: 'a', name: 'A', status: 'Disponible' }, { id: 'b', name: 'B', status: 'Reservado' }, { id: 'c', name: 'C', status: 'Disponible' }];
  };
  f.prisma.productView.groupBy = async query => {
    assert.deepEqual(query.where.product, { sellerId: 'store' });
    return [['a', 'alice'], ['a', 'bob'], ['b', 'alice']].map(([productId, viewerId]) => ({ productId, viewerId, _min: { firstViewedAt: new Date(1000) } }));
  };
  f.prisma.message = { groupBy: async query => { assert.equal(query.where.recipientId, 'store'); return []; } };
  f.prisma.productFavorite = { groupBy: async query => { assert.equal(query.where.product.sellerId, 'store'); return []; } };
  const result = await f.service.metrics('store');
  assert.equal(result.uniquePeople, 2);
  assert.equal(result.productViews, 3);
  assert.equal(result.products[2].uniqueViewers, 0);
  assert.equal(JSON.stringify(result).includes('viewerId'), false);
});

test('empty catalogue returns real zeros and unavailable response times', async () => {
  const f = fixture({ profileType: 'business' });
  f.prisma.product.findMany = async () => [];
  f.prisma.productView.groupBy = async () => [];
  f.prisma.message = { groupBy: async () => [] };
  f.prisma.productFavorite = { groupBy: async () => [] };
  const result = await f.service.metrics('store');
  assert.equal(result.uniquePeople, 0); assert.equal(result.productViews, 0);
  assert.deepEqual(result.products, []); assert.equal(result.averageResponseMinutes, null);
});

test('read-only product access never records a view implicitly', async () => {
  const f = fixture();
  f.prisma.product.findUnique = async () => ({
    id: 'p', deliveryOptions: ['shipping'], createdAt: new Date(), seller: { name: 'Store' },
  });
  f.prisma.product.findMany = async () => [];
  await f.service.find('p');
  await f.service.list();
  assert.equal(f.views.size, 0);
});

test('guarded endpoints take viewer and seller identity only from the session', async () => {
  assert.ok(Reflect.getMetadata('__guards__', MarketplaceController).includes(JwtAuthGuard));
  const calls = [];
  const controller = new MarketplaceController({
    recordView: async (...args) => calls.push(args), metrics: async (...args) => calls.push(args),
  });
  await controller.view({ user: { userId: 'alice' }, body: { viewerId: 'forged' } }, 'p');
  await controller.metrics({ user: { userId: 'store' }, query: { sellerId: 'other-store' } });
  assert.deepEqual(calls, [['alice', 'p'], ['store', undefined]]);
});
