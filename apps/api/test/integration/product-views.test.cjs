require('dotenv/config');
require('ts-node/register/transpile-only');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { MarketplaceService } = require('../../src/modules/marketplace/marketplace.service');

test('PostgreSQL enforces unique views and private catalogue metrics', async () => {
  const prisma = new PrismaClient();
  const rollback = new Error('rollback test data');
  try {
    await assert.rejects(prisma.$transaction(async tx => {
      const createUser = profileType => tx.user.create({ data: {
        name: 'View integration test', email: `${randomUUID()}@example.invalid`,
        passwordHash: 'test-only', profileType, role: 'USER',
      } });
      const store = await createUser('business');
      const otherStore = await createUser('business');
      const alice = await createUser('personal');
      const bob = await createUser('personal');
      const admin = await tx.user.create({ data: { name: 'Test admin', email: `${randomUUID()}@example.invalid`, passwordHash: 'test-only', role: 'ADMIN' } });
      const createProduct = name => tx.product.create({ data: {
        name, sellerId: store.id, store: 'Test store', description: '', price: 10, category: 'Test', district: 'Lima',
      } });
      const a = await createProduct('A'); const b = await createProduct('B');
      const service = new MarketplaceService(tx);
      const responses = await Promise.all(Array.from({ length: 6 }, () => service.recordView(alice.id, a.id)));
      assert.equal(responses.filter(result => result.recorded).length, 1);
      await service.recordView(bob.id, a.id); await service.recordView(alice.id, b.id);
      assert.equal((await service.recordView(store.id, a.id)).recorded, false);
      assert.equal((await service.recordView(otherStore.id, a.id)).recorded, false);
      assert.equal((await service.recordView(admin.id, a.id)).recorded, false);
      const metrics = await service.metrics(store.id);
      assert.equal(metrics.uniquePeople, 2); assert.equal(metrics.productViews, 3);
      assert.equal(metrics.products.find(product => product.id === a.id).uniqueViewers, 2);
      const isolated = await service.metrics(otherStore.id);
      assert.equal(isolated.uniquePeople, 0); assert.equal(isolated.productViews, 0); assert.deepEqual(isolated.products, []);
      await assert.rejects(service.metrics(alice.id), error => error.status === 403);
      // Deleting a product removes its views through the actual foreign key.
      await tx.product.delete({ where: { id: a.id } });
      assert.equal(await tx.productView.count({ where: { productId: a.id } }), 0);
      throw rollback;
    }, { timeout: 20000 }), error => error === rollback);
  } finally { await prisma.$disconnect(); }
});
