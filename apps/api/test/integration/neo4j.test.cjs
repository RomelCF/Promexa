require('ts-node/register/transpile-only');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const neo4j = require('neo4j-driver');
const { SocialGraphService } = require('../../src/modules/recommendations/social-graph.service');

const uri = process.env.NEO4J_TEST_URI;

test('sync + amigos de amigos contra un Neo4j real', { skip: !uri && 'NEO4J_TEST_URI no definido' }, async () => {
  const driver = neo4j.driver(uri, neo4j.auth.basic(process.env.NEO4J_USER || 'neo4j', process.env.NEO4J_PASSWORD || ''));
  let edges = [['me', 'ana'], ['me', 'beto'], ['ana', 'carla'], ['beto', 'carla'], ['ana', 'dani']];
  const prisma = { friendship: { findMany: async () => edges.map(([requesterId, addresseeId]) => ({ requesterId, addresseeId })) } };
  const graph = new SocialGraphService(prisma, driver);
  try {
    assert.equal(await graph.sync(), 5);
    assert.deepEqual([...(await graph.friendsOfFriends('me', 10))], [['carla', 2], ['dani', 1]]);

    // Se elimina una amistad en PostgreSQL: el siguiente sync la quita del grafo.
    edges = edges.filter(([a, b]) => !(a === 'ana' && b === 'dani'));
    await graph.sync();
    assert.deepEqual([...(await graph.friendsOfFriends('me', 10))], [['carla', 2]]);
  } finally {
    await graph.onApplicationShutdown();
  }
});
