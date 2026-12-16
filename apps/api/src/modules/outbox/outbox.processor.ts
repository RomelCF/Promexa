import { Injectable } from '@nestjs/common';
import { NotificationOutbox, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { context, metrics, propagation, ROOT_CONTEXT, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { PrismaService } from '../../database/postgres/prisma.service';
import { JsonLogger } from '../../observability/json.logger';
import { requestContext } from '../../observability/request-context';
import { issueInvoice, ORDER_COMPLETED } from '../billing/flowfacture';

export function outboxSetting(name: string, fallback: number, min: number, max: number) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`Invalid ${name}`);
  return value;
}

export function retryDelay(attempts: number, jitter = Math.random()) {
  return Math.min(300000, Math.round(1000 * 2 ** Math.min(Math.max(attempts - 1, 0), 20) * (1 + jitter * 0.2)));
}

function notificationPayload(event: NotificationOutbox) {
  const payload = event.payload as Record<string, Prisma.JsonValue>;
  if (event.type !== 'friendship.notification.v1' || !payload || Array.isArray(payload)
    || !['userId', 'actorId', 'type', 'message', 'friendshipId'].every(key => typeof payload[key] === 'string' && payload[key].length > 0)
    || !['FRIEND_REQUEST', 'FRIEND_ACCEPTED', 'FRIEND_REJECTED', 'NEW_FOLLOWER'].includes(payload.type as string)) {
    throw new Error('INVALID_OUTBOX_EVENT');
  }
  return { userId: payload.userId as string, actorId: payload.actorId as string,
    type: payload.type as string, message: payload.message as string, friendshipId: payload.friendshipId as string,
    relationshipUpdatedAt: typeof payload.relationshipUpdatedAt === 'string' ? payload.relationshipUpdatedAt : undefined };
}

@Injectable()
export class OutboxProcessor {
  private readonly leaseMs = outboxSetting('OUTBOX_LEASE_MS', 30000, 1000, 300000);
  issueInvoice = issueInvoice; // reemplazable en tests
  constructor(private readonly prisma: PrismaService) {}

  /** Emite el comprobante fuera de la transacción: la llamada HTTP no retiene locks y es idempotente por pedido. */
  private async invoice(event: NotificationOutbox) {
    const orderId = (event.payload as Record<string, unknown>)?.orderId;
    if (typeof orderId !== 'string') throw new Error('INVALID_OUTBOX_EVENT');
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    // Pedido borrado (cuenta eliminada) o ya emitido: no hay nada que enviar.
    if (!order?.billingDocument || order.invoiceId) return { orderId, data: null };
    return { orderId, data: await this.issueInvoice(order) };
  }

  async processBatch(limit = 20) {
    let claimed = 0;
    for (; claimed < limit; claimed++) {
      const token = randomUUID();
      // One atomic statement claims an event. SKIP LOCKED allows multiple API
      // instances to work without waiting for the same event.
      const rows = await this.prisma.$queryRaw<NotificationOutbox[]>`
        WITH candidate AS (
          SELECT "id" FROM "notification_outbox"
          WHERE "processedAt" IS NULL AND "availableAt" <= CURRENT_TIMESTAMP
            AND ("lockedUntil" IS NULL OR "lockedUntil" <= CURRENT_TIMESTAMP)
          ORDER BY "createdAt", "id" FOR UPDATE SKIP LOCKED LIMIT 1
        )
        UPDATE "notification_outbox" AS event
        SET "leaseToken" = ${token},
            "lockedUntil" = CURRENT_TIMESTAMP + ${this.leaseMs} * INTERVAL '1 millisecond',
            "attempts" = event."attempts" + 1
        FROM candidate WHERE event."id" = candidate."id"
        RETURNING event.*`;
      if (!rows.length) break;
      await this.deliver(rows[0]);
    }
    return claimed;
  }

  async deliver(event: NotificationOutbox) {
    const carrier: Record<string, string> = {};
    if (event.context && typeof event.context === 'object' && !Array.isArray(event.context)) {
      for (const key of ['traceparent', 'tracestate', 'requestId']) {
        if (typeof event.context[key] === 'string') carrier[key] = event.context[key] as string;
      }
    }
    const parent = propagation.extract(ROOT_CONTEXT, carrier);
    return context.with(parent, () => requestContext.run({ requestId: carrier.requestId || event.id }, () =>
      trace.getTracer('promexa-outbox').startActiveSpan('outbox.deliver', {
        kind: SpanKind.CONSUMER, attributes: { 'messaging.system': 'postgresql-outbox', 'messaging.message.id': event.id },
      }, async span => {
        const started = performance.now();
        let outcome = 'delivered';
        try {
          const billing = event.type === ORDER_COMPLETED ? await this.invoice(event) : null;
          const delivered = await this.prisma.$transaction(async tx => {
            // Fence expired workers. Hold this row lock until notification and
            // acknowledgement commit together, even if the lease expires meanwhile.
            const owned = await tx.$queryRaw<{ id: string }[]>`
              SELECT "id" FROM "notification_outbox"
              WHERE "id" = ${event.id} AND "leaseToken" = ${event.leaseToken}
                AND "processedAt" IS NULL AND "lockedUntil" > CURRENT_TIMESTAMP
              FOR UPDATE`;
            if (!owned.length) return false;
            if (billing) {
              if (billing.data) await tx.order.updateMany({ where: { id: billing.orderId }, data: billing.data });
            } else {
              const { relationshipUpdatedAt, ...payload } = notificationPayload(event);
              let read = false;
              if (payload.type === 'FRIEND_REQUEST') {
                const friendship = await tx.friendship.findUnique({ where: { id: payload.friendshipId } });
                read = !friendship || friendship.status !== 'PENDING'
                  || friendship.requesterId !== payload.actorId || friendship.addresseeId !== payload.userId
                  || Boolean(relationshipUpdatedAt && friendship.updatedAt.toISOString() !== relationshipUpdatedAt);
              }
              await tx.notification.upsert({ where: { outboxEventId: event.id },
                create: { ...payload, outboxEventId: event.id, createdAt: event.createdAt, read }, update: {} });
            }
            await tx.notificationOutbox.update({ where: { id: event.id }, data: {
              processedAt: new Date(), leaseToken: null, lockedUntil: null, lastError: null,
            } });
            return true;
          }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
          if (!delivered) outcome = 'lease_lost';
          new JsonLogger().log({ event: 'outbox_delivery', eventId: event.id, outcome, attempts: event.attempts });
        } catch (error) {
          outcome = 'retry';
          span.setStatus({ code: SpanStatusCode.ERROR });
          const code = typeof error?.outboxCode === 'string' ? error.outboxCode : typeof error?.code === 'string' && /^P\d{4}$/.test(error.code) ? error.code
            : error?.message === 'INVALID_OUTBOX_EVENT' ? 'INVALID_EVENT' : 'DELIVERY_FAILED';
          const wait = Math.max(retryDelay(event.attempts), error?.retryAfterMs ?? 0);
          // A stale worker cannot release or reschedule a newer owner's lease.
          await this.prisma.$executeRaw`
            UPDATE "notification_outbox"
            SET "availableAt" = CURRENT_TIMESTAMP + ${wait} * INTERVAL '1 millisecond',
                "leaseToken" = NULL, "lockedUntil" = NULL, "lastError" = ${code}
            WHERE "id" = ${event.id} AND "leaseToken" = ${event.leaseToken} AND "processedAt" IS NULL`;
          new JsonLogger().warn({ event: 'outbox_retry', eventId: event.id, attempts: event.attempts, retryInMs: wait, code });
        } finally {
          const meter = metrics.getMeter('promexa-outbox');
          meter.createCounter('outbox.deliveries').add(1, { outcome });
          meter.createHistogram('outbox.delivery.duration', { unit: 's' }).record((performance.now() - started) / 1000, { outcome });
          span.end();
        }
      })));
  }
}
