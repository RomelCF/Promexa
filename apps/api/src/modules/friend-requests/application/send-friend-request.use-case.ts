import { FriendRequest, FriendRequestError } from '../domain/friend-request';
import { FriendRequestRepository } from './friend-request.repository';

export class SendFriendRequestUseCase {
  constructor(private readonly repository: FriendRequestRepository) {}
  async execute(currentUserId: string, targetId: string, recommendationImpressionId?: string) {
    if (currentUserId === targetId) throw new FriendRequestError('conflict', 'No puedes enviarte una solicitud a ti mismo');
    return this.repository.transaction(repository => this.run(repository, currentUserId, targetId, recommendationImpressionId));
  }
  private async run(repository: FriendRequestRepository, currentUserId: string, targetId: string, recommendationImpressionId?: string) {
    const target = await repository.profile(targetId);
    if (!target) throw new FriendRequestError('not-found', 'Usuario destinatario no encontrado');
    const current = await repository.profile(currentUserId);
    if (!current || current.profileType === 'business') {
      throw new FriendRequestError('invalid', 'Las cuentas de negocio no pueden agregar amigos ni seguir perfiles');
    }
    const existing = await repository.between(currentUserId, targetId);
    const business = target.profileType === 'business';
    if (business && existing?.status === 'ACCEPTED' && existing.requesterId === currentUserId) {
      return { message: 'Ya sigues a este negocio', status: 'FOLLOWING', isFollowing: true, isBusiness: true };
    }
    if (!business && existing) {
      const decision = new FriendRequest(existing).send(currentUserId);
      if (decision === 'FRIENDS') return { message: 'Ya son amigos', status: 'FRIENDS' };
      if (decision === 'REQUEST_SENT') return { message: 'Ya existe una solicitud pendiente enviada', status: decision };
      if (decision === 'REQUEST_RECEIVED') return { message: 'Este usuario ya te envió una solicitud', status: decision, friendshipId: existing.id };
    }
    const linkedImpressionId = business
      ? null
      : await repository.recommendationImpression(currentUserId, targetId, recommendationImpressionId);
    const friendship = await repository.save({ requesterId: currentUserId, addresseeId: targetId,
      status: business ? 'ACCEPTED' : 'PENDING', recommendationImpressionId: linkedImpressionId }, existing?.id);
    await repository.enqueueNotification({ userId: targetId, actorId: currentUserId,
      type: business ? 'NEW_FOLLOWER' : 'FRIEND_REQUEST',
      message: business ? 'ha comenzado a seguir tu empresa' : 'Te ha enviado una solicitud de amistad', friendshipId: friendship.id });
    if (business) return { message: 'Ahora sigues a esta empresa', status: 'FOLLOWING', isFollowing: true, isBusiness: true, friendship };
    return { message: 'Solicitud de amistad enviada con éxito', friendship, status: 'REQUEST_SENT' };
  }
}
