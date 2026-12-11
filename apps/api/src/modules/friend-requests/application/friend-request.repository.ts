import { Friendship, RequestStatus } from '../domain/friend-request';

export interface Profile { id: string; profileType: string; }
export interface RequestNotification {
  userId: string;
  actorId: string;
  type: 'NEW_FOLLOWER' | 'FRIEND_REQUEST' | 'FRIEND_ACCEPTED' | 'FRIEND_REJECTED';
  message: string;
  friendshipId: string;
}

// Port owned by the application; it has no dependency on NestJS or Prisma.
export abstract class FriendRequestRepository {
  abstract transaction<T>(operation: (repository: FriendRequestRepository) => Promise<T>): Promise<T>;
  abstract profile(id: string): Promise<Profile | null>;
  abstract between(first: string, second: string): Promise<Friendship | null>;
  abstract recommendationImpression(viewerId: string, candidateId: string, impressionId?: string): Promise<string | null>;
  abstract find(id: string): Promise<Friendship | null>;
  abstract save(data: { requesterId: string; addresseeId: string; status: RequestStatus; recommendationImpressionId?: string | null }, id?: string): Promise<Friendship>;
  abstract changeStatus(id: string, status: RequestStatus): Promise<Friendship>;
  abstract enqueueNotification(notification: RequestNotification): Promise<void>;
  abstract markRead(userId: string, friendshipId: string): Promise<void>;
}
