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
      throw new FriendRequestError('invalid', 'Las cuentas de negocio no agregan amigos: pueden seguir perfiles');
    }
    // Seguir es otra acción (POST /users/:id/follow); a un negocio no se le agrega como amigo.
    if (target.profileType === 'business') throw new FriendRequestError('invalid', 'A un negocio se le sigue, no se le agrega como amigo');
    const existing = await repository.between(currentUserId, targetId);
    if (existing) {
      const decision = new FriendRequest(existing).send(currentUserId);
      if (decision === 'FRIENDS') return { message: 'Ya son amigos', status: 'FRIENDS' };
      if (decision === 'REQUEST_SENT') return { message: 'Ya existe una solicitud pendiente enviada', status: decision };
      if (decision === 'REQUEST_RECEIVED') return { message: 'Este usuario ya te envió una solicitud', status: decision, friendshipId: existing.id };
    }
    const linkedImpressionId = await repository.recommendationImpression(currentUserId, targetId, recommendationImpressionId);
    const friendship = await repository.save({ requesterId: currentUserId, addresseeId: targetId,
      status: 'PENDING', recommendationImpressionId: linkedImpressionId }, existing?.id);
    await repository.enqueueNotification({ userId: targetId, actorId: currentUserId,
      type: 'FRIEND_REQUEST', message: 'Te ha enviado una solicitud de amistad', friendshipId: friendship.id });
    return { message: 'Solicitud de amistad enviada con éxito', friendship, status: 'REQUEST_SENT' };
  }
}
