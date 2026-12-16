import { Prisma } from '@prisma/client';

// Facturación electrónica con FlowFacture (API de otro equipo). El emisor es la empresa dueña de la API key.
export const ORDER_COMPLETED = 'order.completed.v1';
export const BILLING_TYPES = ['boleta', 'factura'] as const;
export type BillingType = typeof BILLING_TYPES[number];

export function billingEnabled() {
  return Boolean(process.env.FLOWFACTURE_URL && process.env.FLOWFACTURE_API_KEY);
}

/** RUC peruano: 11 dígitos, prefijo válido y dígito verificador de SUNAT (módulo 11). */
export function validRuc(ruc: string) {
  if (!/^(10|15|17|20)\d{9}$/.test(ruc)) return false;
  const sum = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2].reduce((acc, weight, i) => acc + weight * Number(ruc[i]), 0);
  return (11 - (sum % 11)) % 10 === Number(ruc[10]);
}

/** Datos del comprobante que el comprador indica al pagar. Devuelve el mensaje de error o null. */
export function billingProblem(type: string, document?: string, name?: string) {
  if (!(BILLING_TYPES as readonly string[]).includes(type)) return 'Elige boleta o factura';
  if (type === 'boleta' && !/^\d{8}$/.test(document || '')) return 'El DNI debe tener 8 dígitos';
  if (type === 'factura' && !validRuc(document || '')) return 'El RUC no es válido';
  if (!name || name.length < 2) return type === 'factura' ? 'Indica la razón social' : 'Indica tu nombre completo';
  return null;
}

/** Fallo temporal (red, 401/403, 429, 5xx): el outbox reintenta con la misma Idempotency-Key. */
export class BillingRetry extends Error {
  constructor(readonly outboxCode: string, readonly retryAfterMs?: number) { super(outboxCode); }
}

type InvoiceOrder = {
  id: string; productName: string; itemType: string; quantity: number; unitPrice: Prisma.Decimal | number | string;
  billingType: string | null; billingDocument: string | null; billingName: string | null;
};

const base = () => process.env.FLOWFACTURE_URL!.replace(/\/$/, '');
const headers = () => ({ 'X-API-Key': process.env.FLOWFACTURE_API_KEY!, Accept: 'application/json' });

export async function issueInvoice(order: InvoiceOrder, fetchImpl: typeof fetch = fetch) {
  const factura = order.billingType === 'factura';
  let res: Response;
  try {
    res = await fetchImpl(`${base()}/api/v1/comprobantes/libre`, {
      method: 'POST',
      // Misma clave en cada reintento: FlowFacture devuelve el mismo comprobante y no lo duplica.
      headers: { ...headers(), 'Content-Type': 'application/json', 'Idempotency-Key': `promexa-order-${order.id}` },
      body: JSON.stringify({
        tipo: factura ? 'factura' : 'boleta',
        serie: factura ? 'F001' : 'B001',
        cliente: { tipo_doc: factura ? 'RUC' : 'DNI', numero: order.billingDocument, razon_social: order.billingName },
        lineas: [{
          descripcion: order.productName, unidad: order.itemType === 'service' ? 'ZZ' : 'NIU', cantidad: order.quantity,
          // shortcut: todo se emite como gravado con IGV incluido en el precio; agregar afectación por producto si un vendedor no está afecto.
          precio_unitario: new Prisma.Decimal(order.unitPrice).toFixed(2), afectacion: 'gravado',
        }],
      }),
      signal: AbortSignal.timeout(15000),
    });
  } catch { throw new BillingRetry('BILLING_UNREACHABLE'); }
  const body = await res.json().catch(() => ({}));
  if (res.ok) {
    if (body?.id == null) return { invoiceError: 'FlowFacture no devolvió el comprobante' };
    // Respuesta real: { id, serie: 'F001', numero: 1, estado: 'ACEPTADO', ... }
    const number = body.serie && body.numero != null ? `${body.serie}-${body.numero}` : null;
    return { invoiceId: String(body.id), invoiceNumber: number?.slice(0, 30) ?? null, invoiceError: null };
  }
  // Datos rechazados (DNI/RUC, montos): reintentar no lo arregla; se guarda el motivo para mostrarlo.
  if ([400, 409, 422].includes(res.status)) return { invoiceError: String(body?.error || `Error ${res.status}`).slice(0, 300) };
  const after = Number(res.headers.get('retry-after'));
  throw new BillingRetry(`BILLING_HTTP_${res.status}`, after > 0 ? after * 1000 : undefined);
}

export async function invoicePdf(invoiceId: string, fetchImpl: typeof fetch = fetch) {
  const res = await fetchImpl(`${base()}/api/v1/comprobantes/${encodeURIComponent(invoiceId)}/pdf`, {
    headers: { ...headers(), Accept: 'application/pdf' }, signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`FLOWFACTURE_PDF_${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}
