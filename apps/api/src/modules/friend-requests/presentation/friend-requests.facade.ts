import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { SendFriendRequestUseCase } from '../application/send-friend-request.use-case';
import { RespondFriendRequestUseCase } from '../application/respond-friend-request.use-case';
import { FriendRequestError } from '../domain/friend-request';

// HTTP adapter used by the existing UsersService to preserve its public API.
@Injectable()
export class FriendRequestsFacade {
  constructor(private readonly sendRequest: SendFriendRequestUseCase, private readonly respond: RespondFriendRequestUseCase) {}
  send(actorId: string, targetId: string, recommendationImpressionId?: string) {
    return this.http(() => this.sendRequest.execute(actorId, targetId, recommendationImpressionId));
  }
  accept(id: string, actorId: string) { return this.http(() => this.respond.execute(id, actorId, 'accept')); }
  reject(id: string, actorId: string) { return this.http(() => this.respond.execute(id, actorId, 'reject')); }
  private async http<T>(operation: () => Promise<T>): Promise<T> {
    try { return await operation(); }
    catch (error) {
      if (!(error instanceof FriendRequestError)) throw error;
      const exceptions = { 'not-found': NotFoundException, conflict: ConflictException, invalid: BadRequestException };
      throw new exceptions[error.kind](error.message);
    }
  }
}
