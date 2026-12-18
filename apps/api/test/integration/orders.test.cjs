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
    await prisma.user.update({ where: { id: store.id }, data: {
      businessAddress: 'Av. Lima 123, Lima', businessLatitude: -12.1, businessLongitude: -77.1, businessHours: '09:00-18:00',
    } });
    const product = await prisma.product.create({ data: {
      name: 'Polo', description: '', price: 19.9, category: 'Moda', district: 'Lima', store: store.name,
      sellerId: store.id, deliveryOptions: ['pickup', 'shipping'], preparationTimeMinutes: 15,
    } });
    const routeEstimator = { estimateCoordinates: async () => ({ distanceKm: 2.4, durationMinutes: 12 }),
      routePath: async (o, d) => [[o.latitude, o.longitude], [d.latitude, d.longitude]] };
    const orders = new OrdersService(prisma, routeEstimator);
    const voucher = id => `http://localhost:3001/api/v1/storage/images/voucher/${id}/${randomUUID()}.webp`;
    const pickup = { deliveryMethod: 'pickup', pickupAt: new Date(Date.now() + 3600000).toISOString() };
    const shipping = {
      deliveryMethod: 'shipping', deliveryAddress: 'Jr. Lima 456, Lima',
      deliveryLatitude: -12.05, deliveryLongitude: -77.03,
    };

    // beto pregunta primero por chat; ana pide la compra antes que él.
    await prisma.message.create({ data: { senderId: beto.id, recipientId: store.id, text: '¿Hay talla M?', productId: product.id, createdAt: new Date(Date.now() - 60000) } });
    const first = await orders.create(ana.id, { productId: product.id, quantity: 3, ...shipping });
    const second = await orders.create(beto.id, { productId: product.id, ...pickup });
    assert.equal(first.total, '59.70');
    assert.equal(first.routeDistanceKm, 2.4);
    assert.equal(first.routeDurationMinutes, 12);
    assert.equal(first.preparationTimeMinutes, 15);
    assert.equal(first.deliveryLatitude, -12.05);
    assert.equal(first.deliveryLongitude, -77.03);
    assert.equal(first.itemType, 'product');
    assert.ok(new Date(first.estimatedDeliveryAt) > new Date(first.createdAt));
    assert.equal(second.deliveryMethod, 'pickup');
    assert.ok(second.pickupAt);
    assert.deepEqual((await orders.sales(store.id)).map(o => o.buyerId), [beto.id, ana.id]);

    // Dos solicitudes simultáneas del mismo comprador: solo queda un pedido activo.
    await orders.act(store.id, second.id, 'reject', { note: 'Sin talla' });
    const racing = await Promise.allSettled([
      orders.create(beto.id, { productId: product.id, ...pickup }),
      orders.create(beto.id, { productId: product.id, ...pickup }),
    ]);
    assert.equal(racing.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(await prisma.order.count({ where: { buyerId: beto.id, status: 'REQUESTED' } }), 1);

    const service = await prisma.product.create({ data: {
      name: 'Asesoría', description: '', price: 30, category: 'Servicios', district: 'Lima', store: store.name,
      sellerId: store.id, deliveryOptions: ['pickup'],
    } });
    const serviceOrder = await orders.create(ana.id, { productId: service.id, quantity: 4, ...pickup });
    assert.equal(serviceOrder.itemType, 'service');
    assert.equal(serviceOrder.quantity, 4);

    await orders.act(store.id, first.id, 'accept', {});
    await orders.act(ana.id, first.id, 'pay', { paymentMethod: 'YAPE', paymentProof: voucher(ana.id) });
    await orders.act(store.id, first.id, 'prepare', {});
    const shipped = await orders.act(store.id, first.id, 'ship', {});
    assert.equal(shipped.status, 'SHIPPED');
    assert.deepEqual(shipped.routeGeometry, [[-12.1, -77.1], [-12.05, -77.03]]);
    assert.equal((await orders.act(ana.id, first.id, 'deliver', {})).status, 'COMPLETED');

    const listed = await new MarketplaceService(prisma).find(product.id);
    assert.equal(listed.purchases, 1);
    assert.equal(await prisma.message.count({ where: { productId: product.id } }), 10);
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }
});
