require('ts-node/register/transpile-only');
require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { RouteEstimator } = require('../src/modules/orders/route-estimator');

function withMapEnvironment(callback) {
  const previous = {
    nominatim: process.env.NOMINATIM_BASE_URL,
    osrm: process.env.OSRM_BASE_URL,
  };
  process.env.NOMINATIM_BASE_URL = 'http://localhost:8080';
  process.env.OSRM_BASE_URL = 'http://localhost:5000';
  return Promise.resolve()
    .then(callback)
    .finally(() => {
      if (previous.nominatim === undefined) delete process.env.NOMINATIM_BASE_URL;
      else process.env.NOMINATIM_BASE_URL = previous.nominatim;
      if (previous.osrm === undefined) delete process.env.OSRM_BASE_URL;
      else process.env.OSRM_BASE_URL = previous.osrm;
    });
}

test('calcula la ruta solo con servicios locales y normaliza distancia y duración', async t => {
  await withMapEnvironment(async () => {
    const requests = [];
    t.mock.method(globalThis, 'fetch', async input => {
      const url = new URL(input);
      requests.push(url);
      if (url.port === '8080') {
        return { ok: true, json: async () => [{ lat: '-12.1', lon: '-77.1' }] };
      }
      if (url.port === '5000') {
        return { ok: true, json: async () => ({ routes: [{ distance: 12345, duration: 121 }] }) };
      }
      throw new Error('Unexpected non-local map request');
    });

    const result = await new RouteEstimator().estimate('Origen', 'Destino');
    assert.deepEqual(result, { distanceKm: 12.3, durationMinutes: 3 });
    assert.equal(requests.filter(url => url.port === '8080').length, 2);
    assert.equal(requests.filter(url => url.port === '5000').length, 1);
    assert.ok(requests.every(url => ['localhost'].includes(url.hostname)));
  });
});

test('rechaza un servicio de rutas remoto sin hacer la solicitud', async t => {
  await withMapEnvironment(async () => {
    const requests = [];
    process.env.OSRM_BASE_URL = 'https://router.example.com';
    t.mock.method(globalThis, 'fetch', async input => {
      requests.push(new URL(input));
      return { ok: true, json: async () => [{ lat: '-12.1', lon: '-77.1' }] };
    });

    await assert.rejects(new RouteEstimator().estimate('Origen', 'Destino'), error => error.status === 503);
    assert.equal(requests.length, 2);
    assert.ok(requests.every(url => url.hostname === 'localhost'));
  });
});

test('calcula rutas con coordenadas seleccionadas sin volver a geocodificarlas', async t => {
  await withMapEnvironment(async () => {
    let routeUrl;
    t.mock.method(globalThis, 'fetch', async input => {
      routeUrl = new URL(input);
      return { ok: true, json: async () => ({ routes: [{ distance: 5000, duration: 600 }] }) };
    });

    const result = await new RouteEstimator().estimateCoordinates(
      { latitude: -12.1, longitude: -77.1 },
      { latitude: -12.05, longitude: -77.03 },
    );
    assert.deepEqual(result, { distanceKm: 5, durationMinutes: 10 });
    assert.equal(routeUrl.port, '5000');
    assert.equal(routeUrl.pathname, '/route/v1/driving/-77.1,-12.1;-77.03,-12.05');
  });
});

test('con OSRM_ENABLED=false estima la ruta sin llamar a ningún servicio y rechaza puntos lejanos', async t => {
  const previous = process.env.OSRM_ENABLED;
  process.env.OSRM_ENABLED = 'false';
  try {
    t.mock.method(globalThis, 'fetch', async () => { throw new Error('No debe usar la red'); });
    const estimator = new RouteEstimator();
    const miraflores = { latitude: -12.1211, longitude: -77.0297 };
    // Miraflores - Plaza de Armas: 8.3 km en línea recta.
    assert.deepEqual(await estimator.estimateCoordinates(miraflores, { latitude: -12.0464, longitude: -77.0300 }),
      { distanceKm: 11.6, durationMinutes: 35 });
    assert.deepEqual(await estimator.estimateCoordinates(miraflores, miraflores), { distanceKm: 0, durationMinutes: 0 });
    await assert.rejects(estimator.estimateCoordinates(miraflores, { latitude: -13.5320, longitude: -71.9675 }),
      error => error.status === 400 && /fuera de la zona/.test(error.message));
  } finally {
    if (previous === undefined) delete process.env.OSRM_ENABLED;
    else process.env.OSRM_ENABLED = previous;
  }
});

test('explica que OSRM local debe estar activo cuando no se puede calcular la ruta', async t => {
  await withMapEnvironment(async () => {
    t.mock.method(globalThis, 'fetch', async () => { throw new Error('connection refused'); });
    await assert.rejects(
      new RouteEstimator().estimateCoordinates(
        { latitude: -12.1, longitude: -77.1 },
        { latitude: -12.05, longitude: -77.03 },
      ),
      error => error.status === 503 && /OSRM/.test(error.message) && /no se creó el pedido/.test(error.message),
    );
  });
});

test('reverse geocoding uses the local Nominatim service', async t => {
  await withMapEnvironment(async () => {
    let reverseUrl;
    t.mock.method(globalThis, 'fetch', async input => {
      reverseUrl = new URL(input);
      return { ok: true, json: async () => ({ display_name: 'Av. Central, Lima, Perú' }) };
    });

    const address = await new RouteEstimator().reverseGeocode(-12.1, -77.1);
    assert.equal(address, 'Av. Central, Lima, Perú');
    assert.equal(reverseUrl.hostname, 'localhost');
    assert.equal(reverseUrl.pathname, '/reverse');
    assert.equal(reverseUrl.searchParams.get('lat'), '-12.1');
    assert.equal(reverseUrl.searchParams.get('lon'), '-77.1');
  });
});

test('el trayecto del envío es una línea recta sin OSRM y no falla si OSRM no responde', async () => {
  const { RouteEstimator } = require('../src/modules/orders/route-estimator');
  const estimator = new RouteEstimator();
  const previous = { enabled: process.env.OSRM_ENABLED, base: process.env.OSRM_BASE_URL };
  try {
    process.env.OSRM_ENABLED = 'false';
    const origin = { latitude: -12.1, longitude: -77.03 }, destination = { latitude: -12.05, longitude: -77.04 };
    assert.deepEqual(await estimator.routePath(origin, destination), [[-12.1, -77.03], [-12.05, -77.04]]);
    process.env.OSRM_ENABLED = 'true'; process.env.OSRM_BASE_URL = 'http://127.0.0.1:9';
    assert.deepEqual(await estimator.routePath(origin, destination), [[-12.1, -77.03], [-12.05, -77.04]]);
    await assert.rejects(estimator.routePath({ latitude: 200, longitude: 0 }, destination));
  } finally {
    if (previous.enabled === undefined) delete process.env.OSRM_ENABLED; else process.env.OSRM_ENABLED = previous.enabled;
    if (previous.base === undefined) delete process.env.OSRM_BASE_URL; else process.env.OSRM_BASE_URL = previous.base;
  }
});
