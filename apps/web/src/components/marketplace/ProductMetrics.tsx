'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

interface Summary {
  uniquePeople: number;
  productViews: number;
  uniqueConsultants: number;
  productInquiries: number;
  consultationRate: number | null;
  favorites: number;
  answeredInquiries: number;
  averageResponseMinutes: number | null;
}
interface ProductMetric {
  id: string; name: string; status: string; uniqueViewers: number;
  uniqueConsultants: number; consultationRate: number | null; favorites: number;
}
interface Metrics extends Summary {
  products: ProductMetric[];
  previous: Summary | null;
  period: { days: string; from: string | null; to: string; timeZone: string };
}
const number = (value: number) => value.toLocaleString('es-PE', { maximumFractionDigits: 1 });
const rate = (value: number | null) => value === null ? 'Sin visitas' : `${number(value)} %`;
const duration = (value: number | null) => value === null ? 'Sin respuestas' : value < 1 ? 'Menos de 1 min' : value >= 60 ? `${number(value / 60)} h` : `${number(value)} min`;
function change(current: number | null, previous: number | null | undefined, points = false) {
  if (previous === undefined) return '';
  if (current === null || previous === null) return 'Sin base de comparación';
  if (current === previous) return 'Sin cambios frente al periodo anterior';
  if (points) return `${current > previous ? '+' : ''}${number(current - previous)} puntos frente al periodo anterior`;
  if (previous === 0) return 'Sin base de comparación';
  const difference = (current - previous) / previous * 100;
  return `${difference > 0 ? '+' : ''}${number(difference)} % frente al periodo anterior`;
}
function Card({ title, value, note, comparison }: { title: string; value: string; note: string; comparison?: string }) {
  return <div className="rounded-xl bg-surface-container-low p-4">
    <h3 className="text-sm text-on-surface-variant">{title}</h3>
    <p className="mt-1 text-2xl font-bold text-primary">{value}</p>
    <p className="mt-1 text-xs text-outline">{note}</p>
    {comparison && <p className="mt-2 text-xs font-medium text-on-surface-variant">{comparison}</p>}
  </div>;
}

export default function ProductMetrics({ token, refreshKey }: { token: string; refreshKey: string }) {
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [days, setDays] = useState('all');
  const [expanded, setExpanded] = useState(false);
  const [sort, setSort] = useState<'uniqueViewers' | 'uniqueConsultants' | 'favorites'>('uniqueViewers');
  useEffect(() => {
    if (!expanded) return;
    const controller = new AbortController();
    setLoading(true); setError(''); setMetrics(null);
    const base = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api/v1';
    fetch(`${base}/marketplace/products/metrics?days=${days}`, {
      headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: controller.signal,
    }).then(async response => {
      if (!response.ok) throw new Error('No se pudieron cargar las estadísticas de tus productos.');
      return response.json();
    }).then(data => { if (!controller.signal.aborted) setMetrics(data); })
      .catch(err => { if (!controller.signal.aborted) setError(err.message || 'No se pudieron cargar las estadísticas.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [token, refreshKey, revision, days, expanded]);
  const products = [...(metrics?.products || [])].sort((a, b) => b[sort] - a[sort] || a.name.localeCompare(b.name));
  const previous = metrics?.previous;
  return <details aria-labelledby="product-interest-title" onToggle={event => setExpanded(event.currentTarget.open)}
    className="group rounded-2xl border border-surface-container bg-surface-container-lowest p-5 shadow-sm">
    <summary className="flex cursor-pointer list-none items-start justify-between gap-4 [&::-webkit-details-marker]:hidden">
      <div>
        <h2 id="product-interest-title" className="text-lg font-bold text-on-surface">Interés y atención de tu negocio</h2>
        <p className="text-sm text-on-surface-variant mt-1">Descubre que ofertas generan visitas y conversaciónes. Solo tu negocio ve estas cifras.</p>
      </div>
      <span aria-hidden="true" className="material-symbols-outlined shrink-0 text-outline">expand_more</span>
    </summary>
    <div className="mt-4 space-y-4">
      <div className="flex flex-wrap items-start justify-end gap-4">
      <div className="flex items-center gap-2">
        <select aria-label="Periodo de estadísticas" value={days} onChange={e => setDays(e.target.value)} className="rounded-lg bg-surface-container px-3 py-2 text-sm">
          <option value="all">Acumulado</option><option value="7">Últimos 7 días</option><option value="30">Últimos 30 días</option>
        </select>
        <button type="button" onClick={() => setRevision(value => value + 1)} disabled={loading}
          className="rounded-lg px-3 py-2 text-sm font-semibold bg-surface-container disabled:opacity-50">Actualizar</button>
      </div>
    </div>
    {loading && <p role="status" className="text-sm text-outline">Cargando estadísticas...</p>}
    {error && <p role="alert" className="text-sm text-red-600">{error} Usa Actualizar para reintentar.</p>}
    {metrics && <>
      <p className="text-xs text-outline">{days === 'all' ? 'Acumulado de los datos registrados.' : `Periodo de ${days} días en hora de Lima, incluido hoy en curso. Se compara con los ${days} días completos anteriores.`} Los guardados muestran el total activo actual.</p>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <Card title="Personas que vieron tus productos" value={number(metrics.uniquePeople)} note={`${number(metrics.productViews)} vistas únicas de productos.`} comparison={change(metrics.uniquePeople, previous?.uniquePeople)} />
        <Card title="Personas que consultaron" value={number(metrics.uniqueConsultants)} note={`${number(metrics.productInquiries)} primeras consultas por producto.`} comparison={change(metrics.uniqueConsultants, previous?.uniqueConsultants)} />
        <Card title="Tasa de consulta" value={rate(metrics.consultationRate)} note="Vistas que terminaron en una primera consulta dentro del periodo." comparison={change(metrics.consultationRate, previous?.consultationRate, true)} />
        <Card title="Guardados actuales" value={number(metrics.favorites)} note="Personas que conservan tus productos en favoritos, en todos los periodos." />
        <Card title="Tiempo medio de primera respuesta" value={duration(metrics.averageResponseMinutes)} note={`Basado en ${number(metrics.answeredInquiries)} consultas respondidas. No incluye las pendientes.`} comparison={previous ? change(metrics.averageResponseMinutes, previous.averageResponseMinutes) : ''} />
        <Card title="Consultas sin respuesta" value={number(metrics.productInquiries - metrics.answeredInquiries)} note="Primeras consultas del periodo sin una respuesta posterior en el chat." />
      </div>
      <details className="text-xs text-on-surface-variant">
        <summary className="cursor-pointer font-semibold">Cómo se calculan estas cifras</summary>
        <p className="mt-2">Cada persona cuenta una vez por producto dentro del periodo. Una consulta cuenta al enviar el primer mensaje vinculado al producto, aunque existan varios mensajes. La tasa usa solo personas que vieron el detalle antes de consultar en ese mismo periodo; una consulta directa sin visita no aumenta la tasa. La primera respuesta es el primer mensaje posterior del negocio en esa conversación; una respuesta puede atender consultas de varios productos. Estas cifras miden interés y atención.</p>
      </details>
      {products.length === 0 ? <p className="text-sm text-outline">Publica tu primer producto para empezar a medir su interés.</p> : <>
        <label className="flex flex-wrap items-center gap-2 text-sm">Ordenar productos por
          <select value={sort} onChange={e => setSort(e.target.value as typeof sort)} className="rounded-lg bg-surface-container px-3 py-2">
            <option value="uniqueViewers">Más vistos</option><option value="uniqueConsultants">Más consultados</option><option value="favorites">Más guardados</option>
          </select>
        </label>
        <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-sm text-left">
          <caption className="text-left text-xs text-outline pb-3">Visitas y primeras consultas del periodo seleccionado; guardados activos actuales.</caption>
          <thead><tr className="border-b border-surface-container text-on-surface-variant">
            <th scope="col" className="py-2 pr-4">Producto</th><th scope="col" className="py-2 pr-4">Estado</th><th scope="col" className="py-2 px-2 text-right">Personas que lo vieron</th><th scope="col" className="py-2 px-2 text-right">Consultaron</th><th scope="col" className="py-2 px-2 text-right">Tasa de consulta</th><th scope="col" className="py-2 pl-2 text-right">Guardados actuales</th>
          </tr></thead>
          <tbody>{products.map(product => <tr key={product.id} className="border-b border-surface-container last:border-0">
            <th scope="row" className="py-3 pr-4 font-medium"><Link className="text-primary hover:underline" href={`/marketplace?productId=${encodeURIComponent(product.id)}`}>{product.name}</Link></th>
            <td className="py-3 pr-4">{product.status}</td><td className="py-3 px-2 text-right">{number(product.uniqueViewers)}</td><td className="py-3 px-2 text-right">{number(product.uniqueConsultants)}</td><td className="py-3 px-2 text-right">{rate(product.consultationRate)}</td><td className="py-3 pl-2 text-right">{number(product.favorites)}</td>
          </tr>)}</tbody>
        </table></div>
      </>}
      </>}
    </div>
  </details>;
}
