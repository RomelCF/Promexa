// Pruebas de caracterización (golden master) de UsersService.getRecommendedFriends.
// No dicen si el comportamiento es "correcto": fijan lo que el código legado hacía el 18-12-2026,
// antes de extraerlo a su propia clase. Si una de estas pruebas falla, el comportamiento cambió.
// Para regenerar el golden master tras un cambio intencional: GOLDEN=print node --test test/recommendations.characterization.test.cjs
require('ts-node/register/transpile-only');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { UsersService } = require('../src/modules/users/users.service');

const DAY = Date.UTC(2026, 11, 18);

// Red: me - ana, me - beto (aceptadas); ana - carla, beto - carla, ana - dani, beto - gina (aceptadas);
// fer -> me (pendiente, recibida), me -> eva (pendiente, enviada). hugo es verificado sin conexiones.
function fixture(mlResponse) {
  const user = (id, extra = {}) => ({ id, name: id.toUpperCase(), email: `${id}@demo.test`, avatar: null,
    profileType: 'personal', isVerified: false, role: 'USER', posts: [], ...extra });
  const users = [
    user('me'), user('ana'), user('beto'),
    user('carla', { isVerified: true, posts: [{ tags: ['Cafe', 'arte'], location: 'Miraflores, Lima' }] }),
    user('dani', { posts: [{ tags: ['musica'], location: null }] }),
    user('eva', { posts: [{ tags: ['cafe'], location: 'Surco' }] }),
    user('fer'), user('gina', { posts: [{ tags: [], location: 'Miraflores' }] }),
    user('hugo', { isVerified: true }),
    user('tienda', { profileType: 'business' }),
  ];
  const rows = [['me', 'ana'], ['me', 'beto'], ['ana', 'carla'], ['beto', 'carla'], ['ana', 'dani'], ['beto', 'gina']]
    .map(([requesterId, addresseeId], i) => ({ id: `f${i}`, requesterId, addresseeId, status: 'ACCEPTED' }))
    .concat([{ id: 'p1', requesterId: 'fer', addresseeId: 'me', status: 'PENDING' },
             { id: 'p2', requesterId: 'me', addresseeId: 'eva', status: 'PENDING' }]);
  const matches = (row, where) => (!where.status || row.status === where.status) &&
    where.OR.some(c => Object.entries(c).every(([k, v]) => (v.in ? v.in.includes(row[k]) : row[k] === v)));
  const calls = { ml: null, impressions: [] };
  const prisma = {
    friendship: { findMany: async ({ where }) => rows.filter(row => matches(row, where)) },
    user: {
      findMany: async ({ where, take, skip = 0 }) => {
        const found = users.filter(u => u.profileType === 'personal' &&
          (where.id.in ? where.id.in.includes(u.id) : !where.id.notIn.includes(u.id)));
        found.sort((a, b) => a.id.localeCompare(b.id));
        return take ? found.slice(skip, skip + take) : found;
      },
      count: async ({ where }) => users.filter(u => u.profileType === 'personal' && !where.id.notIn.includes(u.id)).length,
    },
    post: { findMany: async () => [{ tags: ['cafe', 'Arte'], location: null }, { tags: ['cafe'], location: 'Miraflores' }] },
    recommendationImpression: {
      createManyAndReturn: async ({ data }) => {
        calls.impressions.push(...data);
        return data.map((item, i) => ({ id: `imp-${i}`, candidateId: item.candidateId }));
      },
    },
  };
  const recommendations = { recommend: async payload => { calls.ml = payload; return mlResponse; } };
  const service = new UsersService(prisma, {}, recommendations);
  service.findById = async id => users.find(u => u.id === id);
  return { service, calls };
}

async function run(mlResponse, viewer = 'me') {
  const realNow = Date.now;
  Date.now = () => DAY;
  try {
    const f = fixture(mlResponse);
    const result = await f.service.getRecommendedFriends(viewer);
    return { result, ml: f.calls.ml, impressions: f.calls.impressions };
  } finally {
    Date.now = realNow;
  }
}

function check(name, actual, golden) {
  if (process.env.GOLDEN === 'print') console.log(`--- ${name}\n${JSON.stringify(actual, null, 2)}`);
  else assert.deepEqual(JSON.parse(JSON.stringify(actual)), golden);
}

test('caracterización: ml-service caído (respuesta vacía) → puntaje heurístico', async () => {
  const { result, ml, impressions } = await run([]);
  check('heuristica.result', result.map(r => [r.id, r.mutualCount, r.affinityScore, r.recommendationReason,
    r.relationshipStatus, r.friendshipId ?? null, r.modelVersion, r.modelMode, r.recommendationImpressionId]), [
    ['carla', 2, 95, '2 amigos en común · Afinidad en red', 'NONE', null, 'promexa-heuristic-v1', 'cold_start', 'imp-0'],
    ['dani', 1, 75, '1 amigo en común · Afinidad en red', 'NONE', null, 'promexa-heuristic-v1', 'cold_start', 'imp-1'],
    ['gina', 1, 75, '1 amigo en común · Afinidad en red', 'NONE', null, 'promexa-heuristic-v1', 'cold_start', 'imp-2'],
    ['hugo', 0, 75, 'Perfil verificado en la comunidad', 'NONE', null, 'promexa-heuristic-v1', 'cold_start', 'imp-5'],
    ['eva', 0, 65, 'Conexión recomendada en tu red', 'REQUEST_SENT', 'p2', 'promexa-heuristic-v1', 'cold_start', 'imp-3'],
    ['fer', 0, 65, 'Conexión recomendada en tu red', 'REQUEST_RECEIVED', 'p1', 'promexa-heuristic-v1', 'cold_start', 'imp-4'],
  ]);
  check('heuristica.ml', ml, {
    user_id: 'me', limit: 15,
    user_features: { id: 'me', location: 'Miraflores', tags: ['cafe', 'Arte'] },
    candidates: [
      { id: 'carla', name: 'CARLA', avatar: null, profile_type: 'personal', is_verified: true, location: 'Miraflores, Lima', mutual_count: 2, tags: ['Cafe', 'arte'] },
      { id: 'dani', name: 'DANI', avatar: null, profile_type: 'personal', is_verified: false, mutual_count: 1, tags: ['musica'] },
      { id: 'gina', name: 'GINA', avatar: null, profile_type: 'personal', is_verified: false, location: 'Miraflores', mutual_count: 1, tags: [] },
      { id: 'eva', name: 'EVA', avatar: null, profile_type: 'personal', is_verified: false, location: 'Surco', mutual_count: 0, tags: ['cafe'] },
      { id: 'fer', name: 'FER', avatar: null, profile_type: 'personal', is_verified: false, mutual_count: 0, tags: [] },
      { id: 'hugo', name: 'HUGO', avatar: null, profile_type: 'personal', is_verified: true, mutual_count: 0, tags: [] },
    ],
  });
  check('heuristica.impressions', impressions.map(i => [i.candidateId, i.mutualCount, i.tagSimilarity, i.locationMatch, i.isVerified]), [
    ['carla', 2, 1, true, true],
    ['dani', 1, 0, false, false],
    ['gina', 1, 0, true, false],
    ['eva', 0, 0.5, false, false],
    ['fer', 0, 0, false, false],
    ['hugo', 0, 0, false, true],
  ]);
});

test('caracterización: ml-service responde para algunos candidatos → mezcla modelo y heurística', async () => {
  const { result, impressions } = await run([
    { id: 'fer', score: 99, recommendation_reason: 'Modelo: alta probabilidad', model_version: 'lr-abc123', model_mode: 'trained' },
    { id: 'carla', score: 40, recommendation_reason: 'Modelo: baja probabilidad', model_version: 'lr-abc123', model_mode: 'trained' },
  ]);
  check('mixto.result', result.map(r => [r.id, r.affinityScore, r.modelVersion, r.modelMode]), [
    ['fer', 99, 'lr-abc123', 'trained'],
    ['dani', 75, 'promexa-heuristic-v1', 'cold_start'],
    ['gina', 75, 'promexa-heuristic-v1', 'cold_start'],
    ['hugo', 75, 'promexa-heuristic-v1', 'cold_start'],
    ['eva', 65, 'promexa-heuristic-v1', 'cold_start'],
    ['carla', 40, 'lr-abc123', 'trained'],
  ]);
  check('mixto.impressions', impressions.map(i => [i.candidateId, i.modelVersion, i.modelMode]), [
    ['carla', 'lr-abc123', 'trained'],
    ['dani', 'promexa-heuristic-v1', 'cold_start'],
    ['gina', 'promexa-heuristic-v1', 'cold_start'],
    ['eva', 'promexa-heuristic-v1', 'cold_start'],
    ['fer', 'lr-abc123', 'trained'],
    ['hugo', 'promexa-heuristic-v1', 'cold_start'],
  ]);
});

test('caracterización: un negocio no recibe sugerencias de amistad ni llama al modelo', async () => {
  const { result, ml, impressions } = await run([], 'tienda');
  check('negocio', { result, ml, impressions: impressions.length }, { result: [], ml: null, impressions: 0 });
});
