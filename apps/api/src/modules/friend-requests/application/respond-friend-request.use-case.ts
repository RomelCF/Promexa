import { FriendRequest, FriendRequestError } from '../domain/friend-request';
import { FriendRequestRepository } from './friend-request.repository';

export class RespondFriendRequestUseCase {
  constructor(private readonly repository: FriendRequestRepository) {}
  async execute(requestId: string, currentUserId: string, action: 'accept' | 'reject') {
    return this.repository.transaction(repository => this.run(repository, requestId, currentUserId, action));
  }
  private async run(repository: FriendRequestRepository, requestId: string, currentUserId: string, action: 'accept' | 'reject') {
    const friendship = await repository.find(requestId);
    if (!friendship) throw new FriendRequestError('not-found', 'Solicitud de amistad no encontrada');
    const accepting = action === 'accept';
    if (friendship.addresseeId !== currentUserId) {
      throw new FriendRequestError('conflict', accepting ? 'No tienes permiso para aceptar esta solicitud' : 'No tienes permiso para responder a esta solicitud');
    }
    if (accepting) {
      const [requester, addressee] = await Promise.all([
        repository.profile(friendship.requesterId), repository.profile(currentUserId),
      ]);
      if (requester?.profileType !== 'personal' || addressee?.profileType !== 'personal') {
        throw new FriendRequestError('invalid', 'Solo las cuentas personales pueden aceptar amistades');
      }
    }
    const request = new FriendRequest(friendship);
    if (accepting && !request.accept()) return { message: 'Esta solicitud ya había sido aceptada', friendship };
    const updated = await repository.changeStatus(requestId, accepting ? 'ACCEPTED' : request.reject());
    await repository.markRead(currentUserId, requestId);
    await repository.enqueueNotification({ userId: friendship.requesterId, actorId: currentUserId,
      type: accepting ? 'FRIEND_ACCEPTED' : 'FRIEND_REJECTED',
      message: accepting ? 'Ha aceptado tu solicitud de amistad. ¡Ahora son amigos!' : 'Ha rechazado tu solicitud de amistad.',
      friendshipId: friendship.id });
    return { message: accepting ? '¡Solicitud aceptada con éxito! Ahora son amigos.' : 'Solicitud rechazada', friendship: updated };
  }
}
