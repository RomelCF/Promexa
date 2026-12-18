import { PrismaService } from '../../database/postgres/prisma.service';
import { JsonLogger } from '../../observability/json.logger';
import { friendshipIndex } from './friendship-index';
import { RecommendationClient } from './recommendation.client';
import { SocialGraphService } from './social-graph.service';

function recommendationTagSimilarity(userTags: string[], candidateTags: string[]) {
  const user = new Set(userTags.map(tag => tag.toLowerCase()));
  const candidate = new Set(candidateTags.map(tag => tag.toLowerCase()));
  if (user.size && candidate.size) {
    const intersection = [...user].filter(tag => candidate.has(tag)).length;
    return intersection / new Set([...user, ...candidate]).size;
  }
  return candidate.size ? 0.35 : 0;
}

/**
 * Sugerencias de amistad: amigos de amigos (Neo4j o PostgreSQL), puntaje del ml-service con
 * reserva heurística y registro de exposiciones para reentrenar el modelo.
 * Extraída de UsersService (Extract Class, 18-12-2026); la fijan test/recommendations.characterization.test.cjs.
 */
export class RecommendedFriends {
  constructor(
    private readonly prisma: PrismaService,
    private readonly recommendations: RecommendationClient,
    private readonly graph?: SocialGraphService,
  ) {}

  /** El llamador ya comprobó que el usuario existe y es una cuenta personal. */
  async forUser(currentUserId: string) {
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
}
