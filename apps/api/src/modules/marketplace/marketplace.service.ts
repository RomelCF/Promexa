import { JsonLogger } from '../../observability/json.logger';
import { BadRequestException, Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../database/postgres/prisma.service';
import { CreateProductDto, CreateProductReviewDto, UpdateProductDto, UpdateProductReviewDto } from './dto/product.dto';
import { localDay } from '../analytics/analytics.service';
import { interestRange, summarizeInterest } from './interest-metrics';
const seller = { select: {
  name: true, isVerified: true, avatar: true, businessAddress: true,
  businessLatitude: true, businessLongitude: true, businessHours: true,
} };
const purchases = { select: { orders: { where: { status: 'COMPLETED' as const } } } };
@Injectable()
export class MarketplaceService {
  constructor(private readonly prisma: PrismaService) {}
  private async requireBusiness(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        name: true, isVerified: true, profileType: true, businessAddress: true,
        businessLatitude: true, businessLongitude: true, businessHours: true,
      },
    });
    if (!user) throw new NotFoundException('Usuario no encontrado');
    if (user.profileType !== 'business') throw new ForbiddenException('Solo las cuentas de negocio pueden administrar productos');
    return user;
  }
  private serialize(product: any) {
    const { seller: profile, _count, ...data } = product;
    return {
      ...data,
      locationAddress: profile.businessAddress || null,
      pickupAddress: product.deliveryOptions.includes('pickup') ? profile.businessAddress : null,
      serviceHours: product.category === 'Servicios' ? profile.businessHours : null,
      purchases: _count?.orders ?? 0, store: profile.name, sellerAvatar: profile.avatar, isVerified: profile.isVerified,
      image: product.image || '', createdAt: product.createdAt.getTime(),
    };
  }

  private async notifyFollowers(actorId: string, actorName: string, productName: string, productId: string): Promise<void> {
    try {
      const friendships = await this.prisma.friendship.findMany({
        where: {
          status: 'ACCEPTED',
          OR: [
            { requesterId: actorId, requester: { profileType: 'personal' }, addressee: { profileType: 'personal' } },
            { addresseeId: actorId, requester: { profileType: 'personal' } },
          ],
        },
        select: { requesterId: true, addresseeId: true },
      });

      const friendIds = friendships.map((f) =>
        f.requesterId === actorId ? f.addresseeId : f.requesterId,
      );

      if (!friendIds.length) return;

      await this.prisma.notification.createMany({
        data: friendIds.map((userId) => ({
          userId,
          actorId,
          type: 'NEW_PRODUCT',
          message: `${actorName} oferto un nuevo producto: "${productName}"`,
          friendshipId: productId,
          read: false,
        })),
        skipDuplicates: true,
      });
    } catch (err) {
      new JsonLogger().error({ event: 'marketplace_notification_failed', error: err instanceof Error ? err.message : String(err) });
    }
  }

  async find(id: string) {
    const product = await this.prisma.product.findUnique({ where: { id, seller: { profileType: 'business' } }, include: { seller, _count: purchases } });
    if (!product) throw new NotFoundException('El producto ya no esta disponible');
    return this.serialize(product);
  }
  async list() {
    const products = await this.prisma.product.findMany({ where: { seller: { profileType: 'business' } }, include: { seller, _count: purchases }, orderBy: { createdAt: 'desc' } });
    return products.map(product => this.serialize(product));
  }
  async recordView(viewerId: string, productId: string, now = new Date()) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId, seller: { profileType: 'business' } }, select: { sellerId: true },
    });
    if (!product) throw new NotFoundException('El producto ya no esta disponible');
    const viewer = await this.prisma.user.findUnique({
      where: { id: viewerId }, select: { profileType: true, role: true },
    });
    if (!viewer) throw new NotFoundException('Usuario no encontrado');
    if (viewer.profileType !== 'personal' || viewer.role === 'ADMIN' || product.sellerId === viewerId) {
      return { recorded: false };
    }
    // Deduplicate per Lima calendar day; reporting deduplicates again across the selected period.
    const result = await this.prisma.productView.createMany({
      data: [{ productId, viewerId, day: new Date(`${localDay(now)}T00:00:00Z`), firstViewedAt: now }], skipDuplicates: true,
    });
    return { recorded: result.count === 1 };
  }

  private async requireReviewableProduct(userId: string, productId: string) {
    await this.requirePersonal(userId);
    const product = await this.prisma.product.findUnique({
      where: { id: productId, seller: { profileType: 'business' } },
      select: { id: true, sellerId: true },
    });
    if (!product) throw new NotFoundException('El producto ya no esta disponible');
    if (product.sellerId === userId) throw new ForbiddenException('No puedes reseñar tu propio producto');
    return product;
  }

  async reviews(userId: string, productId: string) {
    await this.find(productId);
    const [rows, aggregate, currentReview] = await Promise.all([
      this.prisma.productReview.findMany({
        where: { productId },
        include: { user: { select: { id: true, name: true, avatar: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.productReview.aggregate({ where: { productId }, _avg: { rating: true }, _count: { _all: true } }),
      this.prisma.productReview.findUnique({ where: { productId_userId: { productId, userId } } }),
    ]);
    // "Compra verificada": quien reseña tiene un pedido COMPLETADO de este producto.
    const verified = new Set((await this.prisma.order.findMany({
      where: { productId, status: 'COMPLETED', buyerId: { in: rows.map(r => r.userId) } },
      select: { buyerId: true }, distinct: ['buyerId'],
    })).map(o => o.buyerId));
    return {
      reviews: rows.map(({ user, ...review }) => ({ ...review, author: user, verifiedPurchase: verified.has(review.userId) })),
      averageRating: aggregate._avg.rating,
      total: aggregate._count._all,
      currentReview,
    };
  }

  async createReview(userId: string, productId: string, data: CreateProductReviewDto) {
    await this.requireReviewableProduct(userId, productId);
    const existing = await this.prisma.productReview.findUnique({
      where: { productId_userId: { productId, userId } },
      select: { id: true },
    });
    if (existing) throw new BadRequestException('Ya tienes una reseña para este producto; puedes editarla');
    return this.prisma.productReview.create({
      data: { productId, userId, rating: data.rating, comment: data.comment?.trim() || null },
    });
  }

  async updateReview(userId: string, productId: string, data: UpdateProductReviewDto) {
    await this.requireReviewableProduct(userId, productId);
    const result = await this.prisma.productReview.updateMany({
      where: { productId, userId },
      data: {
        rating: data.rating,
        ...(data.comment !== undefined ? { comment: data.comment.trim() || null } : {}),
      },
    });
    if (!result.count) throw new NotFoundException('No tienes una reseña para este producto');
    return this.prisma.productReview.findUnique({ where: { productId_userId: { productId, userId } } });
  }

  async deleteReview(userId: string, productId: string) {
    await this.requireReviewableProduct(userId, productId);
    const result = await this.prisma.productReview.deleteMany({ where: { productId, userId } });
    if (!result.count) throw new NotFoundException('No tienes una reseña para este producto');
    return { success: true };
  }

  private async requirePersonal(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { profileType: true } });
    if (!user || user.profileType !== 'personal') throw new ForbiddenException('Solo las cuentas personales pueden guardar productos');
  }

  async favorites(userId: string) {
    await this.requirePersonal(userId);
    const favorites = await this.prisma.productFavorite.findMany({
      where: { userId, product: { seller: { profileType: 'business' } } }, select: { productId: true },
    });
    return { productIds: favorites.map(row => row.productId) };
  }

  async setFavorite(userId: string, productId: string, saved: boolean) {
    await this.requirePersonal(userId);
    await this.find(productId);
    if (saved) await this.prisma.productFavorite.createMany({ data: [{ productId, userId }], skipDuplicates: true });
    else await this.prisma.productFavorite.deleteMany({ where: { productId, userId } });
    return { productId, saved };
  }

  async importFavorites(userId: string, productIds: string[]) {
    await this.requirePersonal(userId);
    const products = await this.prisma.product.findMany({
      where: { id: { in: [...new Set(productIds)] }, seller: { profileType: 'business' } }, select: { id: true },
    });
    if (products.length) await this.prisma.productFavorite.createMany({
      data: products.map(product => ({ productId: product.id, userId })), skipDuplicates: true,
    });
    return this.favorites(userId);
  }

  async metrics(userId: string, days?: string, now = new Date()) {
    await this.requireBusiness(userId);
    const range = interestRange(days, now);
    const products = await this.prisma.product.findMany({
      where: { sellerId: userId }, select: { id: true, name: true, status: true }, orderBy: { createdAt: 'desc' },
    });
    const ids = products.map(product => product.id);
    const eligiblePerson = { profileType: 'personal' as const, role: { not: 'ADMIN' as const } };
    const [views, inquiries, favorites] = await Promise.all([
      this.prisma.productView.groupBy({
        by: ['productId', 'viewerId', 'day'],
        where: { product: { sellerId: userId },
          firstViewedAt: { ...(range.previousStart ? { gte: range.previousStart } : {}), lt: range.end } },
        _min: { firstViewedAt: true },
      }),
      this.prisma.message.groupBy({
        by: ['productId', 'senderId'],
        where: { recipientId: userId, productId: { in: ids }, sender: eligiblePerson },
        _min: { createdAt: true },
      }),
      this.prisma.productFavorite.groupBy({
        by: ['productId'], where: { product: { sellerId: userId }, user: eligiblePerson }, _count: { _all: true },
      }),
    ]);
    const relevant = inquiries.filter(row => row._min.createdAt && row._min.createdAt < range.end
      && (!range.previousStart || row._min.createdAt >= range.previousStart));
    const replies = relevant.length ? await this.prisma.message.findMany({
      where: { senderId: userId, recipientId: { in: [...new Set(relevant.map(row => row.senderId))] },
        createdAt: { gte: new Date(relevant.reduce((minimum, row) => Math.min(minimum, row._min.createdAt!.getTime()), Infinity)), lt: range.end } },
      select: { recipientId: true, createdAt: true }, orderBy: { createdAt: 'asc' },
    }) : [];
    const current = summarizeInterest(products, views, inquiries, favorites, replies, range.start, range.end);
    const previous = range.start ? summarizeInterest(products, views, inquiries, favorites, replies, range.previousStart, range.start) : null;
    return { ...current, previous, period: { days: range.days,
      from: range.start?.toISOString() || null, to: now.toISOString(), timeZone: 'America/Lima' } };
  }

  async create(userId: string, data: CreateProductDto) {
    const user = await this.requireBusiness(userId);
    if (data.category === 'Servicios' && !user.businessHours?.trim()) {
      throw new BadRequestException('Configura el horario de atención en tu perfil para publicar servicios');
    }
    if (!user.businessAddress?.trim()) {
      throw new BadRequestException('Indica el nombre de la dirección del negocio en tu perfil');
    }
    if (user.businessLatitude == null || user.businessLongitude == null) {
      throw new BadRequestException('Selecciona la ubicación del negocio en el mapa de tu perfil');
    }
    const product = await this.prisma.product.create({
      data: { name: data.name, description: data.description, price: data.price,
        category: data.category, district: data.district, image: data.image || null,
        contactPhone: data.contactPhone || null, sellerId: userId,
        deliveryOptions: data.deliveryOptions, preparationTimeMinutes: data.preparationTimeMinutes ?? null,
        store: user.name, isVerified: user.isVerified, status: 'Disponible' },
      include: { seller },
    });

    // Notificar amigos/seguidores (fire-and-forget)
    this.notifyFollowers(userId, user.name, data.name, product.id);

    return this.serialize(product);
  }
  async update(userId: string, id: string, data: UpdateProductDto) {
    const user = await this.requireBusiness(userId);
    if (data.category === 'Servicios' && !user.businessHours?.trim()) {
      throw new BadRequestException('Configura el horario de atención en tu perfil para ofrecer servicios');
    }
    if (data.deliveryOptions !== undefined && !user.businessAddress?.trim()) {
      throw new BadRequestException('Indica el nombre de la dirección del negocio en tu perfil');
    }
    if (data.deliveryOptions !== undefined && (user.businessLatitude == null || user.businessLongitude == null)) {
      throw new BadRequestException('Selecciona la ubicación del negocio en el mapa de tu perfil');
    }
    const updateData = {
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.description !== undefined ? { description: data.description } : {}),
      ...(data.price !== undefined ? { price: data.price } : {}),
      ...(data.category !== undefined ? { category: data.category } : {}),
      ...(data.district !== undefined ? { district: data.district } : {}),
      ...(data.image !== undefined ? { image: data.image } : {}),
      ...(data.contactPhone !== undefined ? { contactPhone: data.contactPhone.trim() || null } : {}),
      ...(data.deliveryOptions !== undefined ? { deliveryOptions: data.deliveryOptions } : {}),
      ...(data.preparationTimeMinutes !== undefined ? { preparationTimeMinutes: data.preparationTimeMinutes } : {}),
    };
    if (Object.keys(updateData).length === 0) throw new BadRequestException('Indica al menos un campo para actualizar');
    const result = await this.prisma.product.updateMany({ where: { id, sellerId: userId }, data: updateData });
    if (!result.count) throw new NotFoundException('Producto no encontrado o no pertenece a tu cuenta');
    const product = await this.prisma.product.findUnique({
      where: { id, seller: { profileType: 'business' } }, include: { seller, _count: purchases },
    });
    if (!product) throw new NotFoundException('Producto no encontrado');
    return this.serialize(product);
  }
  async status(userId: string, id: string, status: string) {
    await this.requireBusiness(userId);
    const result = await this.prisma.product.updateMany({ where: { id, sellerId: userId }, data: { status } });
    if (!result.count) throw new NotFoundException('Producto no encontrado o no pertenece a tu cuenta');
    const product = await this.prisma.product.findUnique({ where: { id, seller: { profileType: 'business' } }, include: { seller, _count: purchases } });
    if (!product) throw new NotFoundException('Producto no encontrado');
    return this.serialize(product);
  }
  async remove(userId: string, id: string) {
    await this.requireBusiness(userId);
    const result = await this.prisma.product.deleteMany({ where: { id, sellerId: userId } });
    if (!result.count) throw new NotFoundException('Producto no encontrado o no pertenece a tu cuenta');
    return { success: true };
  }
}

