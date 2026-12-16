require('ts-node/register/transpile-only');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validRuc, billingProblem, issueInvoice, BillingRetry, ORDER_COMPLETED } = require('../src/modules/billing/flowfacture');
const { OutboxProcessor } = require('../src/modules/outbox/outbox.processor');

process.env.FLOWFACTURE_URL = 'https://ff.test/';
process.env.FLOWFACTURE_API_KEY = 'ff_test';

const order = { id: 'o1', productName: 'Polo', itemType: 'product', quantity: 2, unitPrice: '25.5',
  billingType: 'factura', billingDocument: '20999900012', billingName: 'Empresa SAC', invoiceId: null };
const reply = (status, body, headers = {}) => async (url, init) => {
  reply.last = { url, init };
  return new Response(JSON.stringify(body), { status, headers });
};

test('RUC con dígito verificador de SUNAT y datos de boleta/factura', () => {
  assert.equal(validRuc('20999900012'), true);
  assert.equal(validRuc('20999900013'), false);
  assert.equal(validRuc('30999900012'), false);
  assert.equal(billingProblem('boleta', '12345678', 'Ana Pérez'), null);
  assert.match(billingProblem('boleta', '1234567', 'Ana'), /DNI/);
  assert.match(billingProblem('factura', '20999900013', 'Empresa'), /RUC/);
  assert.match(billingProblem('factura', '20999900012', ''), /razón social/);
  assert.match(billingProblem('ticket', '1', 'x'), /boleta o factura/);
});

test('emite por la API con key, idempotencia por pedido y factura F001 con RUC', async () => {
  const result = await issueInvoice(order, reply(201, { id: 'c9', serie: 'F001', numero: 7, estado: 'ACEPTADO' }));
  assert.deepEqual(result, { invoiceId: 'c9', invoiceNumber: 'F001-7', invoiceError: null });
  assert.equal(reply.last.url, 'https://ff.test/api/v1/comprobantes/libre');
  assert.equal(reply.last.init.headers['X-API-Key'], 'ff_test');
  assert.equal(reply.last.init.headers['Idempotency-Key'], 'promexa-order-o1');
  const body = JSON.parse(reply.last.init.body);
  assert.deepEqual(body.cliente, { tipo_doc: 'RUC', numero: '20999900012', razon_social: 'Empresa SAC' });
  assert.equal(body.serie, 'F001');
  assert.deepEqual(body.lineas[0], { descripcion: 'Polo', unidad: 'NIU', cantidad: 2, precio_unitario: '25.50', afectacion: 'gravado' });
});

test('datos rechazados se guardan; red, 429 y 5xx se reintentan', async () => {
  assert.deepEqual(await issueInvoice(order, reply(400, { error: 'RUC inválido' })), { invoiceError: 'RUC inválido' });
  await assert.rejects(issueInvoice(order, reply(429, { error: 'rate' }, { 'Retry-After': '30' })),
    e => e instanceof BillingRetry && e.outboxCode === 'BILLING_HTTP_429' && e.retryAfterMs === 30000);
  await assert.rejects(issueInvoice(order, reply(503, {})), e => e.outboxCode === 'BILLING_HTTP_503');
  await assert.rejects(issueInvoice(order, async () => { throw new TypeError('fetch failed'); }), e => e.outboxCode === 'BILLING_UNREACHABLE');
});

function outboxFixture(row) {
  const updates = [], released = [];
  const event = { id: 'e1', type: ORDER_COMPLETED, payload: { orderId: 'o1' }, leaseToken: 't', attempts: 1, createdAt: new Date() };
  const prisma = {
    order: { findUnique: async () => row, updateMany: async args => { updates.push(args); return { count: 1 }; } },
    notificationOutbox: { update: async args => { updates.push(args); } },
    $queryRaw: async () => [{ id: 'e1' }],
    $executeRaw: async (...args) => { released.push(args); },
    $transaction: async fn => fn(prisma),
  };
  return { processor: new OutboxProcessor(prisma), event, updates, released };
}

test('el outbox guarda el comprobante en el pedido y marca el evento', async () => {
  const f = outboxFixture({ ...order });
  f.processor.issueInvoice = async () => ({ invoiceId: 'c9', invoiceNumber: 'F001-7', invoiceError: null });
  await f.processor.deliver(f.event);
  assert.deepEqual(f.updates[0], { where: { id: 'o1' }, data: { invoiceId: 'c9', invoiceNumber: 'F001-7', invoiceError: null } });
  assert.ok(f.updates[1].data.processedAt);
  assert.equal(f.released.length, 0);
});

test('si FlowFacture falla, el evento se reprograma sin marcarse', async () => {
  const f = outboxFixture({ ...order });
  f.processor.issueInvoice = async () => { throw new BillingRetry('BILLING_HTTP_503'); };
  await f.processor.deliver(f.event);
  assert.equal(f.updates.length, 0);
  assert.equal(f.released.length, 1);
  assert.ok(f.released[0].includes('BILLING_HTTP_503'));
});

test('un pedido ya emitido o borrado no se vuelve a enviar', async () => {
  for (const row of [{ ...order, invoiceId: 'c9' }, null]) {
    const f = outboxFixture(row);
    f.processor.issueInvoice = async () => assert.fail('no debe llamar a FlowFacture');
    await f.processor.deliver(f.event);
    assert.equal(f.updates.length, 1); // solo el evento marcado
  }
});
