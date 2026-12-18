require('ts-node/register/transpile-only');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ValidationPipe } = require('@nestjs/common');
const { nextStatus } = require('../src/modules/orders/domain/order');
const { CreateOrderDto } = require('../src/modules/orders/dto/order.dto');
const { OrdersService } = require('../src/modules/orders/orders.service');

const VOUCHER = id => `http://localhost:3001/api/v1/storage/images/voucher/${id}/123e4567-e89b-12d3-a456-426614174000.webp`;

function fixture(realtime, storage) {
  delete process.env.PUBLIC_API_URL; delete process.env.API_PORT;
  const users = { ana: 'personal', beto: 'personal', tienda: 'business' };
  const products = [{
    id: 'polo', name: 'Polo', image: null, price: 25.5, status: 'Disponible', sellerId: 'tienda',
    category: 'Moda', deliveryOptions: ['pickup', 'shipping'], preparationTimeMinutes: 15,
    seller: { businessAddress: 'Av. Lima 123, Lima', businessLatitude: -12.1, businessLongitude: -77.1 },
  }];
  const orders = [], messages = [], outbox = [], notifications = [];
  const routeEstimator = {
    estimate: async () => ({ distanceKm: 2.4, durationMinutes: 12 }),
    estimateCoordinates: async () => ({ distanceKm: 2.4, durationMinutes: 12 }),
    routePath: async (origin, destination) => [[origin.latitude, origin.longitude], [destination.latitude, destination.longitude]],
  };
  const matches = (row, where) => Object.entries(where).every(([k, v]) =>
    v && typeof v === 'object' && !(v instanceof Date) ? ('in' in v ? v.in.includes(row[k]) : true) : row[k] === v);
  const prisma = {
    $transaction: async fn => fn(prisma),
    notificationOutbox: { create: async ({ data }) => { outbox.push(data); return data; } },
    notification: { create: async ({ data }) => { notifications.push(data); return data; } },
    user: { findUnique: async ({ where }) => (users[where.id] ? { profileType: users[where.id], businessLatitude: -12.1, businessLongitude: -77.1 } : null) },
    product: { findFirst: async ({ where }) => products.find(p => p.id === where.id) || null },
    order: {
      findFirst: async ({ where }) => orders.find(o => matches(o, where)) || null,
      findUnique: async ({ where }) => orders.find(o => o.id === where.id) || null,
      findMany: async ({ where }) => orders.filter(o => matches(o, where)).map(o => ({ ...o })),
      create: async ({ data }) => { const o = { id: `o${orders.length}`, status: 'REQUESTED', createdAt: new Date(Date.now() + orders.length), ...data }; orders.push(o); return o; },
      updateMany: async ({ where, data }) => {
        const o = orders.find(row => row.id === where.id && row.status === where.status);
        if (!o) return { count: 0 };
        Object.assign(o, data); return { count: 1 };
      },
    },
    message: {
      create: async ({ data }) => { messages.push({ createdAt: new Date(), ...data }); return data; },
      groupBy: async ({ where }) => {
        const groups = new Map();
        for (const m of messages.filter(m => m.recipientId === where.recipientId)) {
          const key = `${m.senderId}:${m.productId}`;
          if (!groups.has(key) || m.createdAt < groups.get(key)._min.createdAt) groups.set(key, { senderId: m.senderId, productId: m.productId, _min: { createdAt: m.createdAt } });
        }
        return [...groups.values()];
      },
    },
  };
  return { service: new OrdersService(prisma, routeEstimator, realtime, storage), orders, messages, products, outbox, notifications };
}

const pickup = { deliveryMethod: 'pickup', pickupAt: new Date(Date.now() + 3600000).toISOString() };

test('reglas: solo el rol y el estado correctos hacen avanzar el pedido', () => {
  assert.equal(nextStatus('REQUESTED', 'accept', 'seller'), 'ACCEPTED');
  assert.equal(nextStatus('ACCEPTED', 'pay', 'buyer'), 'PAID');
  assert.equal(nextStatus('PAID', 'reject-payment', 'seller'), 'ACCEPTED');
  assert.equal(nextStatus('PAID', 'complete', 'seller'), 'COMPLETED');
  assert.equal(nextStatus('ACCEPTED', 'cancel', 'buyer'), 'CANCELLED');
  assert.equal(nextStatus('PAID', 'prepare', 'seller', 'shipping'), 'PREPARING');
  assert.equal(nextStatus('PREPARING', 'ship', 'seller', 'shipping'), 'SHIPPED');
  assert.equal(nextStatus('SHIPPED', 'deliver', 'buyer', 'shipping'), 'COMPLETED');
  // El envío lo despacha el negocio y lo da por recibido el cliente, nunca al revés.
  assert.throws(() => nextStatus('PREPARING', 'ship', 'buyer', 'shipping'), e => e.code === 'forbidden');
  assert.throws(() => nextStatus('SHIPPED', 'deliver', 'seller', 'shipping'), e => e.code === 'forbidden');
  assert.throws(() => nextStatus('PAID', 'ship', 'seller', 'shipping'), e => e.code === 'invalid-state');
  assert.throws(() => nextStatus('PAID', 'complete', 'seller', 'shipping'), e => e.code === 'invalid-state');
  assert.throws(() => nextStatus('PAID', 'prepare', 'seller', 'pickup'), e => e.code === 'invalid-state');
  assert.throws(() => nextStatus('PREPARING', 'cancel', 'buyer', 'shipping'), e => e.code === 'invalid-state');
  assert.throws(() => nextStatus('REQUESTED', 'accept', 'buyer'), e => e.code === 'forbidden');
  assert.throws(() => nextStatus('REQUESTED', 'complete', 'seller'), e => e.code === 'invalid-state');
  assert.throws(() => nextStatus('PAID', 'cancel', 'buyer'), e => e.code === 'invalid-state');
  assert.throws(() => nextStatus('COMPLETED', 'reject', 'seller'), e => e.code === 'invalid-state');
});

test('flujo completo con envío: solicitud, pago, preparación, reparto simulado y entrega confirmada por el cliente', async () => {
  const f = fixture();
  const order = await f.service.create('ana', {
    productId: 'polo', quantity: 2, note: 'Talla M', deliveryMethod: 'shipping', deliveryAddress: 'Jr. Lima 456, Lima',
    deliveryLatitude: -12.05, deliveryLongitude: -77.03,
  });
  assert.equal(order.status, 'REQUESTED');
  assert.equal(order.total, '51.00');
  assert.equal(order.itemType, 'product');
  assert.equal(order.routeDistanceKm, 2.4);
  assert.equal(order.routeDurationMinutes, 12);
  assert.equal(order.preparationTimeMinutes, 15);
  assert.equal(order.deliveryLatitude, -12.05);
  assert.equal(order.deliveryLongitude, -77.03);
  assert.ok(new Date(order.estimatedDeliveryAt) > new Date(order.createdAt));
  assert.match(f.messages[0].text, /Solicitud de compra: 2 unidades × Polo/);
  assert.equal(f.messages[0].recipientId, 'tienda');

  await assert.rejects(f.service.act('ana', order.id, 'accept', {}), e => e.status === 403);
  assert.equal((await f.service.act('tienda', order.id, 'accept', {})).status, 'ACCEPTED');

  await assert.rejects(f.service.act('ana', order.id, 'pay', { paymentMethod: 'YAPE' }), e => e.status === 400);
  await assert.rejects(f.service.act('ana', order.id, 'pay', { paymentMethod: 'YAPE', paymentProof: 'https://evil.com/x.webp' }), e => e.status === 400);
  await assert.rejects(f.service.act('ana', order.id, 'pay', { paymentMethod: 'YAPE', paymentProof: VOUCHER('beto') }), e => e.status === 400);
  const paid = await f.service.act('ana', order.id, 'pay', { paymentMethod: 'YAPE', paymentProof: VOUCHER('ana') });
  assert.equal(paid.status, 'PAID');
  assert.ok(paid.paidAt);

  await assert.rejects(f.service.act('tienda', order.id, 'complete', {}), e => e.status === 409);
  const preparing = await f.service.act('tienda', order.id, 'prepare', {});
  assert.equal(preparing.status, 'PREPARING');
  assert.ok(preparing.preparingAt);
  await assert.rejects(f.service.act('ana', order.id, 'ship', {}), e => e.status === 403);
  await assert.rejects(f.service.create('ana', { productId: 'polo', ...pickup }), e => e.status === 409, 'sigue en curso');

  const before = Date.now();
  const shipped = await f.service.act('tienda', order.id, 'ship', {});
  assert.equal(shipped.status, 'SHIPPED');
  assert.deepEqual(shipped.routeGeometry, [[-12.1, -77.1], [-12.05, -77.03]]);
  const travel = new Date(shipped.estimatedDeliveryAt) - new Date(shipped.shippedAt);
  assert.equal(travel, 12 * 60000, 'el reparto dura lo estimado para la ruta');
  assert.ok(new Date(shipped.shippedAt).getTime() >= before);
  assert.match(f.messages.at(-1).text, /salió a reparto/);

  await assert.rejects(f.service.act('tienda', order.id, 'deliver', {}), e => e.status === 403);
  const delivered = await f.service.act('ana', order.id, 'deliver', {});
  assert.equal(delivered.status, 'COMPLETED');
  assert.ok(delivered.completedAt);
  assert.equal(f.messages.at(-1).recipientId, 'tienda');
  assert.equal(f.messages.length, 6);
  await assert.rejects(f.service.act('beto', order.id, 'cancel', {}), e => e.status === 404);
});

test('voucher rechazado vuelve a ACEPTADO y limpia el comprobante', async () => {
  const f = fixture();
  const order = await f.service.create('ana', { productId: 'polo', ...pickup });
  await f.service.act('tienda', order.id, 'accept', {});
  await f.service.act('ana', order.id, 'pay', { paymentMethod: 'PLIN', paymentProof: VOUCHER('ana') });
  const back = await f.service.act('tienda', order.id, 'reject-payment', { note: 'Monto incompleto' });
  assert.equal(back.status, 'ACCEPTED');
  assert.equal(back.paymentProof, null);
  assert.equal(back.sellerNote, 'Monto incompleto');
});

test('validaciones de creación: perfil, producto pausado, propio y pedido duplicado', async () => {
  const f = fixture();
  await assert.rejects(f.service.create('tienda', { productId: 'polo', ...pickup }), e => e.status === 403);
  await f.service.create('ana', { productId: 'polo', ...pickup });
  await assert.rejects(f.service.create('ana', { productId: 'polo', ...pickup }), e => e.status === 409);
  f.products[0].status = 'Reservado';
  await assert.rejects(f.service.create('beto', { productId: 'polo', ...pickup }), e => e.status === 409);
  await assert.rejects(f.service.create('ana', { productId: 'nada', ...pickup }), e => e.status === 404);
});

test('el vendedor ve las solicitudes en orden de primer contacto', async () => {
  const f = fixture();
  // beto escribió antes por el polo, aunque ana pidió la compra primero.
  f.messages.push({ senderId: 'beto', recipientId: 'tienda', productId: 'polo', createdAt: new Date(Date.now() - 60000) });
  await f.service.create('ana', { productId: 'polo', ...pickup });
  await f.service.create('beto', { productId: 'polo', ...pickup });
  assert.deepEqual((await f.service.sales('tienda')).map(o => o.buyerId), ['beto', 'ana']);
  await assert.rejects(f.service.sales('ana'), e => e.status === 403);
  assert.equal((await f.service.purchases('ana')).length, 1);
});

test('validaciones de modalidad y fecha de recojo', async () => {
  const f = fixture();
  await assert.rejects(f.service.create('ana', { productId: 'polo', deliveryMethod: 'pickup' }), e => e.status === 400);
  await assert.rejects(f.service.create('ana', { productId: 'polo', deliveryMethod: 'pickup', pickupAt: '2020-01-01T10:00:00Z' }), e => e.status === 400);
  await assert.rejects(f.service.create('ana', { productId: 'polo', deliveryMethod: 'shipping' }), e => e.status === 400);
  await assert.rejects(f.service.create('ana', { productId: 'polo', deliveryMethod: 'delivery', deliveryAddress: 'Lima' }), e => e.status === 400);
});

test('el DTO exige fecha y hora ISO completas para el recojo', async () => {
  const pipe = new ValidationPipe({ whitelist: true, transform: true });
  const metadata = { type: 'body', metatype: CreateOrderDto };
  await assert.rejects(pipe.transform({
    productId: 'polo', deliveryMethod: 'pickup', pickupAt: '2027-01-01',
  }, metadata));
  const valid = await pipe.transform({
    productId: 'polo', deliveryMethod: 'pickup', pickupAt: '2027-01-01T10:00:00.000Z',
  }, metadata);
  assert.equal(valid.pickupAt, '2027-01-01T10:00:00.000Z');
});

test('los mensajes automáticos del pedido se entregan en tiempo real', async () => {
  const delivered = [];
  const f = fixture({ deliver: message => delivered.push(message) });
  const order = await f.service.create('ana', { productId: 'polo', quantity: 1, deliveryMethod: 'shipping',
    deliveryAddress: 'Jr. Lima 456, Lima', deliveryLatitude: -12.05, deliveryLongitude: -77.03 });
  await f.service.act('tienda', order.id, 'accept', {});
  assert.deepEqual(delivered.map(m => [m.senderId, m.recipientId]), [['ana', 'tienda'], ['tienda', 'ana']]);
  assert.match(delivered[1].text, /Aceptó tu solicitud/);
});

test('el voucher solo lo ven el comprador y el vendedor; la ruta pública no lo sirve', async () => {
  const reads = [];
  const f = fixture(undefined, { read: async (...args) => { reads.push(args); return 'imagen'; } });
  const order = await f.service.create('ana', { productId: 'polo', quantity: 1, deliveryMethod: 'shipping',
    deliveryAddress: 'Jr. Lima 456, Lima', deliveryLatitude: -12.05, deliveryLongitude: -77.03 });
  await assert.rejects(f.service.voucher('ana', order.id), e => e.status === 404);
  await f.service.act('tienda', order.id, 'accept', {});
  await f.service.act('ana', order.id, 'pay', { paymentMethod: 'yape', paymentProof: VOUCHER('ana') });
  assert.equal(await f.service.voucher('tienda', order.id), 'imagen');
  assert.equal(await f.service.voucher('ana', order.id), 'imagen');
  assert.deepEqual(reads[0], ['voucher', 'ana', '123e4567-e89b-12d3-a456-426614174000.webp']);
  await assert.rejects(f.service.voucher('beto', order.id), e => e.status === 404);

  const { StorageController } = require('../src/modules/storage/storage.controller');
  const controller = new StorageController({ read: async () => 'publica' });
  assert.throws(() => controller.read('voucher', 'ana', '123e4567-e89b-12d3-a456-426614174000.webp'), e => e.status === 404);
  assert.equal(await controller.read('avatar', 'ana', '123e4567-e89b-12d3-a456-426614174000.webp'), 'publica');
});

test('boleta/factura se indican al pagar y al completar se encola el comprobante', async () => {
  process.env.FLOWFACTURE_URL = 'https://ff.test'; process.env.FLOWFACTURE_API_KEY = 'ff_test';
  try {
    const f = fixture();
    const order = await f.service.create('ana', { productId: 'polo', ...pickup });
    await f.service.act('tienda', order.id, 'accept', {});
    const pay = extra => f.service.act('ana', order.id, 'pay', { paymentMethod: 'YAPE', paymentProof: VOUCHER('ana'), ...extra });
    await assert.rejects(pay({ billingType: 'factura', billingDocument: '20999900013', billingName: 'Empresa' }), e => e.status === 400);
    await pay({ billingType: 'factura', billingDocument: '20999900012', billingName: 'Empresa SAC' });
    assert.equal(f.orders[0].billingDocument, '20999900012');
    await f.service.act('tienda', order.id, 'complete', {});
    assert.deepEqual(f.outbox, [{ type: 'order.completed.v1', payload: { orderId: order.id } }]);

    // Sin datos de comprobante, o sin key configurada, no se encola nada.
    const g = fixture();
    const other = await g.service.create('ana', { productId: 'polo', ...pickup });
    await g.service.act('tienda', other.id, 'accept', {});
    await g.service.act('ana', other.id, 'pay', { paymentMethod: 'YAPE', paymentProof: VOUCHER('ana') });
    await g.service.act('tienda', other.id, 'complete', {});
    assert.equal(g.outbox.length, 0);
  } finally { delete process.env.FLOWFACTURE_URL; delete process.env.FLOWFACTURE_API_KEY; }
});

test('una solicitud de pedido avisa al negocio en la campanita', async () => {
  const f = fixture();
  const order = await f.service.create('ana', { productId: 'polo', quantity: 2, ...pickup });
  assert.equal(f.notifications.length, 1);
  assert.deepEqual(f.notifications[0], { userId: 'tienda', actorId: 'ana', type: 'ORDER_REQUEST', friendshipId: order.id,
    message: 'Nueva solicitud de compra: 2 unidades × Polo' });
  await assert.rejects(f.service.create('ana', { productId: 'polo', ...pickup }));
  assert.equal(f.notifications.length, 1, 'un pedido rechazado no notifica');
});

test('un envío con comprobante lo encola recién cuando el cliente confirma la entrega', async () => {
  process.env.FLOWFACTURE_URL = 'https://ff.test'; process.env.FLOWFACTURE_API_KEY = 'ff_test';
  try {
    const f = fixture();
    const order = await f.service.create('ana', { productId: 'polo', deliveryMethod: 'shipping', deliveryAddress: 'Jr. Lima 456',
      deliveryLatitude: -12.05, deliveryLongitude: -77.03 });
    await f.service.act('tienda', order.id, 'accept', {});
    await f.service.act('ana', order.id, 'pay', { paymentMethod: 'YAPE', paymentProof: VOUCHER('ana'),
      billingType: 'boleta', billingDocument: '12345678', billingName: 'Ana Torres' });
    await f.service.act('tienda', order.id, 'prepare', {});
    await f.service.act('tienda', order.id, 'ship', {});
    assert.equal(f.outbox.length, 0);
    await f.service.act('ana', order.id, 'deliver', {});
    assert.deepEqual(f.outbox, [{ type: 'order.completed.v1', payload: { orderId: order.id } }]);
  } finally { delete process.env.FLOWFACTURE_URL; delete process.env.FLOWFACTURE_API_KEY; }
});
