import { Module } from '@nestjs/common';
import { FriendRequestRepository } from './application/friend-request.repository';
import { SendFriendRequestUseCase } from './application/send-friend-request.use-case';
import { RespondFriendRequestUseCase } from './application/respond-friend-request.use-case';
import { PrismaFriendRequestRepository } from './infrastructure/prisma-friend-request.repository';
import { FriendRequestsFacade } from './presentation/friend-requests.facade';
import { OutboxModule } from '../outbox/outbox.module';

@Module({
  imports: [OutboxModule],
  providers: [
    { provide: FriendRequestRepository, useClass: PrismaFriendRequestRepository },
    { provide: SendFriendRequestUseCase, inject: [FriendRequestRepository], useFactory: (repository: FriendRequestRepository) => new SendFriendRequestUseCase(repository) },
    { provide: RespondFriendRequestUseCase, inject: [FriendRequestRepository], useFactory: (repository: FriendRequestRepository) => new RespondFriendRequestUseCase(repository) },
    FriendRequestsFacade,
  ],
  exports: [FriendRequestsFacade],
})
export class FriendRequestsModule {}
