require('ts-node/register/transpile-only');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ValidationPipe } = require('@nestjs/common');
const { MarketplaceService } = require('../src/modules/marketplace/marketplace.service');
const { MarketplaceController } = require('../src/modules/marketplace/marketplace.controller');
const { CreateProductDto, CreateProductReviewDto, UpdateProductDto } = require('../src/modules/marketplace/dto/product.dto');
const { JwtAuthGuard } = require('../src/modules/auth/jwt-auth.guard');
const product = { id: 'product-1', name: 'Real item', price: 10, image: null, deliveryOptions: ['shipping'], createdAt: new Date(1000),
  store: 'Stale name', isVerified: true, sellerId: 'alice', seller: {
    name: 'Alice', isVerified: false, businessAddress: 'Av. Central 123', businessLatitude: -12.1, businessLongitude: -77.1,
  } };
test('empty database produces an empty marketplace, with no demo fallback', async () => {
  const service = new MarketplaceService({ product: { findMany: async () => [] } });
  assert.deepEqual(await service.list(), []);
});
test('listing uses the actual seller profile, never cached store or verification', async () => {
  const service = new MarketplaceService({ product: { findMany: async () => [product] } });
  const [result] = await service.list();
  assert.equal(result.store, 'Alice'); assert.equal(result.isVerified, false);
  assert.equal(result.createdAt, 1000); assert.equal(result.seller, undefined);
  assert.equal(result.pickupAddress, null);
  assert.equal(result.locationAddress, 'Av. Central 123');
});
test('create takes the seller from authentication and writes to Prisma', async () => {
  let written;
  const service = new MarketplaceService({
    user: { findUnique: async () => ({
      name: 'Alice', isVerified: false, profileType: 'business', businessAddress: 'Av. Central 123',
      businessLatitude: -12.1, businessLongitude: -77.1,
    }) },
    friendship: { findMany: async () => [] },
    product: { create: async query => { written = query.data; return product; } },
  });
  await new MarketplaceController(service).create({ user: { userId: 'alice' } }, {
    name: 'Real item', description: '', price: 10, category: 'Other', district: 'Lima', deliveryOptions: ['shipping'], sellerId: 'bob', isVerified: true,
  });
  assert.equal(written.sellerId, 'alice'); assert.equal(written.isVerified, false);
  assert.equal(written.contactPhone, null); assert.equal(written.image, null);
  assert.deepEqual(written.deliveryOptions, ['shipping']);
});
test('status changes and deletion require ownership in the database query', async () => {
  const queries = [];
  const reject = async query => { queries.push(query); return { count: 0 }; };
  const service = new MarketplaceService({ user: { findUnique: async () => ({ profileType: 'business' }) }, product: { updateMany: reject, deleteMany: reject } });
  await assert.rejects(service.status('bob', 'product-1', 'Reservado'), error => error.status === 404);
  await assert.rejects(service.remove('bob', 'product-1'), error => error.status === 404);
  assert.ok(queries.every(query => query.where.sellerId === 'bob' && query.where.id === 'product-1'));
});
test('product updates change only editable fields and are scoped to the authenticated owner', async () => {
  let updateQuery;
  const service = new MarketplaceService({
    user: { findUnique: async () => ({ profileType: 'business' }) },
    product: {
      updateMany: async query => { updateQuery = query; return { count: 1 }; },
      findUnique: async () => ({ ...product, name: 'Updated item', image: null, seller: { name: 'Alice', isVerified: true }, _count: { orders: 0 } }),
    },
  });
  const updated = await service.update('alice', 'product-1', { name: 'Updated item', image: null });
  assert.deepEqual(updateQuery.where, { id: 'product-1', sellerId: 'alice' });
  assert.deepEqual(updateQuery.data, { name: 'Updated item', image: null });
  assert.equal(updated.name, 'Updated item');
});
test('product updates reject empty patches, non-owners and non-business accounts', async () => {
  const service = new MarketplaceService({
    user: { findUnique: async () => ({ profileType: 'business' }) },
    product: { updateMany: async () => ({ count: 0 }) },
  });
  await assert.rejects(service.update('alice', 'product-1', {}), error => error.status === 400);
  await assert.rejects(service.update('alice', 'product-1', { name: 'Updated item' }), error => error.status === 404);
  const personal = new MarketplaceService({ user: { findUnique: async () => ({ profileType: 'personal' }) } });
  await assert.rejects(personal.update('alice', 'product-1', { name: 'Updated item' }), error => error.status === 403);
});
test('API guards and DTO reject forged ownership and invalid prices', async () => {
  assert.ok(Reflect.getMetadata('__guards__', MarketplaceController).includes(JwtAuthGuard));
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  const valid = { name: 'Real item', description: '', price: 10, category: 'Other', district: 'Lima', deliveryOptions: ['shipping'] };
  for (const change of [{ sellerId: 'bob' }, { isVerified: true }, { price: -1 }, { price: 10.123 }, { district: 'Callao' }, { deliveryOptions: [] }, { deliveryOptions: ['pickup', 'pickup'] }, { deliveryOptions: ['courier'] }]) {
    await assert.rejects(pipe.transform({ ...valid, ...change }, { type: 'body', metatype: CreateProductDto }));
  }
  await assert.rejects(pipe.transform({ sellerId: 'bob' }, { type: 'body', metatype: UpdateProductDto }));
  await assert.rejects(pipe.transform({ price: -1 }, { type: 'body', metatype: UpdateProductDto }));
  await assert.rejects(pipe.transform({ deliveryOptions: [] }, { type: 'body', metatype: UpdateProductDto }));
  await assert.rejects(pipe.transform({ deliveryOptions: null }, { type: 'body', metatype: UpdateProductDto }));
  await assert.rejects(pipe.transform({ district: 'Callao' }, { type: 'body', metatype: UpdateProductDto }));
});

test('Lima marketplace district options include all 43 metropolitan districts', () => {
  const { LIMA_DISTRICTS } = require('../src/modules/marketplace/districts');
  assert.equal(LIMA_DISTRICTS.length, 43);
  assert.ok(LIMA_DISTRICTS.includes('Ancón'));
  assert.ok(LIMA_DISTRICTS.includes('Villa María del Triunfo'));
});

test('review DTO accepts half-star ratings from 0.5 through 5 and optional comments', async () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  for (const rating of [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5]) {
    await pipe.transform({ rating }, { type: 'body', metatype: CreateProductReviewDto });
  }
  for (const rating of [0, 0.25, 5.5, 6]) {
    await assert.rejects(pipe.transform({ rating }, { type: 'body', metatype: CreateProductReviewDto }));
  }
  await assert.rejects(pipe.transform({ rating: 4, comment: 'x'.repeat(2001) }, { type: 'body', metatype: CreateProductReviewDto }));
});

test('personal users can create one review per product, but cannot review their own offers', async () => {
  let written;
  const service = new MarketplaceService({
    user: { findUnique: async () => ({ profileType: 'personal' }) },
    product: { findUnique: async () => ({ id: 'product-1', sellerId: 'seller-1' }) },
    productReview: {
      findUnique: async () => null,
      create: async ({ data }) => { written = data; return data; },
    },
  });
  const result = await service.createReview('buyer-1', 'product-1', { rating: 4.5, comment: '  Muy bueno  ' });
  assert.deepEqual(written, { productId: 'product-1', userId: 'buyer-1', rating: 4.5, comment: 'Muy bueno' });
  assert.equal(result.rating, 4.5);

  const duplicate = new MarketplaceService({
    user: { findUnique: async () => ({ profileType: 'personal' }) },
    product: { findUnique: async () => ({ id: 'product-1', sellerId: 'seller-1' }) },
    productReview: { findUnique: async () => ({ id: 'review-1' }), create: async () => assert.fail('duplicate review must not be created') },
  });
  await assert.rejects(duplicate.createReview('buyer-1', 'product-1', { rating: 3 }), error => error.status === 400);

  const ownOffer = new MarketplaceService({
    user: { findUnique: async () => ({ profileType: 'personal' }) },
    product: { findUnique: async () => ({ id: 'product-1', sellerId: 'buyer-1' }) },
    productReview: { create: async () => assert.fail('seller must not review own product') },
  });
  await assert.rejects(ownOffer.createReview('buyer-1', 'product-1', { rating: 3 }), error => error.status === 403);
});

test('review listing includes aggregate rating, author and current user review', async () => {
  const row = {
    id: 'review-1', productId: 'product-1', userId: 'buyer-1', rating: 4.5, comment: 'Great',
    createdAt: new Date(1000), user: { id: 'buyer-1', name: 'Buyer', avatar: null },
  };
  const service = new MarketplaceService({
    product: { findUnique: async () => product },
    order: { findMany: async ({ where }) => (where.status === 'COMPLETED' && where.productId === 'product-1' && where.buyerId.in.includes('buyer-1') ? [{ buyerId: 'buyer-1' }] : []) },
    productReview: {
      findMany: async () => [row],
      aggregate: async () => ({ _avg: { rating: 4.5 }, _count: { _all: 1 } }),
      findUnique: async () => ({ id: 'review-1', userId: 'buyer-1', rating: 4.5 }),
    },
  });
  const result = await service.reviews('buyer-1', 'product-1');
  assert.equal(result.averageRating, 4.5);
  assert.equal(result.total, 1);
  assert.deepEqual(result.reviews[0].author, { id: 'buyer-1', name: 'Buyer', avatar: null });
  assert.equal(result.reviews[0].verifiedPurchase, true);
  assert.equal(result.currentReview.id, 'review-1');
});

test('review updates and deletion are scoped to the authenticated reviewer', async () => {
  let updateQuery;
  let deleteQuery;
  const service = new MarketplaceService({
    user: { findUnique: async () => ({ profileType: 'personal' }) },
    product: { findUnique: async () => ({ id: 'product-1', sellerId: 'seller-1' }) },
    productReview: {
      updateMany: async query => { updateQuery = query; return { count: 1 }; },
      findUnique: async () => ({ productId: 'product-1', userId: 'buyer-1', rating: 2.5, comment: 'Retocado' }),
      deleteMany: async query => { deleteQuery = query; return { count: 1 }; },
    },
  });
  await service.updateReview('buyer-1', 'product-1', { rating: 2.5, comment: 'Retocado' });
  await service.updateReview('buyer-1', 'product-1', { rating: 3, comment: '' });
  await service.deleteReview('buyer-1', 'product-1');
  assert.deepEqual(updateQuery.where, { productId: 'product-1', userId: 'buyer-1' });
  assert.deepEqual(updateQuery.data, { rating: 3, comment: null });
  assert.deepEqual(deleteQuery, { where: { productId: 'product-1', userId: 'buyer-1' } });
});

test('local pickup requires the seller address and publishes it only for pickup products', async () => {
  let created;
  const service = new MarketplaceService({
    user: { findUnique: async () => ({
      name: 'Alice', isVerified: true, profileType: 'business', businessAddress: 'Av. Central 123',
      businessLatitude: -12.1, businessLongitude: -77.1,
    }) },
    friendship: { findMany: async () => [] },
    product: { create: async query => {
      created = query.data;
      return { ...product, ...query.data, seller: { ...product.seller, businessAddress: 'Av. Central 123' } };
    } },
  });
  const result = await service.create('alice', {
    name: 'Local product', description: '', price: 10, category: 'Other', district: 'Lima', deliveryOptions: ['pickup', 'shipping'],
  });
  assert.deepEqual(created.deliveryOptions, ['pickup', 'shipping']);
  assert.equal(result.pickupAddress, 'Av. Central 123');
  assert.equal(result.locationAddress, 'Av. Central 123');

  const noAddress = new MarketplaceService({
    user: { findUnique: async () => ({ name: 'Alice', isVerified: true, profileType: 'business', businessAddress: null }) },
    product: { create: async () => assert.fail('product must not be created without a pickup address') },
  });
  await assert.rejects(noAddress.create('alice', {
    name: 'Local product', description: '', price: 10, category: 'Other', district: 'Lima', deliveryOptions: ['pickup'],
  }), error => error.status === 400);
  await assert.rejects(noAddress.update('alice', 'product-1', { deliveryOptions: ['pickup'] }), error => error.status === 400);
});

test('service listings require business hours and include them in the offer', async () => {
  let written;
  const service = new MarketplaceService({
    user: { findUnique: async () => ({
      name: 'Alice', isVerified: true, profileType: 'business',
      businessAddress: 'Av. Central 123', businessLatitude: -12.1, businessLongitude: -77.1,
      businessHours: 'Lun-vie 9:00-18:00',
    }) },
    friendship: { findMany: async () => [] },
    product: { create: async query => {
      written = query.data;
      return {
        ...product, ...query.data,
        seller: {
          ...product.seller, businessAddress: 'Av. Central 123', businessLatitude: -12.1,
          businessLongitude: -77.1, businessHours: 'Lun-vie 9:00-18:00',
        },
      };
    } },
  });
  const result = await service.create('alice', {
    name: 'Servicio de reparación', description: '', price: 10,
    category: 'Servicios', district: 'Lima', deliveryOptions: ['shipping'],
  });
  assert.equal(written.category, 'Servicios');
  assert.equal(result.serviceHours, 'Lun-vie 9:00-18:00');

  const noHours = new MarketplaceService({
    user: { findUnique: async () => ({
      name: 'Alice', isVerified: true, profileType: 'business', businessHours: null,
    }) },
    product: { create: async () => assert.fail('service must not be created without business hours') },
  });
  await assert.rejects(noHours.create('alice', {
    name: 'Servicio de reparación', description: '', price: 10,
    category: 'Servicios', district: 'Lima', deliveryOptions: ['shipping'],
  }), error => error.status === 400);
  await assert.rejects(noHours.update('alice', 'product-1', { category: 'Servicios' }), error => error.status === 400);
});

test('personal accounts cannot create, change status or delete products, even their legacy products', async () => {
  const service = new MarketplaceService({ user: { findUnique: async () => ({ profileType: 'personal' }) } });
  for (const operation of [() => service.create('alice', {}), () => service.update('alice', 'legacy', { name: 'Updated' }), () => service.status('alice', 'legacy', 'Reservado'), () => service.remove('alice', 'legacy')]) {
    await assert.rejects(operation(), error => error.status === 403);
  }
});

test('marketplace hides legacy personal sellers from listing and direct access', async () => {
  const service = new MarketplaceService({ product: {
    findMany: async query => { assert.equal(query.where.seller.profileType, 'business'); return []; },
    findUnique: async query => { assert.equal(query.where.seller.profileType, 'business'); return null; },
  } });
  assert.deepEqual(await service.list(), []);
  await assert.rejects(service.find('legacy'), error => error.status === 404);
});

const { PostsService } = require('../src/modules/posts/posts.service');
test('personal accounts cannot attach commercial offers using either payload field', async () => {
  const service = new PostsService({ user: { findUnique: async () => ({ profileType: 'personal' }) } });
  for (const payload of [{ hasProduct: true }, { productId: 'p' }]) {
    await assert.rejects(service.create({ authorId: 'alice', ...payload }), error => error.status === 403);
  }
});

test('business offers require a real product owned by the authenticated business', async () => {
  const service = new PostsService({
    user: { findUnique: async () => ({ profileType: 'business' }) },
    product: { findFirst: async query => { assert.deepEqual(query.where, { id: 'foreign', sellerId: 'store' }); return null; } },
  });
  await assert.rejects(service.create({ authorId: 'store', hasProduct: true }), error => error.status === 400);
  await assert.rejects(service.create({ authorId: 'store', productId: 'foreign' }), error => error.status === 403);
});


test('business offer snapshots its own product instead of fabricating commercial data', async () => {
  const author = { id: 'store', name: 'Store', profileType: 'business' };
  let written;
  const service = new PostsService({
    user: { findUnique: async () => author },
    product: { findFirst: async () => ({ name: 'My item', price: 27, status: 'Disponible', description: 'Real details', image: null }) },
    friendship: { findMany: async () => [] },
    post: { create: async ({ data }) => { written = data; return { ...data, id: 'post', author, createdAt: new Date() }; } },
  });
  const result = await service.create({ authorId: 'store', content: 'Offer', productId: 'mine' });
  assert.equal(written.productName, 'My item');
  assert.equal(result.linkedProduct.price, 27);
  assert.equal(result.linkedProduct.details, 'Real details');
});

const { UsersService } = require('../src/modules/users/users.service');
test('public registration separates profile type from role and ignores supplied privileges', async () => {
  for (const profileType of ['personal', 'business']) {
    let written;
    const service = new UsersService({ user: {
      findUnique: async () => null,
      create: async ({ data }) => { written = data; return data; },
    } });
    await service.create({ name: 'Account', email: 'account@example.com', password: 'Password123', profileType, role: 'ADMIN' });
    assert.equal(written.role, 'USER');
    assert.equal(written.profileType, profileType);
  }
});
