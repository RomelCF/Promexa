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

test('Siguiendo muestra solo amigos y negocios seguidos; un usuario nuevo no ve nada', async () => {
  const author = id => ({ id, name: id, avatar: null, profileType: id.startsWith('tienda') ? 'business' : 'personal', isVerified: false });
  const posts = ['ana', 'tienda-seguida', 'tienda-ajena', 'nuevo'].map(id => ({ id: 'post-' + id, authorId: id, author: author(id),
    category: 'following', tags: [], comments: [], likes: 0, likedBy: [], bookmarkedBy: [], createdAt: new Date(), content: '' }));
  const friendships = [{ requesterId: 'beto', addresseeId: 'ana', status: 'ACCEPTED' }];
  const follows = [{ followerId: 'beto', followingId: 'tienda-seguida' }, { followerId: 'beto', followingId: 'ana' }];
  const prisma = {
    friendship: { findMany: async ({ where }) => friendships.filter(l => l.status === where.status
      && (l.requesterId === where.OR[0].requesterId || l.addresseeId === where.OR[1].addresseeId)) },
    follow: { findMany: async ({ where }) => follows.filter(f => f.followerId === where.followerId) },
    post: { findMany: async ({ where }) => posts.filter(p => !where.authorId || where.authorId.in.includes(p.authorId)) },
  };
  const service = new PostsService(prisma);
  const ids = async viewer => (await service.findAll('following', viewer)).map(p => p.authorId).sort();
  assert.deepEqual(await ids('beto'), ['ana', 'tienda-seguida']); // amiga (y seguida, sin repetir) + negocio seguido; no tienda-ajena
  assert.deepEqual(await ids('nuevo'), []);
  assert.deepEqual(await ids('tienda-seguida'), [], 'que te sigan no te hace ver sus publicaciones');
  assert.equal((await service.findAll('ml-graph', 'nuevo')).length, 4);
});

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
