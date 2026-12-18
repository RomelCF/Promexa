import { RecommendationClient } from '../recommendations/recommendation.client';
import { friendshipIndex } from '../recommendations/friendship-index';
import { SocialGraphService } from '../recommendations/social-graph.service';
import { JsonLogger } from '../../observability/json.logger';
import { FriendRequestsFacade } from '../friend-requests/presentation/friend-requests.facade';
import { Injectable, ConflictException, NotFoundException, BadRequestException, ForbiddenException, UnauthorizedException, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../database/postgres/prisma.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import * as bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { canMessage } from './relationship-policy';
import { viewerState } from '../posts/posts.service';
import { PERMANENT_BLOCK } from './suspension';

function recommendationTagSimilarity(userTags: string[], candidateTags: string[]) {
  const user = new Set(userTags.map(tag => tag.toLowerCase()));
  const candidate = new Set(candidateTags.map(tag => tag.toLowerCase()));
  if (user.size && candidate.size) {
    const intersection = [...user].filter(tag => candidate.has(tag)).length;
    return intersection / new Set([...user, ...candidate]).size;
  }
  return candidate.size ? 0.35 : 0;
}

@Injectable()
export class UsersService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly friendRequests: FriendRequestsFacade,
    private readonly recommendations: RecommendationClient,
    private readonly graph?: SocialGraphService,
  ) {}

  async onModuleInit() {
    await this.ensureAdminAccount();
  }

  /**
   * Cuenta de administrador por defecto (adminpromexa). La clave sale de ADMIN_PASSWORD en el .env;
   * sin ella (o si es débil) la cuenta queda bloqueada con una clave aleatoria que nadie conoce.
   */
  async ensureAdminAccount() {
    try {
      const email = 'adminpromexa@promexa.com';
      const configured = process.env.ADMIN_PASSWORD || '';
      const usable = configured.length >= 12 && Buffer.byteLength(configured, 'utf8') <= 72;
      if (!usable) {
        new JsonLogger().warn({ event: 'admin_account_locked',
          message: 'Define ADMIN_PASSWORD (12 a 72 caracteres) en el .env para entrar como adminpromexa' });
      }
      const passwordHash = await bcrypt.hash(usable ? configured : randomBytes(32).toString('hex'), 10);
      // Solo por correo: antes también se buscaba por nombre y cualquiera llamado "adminpromexa" quedaba como ADMIN.
      await this.prisma.user.upsert({
        where: { email },
        update: { name: 'adminpromexa', passwordHash, role: 'ADMIN', isVerified: true },
        create: { name: 'adminpromexa', email, passwordHash, role: 'ADMIN', profileType: 'personal', isVerified: true },
      });
    } catch {
      // Non-fatal if DB not yet available
    }
  }

  async changePassword(userId: string, data: ChangePasswordDto) {
    if (data.newPassword !== data.confirmPassword) throw new BadRequestException('Las claves no coinciden');
    if (Buffer.byteLength(data.newPassword, 'utf8') > 72) throw new BadRequestException('La clave es demasiado larga');
    const user = await this.findById(userId);
    if (!user || !await bcrypt.compare(data.currentPassword, user.passwordHash)) {
      throw new UnauthorizedException('La clave actual es incorrecta');
    }
    if (data.currentPassword === data.newPassword) throw new BadRequestException('La nueva clave debe ser diferente');
    // MVP: require the current password. Later require a single-use email verification token here.
    const passwordHash = await bcrypt.hash(data.newPassword, 10);
    const updated = await this.prisma.user.updateMany({
      where: { id: userId, passwordHash: user.passwordHash }, data: { passwordHash },
    });
    if (updated.count !== 1) throw new ConflictException('La clave cambio. Vuelve a intentarlo');
    return { message: 'Clave actualizada correctamente' };
  }

  async updateProfile(userId: string, data: UpdateProfileDto) {
    try {
      const locationChanged = data.businessAddress !== undefined
        || data.businessLatitude !== undefined
        || data.businessLongitude !== undefined;
      let locationProfile: {
        profileType: string;
        businessAddress: string | null;
        businessLatitude: number | null;
        businessLongitude: number | null;
      } | null = null;
      if (locationChanged || data.businessHours !== undefined || data.businessPhone !== undefined || data.businessRuc !== undefined) {
        locationProfile = await this.prisma.user.findUnique({
          where: { id: userId },
          select: { profileType: true, businessAddress: true, businessLatitude: true, businessLongitude: true },
        });
        if (!locationProfile) throw new NotFoundException('Usuario no encontrado');
        if (locationProfile.profileType !== 'business') throw new ForbiddenException('Solo las cuentas de negocio pueden configurar los datos del local');
      }
      if (data.businessLatitude !== undefined && data.businessLongitude === undefined
        && locationProfile?.businessLongitude == null
        || data.businessLongitude !== undefined && data.businessLatitude === undefined
        && locationProfile?.businessLatitude == null) {
        throw new BadRequestException('Selecciona el punto completo en el mapa');
      }
      const nextLatitude = data.businessLatitude !== undefined
        ? data.businessLatitude
        : locationProfile?.businessLatitude ?? null;
      const nextLongitude = data.businessLongitude !== undefined
        ? data.businessLongitude
        : locationProfile?.businessLongitude ?? null;
      if ((nextLatitude === null) !== (nextLongitude === null)) {
        throw new BadRequestException('Las coordenadas de ubicación deben incluir latitud y longitud');
      }
      const nextAddress = data.businessAddress !== undefined
        ? data.businessAddress
        : locationProfile?.businessAddress ?? null;
      const removingAddressName = data.businessAddress === null && Boolean(locationProfile?.businessAddress);
      const removingMapPoint = data.businessLatitude === null && data.businessLongitude === null
        && (locationProfile?.businessLatitude != null || locationProfile?.businessLongitude != null);
      const removingLastLocation = locationChanged && !nextAddress?.trim() && nextLatitude === null;
      if (removingAddressName || removingMapPoint || removingLastLocation) {
        const pickupProducts = await this.prisma.product.count({
          where: { sellerId: userId, deliveryOptions: { hasSome: ['pickup', 'shipping'] } },
        });
        if (pickupProducts) {
          throw new BadRequestException('Actualiza o elimina tus productos antes de quitar su dirección o ubicación');
        }
      }
      if (data.businessHours === null) {
        const serviceProducts = await this.prisma.product.count({
          where: { sellerId: userId, category: 'Servicios' },
        });
        if (serviceProducts) {
          throw new BadRequestException('Actualiza o elimina tus servicios antes de quitar el horario de atención');
        }
      }

      const updateData: any = {
        name: data.name,
        email: data.email,
        avatar: data.avatar,
      };
      if (data.bio !== undefined) updateData.bio = data.bio;
      if (data.coverImage !== undefined) updateData.coverImage = data.coverImage;
      if (data.businessAddress !== undefined) updateData.businessAddress = data.businessAddress;
      if (data.businessLatitude !== undefined) updateData.businessLatitude = data.businessLatitude;
      if (data.businessLongitude !== undefined) updateData.businessLongitude = data.businessLongitude;
      if (data.businessHours !== undefined) updateData.businessHours = data.businessHours;
      if (data.businessPhone !== undefined) updateData.businessPhone = data.businessPhone;
      if (data.businessRuc !== undefined) updateData.businessRuc = data.businessRuc;

      return await this.prisma.user.update({
        where: { id: userId },
        data: updateData,
        select: {
          id: true,
          name: true,
          email: true,
          avatar: true,
          coverImage: true,
          bio: true,
          profileType: true,
          businessAddress: true,
          businessLatitude: true,
          businessLongitude: true,
          businessHours: true,
          businessPhone: true,
          businessRuc: true,
          role: true,
          isVerified: true,
          createdAt: true,
        },
      });
    } catch (error) {
      if (error.code === 'P2002') throw new ConflictException('Este correo ya esta registrado');
      if (error.code === 'P2025') throw new NotFoundException('Usuario no encontrado');
      throw error;
    }
  }

  async getUserFullProfile(targetId: string, currentUserId: string) {
    const resolvedId = targetId === 'me' ? currentUserId : targetId;
    const targetUser = await this.prisma.user.findUnique({
      where: { id: resolvedId },
      select: {
        id: true,
        name: true,
        email: true,
        avatar: true,
        coverImage: true,
        bio: true,
        profileType: true,
        role: true,
        isVerified: true,
        createdAt: true,
      },
    });

    if (!targetUser) {
      throw new NotFoundException('Usuario no encontrado');
    }

    const relationship = await this.getRelationshipStatus(currentUserId, targetUser.id);
    const followers = targetUser.profileType === 'business' ? await this.getFollowers(targetUser.id) : [];

    // 2. Amigos del usuario objetivo
    const friends = await this.getFriends(targetUser.id);

    // 3. Amigos en común si no es uno mismo
    let mutualFriends: any[] = [];
    if (targetUser.id !== currentUserId) {
      const myFriends = await this.getFriends(currentUserId);
      const myFriendIds = new Set(myFriends.map((f: any) => f.id));
      mutualFriends = friends.filter((f: any) => myFriendIds.has(f.id));
    }

    // 4. Publicaciones del usuario objetivo
    const posts = await this.prisma.post.findMany({
      where: {
        OR: [
          { authorId: targetUser.id },
          { authorHandle: targetUser.name },
        ],
      },
      include: {
        ...viewerState(currentUserId),
        comments: {
          orderBy: { createdAt: 'asc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const formattedPosts = posts.map((post) => ({
      id: post.id,
      author: post.authorHandle,
      authorId: post.authorId,
      authorHandle: `@${post.authorHandle.toLowerCase().replace(/\s+/g, '')}`,
      authorAvatar: post.authorAvatar || targetUser.avatar || '',
      isVerified: post.isVerified,
      time: post.createdAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      createdAt: post.createdAt,
      location: post.location || 'Lima, Perú',
      content: post.content,
      category: post.category,
      tags: post.tags,
      mediaUrl: post.mediaUrl,
      linkedProduct: post.productName ? {
        name: post.productName,
        price: post.productPrice,
        badge: post.productBadge,
        stock: post.productStock,
        details: post.productDetails,
        image: post.productImage,
      } : undefined,
      likes: post.likes,
      liked: post.likedBy.length > 0,
      bookmarked: post.bookmarkedBy.length > 0,
      comments: post.comments.map((c) => ({
        id: c.id,
        author: c.author,
        authorAvatar: c.authorAvatar || '',
        isVerified: c.isVerified,
        text: c.text,
        time: c.createdAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      })),
    }));

    // 5. Fotos del usuario (extraídas de sus posts con imagen + avatar + portada)
    const photos: { id: string; url: string; caption?: string; createdAt: Date; postId?: string }[] = [];
    if (targetUser.coverImage) {
      photos.push({
        id: 'cover-photo',
        url: targetUser.coverImage,
        caption: 'Foto de portada',
        createdAt: targetUser.createdAt,
      });
    }
    if (targetUser.avatar) {
      photos.push({
        id: 'avatar-photo',
        url: targetUser.avatar,
        caption: 'Foto de perfil',
        createdAt: targetUser.createdAt,
      });
    }
    for (const post of posts) {
      if (post.mediaUrl) {
        photos.push({
          id: `post-photo-${post.id}`,
          url: post.mediaUrl,
          caption: post.content ? post.content.substring(0, 100) : undefined,
          createdAt: post.createdAt,
          postId: post.id,
        });
      }
    }

    return {
      user: targetUser,
      relationship,
      followers,
      stats: {
        postsCount: posts.length,
        friendsCount: friends.length,
        followersCount: followers.length,
        photosCount: photos.length,
        mutualCount: mutualFriends.length,
      },
      friends,
      mutualFriends,
      photos,
      posts: formattedPosts,
    };
  }

  async getFriends(userId: string) {
    const friendships = await this.prisma.friendship.findMany({
      where: { status: 'ACCEPTED', requester: { profileType: 'personal' }, addressee: { profileType: 'personal' }, OR: [{ requesterId: userId }, { addresseeId: userId }] },
      include: {
        requester: { select: { id: true, name: true, email: true, avatar: true, profileType: true, isVerified: true, role: true } },
        addressee: { select: { id: true, name: true, email: true, avatar: true, profileType: true, isVerified: true, role: true } },
      },
    });
    return friendships.map(f => f.requesterId === userId ? f.addressee : f.requester);
  }

  async getFollowers(userId: string) {
    const rows = await this.prisma.follow.findMany({
      where: { followingId: userId }, orderBy: { createdAt: 'desc' },
      include: { follower: { select: { id: true, name: true, avatar: true, profileType: true, isVerified: true } } },
    });
    return Promise.all(rows.map(async row => ({ ...row.follower, canMessage: await canMessage(this.prisma, userId, row.followerId) })));
  }

  async getFollowing(userId: string) {
    const rows = await this.prisma.follow.findMany({
      where: { followerId: userId }, orderBy: { createdAt: 'desc' },
      include: { following: { select: { id: true, name: true, avatar: true, profileType: true, isVerified: true } } },
    });
    return rows.map(row => row.following);
  }

  async getRecommendedFriends(currentUserId: string) {
    const viewer = await this.findById(currentUserId);
    if (!viewer || viewer.profileType === 'business') return [];
    // 1. Obtener amigos actuales para excluirlos y calcular amigos en común
    const myFriendships = await this.prisma.friendship.findMany({
      where: { status: 'ACCEPTED', requester: { profileType: 'personal' }, addressee: { profileType: 'personal' }, OR: [{ requesterId: currentUserId }, { addresseeId: currentUserId }] },
    });
    const myFriendIds = new Set(
      myFriendships.map((f) => (f.requesterId === currentUserId ? f.addresseeId : f.requesterId))
    );

    // 2. Obtener todas las solicitudes activas
    const activeRequests = await this.prisma.friendship.findMany({
      where: {
        OR: [{ requesterId: currentUserId }, { addresseeId: currentUserId }],
      },
    });

    // 3. Amigos de amigos (2º grado) con su número de amigos en común.
    const LIMIT = 30;
    const friendIds = Array.from(myFriendIds);
    const mutualCounts = await this.secondDegree(currentUserId, myFriendIds, LIMIT);

    // 4. Candidatos: primero 2º grado por amigos en común; si faltan, se completa con usuarios recientes.
    const secondDegreeIds = [...mutualCounts.keys()]
      .sort((a, b) => mutualCounts.get(b)! - mutualCounts.get(a)!)
      .slice(0, LIMIT);
    const candidateSelect = {
      id: true, name: true, email: true, avatar: true, profileType: true, isVerified: true, role: true,
      posts: { select: { tags: true, location: true }, orderBy: { createdAt: 'desc' as const }, take: 3 },
    };
    const secondDegree = secondDegreeIds.length ? await this.prisma.user.findMany({
      where: { id: { in: secondDegreeIds }, profileType: 'personal', role: { not: 'ADMIN' } },
      select: candidateSelect,
    }) : [];
    const otherLimit = LIMIT - secondDegree.length;
    const otherWhere = {
      id: { notIn: [currentUserId, ...friendIds, ...secondDegreeIds] },
      profileType: 'personal' as const,
      role: { not: 'ADMIN' as const }, // la cuenta de administración no se sugiere como amistad
    };
    const otherCount = otherLimit ? await this.prisma.user.count({ where: otherWhere }) : 0;
    const maxOffset = Math.max(0, otherCount - otherLimit);
    const dailyRotation = Math.floor(Date.now() / 86400000);
    const otherOffset = maxOffset ? dailyRotation % (maxOffset + 1) : 0;
    const others = otherLimit && otherCount ? await this.prisma.user.findMany({
      where: otherWhere,
      select: candidateSelect,
      orderBy: { id: 'asc' },
      skip: otherOffset,
      take: otherLimit,
    }) : [];
    const candidates = [...secondDegree, ...others];
    if (candidates.length === 0) return [];

    // Perfil del usuario a partir de sus propias publicaciones (ya no valores fijos).
    const viewerPosts = await this.prisma.post.findMany({
      where: { authorId: currentUserId },
      select: { tags: true, location: true },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });
    const viewerTags = Array.from(new Set(viewerPosts.flatMap((p) => p.tags || [])));
    const viewerLocation = viewerPosts.find((p) => p.location)?.location || undefined;

    const candidateFeatures = candidates.map((cand) => {
      const mutualCount = mutualCounts.get(cand.id) || 0;

      // Tags acumulados
      const tags = Array.from(new Set(cand.posts.flatMap((p) => p.tags || [])));

      // Relación actual con el usuario
      const req = activeRequests.find(
        (r) => (r.requesterId === currentUserId && r.addresseeId === cand.id) ||
               (r.addresseeId === currentUserId && r.requesterId === cand.id)
      );

      let relationshipStatus: 'NONE' | 'REQUEST_SENT' | 'REQUEST_RECEIVED' = 'NONE';
      if (req && req.status === 'PENDING') {
        relationshipStatus = req.requesterId === currentUserId ? 'REQUEST_SENT' : 'REQUEST_RECEIVED';
      }

      return {
        id: cand.id,
        name: cand.name,
        email: cand.email,
        avatar: cand.avatar,
        profileType: cand.profileType,
        isVerified: cand.isVerified,
        location: cand.posts.find((p) => p.location)?.location || undefined,
        mutualCount,
        tags,
        relationshipStatus,
        friendshipId: req?.id,
      };
    });

    // Timeout, circuit breaker and fallback are configurable at runtime.
    const mlResults = await this.recommendations.recommend({
      user_id: currentUserId,
      limit: 15,
      user_features: { id: currentUserId, location: viewerLocation, tags: viewerTags },
      candidates: candidateFeatures.map(c => ({ id: c.id, name: c.name, avatar: c.avatar,
        profile_type: c.profileType, is_verified: c.isVerified, location: c.location,
        mutual_count: c.mutualCount, tags: c.tags })),
    });

    // 6. Ensamblar lista final ponderada con el ML Service o Fallback
    const mlMap = new Map(mlResults.map((item) => [item.id, item]));

    const scoredList = candidateFeatures.map((cand) => {
      const mlItem = mlMap.get(cand.id);
      const affinityScore = mlItem ? mlItem.score : Math.min(98, 65 + cand.mutualCount * 10 + (cand.isVerified ? 10 : 0));
      const recommendationReason = mlItem
        ? mlItem.recommendation_reason
        : (cand.mutualCount > 0
            ? `${cand.mutualCount} amigo${cand.mutualCount > 1 ? 's' : ''} en común · Afinidad en red`
            : cand.isVerified
            ? 'Perfil verificado en la comunidad'
            : 'Conexión recomendada en tu red');

      return {
        ...cand,
        affinityScore,
        recommendationReason,
        modelVersion: mlItem?.model_version || 'promexa-heuristic-v1',
        modelMode: mlItem?.model_mode || 'cold_start',
      };
    });

    const impressions = await this.prisma.recommendationImpression.createManyAndReturn({
      data: candidateFeatures.map(candidate => {
        const mlItem = mlMap.get(candidate.id);
        const candidateTags = candidate.tags || [];
        const userLocation = (viewerLocation || '').toLowerCase();
        const candidateLocation = (candidate.location || '').toLowerCase();
        return {
          viewerId: currentUserId,
          candidateId: candidate.id,
          mutualCount: candidate.mutualCount,
          tagSimilarity: recommendationTagSimilarity(viewerTags, candidateTags),
          locationMatch: Boolean(userLocation && candidateLocation && candidateLocation.includes(userLocation)),
          isVerified: candidate.isVerified,
          modelVersion: mlItem?.model_version || 'promexa-heuristic-v1',
          modelMode: mlItem?.model_mode || 'cold_start',
        };
      }),
      select: { id: true, candidateId: true },
    });

    const impressionIds = new Map(impressions.map(impression => [impression.candidateId, impression.id]));
    return scoredList
      .map(candidate => ({ ...candidate, recommendationImpressionId: impressionIds.get(candidate.id) }))
      .sort((a, b) => b.affinityScore - a.affinityScore);
  }

  /** Amigos de amigos → nº de amigos en común. Usa Neo4j si está activo; ante cualquier fallo, PostgreSQL. */
  private async secondDegree(userId: string, myFriendIds: Set<string>, limit: number): Promise<Map<string, number>> {
    if (this.graph?.enabled) {
      try {
        const fromGraph = await this.graph.friendsOfFriends(userId, limit);
        // El grafo puede ir unos segundos atrasado: PostgreSQL decide quién ya es amigo.
        for (const id of myFriendIds) fromGraph.delete(id);
        new JsonLogger().log({ event: 'recommendation_source', source: 'neo4j', candidates: fromGraph.size });
        return fromGraph;
      } catch (error) {
        new JsonLogger().warn({ event: 'neo4j_fallback', message: error?.message });
      }
    }
    const friendIds = Array.from(myFriendIds);
    const friendsOfFriends = friendIds.length ? await this.prisma.friendship.findMany({
      where: {
        status: 'ACCEPTED',
        requester: { profileType: 'personal' },
        addressee: { profileType: 'personal' },
        OR: [{ requesterId: { in: friendIds } }, { addresseeId: { in: friendIds } }],
      },
    }) : [];
    const mutualCounts = new Map<string, number>();
    for (const neighbours of friendshipIndex(friendsOfFriends, friendIds).values()) {
      for (const id of neighbours) {
        if (id !== userId && !myFriendIds.has(id)) mutualCounts.set(id, (mutualCounts.get(id) || 0) + 1);
      }
    }
    return mutualCounts;
  }

  async findByEmail(email: string) {
    return this.prisma.user.findUnique({
      where: { email: email.toLowerCase() },
    });
  }

  async findByEmailOrUsername(identifier: string) {
    const clean = (identifier || '').trim().toLowerCase();
    let user = await this.prisma.user.findUnique({
      where: { email: clean },
    });
    if (!user && !clean.includes('@')) {
      user = await this.prisma.user.findUnique({
        where: { email: `${clean}@promexa.com` },
      });
    }
    if (!user) {
      user = await this.prisma.user.findFirst({
        where: { name: { equals: clean, mode: 'insensitive' } },
      });
    }
    return user;
  }

  async findById(id: string) {
    return this.prisma.user.findUnique({
      where: { id },
    });
  }

  async searchUsers(query: string, currentUserId?: string) {
    if (!query || query.trim().length === 0) {
      return [];
    }

    const cleanQuery = query.trim();

    const users = await this.prisma.user.findMany({
      where: {
        AND: [
          currentUserId ? { id: { not: currentUserId } } : {},
          {
            OR: [
              { name: { contains: cleanQuery, mode: 'insensitive' } },
              { email: { contains: cleanQuery, mode: 'insensitive' } },
            ],
          },
        ],
      },
      take: 10,
    });

    return Promise.all(users.map(async u => {
      const relation = currentUserId ? await this.getRelationshipStatus(currentUserId, u.id) : null;
      return {
        id: u.id, name: u.name, email: u.email, profileType: u.profileType,
        isVerified: u.isVerified, avatar: u.avatar, role: u.role,
        relationshipStatus: relation?.status === 'SENT' ? 'REQUEST_SENT' : relation?.status === 'RECEIVED' ? 'REQUEST_RECEIVED' : relation?.status || 'NONE',
        canRequestFriendship: relation?.canRequestFriendship || false,
        canFollow: relation?.canFollow || false,
        canMessage: relation?.canMessage || false,
      };
    }));
  }

  async sendFriendRequest(currentUserId: string, targetId: string, recommendationImpressionId?: string) {
    return this.friendRequests.send(currentUserId, targetId, recommendationImpressionId);
  }

  /** Cualquier perfil puede seguir a otro (personas y negocios); es dirigido e inmediato. */
  async follow(currentUserId: string, targetId: string) {
    if (currentUserId === targetId) throw new BadRequestException('No puedes seguirte a ti mismo');
    const [current, target] = await Promise.all([this.findById(currentUserId), this.findById(targetId)]);
    if (!current || !target) throw new NotFoundException('Usuario no encontrado');
    try {
      await this.prisma.$transaction(async tx => {
        const follow = await tx.follow.create({ data: { followerId: currentUserId, followingId: targetId } });
        // Misma vía que las solicitudes de amistad: el outbox entrega la notificación aunque falle después.
        await tx.notificationOutbox.create({ data: { type: 'friendship.notification.v1', payload: {
          userId: targetId, actorId: currentUserId, type: 'NEW_FOLLOWER', friendshipId: follow.id,
          message: target.profileType === 'business' ? 'ha comenzado a seguir tu empresa' : 'ha comenzado a seguirte',
        } } });
      });
    } catch (error) {
      // Ya lo seguía (o doble clic): la restricción única evita el duplicado y una segunda notificación.
      if (error?.code !== 'P2002') throw error;
    }
    return { message: `Ahora sigues a ${target.name}`, status: 'FOLLOWING', isFollowing: true };
  }

  async unfollow(currentUserId: string, targetId: string) {
    await this.prisma.follow.deleteMany({ where: { followerId: currentUserId, followingId: targetId } });
    return { status: 'NONE', isFollowing: false };
  }

  async getRelationshipStatus(currentUserId: string, targetId: string) {
    const [current, target] = await Promise.all([this.findById(currentUserId), this.findById(targetId)]);
    if (!current || !target) throw new NotFoundException('Usuario no encontrado');
    const capabilities = {
      targetProfileType: target.profileType,
      isBusiness: target.profileType === 'business',
      canRequestFriendship: currentUserId !== targetId && current.profileType === 'personal' && target.profileType === 'personal',
      canFollow: currentUserId !== targetId,
      canMessage: await canMessage(this.prisma, currentUserId, targetId),
    };
    if (currentUserId === targetId) return { status: 'SELF', isFollowing: false, followsYou: false, ...capabilities };
    const pair = (followerId: string, followingId: string) => ({ followerId_followingId: { followerId, followingId } });
    const [friendship, following, follower] = await Promise.all([
      capabilities.canRequestFriendship ? this.prisma.friendship.findFirst({ where: { OR: [
        { requesterId: currentUserId, addresseeId: targetId },
        { requesterId: targetId, addresseeId: currentUserId },
      ] } }) : null,
      this.prisma.follow.findUnique({ where: pair(currentUserId, targetId) }),
      this.prisma.follow.findUnique({ where: pair(targetId, currentUserId) }),
    ]);
    // Entre personas, status describe la amistad; con un negocio de por medio, el seguimiento.
    let status = 'NONE';
    if (friendship && friendship.status !== 'REJECTED') {
      status = friendship.status === 'ACCEPTED' ? 'FRIENDS' : friendship.requesterId === currentUserId ? 'SENT' : 'RECEIVED';
    } else if (!capabilities.canRequestFriendship) {
      status = following ? 'FOLLOWING' : follower ? 'FOLLOWER' : 'NONE';
    }
    return { status, friendshipId: friendship && status !== 'NONE' ? friendship.id : undefined,
      isFollowing: Boolean(following), followsYou: Boolean(follower), ...capabilities };
  }

  async getPendingFriendRequests(userId: string) {
    // 1. Pending friend requests directed to this user
    const pending = await this.prisma.friendship.findMany({
      where: {
        addresseeId: userId,
        status: 'PENDING',
        requester: { profileType: 'personal' },
        addressee: { profileType: 'personal' },
      },
      include: {
        requester: {
          select: {
            id: true,
            name: true,
            email: true,
            avatar: true,
            profileType: true,
            isVerified: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const requestsList = pending.map((f) => ({
      id: f.id,
      type: 'FRIEND_REQUEST',
      status: f.status,
      message: 'Te ha enviado una solicitud de amistad',
      createdAt: f.createdAt,
      friendshipId: f.id,
      read: false,
      requester: f.requester,
    }));

    // 2. Notifications for this user (e.g. FRIEND_ACCEPTED, activity from friends)
    const notifications = await this.prisma.notification.findMany({
      where: {
        userId,
        type: { in: ['FRIEND_ACCEPTED', 'FRIEND_REJECTED', 'NEW_FOLLOWER', 'NEW_POST', 'NEW_COMMENT', 'NEW_PRODUCT', 'ORDER_REQUEST'] },
        read: false,
      },
      include: {
        actor: {
          select: {
            id: true,
            name: true,
            email: true,
            avatar: true,
            profileType: true,
            isVerified: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    const notifsList = notifications.map((n) => ({
      id: n.id,
      type: n.type,
      status: n.type === 'FRIEND_ACCEPTED' ? 'ACCEPTED' : n.type === 'FRIEND_REJECTED' ? 'REJECTED' : n.type,
      message: n.message,
      createdAt: n.createdAt,
      friendshipId: n.friendshipId,
      read: n.read,
      requester: n.actor,
    }));

    // Combine and sort by createdAt desc
    return [...requestsList, ...notifsList].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  async getNotifications(userId: string) {
    return this.getPendingFriendRequests(userId);
  }

  async dismissNotification(notificationId: string, currentUserId: string) {
    const notif = await this.prisma.notification.findUnique({
      where: { id: notificationId },
    });
    if (notif && notif.userId === currentUserId) {
      await this.prisma.notification.update({
        where: { id: notificationId },
        data: { read: true },
      });
      return { success: true };
    }
    return { success: false };
  }

  async acceptFriendRequest(requestId: string, currentUserId: string) {
    return this.friendRequests.accept(requestId, currentUserId);
  }

  async rejectFriendRequest(requestId: string, currentUserId: string) {
    return this.friendRequests.reject(requestId, currentUserId);
  }

  async create(data: {
    name: string;
    email: string;
    password: string;
    profileType: 'personal' | 'business';
  }) {
    const existing = await this.findByEmail(data.email);
    if (existing) {
      throw new ConflictException('El correo electrónico ya se encuentra registrado');
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(data.password, salt);

    const newUser = await this.prisma.user.create({
      data: {
        name: data.name,
        email: data.email.toLowerCase(),
        passwordHash,
        profileType: data.profileType === 'business' ? 'business' : 'personal',
        isVerified: data.profileType === 'business' ? false : true,
        avatar: null,
        role: 'USER',
      },
    });

    return newUser;
  }

  async getAllUsersForAdmin() {
    const [users, pending] = await Promise.all([this.listUsersForAdmin(), this.prisma.report.findMany({
      where: { status: 'PENDING' }, select: { targetType: true, targetId: true },
    })]);
    // Denuncias pendientes sobre publicaciones o productos de cada usuario.
    const ids = (type: 'post' | 'product') => pending.filter(r => r.targetType === type).map(r => r.targetId);
    const [posts, products] = await Promise.all([
      this.prisma.post.findMany({ where: { id: { in: ids('post') } }, select: { id: true, authorId: true } }),
      this.prisma.product.findMany({ where: { id: { in: ids('product') } }, select: { id: true, sellerId: true } }),
    ]);
    const owner = new Map<string, string>([...posts.map(p => [`post:${p.id}`, p.authorId] as const), ...products.map(p => [`product:${p.id}`, p.sellerId] as const)]);
    const counts = new Map<string, number>();
    for (const r of pending) {
      const id = owner.get(`${r.targetType}:${r.targetId}`);
      if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return users.map(user => ({ ...user, pendingReports: counts.get(user.id) ?? 0 }));
  }

  private listUsersForAdmin() {
    return this.prisma.user.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        email: true,
        profileType: true,
        isVerified: true,
        avatar: true,
        coverImage: true,
        bio: true,
        role: true,
        suspendedUntil: true,
        createdAt: true,
        updatedAt: true,
        dailyAccesses: { orderBy: { lastLoginAt: 'desc' }, take: 1, select: { lastLoginAt: true } },
        _count: {
          select: {
            posts: true,
            products: true,
            sentFriendRequests: { where: { status: 'ACCEPTED' } },
            receivedFriendRequests: { where: { status: 'ACCEPTED' } },
            followers: true,
          },
        },
      },
    });
  }

  async updateUserByAdmin(
    userId: string,
    data: {
      isVerified?: boolean;
      role?: 'USER' | 'BUSINESS' | 'ADMIN';
      name?: string;
      email?: string;
      profileType?: 'personal' | 'business';
      bio?: string;
      /** none = levantar sanción; suspend = días (1-365); block = permanente. */
      sanction?: { type: 'none' | 'suspend' | 'block'; days?: number };
    },
  ) {
    const user = await this.findById(userId);
    if (!user) {
      throw new NotFoundException('Usuario no encontrado');
    }
    let suspendedUntil: Date | null | undefined;
    if (data.sanction !== undefined) {
      const { type, days } = data.sanction ?? ({} as any);
      if (user.role === 'ADMIN') throw new BadRequestException('No se puede sancionar a un Administrador');
      if (type === 'none') suspendedUntil = null;
      else if (type === 'block') suspendedUntil = PERMANENT_BLOCK;
      else if (type === 'suspend' && Number.isInteger(days) && days >= 1 && days <= 365) suspendedUntil = new Date(Date.now() + days * 86400000);
      else throw new BadRequestException('Sanción inválida: usa none, block o suspend con 1 a 365 días');
    }

    return this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(data.isVerified !== undefined ? { isVerified: data.isVerified } : {}),
        ...(data.role ? { role: data.role } : {}),
        ...(data.name ? { name: data.name } : {}),
        ...(data.email ? { email: data.email.toLowerCase() } : {}),
        ...(data.profileType ? { profileType: data.profileType } : {}),
        ...(data.bio !== undefined ? { bio: data.bio } : {}),
        ...(suspendedUntil !== undefined ? { suspendedUntil } : {}),
      },
      select: {
        id: true,
        name: true,
        email: true,
        profileType: true,
        isVerified: true,
        avatar: true,
        coverImage: true,
        bio: true,
        role: true,
        suspendedUntil: true,
        createdAt: true,
      },
    });
  }

  async deleteUserByAdmin(userId: string) {
    const user = await this.findById(userId);
    if (!user) {
      throw new NotFoundException('Usuario no encontrado');
    }
    if (user.role === 'ADMIN') {
      throw new BadRequestException('No se puede eliminar una cuenta de Administrador');
    }
    await this.prisma.user.delete({
      where: { id: userId },
    });
    return { message: 'Usuario eliminado exitosamente' };
  }
}

