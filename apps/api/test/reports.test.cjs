require('ts-node/register/transpile-only');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ReportsService } = require('../src/modules/reports/reports.service');

function fixture() {
  const posts = [{ id: 'p1', authorId: 'autor', content: 'Oferta falsa', mediaUrl: null, author: { id: 'autor', name: 'Autor' } }];
  const products = [{ id: 'x1', sellerId: 'tienda', name: 'Polo', image: null, seller: { id: 'tienda', name: 'Tienda' } }];
  const reports = [];
  const users = { ana: 'Ana', beto: 'Beto' };
  const match = (r, w) => Object.entries(w).every(([k, v]) => r[k] === v);
  const pick = (rows, where, select) => rows.filter(r => !where.id.in || where.id.in.includes(r.id));
  const prisma = {
    $transaction: async fn => fn(prisma),
    post: {
      findUnique: async ({ where }) => posts.find(p => p.id === where.id) || null,
      findMany: async ({ where }) => pick(posts, where),
      deleteMany: async ({ where }) => { const i = posts.findIndex(p => p.id === where.id); if (i >= 0) posts.splice(i, 1); return { count: i >= 0 ? 1 : 0 }; },
    },
    product: {
      findUnique: async ({ where }) => products.find(p => p.id === where.id) || null,
      findMany: async ({ where }) => pick(products, where),
      deleteMany: async ({ where }) => { const i = products.findIndex(p => p.id === where.id); if (i >= 0) products.splice(i, 1); return { count: i >= 0 ? 1 : 0 }; },
    },
    report: {
      upsert: async ({ where, update, create }) => {
        const k = where.reporterId_targetType_targetId;
        const found = reports.find(r => match(r, k));
        if (found) return Object.assign(found, update);
        const row = { id: `r${reports.length}`, createdAt: new Date(Date.now() + reports.length), ...create };
        reports.push(row); return row;
      },
      findMany: async ({ where }) => reports.filter(r => match(r, where)).map(r => ({ ...r, reporter: { id: r.reporterId, name: users[r.reporterId] } })),
      updateMany: async ({ where, data }) => { const rows = reports.filter(r => match(r, where)); rows.forEach(r => Object.assign(r, data)); return { count: rows.length }; },
    },
  };
  return { service: new ReportsService(prisma), posts, products, reports };
}

test('denunciar: una por usuario y contenido, no el propio ni contenido inexistente', async () => {
  const f = fixture();
  await f.service.create('ana', 'post', 'p1', 'Spam');
  await f.service.create('ana', 'post', 'p1', 'Fraude', 'Pide pago adelantado');
  assert.equal(f.reports.length, 1);
  assert.equal(f.reports[0].reason, 'Fraude');
  await assert.rejects(f.service.create('autor', 'post', 'p1', 'Spam'), e => e.status === 400);
  await assert.rejects(f.service.create('ana', 'product', 'nada', 'Spam'), e => e.status === 404);
});

test('la cola agrupa por contenido y pone primero el más denunciado', async () => {
  const f = fixture();
  await f.service.create('ana', 'product', 'x1', 'Producto prohibido');
  await f.service.create('ana', 'post', 'p1', 'Spam');
  await f.service.create('beto', 'post', 'p1', 'Fraude');
  const queue = await f.service.queue();
  assert.deepEqual(queue.map(q => [q.targetType, q.reports.length]), [['post', 2], ['product', 1]]);
  assert.equal(queue[0].content.author.name, 'Autor');
  assert.equal(queue[1].content.title, 'Polo');
});

test('resolver: descartar conserva el contenido; eliminar lo borra y cierra todas las denuncias', async () => {
  const f = fixture();
  await f.service.create('ana', 'product', 'x1', 'Spam');
  await f.service.resolve('admin', 'product', 'x1', 'dismiss');
  assert.equal(f.products.length, 1);
  assert.equal(f.reports[0].status, 'DISMISSED');
  await assert.rejects(f.service.resolve('admin', 'product', 'x1', 'dismiss'), e => e.status === 404);

  await f.service.create('ana', 'post', 'p1', 'Spam');
  await f.service.create('beto', 'post', 'p1', 'Fraude');
  assert.equal((await f.service.resolve('admin', 'post', 'p1', 'remove')).resolved, 2);
  assert.equal(f.posts.length, 0);
  assert.deepEqual((await f.service.queue()), []);
});
