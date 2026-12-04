import { NodeSDK } from '@opentelemetry/sdk-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { Injectable, OnApplicationShutdown } from '@nestjs/common';

let activeSdk: NodeSDK | undefined;

export function startTelemetry() {
  if (process.env.OTEL_ENABLED !== 'true') return undefined;
  const sdk = new NodeSDK({
    serviceName: process.env.OTEL_SERVICE_NAME || 'promexa-api',
    traceExporter: new OTLPTraceExporter(),
    metricReaders: [new PeriodicExportingMetricReader({ exporter: new OTLPMetricExporter(), exportIntervalMillis: 5000 })],
  });
  sdk.start();
  activeSdk = sdk;
  return sdk;
}

@Injectable()
export class TelemetryShutdown implements OnApplicationShutdown {
  async onApplicationShutdown() {
    const sdk = activeSdk;
    activeSdk = undefined;
    await sdk?.shutdown();
  }
}
