require('ts-node/register/transpile-only');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PostsService } = require('../src/modules/posts/posts.service');

function fixture() {
  const post = { id: 'p1', likes: 3 };
  const table = () => {
    const rows = [];
    return {
      rows,
      deleteMany: async ({ where }) => {
        const i = rows.findIndex(r => r.userId === where.userId && r.postId === where.postId);
        if (i >= 0) rows.splice(i, 1);
        return { count: i >= 0 ? 1 : 0 };
      },
      create: async ({ data }) => { rows.push(data); return data; },
    };
  };
  const prisma = {
    $transaction: async fn => fn(prisma),
    post: {
      findUnique: async ({ where }) => (where.id === post.id ? post : null),
      update: async ({ data }) => { post.likes += data.likes.increment ?? -data.likes.decrement; return post; },
    },
    postLike: table(),
    postBookmark: table(),
  };
  return { service: new PostsService(prisma), prisma, post };
}

test('el me gusta y el guardado son de cada usuario', async () => {
  const f = fixture();
  assert.deepEqual(await f.service.toggleLike('p1', 'ana'), { liked: true, likes: 4 });
  assert.deepEqual(await f.service.toggleLike('p1', 'beto'), { liked: true, likes: 5 });
  assert.deepEqual(await f.service.toggleLike('p1', 'ana'), { liked: false, likes: 4 });
  assert.deepEqual(f.prisma.postLike.rows, [{ userId: 'beto', postId: 'p1' }]);

  assert.deepEqual(await f.service.toggleBookmark('p1', 'ana'), { bookmarked: true });
  assert.deepEqual(f.prisma.postBookmark.rows, [{ userId: 'ana', postId: 'p1' }]);
  assert.deepEqual(await f.service.toggleBookmark('p1', 'ana'), { bookmarked: false });
  await assert.rejects(f.service.toggleLike('nada', 'ana'), e => e.status === 404);
});
