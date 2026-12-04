import { Injectable, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { JsonLogger } from '../../observability/json.logger';
import { OutboxProcessor, outboxSetting } from './outbox.processor';

@Injectable()
export class OutboxWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly interval = outboxSetting('OUTBOX_POLL_INTERVAL_MS', 1000, 50, 60000);
  private readonly batchSize = outboxSetting('OUTBOX_BATCH_SIZE', 20, 1, 100);
  private stopped = false;
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  constructor(private readonly processor: OutboxProcessor) {}
  onApplicationBootstrap() {
    if (process.env.OUTBOX_ENABLED !== 'false') this.schedule();
  }
  private schedule() {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.running = this.processor.processBatch(this.batchSize)
        .then(() => undefined)
        .catch(() => { new JsonLogger().error({ event: 'outbox_poll_failed' }); })
        .finally(() => this.schedule());
    }, this.interval);
    this.timer.unref();
  }
  async onApplicationShutdown() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }
}
