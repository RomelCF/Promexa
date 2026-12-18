import { BadGatewayException, BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/postgres/prisma.service';
import { CreateOrderDto, OrderActionDto } from './dto/order.dto';
import { ACTIVE_STATUSES, nextStatus, OrderAction, OrderRole, OrderRuleError, OrderStatus } from './domain/order';
import { RouteEstimator } from './route-estimator';
import { ChatGateway } from '../chat/chat.gateway';
import { StorageService } from '../storage/storage.service';
import { billingEnabled, billingProblem, invoicePdf, ORDER_COMPLETED } from '../billing/flowfacture';

const party = { select: { id: true, name: true, avatar: true } };
const METHOD_LABEL = { YAPE: 'Yape', PLIN: 'Plin', TRANSFERENCIA: 'transferencia' };

function apiBase() {
  return (process.env.PUBLIC_API_URL || `http://localhost:${process.env.API_PORT || 3001}/api/v1`).replace(/\/$/, '');
}

@Injectable()
export class OrdersService {
  constructor(private readonly prisma: PrismaService, private readonly routeEstimator: RouteEstimator,
    private readonly realtime?: ChatGateway, private readonly storage?: StorageService) {}

  /** Imagen del voucher, solo para el comprador o el vendedor del pedido. */
  async voucher(userId: string, orderId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, select: { buyerId: true, sellerId: true, paymentProof: true } });
    if (!order || (order.buyerId !== userId && order.sellerId !== userId)) throw new NotFoundException('Pedido no encontrado');
    const file = order.paymentProof?.match(/\/storage\/images\/voucher\/[^/]+\/([0-9a-f-]{36}\.webp)$/)?.[1];
    if (!file) throw new NotFoundException('Este pedido no tiene voucher');
    return this.storage!.read('voucher', order.buyerId, file);
  }

  /** PDF del comprobante electrónico, solo para el comprador o el vendedor del pedido. */
  async invoice(userId: string, orderId: string) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, select: { buyerId: true, sellerId: true, invoiceId: true } });
    if (!order || (order.buyerId !== userId && order.sellerId !== userId)) throw new NotFoundException('Pedido no encontrado');
    if (!order.invoiceId || !billingEnabled()) throw new NotFoundException('Este pedido aún no tiene comprobante');
    try { return await invoicePdf(order.invoiceId); }
    catch { throw new BadGatewayException('No se pudo obtener el comprobante. Intenta en unos minutos'); }
  }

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
      select: {
        id: true, name: true, image: true, price: true, status: true, sellerId: true,
        category: true, deliveryOptions: true, preparationTimeMinutes: true,
        seller: { select: { businessAddress: true, businessLatitude: true, businessLongitude: true } },
      },
    });
    if (!product) throw new NotFoundException('El producto ya no esta disponible');
    if (product.sellerId === buyerId) throw new BadRequestException('No puedes comprar tu propio producto');
    if (product.status !== 'Disponible') throw new ConflictException('El vendedor pausó este producto por ahora');
    if (!product.deliveryOptions.includes(dto.deliveryMethod)) {
      throw new BadRequestException('Elige una modalidad de entrega que ofrezca el vendedor');
    }

    let pickupAt: Date | null = null;
    let deliveryAddress: string | null = null;
    let deliveryLatitude: number | null = null;
    let deliveryLongitude: number | null = null;
    let route: { distanceKm: number; durationMinutes: number } | null = null;
    if (dto.deliveryMethod === 'pickup') {
      if (!dto.pickupAt) throw new BadRequestException('Selecciona la fecha y hora de recojo');
      pickupAt = new Date(dto.pickupAt);
      if (!Number.isFinite(pickupAt.getTime()) || pickupAt <= new Date()) {
        throw new BadRequestException('La fecha y hora de recojo deben ser futuras');
      }
      if (dto.deliveryAddress?.trim() || dto.deliveryLatitude != null || dto.deliveryLongitude != null) {
        throw new BadRequestException('No indiques una ubicación de envío para el recojo en local');
      }
    } else {
      if (dto.deliveryLatitude == null || dto.deliveryLongitude == null) {
        throw new BadRequestException('Selecciona el punto de entrega en el mapa');
      }
      deliveryLatitude = dto.deliveryLatitude;
      deliveryLongitude = dto.deliveryLongitude;
      deliveryAddress = dto.deliveryAddress?.trim()
        || `Punto en el mapa (${deliveryLatitude.toFixed(5)}, ${deliveryLongitude.toFixed(5)})`;
      if (dto.pickupAt) throw new BadRequestException('La fecha de recojo solo se usa para la modalidad de recojo en local');
      const storeAddress = product.seller.businessAddress?.trim();
      const storeLatitude = product.seller.businessLatitude;
      const storeLongitude = product.seller.businessLongitude;
      if (storeLatitude != null && storeLongitude != null) {
        route = await this.routeEstimator.estimateCoordinates(
          { latitude: storeLatitude, longitude: storeLongitude },
          { latitude: deliveryLatitude, longitude: deliveryLongitude },
        );
      } else {
        if (!storeAddress) throw new BadRequestException('El vendedor debe seleccionar la ubicación de su negocio en el mapa');
        route = await this.routeEstimator.estimateFromAddressAndCoordinates(storeAddress, {
          latitude: deliveryLatitude,
          longitude: deliveryLongitude,
        });
      }
    }

    const quantity = dto.quantity ?? 1;
    const itemType = product.category === 'Servicios' ? 'service' : 'product';
    const note = dto.note?.trim() || null;
    const createdAt = new Date();
    const estimatedDeliveryAt = route
      ? new Date(createdAt.getTime() + (route.durationMinutes + (product.preparationTimeMinutes ?? 0)) * 60000)
      : null;
    const quantityLabel = itemType === 'service' ? 'personas' : 'unidades';
    const deliverySummary = dto.deliveryMethod === 'pickup'
      ? `Recojo programado: ${pickupAt!.toLocaleString('es-PE', { timeZone: 'America/Lima' })}`
      : `Envío a: ${deliveryAddress}\nDistancia aproximada: ${route!.distanceKm} km · Llegada estimada: ${estimatedDeliveryAt!.toLocaleString('es-PE', { timeZone: 'America/Lima' })}`;
    const preparationSummary = product.preparationTimeMinutes
      ? `\nPreparación estimada: ${product.preparationTimeMinutes} min`
      : '';
    try {
      // Serializable: dos clics simultáneos no crean dos pedidos activos del mismo producto.
      let message;
      const created = await this.prisma.$transaction(async tx => {
        const active = await tx.order.findFirst({ where: { buyerId, productId: product.id, status: { in: ACTIVE_STATUSES } } });
        if (active) throw new ConflictException('Ya tienes una compra en curso de este producto');
        const order = await tx.order.create({ data: {
          productId: product.id, buyerId, sellerId: product.sellerId, productName: product.name, productImage: product.image,
          unitPrice: new Prisma.Decimal(product.price).toDecimalPlaces(2), quantity, itemType,
          deliveryMethod: dto.deliveryMethod, pickupAt, deliveryAddress,
          deliveryLatitude, deliveryLongitude,
          preparationTimeMinutes: product.preparationTimeMinutes,
          routeDistanceKm: route?.distanceKm ?? null, routeDurationMinutes: route?.durationMinutes ?? null,
          estimatedDeliveryAt, buyerNote: note,
        } });
        // El pedido abre (o continúa) la conversación: así el vendedor puede responder y ve el producto adjunto.
        message = await tx.message.create({ data: {
          senderId: buyerId, recipientId: product.sellerId, productId: product.id, productName: product.name, productImage: product.image,
          text: `🛒 Solicitud de ${itemType === 'service' ? 'servicio' : 'compra'}: ${quantity} ${quantityLabel} × ${product.name}\n${deliverySummary}${preparationSummary}${note ? `\n"${note}"` : ''}`,
        } });
        // Aviso en la campanita del negocio, en la misma transacción que el pedido.
        await tx.notification.create({ data: {
          userId: product.sellerId, actorId: buyerId, type: 'ORDER_REQUEST', friendshipId: order.id,
          message: `Nueva solicitud de ${itemType === 'service' ? 'servicio' : 'compra'}: ${quantity} ${quantityLabel} × ${product.name}`,
        } });
        return order;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      this.realtime?.deliver(message);
      return this.serialize(created);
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
    try { status = nextStatus(order.status as OrderStatus, action, role, order.deliveryMethod === 'shipping' ? 'shipping' : 'pickup'); }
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
        text = `✅ Aceptó tu solicitud de compra. Realiza el pago y sube tu voucher en "Historial y Pagos".`;
        break;
      case 'reject':
        data.sellerNote = dto.note || null;
        text = `❌ No pudo atender tu solicitud de compra${dto.note ? `: ${dto.note}` : '.'}`;
        break;
      case 'pay': {
        if (!dto.paymentMethod) throw new BadRequestException('Indica el método de pago');
        const voucher = new RegExp(`^${apiBase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/storage/images/voucher/${order.buyerId}/[0-9a-f-]{36}\\.webp$`);
        if (!dto.paymentProof || !voucher.test(dto.paymentProof)) throw new BadRequestException('Sube la imagen del voucher de pago');
        // Comprobante opcional: sin datos no se emite (pedidos de antes de la facturación).
        const billing = dto.billingType ? { billingType: dto.billingType, billingDocument: dto.billingDocument, billingName: dto.billingName } : null;
        const problem = billing && billingProblem(billing.billingType, billing.billingDocument, billing.billingName);
        if (problem) throw new BadRequestException(problem);
        Object.assign(data, { paymentMethod: dto.paymentMethod, paymentProof: dto.paymentProof, paidAt: now, sellerNote: null },
          billing || { billingType: null, billingDocument: null, billingName: null });
        text = `💸 Pagó por ${METHOD_LABEL[dto.paymentMethod]} y subió su voucher. Revísalo en "Pedidos".`;
        break;
      }
      case 'reject-payment':
        Object.assign(data, { paymentProof: null, paidAt: null, sellerNote: dto.note || null });
        text = `⚠️ No pudo validar tu pago${dto.note ? `: ${dto.note}` : '.'} Sube un nuevo voucher en "Historial y Pagos".`;
        break;
      case 'complete':
        data.completedAt = now;
        text = `🎉 Confirmó tu pago. ¡Compra completada!`;
        break;
      case 'prepare':
        data.preparingAt = now;
        text = `✅ Confirmó tu pago y está preparando tu pedido.`;
        break;
      case 'ship': {
        const seller = await this.prisma.user.findUnique({ where: { id: order.sellerId }, select: { businessLatitude: true, businessLongitude: true } });
        if (seller?.businessLatitude == null || seller.businessLongitude == null || order.deliveryLatitude == null || order.deliveryLongitude == null) {
          throw new BadRequestException('Falta la ubicación del local o del cliente para trazar el envío');
        }
        const path = await this.routeEstimator.routePath(
          { latitude: seller.businessLatitude, longitude: seller.businessLongitude },
          { latitude: order.deliveryLatitude, longitude: order.deliveryLongitude },
        );
        // El reparto simulado tarda lo que se estimó al crear el pedido.
        const minutes = order.routeDurationMinutes && order.routeDurationMinutes > 0 ? order.routeDurationMinutes : 30;
        Object.assign(data, { shippedAt: now, estimatedDeliveryAt: new Date(now.getTime() + minutes * 60000), routeGeometry: path });
        text = `🚚 Tu pedido salió a reparto. Síguelo en el mapa de "Historial y Pagos".`;
        break;
      }
      case 'deliver':
        data.completedAt = now;
        text = `📦 Confirmó que recibió el pedido. ¡Compra completada!`;
        break;
      case 'cancel':
        if (role === 'seller') data.sellerNote = dto.note || null;
        text = `🚫 Canceló el pedido${dto.note ? `: ${dto.note}` : '.'}`;
        break;
    }

    const message = await this.prisma.$transaction(async tx => {
      // Solo avanza si nadie lo cambió desde que se leyó (dos pestañas, comprador y vendedor a la vez).
      const updated = await tx.order.updateMany({ where: { id: order.id, status: order.status }, data });
      if (!updated.count) throw new ConflictException('El pedido cambió mientras tanto. Recarga la página');
      // Misma transacción que el cambio de estado: si el pedido se completa, el comprobante queda encolado sí o sí.
      if (status === 'COMPLETED' && order.billingDocument && billingEnabled()) {
        await tx.notificationOutbox.create({ data: { type: ORDER_COMPLETED, payload: { orderId: order.id } } });
      }
      return tx.message.create({ data: {
        senderId: userId, recipientId: role === 'buyer' ? order.sellerId : order.buyerId,
        text: `${text}\n(${order.quantity} ${order.itemType === 'service' ? 'personas' : 'unidades'} × ${order.productName})`,
        ...(order.productId ? { productId: order.productId, productName: order.productName, productImage: order.productImage } : {}),
      } });
    });
    this.realtime?.deliver(message);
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
