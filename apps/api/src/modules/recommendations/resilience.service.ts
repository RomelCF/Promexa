import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { JsonLogger } from '../../observability/json.logger';

export interface ResilienceConfig {
  timeoutMs: number;
  failureThreshold: number;
  resetTimeoutMs: number;
  fallbackEnabled: boolean;
}

@Injectable()
export class ResilienceService {
  private config: ResilienceConfig = { timeoutMs: 1500, failureThreshold: 3, resetTimeoutMs: 10000, fallbackEnabled: true };
  private failures = 0;
  private openedAt: number | null = null;
  private probing = false;
  private revision = 0;
  snapshot() {
    return { ...this.config, state: this.openedAt === null ? 'CLOSED' : this.probing ? 'HALF_OPEN' : 'OPEN',
      failures: this.failures, revision: this.revision };
  }
  update(patch: Partial<ResilienceConfig>) {
    this.config = { ...this.config, ...patch };
    this.failures = 0; this.openedAt = null; this.probing = false; this.revision++;
    new JsonLogger().log({ event: 'resilience_config_updated', ...this.snapshot() });
    return this.snapshot();
  }
  async execute<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const config = { ...this.config };
    const revision = this.revision;
    if (this.openedAt !== null) {
      if (this.probing || Date.now() - this.openedAt < config.resetTimeoutMs) throw new Error('ML_CIRCUIT_OPEN');
      this.probing = true;
    }
    const probe = this.probing;
    try {
      const value = await operation(AbortSignal.timeout(config.timeoutMs));
      // A successful old request must not close a circuit opened by newer failures.
      if (revision === this.revision && (this.openedAt === null || probe)) {
        this.failures = 0; this.openedAt = null;
      }
      return value;
    } catch (error) {
      if (revision === this.revision) {
        this.failures++;
        if (probe || this.failures >= config.failureThreshold) {
          this.openedAt = Date.now();
          new JsonLogger().warn({ event: 'ml_circuit_open', failures: this.failures });
        }
      }
      throw error;
    } finally { if (revision === this.revision && probe) this.probing = false; }
  }
  assertFallbackAllowed() {
    if (!this.config.fallbackEnabled) throw new ServiceUnavailableException('El servicio de recomendaciones no está disponible');
  }
}
