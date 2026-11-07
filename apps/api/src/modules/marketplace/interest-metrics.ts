import { BadRequestException } from '@nestjs/common';
import { localDay } from '../analytics/analytics.service';

export function interestRange(days = 'all', now = new Date()) {
  if (!['all', '7', '30'].includes(days)) throw new BadRequestException('El periodo debe ser all, 7 o 30');
  const end = new Date(now.getTime() + 1);
  if (days === 'all') return { days, start: null as Date | null, end, previousStart: null as Date | null };
  const start = new Date(`${localDay(now)}T00:00:00-05:00`);
  start.setUTCDate(start.getUTCDate() - Number(days) + 1);
  const previousStart = new Date(start); previousStart.setUTCDate(previousStart.getUTCDate() - Number(days));
  return { days, start, end, previousStart };
}

export interface InterestProduct { id: string; name: string; status: string }
export interface ViewRow { productId: string; viewerId: string; _min: { firstViewedAt: Date | null } }
export interface InquiryRow { productId: string | null; senderId: string; _min: { createdAt: Date | null } }
export interface ReplyRow { recipientId: string; createdAt: Date }
export interface FavoriteRow { productId: string; _count: { _all: number } }

export function summarizeInterest(products: InterestProduct[], views: ViewRow[], inquiries: InquiryRow[],
  favorites: FavoriteRow[], replies: ReplyRow[], start: Date | null, end: Date) {
  const inside = (date: Date | null) => date && (!start || date >= start) && date < end;
  const people = new Set<string>(); const consultants = new Set<string>();
  const viewsByProduct = new Map<string, ViewRow[]>();
  const inquiriesByProduct = new Map<string, InquiryRow[]>();
  const repliesByPerson = new Map<string, ReplyRow[]>();
  for (const row of views) {
    if (!viewsByProduct.has(row.productId)) viewsByProduct.set(row.productId, []);
    viewsByProduct.get(row.productId)!.push(row);
  }
  for (const row of inquiries) {
    if (!row.productId) continue;
    if (!inquiriesByProduct.has(row.productId)) inquiriesByProduct.set(row.productId, []);
    inquiriesByProduct.get(row.productId)!.push(row);
  }
  for (const row of replies) {
    if (!repliesByPerson.has(row.recipientId)) repliesByPerson.set(row.recipientId, []);
    repliesByPerson.get(row.recipientId)!.push(row);
  }
  let responseMinutes = 0; let answeredInquiries = 0; let converted = 0;
  const rows = products.map(product => {
    const visitors = new Map<string, Date>();
    for (const row of viewsByProduct.get(product.id) || []) {
      if (!inside(row._min.firstViewedAt)) continue;
      const date = row._min.firstViewedAt!;
      if (!visitors.has(row.viewerId) || date < visitors.get(row.viewerId)!) visitors.set(row.viewerId, date);
      people.add(row.viewerId);
    }
    const questions = (inquiriesByProduct.get(product.id) || []).filter(row => inside(row._min.createdAt));
    let convertedVisitors = 0;
    for (const row of questions) {
      consultants.add(row.senderId);
      const date = row._min.createdAt!;
      const viewed = visitors.get(row.senderId);
      if (viewed && viewed <= date) convertedVisitors++;
      // Replies have no product attachment: attribute the first conversation reply after this inquiry.
      const reply = repliesByPerson.get(row.senderId)?.find(item => item.createdAt >= date);
      if (reply) { responseMinutes += (reply.createdAt.getTime() - date.getTime()) / 60000; answeredInquiries++; }
    }
    converted += convertedVisitors;
    return { ...product, uniqueViewers: visitors.size, uniqueConsultants: questions.length,
      consultationRate: visitors.size ? Math.round(convertedVisitors / visitors.size * 1000) / 10 : null,
      favorites: favorites.find(row => row.productId === product.id)?._count._all || 0 };
  });
  const productViews = rows.reduce((sum, row) => sum + row.uniqueViewers, 0);
  return { uniquePeople: people.size, productViews, uniqueConsultants: consultants.size,
    productInquiries: rows.reduce((sum, row) => sum + row.uniqueConsultants, 0),
    consultationRate: productViews ? Math.round(converted / productViews * 1000) / 10 : null,
    favorites: rows.reduce((sum, row) => sum + row.favorites, 0), answeredInquiries,
    averageResponseMinutes: answeredInquiries ? Math.round(responseMinutes / answeredInquiries * 10) / 10 : null,
    products: rows };
}
