import { Module } from '@nestjs/common';
import { OutboxProcessor } from './outbox.processor';
import { OutboxWorker } from './outbox.worker';

@Module({ providers: [OutboxProcessor, OutboxWorker], exports: [OutboxProcessor] })
export class OutboxModule {}
