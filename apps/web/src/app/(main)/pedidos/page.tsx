'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/lib/auth-context';
import { uploadImage } from '@/lib/upload-image';
import { Order, OrderAction, ordersRequest, PAYMENT_LABEL, PaymentMethod, STATUS_LABEL } from '@/lib/orders';
import DeliveryTrackingMap from '@/components/orders/DeliveryTrackingMap';

const ACTIVE = new Set(['REQUESTED', 'ACCEPTED', 'PAID', 'PREPARING', 'SHIPPED']);
const when = (value?: string) => (value ? new Date(value).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' }) : '');

export default function PedidosPage() {
  const { user, token } = useAuth();
  const isSeller = user?.profileType === 'business';
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [view, setView] = useState<'active' | 'history'>('active');
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [methods, setMethods] = useState<Record<string, PaymentMethod>>({});
  const [vouchers, setVouchers] = useState<Record<string, File | undefined>>({});
  const [billing, setBilling] = useState<Record<string, { type: 'boleta' | 'factura'; document: string; name: string }>>({});
  const billingOf = (id: string) => billing[id] || { type: 'boleta' as const, document: '', name: user?.name || '' };
  const setBillingField = (id: string, field: 'type' | 'document' | 'name', value: string) =>
    setBilling(previous => ({ ...previous, [id]: { ...billingOf(id), [field]: value } }));

  const load = useCallback(async (silent = false) => {
    if (!token || !user) return;
    if (!silent) { setLoading(true); setError(''); }
    try { setOrders(await ordersRequest<Order[]>(isSeller ? '/sales' : '/purchases', token)); }
    catch (e) { if (!silent) setError(e instanceof Error ? e.message : 'No se pudieron cargar los pedidos'); }
    finally { if (!silent) setLoading(false); }
  }, [token, user, isSeller]);

  useEffect(() => { load(); }, [load]);
  // Con pedidos en curso, se refresca en silencio para ver los cambios de estado de la otra parte.
  const hasActive = orders.some(o => ACTIVE.has(o.status));
  useEffect(() => {
    if (!hasActive || view !== 'active') return;
    const timer = setInterval(() => load(true), 15000);
    return () => clearInterval(timer);
  }, [hasActive, view, load]);

  const act = async (order: Order, action: OrderAction, body: Record<string, unknown> = {}) => {
    setBusy(order.id); setError('');
    try {
      const updated = await ordersRequest(`/${order.id}/${action}`, token, { method: 'PATCH', body: JSON.stringify(body) });
      // La respuesta no trae comprador/vendedor ni primer contacto: se conservan los de la lista.
      setOrders(previous => previous.map(o => (o.id === updated.id ? { ...o, ...updated } : o)));
      setNotes(previous => ({ ...previous, [order.id]: '' }));
      return true;
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo actualizar el pedido'); return false; }
    finally { setBusy(null); }
  };

  // Voucher y comprobante son privados: se piden con el token y se abren como blob (un <a href> no puede enviar el token).
  const openPrivate = async (order: Order, file: 'voucher' | 'invoice') => {
    const failed = file === 'voucher' ? 'No se pudo abrir el voucher' : 'No se pudo abrir el comprobante';
    const tab = window.open('', '_blank'); // se abre ya, dentro del clic, para que el navegador no la bloquee
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api/v1'}/orders/${order.id}/${file}`, {
        headers: { Authorization: `Bearer ${token}` }, cache: 'no-store',
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.message || failed);
      const url = URL.createObjectURL(await res.blob());
      if (tab) tab.location.href = url; else window.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      tab?.close();
      setError(e instanceof Error ? e.message : failed);
    }
  };

  const pay = async (order: Order) => {
    const file = vouchers[order.id];
    const method = methods[order.id];
    if (!method) { setError('Elige el método de pago'); return; }
    if (!file) { setError('Adjunta la imagen del voucher'); return; }
    const receipt = billingOf(order.id);
    if (receipt.type === 'boleta' ? !/^\d{8}$/.test(receipt.document.trim()) : !/^\d{11}$/.test(receipt.document.trim())) {
      setError(receipt.type === 'boleta' ? 'Ingresa tu DNI de 8 dígitos para la boleta' : 'Ingresa el RUC de 11 dígitos para la factura'); return;
    }
    if (receipt.name.trim().length < 2) { setError(receipt.type === 'boleta' ? 'Ingresa tu nombre completo' : 'Ingresa la razón social'); return; }
    setBusy(order.id); setError('');
    try {
      const paymentProof = await uploadImage(file, 'voucher', token);
      setBusy(null);
      // Si se rechaza (p. ej. RUC inválido) se conserva el archivo elegido para corregir y reenviar.
      if (await act(order, 'pay', { paymentMethod: method, paymentProof,
        billingType: receipt.type, billingDocument: receipt.document.trim(), billingName: receipt.name.trim() })) {
        setVouchers(previous => ({ ...previous, [order.id]: undefined }));
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo subir el voucher'); setBusy(null); }
  };

  const visible = orders.filter(o => (view === 'active') === ACTIVE.has(o.status));
  // Vendedor: agrupado por producto, conservando el orden de llegada que entrega la API.
  const byProduct = new Map<string, Order[]>();
  for (const order of visible) {
    const key = isSeller ? order.productId || order.productName : 'all';
    byProduct.set(key, [...(byProduct.get(key) || []), order]);
  }
  const groups = Array.from(byProduct.values());

  if (!user) return <div className="max-w-4xl mx-auto px-4 py-12 text-center text-outline">Inicia sesión para ver tus pedidos.</div>;

  const noteInput = (order: Order, placeholder: string) => (
    <>
      <label htmlFor={`note-${order.id}`} className="sr-only">{placeholder}</label>
      <input id={`note-${order.id}`} type="text" maxLength={500} placeholder={placeholder} value={notes[order.id] || ''}
        onChange={(e) => setNotes(previous => ({ ...previous, [order.id]: e.target.value }))}
        className="flex-1 min-w-[180px] h-9 px-3 rounded-lg border border-surface-container bg-surface-container-lowest text-sm" />
    </>
  );
  const button = (label: string, onClick: () => void, tone: 'primary' | 'danger' | 'plain' = 'plain') => (
    <button type="button" onClick={onClick} disabled={busy !== null}
      className={`h-9 px-3.5 rounded-lg text-sm font-semibold transition-colors disabled:opacity-60 ${tone === 'primary'
        ? 'bg-primary text-on-primary hover:opacity-90' : tone === 'danger'
          ? 'border border-red-200 text-red-600 hover:bg-red-50' : 'border border-surface-container text-on-surface hover:bg-surface-container-low'}`}>
      {label}
    </button>
  );

  return (
    <div className="max-w-4xl mx-auto px-4 py-6 space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-on-surface">{isSeller ? 'Solicitudes de venta' : 'Historial y Pagos'}</h1>
          <p className="text-sm text-on-surface-variant">
            {isSeller
              ? 'Ordenadas por quién te escribió primero por cada producto. Tú decides a quién vender.'
              : 'Cuando el vendedor acepte, paga por Yape, Plin o transferencia y sube tu voucher aquí.'}
          </p>
        </div>
        <div role="tablist" className="flex rounded-lg border border-surface-container overflow-hidden">
          {(['active', 'history'] as const).map(tab => (
            <button key={tab} role="tab" aria-selected={view === tab} type="button" onClick={() => setView(tab)}
              className={`px-4 h-9 text-sm font-semibold ${view === tab ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:bg-surface-container-low'}`}>
              {tab === 'active' ? 'En curso' : 'Historial'}
            </button>
          ))}
        </div>
      </header>

      {error && <p role="alert" className="p-3 rounded-lg bg-red-50 text-red-700 text-sm">{error}</p>}
      {loading && <p role="status" className="text-sm text-outline">Cargando pedidos...</p>}
      {!loading && !visible.length && (
        <p className="p-6 rounded-xl border border-dashed border-surface-container text-center text-outline">
          {view === 'active' ? 'No tienes pedidos en curso.' : 'Aún no hay pedidos cerrados.'}{' '}
          {!isSeller && view === 'active' && <Link href="/marketplace" className="text-primary font-semibold hover:underline">Ir al marketplace</Link>}
        </p>
      )}

      {groups.map(group => (
        <section key={group[0].id} className="space-y-3">
          {isSeller && <h2 className="text-sm font-bold text-on-surface-variant uppercase tracking-wide">{group[0].productName} · {group.length} solicitud{group.length === 1 ? '' : 'es'}</h2>}
          {group.map((order, index) => {
            const other = isSeller ? order.buyer : order.seller;
            const otherId = isSeller ? order.buyerId : order.sellerId;
            const status = STATUS_LABEL[order.status];
            return (
              <article key={order.id} className="p-4 rounded-xl border border-surface-container bg-surface-container-lowest space-y-3">
                <div className="flex gap-3">
                  {order.productImage
                    ? <img src={order.productImage} alt={order.productName} className="w-16 h-16 rounded-lg object-cover shrink-0" />
                    : <div className="w-16 h-16 rounded-lg bg-surface-container-low shrink-0" />}
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {isSeller && view === 'active' && <span className="text-xs font-bold text-primary">#{index + 1}</span>}
                      <h3 className="font-semibold text-on-surface truncate">{order.productName}</h3>
                      <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${status.className}`}>{status.text}</span>
                    </div>
                    <p className="text-sm text-on-surface-variant">
                      {order.quantity} {order.itemType === 'service' ? 'personas' : 'unidades'} × S/ {order.unitPrice} = <strong className="text-on-surface">S/ {order.total}</strong>
                    </p>
                    <p className="text-xs text-outline">
                      {isSeller ? 'Comprador' : 'Vendedor'}: <span className="font-semibold text-on-surface-variant">{other?.name || '—'}</span>
                      {' · '}{isSeller ? `Primer contacto: ${when(order.firstContactAt)}` : `Solicitado: ${when(order.createdAt)}`}
                    </p>
                  </div>
                  <Link href={`/mensajes?userId=${encodeURIComponent(otherId)}${order.productId ? `&productId=${encodeURIComponent(order.productId)}` : ''}`}
                    className="self-start h-9 px-3 rounded-lg border border-surface-container text-sm font-semibold text-primary hover:bg-surface-container-low flex items-center gap-1">
                    <span className="material-symbols-outlined text-[18px]">chat</span>Chat
                  </Link>
                </div>

                {order.deliveryMethod && (
                  <div className="rounded-lg bg-surface-container-low px-3 py-2.5 space-y-1 text-sm text-on-surface-variant">
                    <p className="font-semibold text-on-surface">
                      {order.deliveryMethod === 'pickup' ? 'Recojo en local' : 'Envío a domicilio'}
                    </p>
                    {order.pickupAt && <p>Fecha de recojo solicitada: {when(order.pickupAt)}</p>}
                    {order.deliveryAddress && <p>Dirección de entrega: {order.deliveryAddress}</p>}
                    {order.routeDistanceKm != null && <p>Distancia aproximada: {order.routeDistanceKm} km</p>}
                    {order.routeDurationMinutes != null && <p>Tiempo de ruta: aproximadamente {order.routeDurationMinutes} min</p>}
                    {order.preparationTimeMinutes != null && order.preparationTimeMinutes > 0 && (
                      <p>Preparación del vendedor: {order.preparationTimeMinutes} min</p>
                    )}
                    {order.estimatedDeliveryAt && <p>Entrega estimada: {when(order.estimatedDeliveryAt)}</p>}
                  </div>
                )}
                {order.buyerNote && <p className="text-sm bg-surface-container-low rounded-lg px-3 py-2">💬 “{order.buyerNote}”</p>}
                {order.sellerNote && <p className="text-sm bg-amber-50 text-amber-800 rounded-lg px-3 py-2">Nota del vendedor: {order.sellerNote}</p>}
                {order.paymentProof && (
                  <p className="text-sm">
                    Pago por {order.paymentMethod ? PAYMENT_LABEL[order.paymentMethod] : '—'} ·{' '}
                    <button type="button" onClick={() => openPrivate(order, 'voucher')} className="text-primary font-semibold hover:underline">Ver voucher</button>
                  </p>
                )}

                {order.status === 'COMPLETED' && order.billingType && (
                  <p className="text-sm">
                    {order.billingType === 'factura' ? 'Factura' : 'Boleta'} electrónica
                    {order.invoiceNumber || order.invoiceId ? (
                      <>{order.invoiceNumber ? ` ${order.invoiceNumber}` : ''} ·{' '}
                        <button type="button" onClick={() => openPrivate(order, 'invoice')} className="text-primary font-semibold hover:underline">Ver comprobante</button></>
                    ) : order.invoiceError
                      ? <span className="text-red-600">: no se pudo emitir ({order.invoiceError})</span>
                      : <span className="text-on-surface-variant">: en emisión, recarga en unos segundos</span>}
                  </p>
                )}

                {/* Acciones del vendedor */}
                {isSeller && order.status === 'REQUESTED' && (
                  <div className="flex flex-wrap gap-2">
                    {button('Aceptar venta', () => act(order, 'accept'), 'primary')}
                    {noteInput(order, 'Motivo del rechazo (opcional)')}
                    {button('Rechazar', () => act(order, 'reject', { note: notes[order.id] || undefined }), 'danger')}
                  </div>
                )}
                {isSeller && order.status === 'ACCEPTED' && (
                  <div className="flex flex-wrap gap-2 items-center">
                    <span className="text-sm text-on-surface-variant">Esperando el pago del comprador.</span>
                    {noteInput(order, 'Motivo (opcional)')}
                    {button('Cancelar venta', () => act(order, 'cancel', { note: notes[order.id] || undefined }), 'danger')}
                  </div>
                )}
                {isSeller && order.status === 'PAID' && (
                  <div className="flex flex-wrap gap-2">
                    {order.deliveryMethod === 'shipping'
                      ? button('Confirmar pago e iniciar preparación', () => act(order, 'prepare'), 'primary')
                      : button('Confirmar pago recibido', () => act(order, 'complete'), 'primary')}
                    {noteInput(order, '¿Qué falla en el voucher?')}
                    {button('Voucher inválido', () => act(order, 'reject-payment', { note: notes[order.id] || undefined }), 'danger')}
                  </div>
                )}

                {isSeller && order.status === 'PREPARING' && (
                  <div className="flex flex-wrap gap-2 items-center">
                    <span className="text-sm text-on-surface-variant">Cuando termines de prepararlo, despáchalo para que el cliente lo siga en el mapa.</span>
                    {button('Preparación lista: enviar pedido', () => act(order, 'ship'), 'primary')}
                  </div>
                )}

                {/* Seguimiento del envío (simulado), visible para ambas partes */}
                {(order.status === 'SHIPPED' || (order.status === 'COMPLETED' && order.shippedAt))
                  && order.routeGeometry && order.routeGeometry.length >= 2 && order.shippedAt && order.estimatedDeliveryAt && (
                  <DeliveryTrackingMap path={order.routeGeometry} shippedAt={order.shippedAt}
                    estimatedDeliveryAt={order.estimatedDeliveryAt} delivered={order.status === 'COMPLETED'} />
                )}
                {isSeller && order.status === 'SHIPPED' && (
                  <p className="text-sm text-on-surface-variant">Pedido en camino. Se completará cuando el cliente confirme que lo recibió.</p>
                )}

                {/* Acciones del comprador */}
                {!isSeller && order.status === 'REQUESTED' && (
                  <div className="flex flex-wrap gap-2 items-center">
                    <span className="text-sm text-on-surface-variant">El vendedor está revisando las solicitudes.</span>
                    {button('Cancelar solicitud', () => act(order, 'cancel'), 'danger')}
                  </div>
                )}
                {!isSeller && order.status === 'ACCEPTED' && (
                  <div className="p-3 rounded-lg bg-primary/5 border border-primary/20 space-y-2">
                    <p className="text-sm font-semibold text-on-surface">¡El vendedor aceptó! Paga S/ {order.total} y sube tu voucher.</p>
                    <fieldset className="flex flex-wrap gap-2 items-center">
                      <legend className="sr-only">Comprobante electrónico</legend>
                      <label htmlFor={`billing-type-${order.id}`} className="sr-only">Tipo de comprobante</label>
                      <select id={`billing-type-${order.id}`} value={billingOf(order.id).type}
                        onChange={(e) => setBillingField(order.id, 'type', e.target.value)}
                        className="h-9 px-2 rounded-lg border border-surface-container bg-surface-container-lowest text-sm">
                        <option value="boleta">Boleta (DNI)</option>
                        <option value="factura">Factura (RUC)</option>
                      </select>
                      <label htmlFor={`billing-doc-${order.id}`} className="sr-only">{billingOf(order.id).type === 'factura' ? 'RUC' : 'DNI'}</label>
                      <input id={`billing-doc-${order.id}`} inputMode="numeric" maxLength={billingOf(order.id).type === 'factura' ? 11 : 8}
                        placeholder={billingOf(order.id).type === 'factura' ? 'RUC' : 'DNI'} value={billingOf(order.id).document}
                        onChange={(e) => setBillingField(order.id, 'document', e.target.value.replace(/\D/g, ''))}
                        className="w-32 h-9 px-3 rounded-lg border border-surface-container bg-surface-container-lowest text-sm" />
                      <label htmlFor={`billing-name-${order.id}`} className="sr-only">{billingOf(order.id).type === 'factura' ? 'Razón social' : 'Nombre completo'}</label>
                      <input id={`billing-name-${order.id}`} maxLength={200}
                        placeholder={billingOf(order.id).type === 'factura' ? 'Razón social' : 'Nombre completo'} value={billingOf(order.id).name}
                        onChange={(e) => setBillingField(order.id, 'name', e.target.value)}
                        className="flex-1 min-w-[180px] h-9 px-3 rounded-lg border border-surface-container bg-surface-container-lowest text-sm" />
                    </fieldset>
                    <div className="flex flex-wrap gap-2 items-center">
                      <label htmlFor={`method-${order.id}`} className="sr-only">Método de pago</label>
                      <select id={`method-${order.id}`} value={methods[order.id] || ''}
                        onChange={(e) => setMethods(previous => ({ ...previous, [order.id]: e.target.value as PaymentMethod }))}
                        className="h-9 px-2 rounded-lg border border-surface-container bg-surface-container-lowest text-sm">
                        <option value="" disabled>Método de pago</option>
                        {(Object.keys(PAYMENT_LABEL) as PaymentMethod[]).map(m => <option key={m} value={m}>{PAYMENT_LABEL[m]}</option>)}
                      </select>
                      <label htmlFor={`voucher-${order.id}`} className="sr-only">Imagen del voucher</label>
                      <input id={`voucher-${order.id}`} type="file" accept="image/jpeg,image/png,image/webp"
                        onChange={(e) => setVouchers(previous => ({ ...previous, [order.id]: e.target.files?.[0] }))}
                        className="text-sm max-w-[220px]" />
                      {button(busy === order.id ? 'Enviando...' : 'Enviar voucher', () => pay(order), 'primary')}
                      {button('Cancelar pedido', () => act(order, 'cancel'), 'danger')}
                    </div>
                  </div>
                )}
                {!isSeller && order.status === 'PAID' && (
                  <p className="text-sm text-on-surface-variant">Voucher enviado. El vendedor está validando tu pago.</p>
                )}
                {!isSeller && order.status === 'PREPARING' && (
                  <p className="text-sm text-on-surface-variant">Pago confirmado. El negocio está preparando tu pedido; cuando lo despache podrás seguirlo aquí en el mapa.</p>
                )}
                {!isSeller && order.status === 'SHIPPED' && (
                  <div className="flex flex-wrap gap-2 items-center">
                    <span className="text-sm text-on-surface-variant">¿Ya tienes tu pedido en mano?</span>
                    {button('Confirmar que llegó', () => act(order, 'deliver'), 'primary')}
                  </div>
                )}
                {!isSeller && order.status === 'COMPLETED' && order.productId && (
                  <Link href={`/marketplace?productId=${encodeURIComponent(order.productId)}&review=1`}
                    className="self-start inline-flex items-center gap-1 h-9 px-4 rounded-lg border border-primary text-primary text-sm font-semibold hover:bg-primary/5">
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">star</span>Calificar compra
                  </Link>
                )}
              </article>
            );
          })}
        </section>
      ))}
    </div>
  );
}
