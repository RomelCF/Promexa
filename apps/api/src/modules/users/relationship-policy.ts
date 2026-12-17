import { PrismaService } from '../../database/postgres/prisma.service';

/** Amigos aceptados (solo entre personas: friendships ya no guarda relaciones con negocios). */
export async function friendIds(prisma: PrismaService, userId: string) {
  const rows = await prisma.friendship.findMany({
    where: { status: 'ACCEPTED', OR: [{ requesterId: userId }, { addresseeId: userId }] },
    select: { requesterId: true, addresseeId: true },
  });
  return rows.map(row => (row.requesterId === userId ? row.addresseeId : row.requesterId));
}

/** De quién ve publicaciones en "Siguiendo": amigos y perfiles que sigue. */
export async function followedIds(prisma: PrismaService, userId: string) {
  const [friends, follows] = await Promise.all([friendIds(prisma, userId),
    prisma.follow.findMany({ where: { followerId: userId }, select: { followingId: true } })]);
  return [...new Set([...friends, ...follows.map(row => row.followingId)])];
}

/** A quién se avisa de una publicación o producto nuevo: amigos y seguidores. */
export async function audienceIds(prisma: PrismaService, userId: string) {
  const [friends, follows] = await Promise.all([friendIds(prisma, userId),
    prisma.follow.findMany({ where: { followingId: userId }, select: { followerId: true } })]);
  return [...new Set([...friends, ...follows.map(row => row.followerId)])];
}

// A follow never grants permission to send a message on behalf of a business.
export async function canMessage(prisma: PrismaService, senderId: string, recipientId: string, productId?: string) {
  if (senderId === recipientId) return false;
  const [sender, recipient] = await Promise.all([
    prisma.user.findUnique({ where: { id: senderId }, select: { profileType: true } }),
    prisma.user.findUnique({ where: { id: recipientId }, select: { profileType: true } }),
  ]);
  if (!sender || !recipient) return false;
  if (productId && (sender.profileType !== 'personal' || recipient.profileType !== 'business')) return false;
  if (sender.profileType === 'business') {
    if (recipient.profileType !== 'personal') return false;
    return Boolean(await prisma.message.findFirst({ where: { senderId: recipientId, recipientId: senderId } }));
  }
  if (recipient.profileType === 'business') return true;
  if (await prisma.friendship.findFirst({ where: { status: 'ACCEPTED', OR: [
    { requesterId: senderId, addresseeId: recipientId },
    { requesterId: recipientId, addresseeId: senderId },
  ] } })) return true;
  return false;
}
