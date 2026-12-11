import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { context, propagation } from '@opentelemetry/api';
import { requestContext } from '../../../observability/request-context';
import { PrismaService } from '../../../database/postgres/prisma.service';
import { FriendRequestRepository, RequestNotification } from '../application/friend-request.repository';
import { RequestStatus } from '../domain/friend-request';

@Injectable()
export class PrismaFriendRequestRepository extends FriendRequestRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService | Prisma.TransactionClient) { super(); }
  async transaction<T>(operation: (repository: FriendRequestRepository) => Promise<T>): Promise<T> {
    if (!('$transaction' in this.prisma)) throw new Error('Nested friendship transactions are not supported');
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.prisma.$transaction(tx => operation(new PrismaFriendRequestRepository(tx)), {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        });
      } catch (error) {
        // Retry concurrent state transitions/duplicate creation with a fresh read.
        if (attempt >= 2 || !['P2034', 'P2002'].includes(error?.code)) throw error;
      }
    }
  }
  profile(id: string) { return this.prisma.user.findUnique({ where: { id }, select: { id: true, profileType: true } }); }
  between(first: string, second: string) {
    return this.prisma.friendship.findFirst({ where: { OR: [
      { requesterId: first, addresseeId: second }, { requesterId: second, addresseeId: first },
    ] } });
  }
  async recommendationImpression(viewerId: string, candidateId: string, impressionId?: string) {
    if (!impressionId) return null;
    const impression = await this.prisma.recommendationImpression.findFirst({
      where: {
        id: impressionId, viewerId, candidateId, outcome: null, friendship: null,
      },
      select: { id: true },
    });
    return impression?.id || null;
  }
  find(id: string) { return this.prisma.friendship.findUnique({ where: { id } }); }
  save(data: { requesterId: string; addresseeId: string; status: RequestStatus; recommendationImpressionId?: string | null }, id?: string) {
    return id ? this.prisma.friendship.update({ where: { id }, data }) : this.prisma.friendship.create({ data });
  }
  async changeStatus(id: string, status: RequestStatus) {
    const friendship = await this.prisma.friendship.update({ where: { id }, data: { status } });
    if (friendship.recommendationImpressionId) {
      await this.prisma.recommendationImpression.update({
        where: { id: friendship.recommendationImpressionId },
        data: { outcome: status, labeledAt: new Date() },
      });
    }
    return friendship;
  }
  async enqueueNotification(data: RequestNotification) {
    const injected: Record<string, string> = {};
    propagation.inject(context.active(), injected);
    const carrier: Record<string, string> = {};
    for (const key of ['traceparent', 'tracestate']) {
      if (injected[key]) carrier[key] = injected[key];
    }
    const requestId = requestContext.getStore()?.requestId;
    if (requestId) carrier.requestId = requestId;
    const friendship = await this.prisma.friendship.findUnique({ where: { id: data.friendshipId }, select: { updatedAt: true } });
    await this.prisma.notificationOutbox.create({ data: {
      type: 'friendship.notification.v1',
      payload: { ...data, relationshipUpdatedAt: friendship?.updatedAt?.toISOString() || null },
      context: carrier,
    } });
  }
  async markRead(userId: string, friendshipId: string) {
    await this.prisma.notification.updateMany({ where: { userId, friendshipId }, data: { read: true } });
  }
}
