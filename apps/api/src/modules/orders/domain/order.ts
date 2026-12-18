export type OrderStatus = 'REQUESTED' | 'ACCEPTED' | 'PAID' | 'PREPARING' | 'SHIPPED' | 'COMPLETED' | 'REJECTED' | 'CANCELLED';
export type DeliveryMethod = 'pickup' | 'shipping';
export type OrderRole = 'buyer' | 'seller';

export const ORDER_ACTIONS = ['accept', 'reject', 'pay', 'reject-payment', 'complete', 'prepare', 'ship', 'deliver', 'cancel'] as const;
export type OrderAction = typeof ORDER_ACTIONS[number];

export const PAYMENT_METHODS = ['YAPE', 'PLIN', 'TRANSFERENCIA'] as const;
export const ACTIVE_STATUSES: OrderStatus[] = ['REQUESTED', 'ACCEPTED', 'PAID', 'PREPARING', 'SHIPPED'];

/**
 * Máquina de estados del pedido directo:
 *   REQUESTED --accept(vendedor)--> ACCEPTED --pay(comprador, voucher)--> PAID
 *   Recojo:  PAID --complete(vendedor)--> COMPLETED
 *   Envío:   PAID --prepare(vendedor)--> PREPARING --ship(vendedor)--> SHIPPED --deliver(comprador)--> COMPLETED
 *   REQUESTED --reject(vendedor)--> REJECTED
 *   PAID --reject-payment(vendedor)--> ACCEPTED   (voucher inválido: el comprador vuelve a subirlo)
 *   REQUESTED | ACCEPTED --cancel(cualquiera)--> CANCELLED
 */
const RULES: Record<OrderAction, { from: OrderStatus[]; to: OrderStatus; by: OrderRole[]; method?: DeliveryMethod }> = {
  accept: { from: ['REQUESTED'], to: 'ACCEPTED', by: ['seller'] },
  reject: { from: ['REQUESTED'], to: 'REJECTED', by: ['seller'] },
  pay: { from: ['ACCEPTED'], to: 'PAID', by: ['buyer'] },
  'reject-payment': { from: ['PAID'], to: 'ACCEPTED', by: ['seller'] },
  complete: { from: ['PAID'], to: 'COMPLETED', by: ['seller'], method: 'pickup' },
  prepare: { from: ['PAID'], to: 'PREPARING', by: ['seller'], method: 'shipping' },
  ship: { from: ['PREPARING'], to: 'SHIPPED', by: ['seller'], method: 'shipping' },
  deliver: { from: ['SHIPPED'], to: 'COMPLETED', by: ['buyer'], method: 'shipping' },
  cancel: { from: ['REQUESTED', 'ACCEPTED'], to: 'CANCELLED', by: ['buyer', 'seller'] },
};

export class OrderRuleError extends Error {
  constructor(readonly code: 'forbidden' | 'invalid-state', message: string) { super(message); }
}

export function nextStatus(status: OrderStatus, action: OrderAction, role: OrderRole, method: DeliveryMethod = 'pickup'): OrderStatus {
  const rule = RULES[action];
  if (!rule.by.includes(role)) throw new OrderRuleError('forbidden', 'No puedes realizar esta acción sobre el pedido');
  if (rule.method && rule.method !== method) {
    throw new OrderRuleError('invalid-state', rule.method === 'shipping'
      ? 'Esta acción solo aplica a pedidos con envío a domicilio'
      : 'Los envíos a domicilio se completan cuando el cliente confirma que llegó');
  }
  if (!rule.from.includes(status)) throw new OrderRuleError('invalid-state', 'El pedido ya no está en un estado que permita esta acción');
  return rule.to;
}
