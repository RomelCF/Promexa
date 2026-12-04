import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/postgres/prisma.service';
import { CreateOrderDto, OrderActionDto } from './dto/order.dto';
import { ACTIVE_STATUSES, nextStatus, OrderAction, OrderRole, OrderRuleError, OrderStatus } from './domain/order';

const party = { select: { id: true, name: true, avatar: true } };
const METHOD_LABEL = { YAPE: 'Yape', PLIN: 'Plin', TRANSFERENCIA: 'transferencia' };

function apiBase() {
  return (process.env.PUBLIC_API_URL || `http://localhost:${process.env.API_PORT || 3001}/api/v1`).replace(/\/$/, '');
}

@Injectable()
export class OrdersService {
  constructor(private readonly prisma: PrismaService) {}

  private serialize(order: any, firstContactAt?: Date) {
    const unitPrice = new Prisma.Decimal(order.unitPrice);
    return { ...order, unitPrice: unitPrice.toFixed(2), total: unitPrice.mul(order.quantity).toFixed(2),
      ...(firstContactAt ? { firstContactAt } : {}) };
  }

  async create(buyerId: string, dto: CreateOrderDto) {
    const buyer = await this.prisma.user.findUnique({ where: { id: buyerId }, select: { profileType: true } });
    if (!buyer || buyer.profileType !== 'personal') throw new ForbiddenException('Solo las cuentas personales pueden comprar');
    const product = await this.prisma.product.findFirst({
      where: { id: dto.productId, seller: { profileType: 'business' } },
      select: { id: true, name: true, image: true, price: true, status: true, sellerId: true },
    });
    if (!product) throw new NotFoundException('El producto ya no esta disponible');
    if (product.sellerId === buyerId) throw new BadRequestException('No puedes comprar tu propio producto');
    if (product.status !== 'Disponible') throw new ConflictException('El vendedor pausó este producto por ahora');
    const quantity = dto.quantity ?? 1;
    try {
      // Serializable: dos clics simultáneos no crean dos pedidos activos del mismo producto.
      return this.serialize(await this.prisma.$transaction(async tx => {
        const active = await tx.order.findFirst({ where: { buyerId, productId: product.id, status: { in: ACTIVE_STATUSES } } });
        if (active) throw new ConflictException('Ya tienes una compra en curso de este producto');
        const order = await tx.order.create({ data: {
          productId: product.id, buyerId, sellerId: product.sellerId, productName: product.name, productImage: product.image,
          unitPrice: new Prisma.Decimal(product.price).toDecimalPlaces(2), quantity, buyerNote: dto.note || null,
        } });
        // El pedido abre (o continúa) la conversación: así el vendedor puede responder y ve el producto adjunto.
        await tx.message.create({ data: {
          senderId: buyerId, recipientId: product.sellerId, productId: product.id, productName: product.name, productImage: product.image,
          text: `🛒 Solicitud de compra: ${quantity} × ${product.name}${dto.note ? `\n"${dto.note}"` : ''}`,
        } });
        return order;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
    } catch (error) {
      if (error?.code === 'P2034') throw new ConflictException('Hubo otra solicitud al mismo tiempo, intenta de nuevo');
      throw error;
    }
  }

  async act(userId: string, orderId: string, action: OrderAction, dto: OrderActionDto) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order || (order.buyerId !== userId && order.sellerId !== userId)) throw new NotFoundException('Pedido no encontrado');
    const role: OrderRole = order.buyerId === userId ? 'buyer' : 'seller';
    let status: OrderStatus;
    try { status = nextStatus(order.status as OrderStatus, action, role); }
    catch (error) {
      if (error instanceof OrderRuleError) throw error.code === 'forbidden' ? new ForbiddenException(error.message) : new ConflictException(error.message);
      throw error;
    }

    const now = new Date();
    const data: Prisma.OrderUpdateManyMutationInput = { status };
    let text: string;
    switch (action) {
      case 'accept':
        data.acceptedAt = now;
        text = `✅ Aceptó tu solicitud de compra. Realiza el pago y sube tu voucher en "Pedidos".`;
        break;
      case 'reject':
        data.sellerNote = dto.note || null;
        text = `❌ No pudo atender tu solicitud de compra${dto.note ? `: ${dto.note}` : '.'}`;
        break;
      case 'pay': {
        if (!dto.paymentMethod) throw new BadRequestException('Indica el método de pago');
        const voucher = new RegExp(`^${apiBase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/storage/images/voucher/${order.buyerId}/[0-9a-f-]{36}\\.webp$`);
        if (!dto.paymentProof || !voucher.test(dto.paymentProof)) throw new BadRequestException('Sube la imagen del voucher de pago');
        Object.assign(data, { paymentMethod: dto.paymentMethod, paymentProof: dto.paymentProof, paidAt: now, sellerNote: null });
        text = `💸 Pagó por ${METHOD_LABEL[dto.paymentMethod]} y subió su voucher. Revísalo en "Pedidos".`;
        break;
      }
      case 'reject-payment':
        Object.assign(data, { paymentProof: null, paidAt: null, sellerNote: dto.note || null });
        text = `⚠️ No pudo validar tu pago${dto.note ? `: ${dto.note}` : '.'} Sube un nuevo voucher en "Pedidos".`;
        break;
      case 'complete':
        data.completedAt = now;
        text = `🎉 Confirmó tu pago. ¡Compra completada!`;
        break;
      case 'cancel':
        if (role === 'seller') data.sellerNote = dto.note || null;
        text = `🚫 Canceló el pedido${dto.note ? `: ${dto.note}` : '.'}`;
        break;
    }

    await this.prisma.$transaction(async tx => {
      // Solo avanza si nadie lo cambió desde que se leyó (dos pestañas, comprador y vendedor a la vez).
      const updated = await tx.order.updateMany({ where: { id: order.id, status: order.status }, data });
      if (!updated.count) throw new ConflictException('El pedido cambió mientras tanto. Recarga la página');
      await tx.message.create({ data: {
        senderId: userId, recipientId: role === 'buyer' ? order.sellerId : order.buyerId, text: `${text}\n(${order.quantity} × ${order.productName})`,
        ...(order.productId ? { productId: order.productId, productName: order.productName, productImage: order.productImage } : {}),
      } });
    });
    return this.serialize(await this.prisma.order.findUnique({ where: { id: order.id } }));
  }

  async purchases(buyerId: string) {
    const orders = await this.prisma.order.findMany({ where: { buyerId }, include: { seller: party }, orderBy: { createdAt: 'desc' } });
    return orders.map(order => this.serialize(order));
  }

  /** Solicitudes del vendedor, en orden de llegada: primero quien escribió antes por ese producto. */
  async sales(sellerId: string) {
    const seller = await this.prisma.user.findUnique({ where: { id: sellerId }, select: { profileType: true } });
    if (!seller || seller.profileType !== 'business') throw new ForbiddenException('Solo las cuentas de negocio reciben pedidos');
    const orders = await this.prisma.order.findMany({ where: { sellerId }, include: { buyer: party }, orderBy: { createdAt: 'asc' } });
    if (!orders.length) return [];
    const firstMessages = await this.prisma.message.groupBy({
      by: ['senderId', 'productId'],
      where: { recipientId: sellerId, senderId: { in: [...new Set(orders.map(o => o.buyerId))] },
        productId: { in: [...new Set(orders.map(o => o.productId).filter(Boolean))] } },
      _min: { createdAt: true },
    });
    const firstContact = new Map(firstMessages.map(m => [`${m.senderId}:${m.productId}`, m._min.createdAt]));
    return orders
      .map(order => this.serialize(order, firstContact.get(`${order.buyerId}:${order.productId}`) || order.createdAt))
      .sort((a, b) => a.firstContactAt.getTime() - b.firstContactAt.getTime());
  }
}
