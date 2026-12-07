require('ts-node/register/transpile-only');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ValidationPipe } = require('@nestjs/common');
const { LocationCoordinatesDto } = require('../src/modules/users/dto/location-coordinates.dto');
const { LocationsController } = require('../src/modules/users/locations.controller');
const { JwtAuthGuard } = require('../src/modules/auth/jwt-auth.guard');

test('reverse endpoint validates points and returns a locally resolved address label', async () => {
  const pipe = new ValidationPipe({ whitelist: true, transform: true });
  const metadata = { type: 'body', metatype: LocationCoordinatesDto };
  await assert.rejects(pipe.transform({ latitude: 91, longitude: -77 }, metadata));
  await assert.rejects(pipe.transform({ latitude: -12, longitude: 'invalid' }, metadata));
  const point = await pipe.transform({ latitude: -12.1, longitude: -77.1 }, metadata);
  const controller = new LocationsController({
    reverseGeocode: async (latitude, longitude) => `${latitude}, ${longitude}`,
  });
  assert.deepEqual(await controller.reverse(point), { address: '-12.1, -77.1' });
  assert.ok(Reflect.getMetadata('__guards__', LocationsController).includes(JwtAuthGuard));
});
