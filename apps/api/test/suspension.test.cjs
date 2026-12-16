require('ts-node/register/transpile-only');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { UsersService } = require('../src/modules/users/users.service');
const { JwtStrategy } = require('../src/modules/auth/jwt.strategy');
const { AuthService } = require('../src/modules/auth/auth.service');
const { PERMANENT_BLOCK } = require('../src/modules/users/suspension');

const config = { getOrThrow: () => 'secret' };

test('el admin suspende, bloquea y levanta sanciones con datos validados', async () => {
  const users = { u1: { id: 'u1', role: 'USER' }, a1: { id: 'a1', role: 'ADMIN' } };
  let saved;
  const service = new UsersService({ user: {
    findUnique: async ({ where }) => users[where.id] ?? null,
    update: async ({ data }) => { saved = data; return data; },
  } });
  const before = Date.now();
  await service.updateUserByAdmin('u1', { sanction: { type: 'suspend', days: 7 } });
  const days = (saved.suspendedUntil - before) / 86400000;
  assert.ok(days > 6.99 && days < 7.01);
  await service.updateUserByAdmin('u1', { sanction: { type: 'block' } });
  assert.deepEqual(saved.suspendedUntil, PERMANENT_BLOCK);
  await service.updateUserByAdmin('u1', { sanction: { type: 'none' } });
  assert.equal(saved.suspendedUntil, null);
  for (const sanction of [{ type: 'suspend', days: 0 }, { type: 'suspend', days: 400 }, { type: 'suspend' }, { type: 'otra' }, null]) {
    await assert.rejects(service.updateUserByAdmin('u1', { sanction }), e => e.status === 400);
  }
  await assert.rejects(service.updateUserByAdmin('a1', { sanction: { type: 'block' } }), e => e.status === 400);
  await service.updateUserByAdmin('u1', { name: 'Solo nombre' });
  assert.equal('suspendedUntil' in saved, false);
});

test('una cuenta suspendida no puede iniciar sesión ni usar su token; al vencer, sí', async () => {
  const user = { id: 'u1', email: 'u@p.pe', role: 'USER', name: 'U', passwordHash: await bcrypt.hash('Clave123!', 4), suspendedUntil: new Date(Date.now() + 3600000) };
  const usersService = { findById: async () => user, findByEmailOrUsername: async () => user };
  const strategy = new JwtStrategy(usersService, config);
  const auth = new AuthService(usersService, { signAsync: async () => 'token' }, { recordLogin: async () => {} });
  await assert.rejects(strategy.validate({ sub: 'u1' }), e => e.status === 403 && /suspendida/.test(e.message));
  await assert.rejects(auth.login({ email: 'u@p.pe', password: 'Clave123!' }), e => e.status === 403);
  user.suspendedUntil = PERMANENT_BLOCK;
  await assert.rejects(strategy.validate({ sub: 'u1' }), e => /bloqueada/.test(e.message));
  user.suspendedUntil = new Date(Date.now() - 1000);
  assert.equal((await strategy.validate({ sub: 'u1' })).id, 'u1');
  assert.equal((await auth.login({ email: 'u@p.pe', password: 'Clave123!' })).accessToken, 'token');
});
