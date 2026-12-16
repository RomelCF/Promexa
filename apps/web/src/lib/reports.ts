export type ReportTarget = 'post' | 'product';

export const REPORT_REASONS = [
  'Spam o publicidad no deseada',
  'Fraude o estafa',
  'Producto o contenido prohibido',
  'Contenido ofensivo o acoso',
  'Información falsa',
  'Otro',
];

export interface ReportQueueItem {
  targetType: ReportTarget;
  targetId: string;
  content: { title: string; image: string | null; author: { id: string; name: string } } | null;
  firstReportedAt: string;
  reports: { id: string; reason: string; details: string | null; reporter: { id: string; name: string }; createdAt: string }[];
}

export async function reportsRequest<T>(path: string, token: string | null, options: RequestInit = {}): Promise<T> {
  if (!token) throw new Error('Inicia sesion para continuar');
  const base = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api/v1';
  const res = await fetch(`${base}/reports${path}`, {
    ...options, cache: 'no-store', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = data.message ?? data.error;
    throw new Error(Array.isArray(message) ? message.join('. ') : message || 'No se pudo completar la operación');
  }
  return data;
}

export const reportContent = (token: string | null, targetType: ReportTarget, targetId: string, reason: string, details?: string) =>
  reportsRequest<{ message: string }>('', token, { method: 'POST', body: JSON.stringify({ targetType, targetId, reason, details }) });
