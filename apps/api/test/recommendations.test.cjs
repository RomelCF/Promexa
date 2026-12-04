require('ts-node/register/transpile-only');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { UsersService } = require('../src/modules/users/users.service');

// Red: me - ana, me - beto; ana - carla, beto - carla, ana - dani. eva sin conexiones.
function fixture() {
  const users = ['me', 'ana', 'beto', 'carla', 'dani', 'eva'].map(id => ({ id, name: id, profileType: 'personal', isVerified: false, posts: [] }));
  users.find(u => u.id === 'carla').posts = [{ tags: ['cafe'], location: 'Cusco' }];
  const edges = [['me', 'ana'], ['me', 'beto'], ['ana', 'carla'], ['beto', 'carla'], ['ana', 'dani']]
    .map(([requesterId, addresseeId], i) => ({ id: `f${i}`, requesterId, addresseeId, status: 'ACCEPTED' }));
  const touches = (row, or) => or.some(c => Object.entries(c).every(([k, v]) => v.in ? v.in.includes(row[k]) : row[k] === v));
  const queries = [];
  const prisma = {
    friendship: { findMany: async ({ where }) => edges.filter(row => touches(row, where.OR)) },
    user: {
      findMany: async ({ where, take }) => {
        queries.push(where);
        const rows = users.filter(u => where.id.in ? where.id.in.includes(u.id) : !where.id.notIn.includes(u.id));
        return take ? rows.slice(0, take) : rows;
      },
    },
    post: { findMany: async () => [{ tags: ['cafe'], location: 'Cusco' }] },
  };
  let sent;
  const recommendations = { recommend: async payload => { sent = payload; return []; } };
  const service = new UsersService(prisma, {}, recommendations);
  service.findById = async id => users.find(u => u.id === id);
  return { service, queries, sent: () => sent };
}

test('recomienda amigos de amigos ordenados por amigos en común y completa con el resto', async () => {
  const f = fixture();
  const result = await f.service.getRecommendedFriends('me');
  assert.deepEqual(result.map(r => [r.id, r.mutualCount]), [['carla', 2], ['dani', 1], ['eva', 0]]);
  assert.deepEqual(f.queries[0].id.in, ['carla', 'dani']);
  assert.deepEqual(f.queries[1].id.notIn.sort(), ['ana', 'beto', 'carla', 'dani', 'me']);
  assert.equal(result[0].location, 'Cusco');
  assert.deepEqual(f.sent().user_features, { id: 'me', location: 'Cusco', tags: ['cafe'] });
});
