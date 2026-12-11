require('ts-node/register/transpile-only');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { UsersService } = require('../src/modules/users/users.service');
const { SocialGraphService } = require('../src/modules/recommendations/social-graph.service');

// Red: me - ana, me - beto; ana - carla, beto - carla, ana - dani. eva sin conexiones.
function fixture(graph) {
  const users = ['me', 'ana', 'beto', 'carla', 'dani', 'eva'].map(id => ({ id, name: id, profileType: 'personal', isVerified: false, posts: [] }));
  users.find(u => u.id === 'carla').posts = [{ tags: ['cafe'], location: 'Cusco' }];
  const edges = [['me', 'ana'], ['me', 'beto'], ['ana', 'carla'], ['beto', 'carla'], ['ana', 'dani']]
    .map(([requesterId, addresseeId], i) => ({ id: `f${i}`, requesterId, addresseeId, status: 'ACCEPTED' }));
  const touches = (row, or) => or.some(c => Object.entries(c).every(([k, v]) => v.in ? v.in.includes(row[k]) : row[k] === v));
  const queries = [];
  const impressions = [];
  const prisma = {
    friendship: { findMany: async ({ where }) => edges.filter(row => touches(row, where.OR)) },
    user: {
      findMany: async ({ where, take, skip = 0, orderBy }) => {
        queries.push(where);
        const rows = users.filter(u => where.id.in ? where.id.in.includes(u.id) : !where.id.notIn.includes(u.id));
        if (orderBy && orderBy.id) rows.sort((a, b) => a.id.localeCompare(b.id));
        return take ? rows.slice(skip, skip + take) : rows;
      },
      count: async ({ where }) => users.filter(u => u.profileType === where.profileType && !where.id.notIn.includes(u.id)).length,
    },
    post: { findMany: async () => [{ tags: ['cafe'], location: 'Cusco' }] },
    recommendationImpression: {
      createManyAndReturn: async ({ data }) => {
        impressions.push(...data);
        return data.map((item, index) => ({ id: `impression-${index}`, candidateId: item.candidateId }));
      },
    },
  };
  let sent;
  const recommendations = { recommend: async payload => { sent = payload; return []; } };
  const service = new UsersService(prisma, {}, recommendations, graph);
  service.findById = async id => users.find(u => u.id === id);
  return { service, queries, impressions, users, sent: () => sent };
}

test('recomienda amigos de amigos ordenados por amigos en común y completa con el resto', async () => {
  const f = fixture();
  const result = await f.service.getRecommendedFriends('me');
  assert.deepEqual(result.map(r => [r.id, r.mutualCount]), [['carla', 2], ['dani', 1], ['eva', 0]]);
  assert.deepEqual(f.queries[0].id.in, ['carla', 'dani']);
  assert.deepEqual(f.queries[1].id.notIn.sort(), ['ana', 'beto', 'carla', 'dani', 'me']);
  assert.equal(result[0].location, 'Cusco');
  assert.deepEqual(f.sent().user_features, { id: 'me', location: 'Cusco', tags: ['cafe'] });
  assert.equal(f.impressions.length, 3);
  assert.equal(f.impressions[0].tagSimilarity, 1);
  assert.equal(f.impressions[0].locationMatch, true);
  assert.equal(result[0].recommendationImpressionId, 'impression-0');
});

test('rota diariamente los perfiles fuera de la red de segundo grado', async () => {
  const f = fixture();
  for (let i = 0; i < 80; i++) {
    f.users.push({ id: `other-${String(i).padStart(2, '0')}`, name: `other-${i}`, profileType: 'personal', isVerified: false, posts: [] });
  }
  const originalNow = Date.now;
  const startOfDay = Date.UTC(2026, 0, 1);
  try {
    Date.now = () => startOfDay;
    const first = await f.service.getRecommendedFriends('me');
    Date.now = () => startOfDay + 86400000;
    const second = await f.service.getRecommendedFriends('me');
    const firstOthers = first.filter(person => person.id.startsWith('other-')).map(person => person.id);
    const secondOthers = second.filter(person => person.id.startsWith('other-')).map(person => person.id);
    assert.notDeepEqual(firstOthers, secondOthers);
  } finally {
    Date.now = originalNow;
  }
});

test('con Neo4j activo usa el grafo y descarta a quien ya es amigo en PostgreSQL', async () => {
  const graph = { enabled: true, friendsOfFriends: async () => new Map([['dani', 3], ['ana', 1]]) };
  const f = fixture(graph);
  const result = await f.service.getRecommendedFriends('me');
  assert.deepEqual(result.map(r => [r.id, r.mutualCount]), [['dani', 3], ['carla', 0], ['eva', 0]]);
});

test('si Neo4j falla, recomienda igual desde PostgreSQL', async () => {
  const graph = { enabled: true, friendsOfFriends: async () => { throw new Error('ServiceUnavailable'); } };
  const result = await fixture(graph).service.getRecommendedFriends('me');
  assert.deepEqual(result.map(r => [r.id, r.mutualCount]), [['carla', 2], ['dani', 1], ['eva', 0]]);
});

test('SocialGraphService traduce Cypher y sincroniza aristas ordenadas', async () => {
  const calls = [];
  const session = {
    run: async (cypher, params) => { calls.push([cypher, params]);
      return { records: [{ get: k => (k === 'id' ? 'carla' : { toNumber: () => 2 }) }] }; },
    executeWrite: async work => work({ run: async (cypher, params) => calls.push([cypher, params]) }),
    close: async () => {},
  };
  const prisma = { friendship: { findMany: async () => [{ requesterId: 'z', addresseeId: 'a' }] } };
  const graph = new SocialGraphService(prisma, { session: () => session, close: async () => {} });
  assert.equal(graph.enabled, true);
  assert.deepEqual([...(await graph.friendsOfFriends('me', 5))], [['carla', 2]]);
  assert.equal(await graph.sync(), 1);
  assert.deepEqual(calls.find(([c]) => c.includes('UNWIND'))[1].edges, [['a', 'z']]);
  assert.equal(new SocialGraphService(prisma).enabled, false);
});
