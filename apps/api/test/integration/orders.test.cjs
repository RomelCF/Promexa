require('ts-node/register/transpile-only');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { OrdersService } = require('../../src/modules/orders/orders.service');
const { MarketplaceService } = require('../../src/modules/marketplace/marketplace.service');

// Reutiliza la base efímera del job de integración de CI.
const url = process.env.OUTBOX_TEST_DATABASE_URL;
test('pedidos directos contra PostgreSQL real', { skip: !url }, async () => {
  // Nunca usar por error la base de datos de la aplicación.
  assert.match(new URL(url).pathname, /_outbox_test$/);
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  const userIds = [];
  const user = async profileType => {
    const row = await prisma.user.create({ data: { name: `Orders ${profileType}`, email: `${randomUUID()}@example.invalid`, passwordHash: 'test-only', profileType } });
    userIds.push(row.id); return row;
  };
  try {
    delete process.env.PUBLIC_API_URL; delete process.env.API_PORT;
    const [store, ana, beto] = [await user('business'), await user('personal'), await user('personal')];
    const product = await prisma.product.create({ data: { name: 'Polo', description: '', price: 19.9, category: 'Moda', district: 'Lima', store: store.name, sellerId: store.id } });
    const orders = new OrdersService(prisma);
    const voucher = id => `http://localhost:3001/api/v1/storage/images/voucher/${id}/${randomUUID()}.webp`;

    // beto pregunta primero por chat; ana pide la compra antes que él.
    await prisma.message.create({ data: { senderId: beto.id, recipientId: store.id, text: '¿Hay talla M?', productId: product.id, createdAt: new Date(Date.now() - 60000) } });
    const first = await orders.create(ana.id, { productId: product.id, quantity: 3 });
    const second = await orders.create(beto.id, { productId: product.id });
    assert.equal(first.total, '59.70');
    assert.deepEqual((await orders.sales(store.id)).map(o => o.buyerId), [beto.id, ana.id]);

    // Dos solicitudes simultáneas del mismo comprador: solo queda un pedido activo.
    await orders.act(store.id, second.id, 'reject', { note: 'Sin talla' });
    const racing = await Promise.allSettled([orders.create(beto.id, { productId: product.id }), orders.create(beto.id, { productId: product.id })]);
    assert.equal(racing.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(await prisma.order.count({ where: { buyerId: beto.id, status: 'REQUESTED' } }), 1);

    await orders.act(store.id, first.id, 'accept', {});
    await orders.act(ana.id, first.id, 'pay', { paymentMethod: 'YAPE', paymentProof: voucher(ana.id) });
    await orders.act(store.id, first.id, 'complete', {});

    const listed = await new MarketplaceService(prisma).find(product.id);
    assert.equal(listed.purchases, 1);
    assert.equal(await prisma.message.count({ where: { productId: product.id } }), 8);
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }
});
