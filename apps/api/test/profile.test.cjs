require('ts-node/register/transpile-only');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ValidationPipe, ConflictException } = require('@nestjs/common');
const { UpdateProfileDto } = require('../src/modules/users/dto/update-profile.dto');
const { UsersService } = require('../src/modules/users/users.service');
const { UsersController } = require('../src/modules/users/users.controller');
const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
const validate = body => pipe.transform(body, { type: 'body', metatype: UpdateProfileDto });
test('normalizes profile fields and allows removing a photo', async () => {
  const result = await validate({ name: ' Alice ', email: ' ALICE@example.com ', avatar: '', businessAddress: '  Av. Central 123  ', businessHours: '  Lun-vie 9:00-18:00  ' });
  assert.equal(result.name, 'Alice');
  assert.equal(result.email, 'alice@example.com');
  assert.equal(result.avatar, null);
  assert.equal(result.businessAddress, 'Av. Central 123');
  assert.equal(result.businessHours, 'Lun-vie 9:00-18:00');
  assert.equal((await validate({ name: 'Alice', email: 'alice@example.com', businessAddress: ' ' })).businessAddress, null);
});
test('rejects blank names, invalid emails, unsafe avatar URLs and privilege edits', async () => {
  const valid = { name: 'Alice', email: 'alice@example.com', avatar: null };
  for (const change of [{ name: '  ' }, { email: 'invalid' }, { avatar: 'javascript:alert(1)' }, { role: 'ADMIN' }, { id: 'other-user' }]) {
    await assert.rejects(validate({ ...valid, ...change }));
  }
});
test('updates only the authenticated profile and never selects the password hash', async () => {
  let query;
  const service = new UsersService({ user: { update: async args => { query = args; return { id: 'alice' }; } } });
  await new UsersController(service).updateProfile({ user: { userId: 'alice' } }, { name: 'New name', email: 'alice@example.com', avatar: null });
  assert.deepEqual(query.where, { id: 'alice' });
  assert.equal(query.select.passwordHash, undefined);
  assert.equal(query.data.role, undefined);
});
test('duplicate email returns a conflict without changing the profile', async () => {
  const service = new UsersService({ user: { update: async () => { throw { code: 'P2002' }; } } });
  await assert.rejects(service.updateProfile('alice', { name: 'Alice', email: 'taken@example.com' }), ConflictException);
});

test('accepts uploaded avatar URLs on localhost and local IP addresses', async () => {
  for (const host of ['localhost:3001', '127.0.0.1:3001', 'api.example.com']) {
    const avatar = `http://${host}/api/v1/storage/images/avatar/user-1/123.webp`;
    const result = await validate({ name: 'Alice', email: 'alice@example.com', avatar });
    assert.equal(result.avatar, avatar);
  }
});

test('business address can only be set by business accounts', async () => {
  const { ForbiddenException } = require('@nestjs/common');
  let update;
  const service = new UsersService({
    user: {
      findUnique: async () => ({ profileType: 'business' }),
      update: async args => { update = args; return { id: 'alice' }; },
    },
  });
  await service.updateProfile('alice', { name: 'Alice', email: 'alice@example.com', businessAddress: 'Av. Central 123', businessHours: 'Lun-vie 9:00-18:00' });
  assert.equal(update.data.businessAddress, 'Av. Central 123');
  assert.equal(update.data.businessLatitude, undefined);
  assert.equal(update.data.businessHours, 'Lun-vie 9:00-18:00');
  assert.equal(update.select.businessAddress, true);
  assert.equal(update.select.businessHours, true);

  const personal = new UsersService({
    user: { findUnique: async () => ({ profileType: 'personal' }) },
  });
  await assert.rejects(
    personal.updateProfile('alice', { name: 'Alice', email: 'alice@example.com', businessAddress: 'Av. Central 123' }),
    ForbiddenException,
  );
});

test('saves paired business map coordinates and rejects partial points', async () => {
  let update;
  const service = new UsersService({
    user: {
      findUnique: async () => ({
        profileType: 'business', businessAddress: null, businessLatitude: null, businessLongitude: null,
      }),
      update: async args => { update = args; return { id: 'alice' }; },
    },
  });
  await service.updateProfile('alice', {
    name: 'Alice', email: 'alice@example.com', businessAddress: 'Av. Central 123',
    businessLatitude: -12.1, businessLongitude: -77.1,
  });
  assert.equal(update.data.businessLatitude, -12.1);
  assert.equal(update.data.businessLongitude, -77.1);
  await assert.rejects(service.updateProfile('alice', {
    name: 'Alice', email: 'alice@example.com', businessLatitude: -12.1,
  }), /punto completo/);
});

test('business address cannot be removed while products offer local pickup', async () => {
  const { BadRequestException } = require('@nestjs/common');
  const service = new UsersService({
    user: {
      findUnique: async () => ({ profileType: 'business' }),
    },
    product: { count: async query => {
      assert.deepEqual(query.where, { sellerId: 'alice', deliveryOptions: { hasSome: ['pickup', 'shipping'] } });
      return 1;
    } },
  });
  await assert.rejects(
    service.updateProfile('alice', { name: 'Alice', email: 'alice@example.com', businessAddress: null }),
    BadRequestException,
  );
});

test('business hours cannot be removed while service listings exist', async () => {
  const { BadRequestException } = require('@nestjs/common');
  const service = new UsersService({
    user: { findUnique: async () => ({ profileType: 'business' }) },
    product: { count: async query => {
      assert.deepEqual(query.where, { sellerId: 'alice', category: 'Servicios' });
      return 1;
    } },
  });
  await assert.rejects(
    service.updateProfile('alice', { name: 'Alice', email: 'alice@example.com', businessHours: null }),
    BadRequestException,
  );
});

test('business phone: validated, saved only by businesses and removable', async () => {
  const { ForbiddenException } = require('@nestjs/common');
  const base = { name: 'Tienda', email: 'tienda@example.com' };
  assert.equal((await validate({ ...base, businessPhone: ' +51 987-654-321 ' })).businessPhone, '+51 987-654-321');
  assert.equal((await validate({ ...base, businessPhone: '987654321' })).businessPhone, '987654321');
  assert.equal((await validate({ ...base, businessPhone: '  ' })).businessPhone, null);
  for (const businessPhone of ['abc123456', '12', '<script>', '+51 987 654 321 000 000 0']) {
    await assert.rejects(validate({ ...base, businessPhone }));
  }
  let update;
  const service = new UsersService({ user: {
    findUnique: async () => ({ profileType: 'business' }),
    update: async args => { update = args; return { id: 'tienda' }; },
  } });
  await service.updateProfile('tienda', { ...base, businessPhone: '987654321' });
  assert.equal(update.data.businessPhone, '987654321');
  assert.equal(update.select.businessPhone, true);
  await service.updateProfile('tienda', { ...base, businessPhone: null });
  assert.equal(update.data.businessPhone, null);
  const personal = new UsersService({ user: { findUnique: async () => ({ profileType: 'personal' }) } });
  await assert.rejects(personal.updateProfile('ana', { ...base, businessPhone: '987654321' }), ForbiddenException);
});

test('business RUC: 11 digits with a valid prefix, saved only by businesses and removable', async () => {
  const { ForbiddenException } = require('@nestjs/common');
  const base = { name: 'Tienda', email: 'tienda@example.com' };
  assert.equal((await validate({ ...base, businessRuc: ' 20123456789 ' })).businessRuc, '20123456789');
  assert.equal((await validate({ ...base, businessRuc: '' })).businessRuc, null);
  for (const businessRuc of ['2012345678', '201234567890', '30123456789', '20-12345678', 'abcdefghijk']) {
    await assert.rejects(validate({ ...base, businessRuc }));
  }
  let update;
  const service = new UsersService({ user: {
    findUnique: async () => ({ profileType: 'business' }),
    update: async args => { update = args; return { id: 'tienda' }; },
  } });
  await service.updateProfile('tienda', { ...base, businessRuc: '10456789012' });
  assert.equal(update.data.businessRuc, '10456789012');
  assert.equal(update.select.businessRuc, true);
  await service.updateProfile('tienda', { ...base, businessRuc: null });
  assert.equal(update.data.businessRuc, null);
  const personal = new UsersService({ user: { findUnique: async () => ({ profileType: 'personal' }) } });
  await assert.rejects(personal.updateProfile('ana', { ...base, businessRuc: '20123456789' }), ForbiddenException);
});
