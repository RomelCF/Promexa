export type OrderStatus = 'REQUESTED' | 'ACCEPTED' | 'PAID' | 'COMPLETED' | 'REJECTED' | 'CANCELLED';
export type OrderRole = 'buyer' | 'seller';

export const ORDER_ACTIONS = ['accept', 'reject', 'pay', 'reject-payment', 'complete', 'cancel'] as const;
export type OrderAction = typeof ORDER_ACTIONS[number];

export const PAYMENT_METHODS = ['YAPE', 'PLIN', 'TRANSFERENCIA'] as const;
export const ACTIVE_STATUSES: OrderStatus[] = ['REQUESTED', 'ACCEPTED', 'PAID'];

/**
 * Máquina de estados del pedido directo:
 *   REQUESTED --accept(vendedor)--> ACCEPTED --pay(comprador, voucher)--> PAID --complete(vendedor)--> COMPLETED
 *   REQUESTED --reject(vendedor)--> REJECTED
 *   PAID --reject-payment(vendedor)--> ACCEPTED   (voucher inválido: el comprador vuelve a subirlo)
 *   REQUESTED | ACCEPTED --cancel(cualquiera)--> CANCELLED
 */
const RULES: Record<OrderAction, { from: OrderStatus[]; to: OrderStatus; by: OrderRole[] }> = {
  accept: { from: ['REQUESTED'], to: 'ACCEPTED', by: ['seller'] },
  reject: { from: ['REQUESTED'], to: 'REJECTED', by: ['seller'] },
  pay: { from: ['ACCEPTED'], to: 'PAID', by: ['buyer'] },
  'reject-payment': { from: ['PAID'], to: 'ACCEPTED', by: ['seller'] },
  complete: { from: ['PAID'], to: 'COMPLETED', by: ['seller'] },
  cancel: { from: ['REQUESTED', 'ACCEPTED'], to: 'CANCELLED', by: ['buyer', 'seller'] },
};

export class OrderRuleError extends Error {
  constructor(readonly code: 'forbidden' | 'invalid-state', message: string) { super(message); }
}

export function nextStatus(status: OrderStatus, action: OrderAction, role: OrderRole): OrderStatus {
  const rule = RULES[action];
  if (!rule.by.includes(role)) throw new OrderRuleError('forbidden', 'No puedes realizar esta acción sobre el pedido');
  if (!rule.from.includes(status)) throw new OrderRuleError('invalid-state', 'El pedido ya no está en un estado que permita esta acción');
  return rule.to;
}
