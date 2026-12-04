import { LoggerService } from '@nestjs/common';
import { trace } from '@opentelemetry/api';
import { requestContext } from './request-context';

export class JsonLogger implements LoggerService {
  constructor(private readonly output: (line: string) => void = line => { process.stdout.write(line); }) {}
  private write(level: string, message: unknown, args: unknown[]) {
    const span = trace.getActiveSpan()?.spanContext();
    const fields = message && typeof message === 'object' && !(message instanceof Error)
      ? message : { message: message instanceof Error ? message.message : String(message) };
    this.output(JSON.stringify({ ...fields, timestamp: new Date().toISOString(), level,
      service: process.env.OTEL_SERVICE_NAME || 'promexa-api',
      context: typeof args[args.length - 1] === 'string' ? args[args.length - 1] : undefined,
      ...requestContext.getStore(), traceId: span?.traceId, spanId: span?.spanId }) + '\n');
  }
  log(message: unknown, ...args: unknown[]) { this.write('info', message, args); }
  error(message: unknown, ...args: unknown[]) { this.write('error', message, args); }
  warn(message: unknown, ...args: unknown[]) { this.write('warn', message, args); }
  debug(message: unknown, ...args: unknown[]) { this.write('debug', message, args); }
  verbose(message: unknown, ...args: unknown[]) { this.write('debug', message, args); }
  fatal(message: unknown, ...args: unknown[]) { this.write('fatal', message, args); }
}
