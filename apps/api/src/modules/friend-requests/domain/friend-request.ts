export type RequestStatus = 'PENDING' | 'ACCEPTED' | 'REJECTED';
export interface Friendship {
  id: string;
  requesterId: string;
  addresseeId: string;
  recommendationImpressionId?: string | null;
  status: RequestStatus;
  createdAt?: Date;
  updatedAt?: Date;
}

export type SendDecision = 'SEND' | 'FRIENDS' | 'REQUEST_SENT' | 'REQUEST_RECEIVED';

export interface FriendRequestState {
  send(request: Friendship, actorId: string): SendDecision;
  accept(): boolean;
  reject(): RequestStatus;
}

export class PendingState implements FriendRequestState {
  send(request: Friendship, actorId: string): SendDecision {
    return request.requesterId === actorId ? 'REQUEST_SENT' : 'REQUEST_RECEIVED';
  }
  accept() { return true; }
  reject(): RequestStatus { return 'REJECTED'; }
}

export class AcceptedState implements FriendRequestState {
  send(): SendDecision { return 'FRIENDS'; }
  accept() { return false; }
  // Preserve the existing API: the addressee may reject an accepted relation.
  reject(): RequestStatus { return 'REJECTED'; }
}

export class RejectedState implements FriendRequestState {
  send(): SendDecision { return 'SEND'; }
  // Preserve the existing API: a rejected request can still be accepted.
  accept() { return true; }
  reject(): RequestStatus { return 'REJECTED'; }
}

const states: Record<RequestStatus, FriendRequestState> = {
  PENDING: new PendingState(), ACCEPTED: new AcceptedState(), REJECTED: new RejectedState(),
};

export class FriendRequest {
  private readonly state: FriendRequestState;
  constructor(readonly data: Friendship) { this.state = states[data.status]; }
  send(actorId: string) { return this.state.send(this.data, actorId); }
  accept() { return this.state.accept(); }
  reject() { return this.state.reject(); }
}

export class FriendRequestError extends Error {
  constructor(readonly kind: 'not-found' | 'conflict' | 'invalid', message: string) { super(message); }
}
