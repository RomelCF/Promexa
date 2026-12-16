'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/lib/auth-context';
import { uploadImage } from '@/lib/upload-image';
import { Order, OrderAction, ordersRequest, PAYMENT_LABEL, PaymentMethod, STATUS_LABEL } from '@/lib/orders';

const ACTIVE = new Set(['REQUESTED', 'ACCEPTED', 'PAID']);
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

  const load = useCallback(async () => {
    if (!token || !user) return;
    setLoading(true); setError('');
    try { setOrders(await ordersRequest<Order[]>(isSeller ? '/sales' : '/purchases', token)); }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudieron cargar los pedidos'); }
    finally { setLoading(false); }
  }, [token, user, isSeller]);

  useEffect(() => { load(); }, [load]);

  const act = async (order: Order, action: OrderAction, body: Record<string, unknown> = {}) => {
    setBusy(order.id); setError('');
    try {
      const updated = await ordersRequest(`/${order.id}/${action}`, token, { method: 'PATCH', body: JSON.stringify(body) });
      // La respuesta no trae comprador/vendedor ni primer contacto: se conservan los de la lista.
      setOrders(previous => previous.map(o => (o.id === updated.id ? { ...o, ...updated } : o)));
      setNotes(previous => ({ ...previous, [order.id]: '' }));
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo actualizar el pedido'); }
    finally { setBusy(null); }
  };

  // El voucher es privado: se pide con el token y se abre como blob (un <a href> no puede enviar el token).
  const openVoucher = async (order: Order) => {
    const tab = window.open('', '_blank'); // se abre ya, dentro del clic, para que el navegador no la bloquee
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api/v1'}/orders/${order.id}/voucher`, {
        headers: { Authorization: `Bearer ${token}` }, cache: 'no-store',
      });
      if (!res.ok) throw new Error('No se pudo abrir el voucher');
      const url = URL.createObjectURL(await res.blob());
      if (tab) tab.location.href = url; else window.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      tab?.close();
      setError(e instanceof Error ? e.message : 'No se pudo abrir el voucher');
    }
  };

  const pay = async (order: Order) => {
    const file = vouchers[order.id];
    const method = methods[order.id];
    if (!method) { setError('Elige el método de pago'); return; }
    if (!file) { setError('Adjunta la imagen del voucher'); return; }
    setBusy(order.id); setError('');
    try {
      const paymentProof = await uploadImage(file, 'voucher', token);
      setBusy(null);
      await act(order, 'pay', { paymentMethod: method, paymentProof });
      setVouchers(previous => ({ ...previous, [order.id]: undefined }));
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
                    <button type="button" onClick={() => openVoucher(order)} className="text-primary font-semibold hover:underline">Ver voucher</button>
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
                    {button('Confirmar pago recibido', () => act(order, 'complete'), 'primary')}
                    {noteInput(order, '¿Qué falla en el voucher?')}
                    {button('Voucher inválido', () => act(order, 'reject-payment', { note: notes[order.id] || undefined }), 'danger')}
                  </div>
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
