import 'dotenv/config';
// En Render la API conoce su URL pública (RENDER_EXTERNAL_URL): las URLs de imágenes y vouchers se arman con ella.
if (!process.env.PUBLIC_API_URL && process.env.RENDER_EXTERNAL_URL) {
  process.env.PUBLIC_API_URL = `${process.env.RENDER_EXTERNAL_URL.replace(/\/$/, '')}/api/v1`;
}
// Una "/" final copiada del navegador rompe CORS y la URL del ml-service sin dar un error claro.
for (const key of ['CORS_ORIGIN', 'ML_SERVICE_URL']) {
  if (process.env[key]) process.env[key] = process.env[key].trim().replace(/\/+$/, '');
}
import { startTelemetry } from './observability/telemetry';
import { JsonLogger } from './observability/json.logger';
import { httpObservability } from './observability/http-observability';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisIoAdapter } from './websockets/redis-io.adapter';
import { AppModule } from './app.module';
import { GlobalHttpExceptionFilter } from './common/filters/http-exception.filter';

async function bootstrap() {
  // Load the same environment files as ConfigModule before starting telemetry.
  const dotenv = await import('dotenv');
  dotenv.config({ path: '../../.env' });
  startTelemetry();
  const app = await NestFactory.create(AppModule, { logger: new JsonLogger() });
  app.use(httpObservability);

  const config = app.get(ConfigService);
  if (config.get('REDIS_WS_ENABLED') === 'true') {
    const adapter = new RedisIoAdapter(app);
    await adapter.connect(config);
    app.useWebSocketAdapter(adapter);
  }
  app.enableShutdownHooks();

  // Global API prefix
  app.setGlobalPrefix('api/v1');

  // CORS for frontend
  app.enableCors({
    origin: [
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      process.env.CORS_ORIGIN || '',
    ].filter(Boolean),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'X-Request-Id', 'traceparent', 'tracestate'],
    exposedHeaders: ['X-Request-Id'],
  });

  // Global exception filter — Semana 5: registro estructurado y manejo centralizado de errores
  app.useGlobalFilters(new GlobalHttpExceptionFilter());

  // Global validation pipe — Semana 4: programación defensiva, validación de entradas
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // PORT lo asignan las plataformas de despliegue (Render); API_PORT es el de desarrollo.
  const port = process.env.PORT || process.env.API_PORT || 3001;
  await app.listen(port);
  new JsonLogger().log({ event: 'api_started', port });
}

bootstrap();
