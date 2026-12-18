export type OrderStatus = 'REQUESTED' | 'ACCEPTED' | 'PAID' | 'PREPARING' | 'SHIPPED' | 'COMPLETED' | 'REJECTED' | 'CANCELLED';
export type OrderAction = 'accept' | 'reject' | 'pay' | 'reject-payment' | 'complete' | 'prepare' | 'ship' | 'deliver' | 'cancel';
export type PaymentMethod = 'YAPE' | 'PLIN' | 'TRANSFERENCIA';

interface Party { id: string; name: string; avatar?: string | null }

export interface Order {
  id: string;
  productId: string | null;
  buyerId: string;
  sellerId: string;
  productName: string;
  productImage: string | null;
  unitPrice: string;
  total: string;
  quantity: number;
  itemType?: 'product' | 'service';
  deliveryMethod?: 'pickup' | 'shipping';
  pickupAt?: string | null;
  deliveryAddress?: string | null;
  deliveryLatitude?: number | null;
  deliveryLongitude?: number | null;
  preparationTimeMinutes?: number | null;
  routeDistanceKm?: number | null;
  routeDurationMinutes?: number | null;
  estimatedDeliveryAt?: string | null;
  preparingAt?: string | null;
  shippedAt?: string | null;
  completedAt?: string | null;
  routeGeometry?: [number, number][] | null;
  status: OrderStatus;
  buyerNote: string | null;
  sellerNote: string | null;
  paymentMethod: PaymentMethod | null;
  paymentProof: string | null;
  billingType?: 'boleta' | 'factura' | null;
  billingDocument?: string | null;
  billingName?: string | null;
  invoiceId?: string | null;
  invoiceNumber?: string | null;
  invoiceError?: string | null;
  createdAt: string;
  firstContactAt?: string;
  buyer?: Party;
  seller?: Party;
}

export const STATUS_LABEL: Record<OrderStatus, { text: string; className: string }> = {
  REQUESTED: { text: 'Solicitado', className: 'bg-blue-100 text-blue-700' },
  ACCEPTED: { text: 'Aceptado · pendiente de pago', className: 'bg-amber-100 text-amber-700' },
  PAID: { text: 'Pago por validar', className: 'bg-purple-100 text-purple-700' },
  PREPARING: { text: 'En preparación', className: 'bg-orange-100 text-orange-700' },
  SHIPPED: { text: 'En camino', className: 'bg-sky-100 text-sky-700' },
  COMPLETED: { text: 'Completado', className: 'bg-green-100 text-green-700' },
  REJECTED: { text: 'Rechazado', className: 'bg-red-100 text-red-700' },
  CANCELLED: { text: 'Cancelado', className: 'bg-gray-200 text-gray-700' },
};

export const PAYMENT_LABEL: Record<PaymentMethod, string> = { YAPE: 'Yape', PLIN: 'Plin', TRANSFERENCIA: 'Transferencia' };

/** "3 compras", y desde 10 se redondea: "+10 compras", "+20 compras"... */
export function purchasesLabel(count = 0) {
  if (count < 1) return '';
  if (count < 10) return `${count} compra${count === 1 ? '' : 's'}`;
  return `+${Math.floor(count / 10) * 10} compras`;
}

export async function ordersRequest<T = Order>(path: string, token: string | null, options: RequestInit = {}): Promise<T> {
  if (!token) throw new Error('Inicia sesion para continuar');
  const base = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api/v1';
  const res = await fetch(`${base}/orders${path}`, {
    ...options, cache: 'no-store', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  if (!res.ok) {
    const message = data.message ?? data.error;
    throw new Error(Array.isArray(message) ? message.join('. ') : message || 'No se pudo completar la operación');
  }
  return data;
}
