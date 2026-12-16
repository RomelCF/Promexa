import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ReportTarget } from '@prisma/client';
import { PrismaService } from '../../database/postgres/prisma.service';

export const REPORT_TARGETS = ['post', 'product'] as const;
export const REPORT_ACTIONS = ['dismiss', 'remove'] as const;
export type ReportAction = typeof REPORT_ACTIONS[number];

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  private async ownerOf(targetType: ReportTarget, targetId: string) {
    if (targetType === 'post') return (await this.prisma.post.findUnique({ where: { id: targetId }, select: { authorId: true } }))?.authorId;
    return (await this.prisma.product.findUnique({ where: { id: targetId }, select: { sellerId: true } }))?.sellerId;
  }

  /** Una denuncia por usuario y contenido: repetirla solo actualiza el motivo y la vuelve a poner pendiente. */
  async create(reporterId: string, targetType: ReportTarget, targetId: string, reason: string, details?: string) {
    const owner = await this.ownerOf(targetType, targetId);
    if (!owner) throw new NotFoundException(targetType === 'post' ? 'Publicación no encontrada' : 'Producto no encontrado');
    if (owner === reporterId) throw new BadRequestException('No puedes denunciar tu propio contenido');
    const data = { reason, details: details || null, status: 'PENDING' as const, resolvedAt: null, resolvedById: null };
    await this.prisma.report.upsert({
      where: { reporterId_targetType_targetId: { reporterId, targetType, targetId } },
      update: data, create: { reporterId, targetType, targetId, ...data },
    });
    return { success: true, message: 'Denuncia registrada para revisión' };
  }

  /** Cola del administrador: un elemento por contenido denunciado, el más denunciado primero. */
  async queue() {
    const reports = await this.prisma.report.findMany({
      where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' },
      include: { reporter: { select: { id: true, name: true } } },
    });
    const ids = (type: ReportTarget) => [...new Set(reports.filter(r => r.targetType === type).map(r => r.targetId))];
    const [posts, products] = await Promise.all([
      this.prisma.post.findMany({ where: { id: { in: ids('post') } }, select: { id: true, content: true, mediaUrl: true, author: { select: { id: true, name: true } } } }),
      this.prisma.product.findMany({ where: { id: { in: ids('product') } }, select: { id: true, name: true, image: true, seller: { select: { id: true, name: true } } } }),
    ]);
    const preview = new Map<string, { title: string; image: string | null; author: { id: string; name: string } }>([
      ...posts.map(p => [`post:${p.id}`, { title: p.content.slice(0, 200), image: p.mediaUrl, author: p.author }] as const),
      ...products.map(p => [`product:${p.id}`, { title: p.name, image: p.image, author: p.seller }] as const),
    ]);
    const groups = new Map<string, any>();
    for (const r of reports) {
      const key = `${r.targetType}:${r.targetId}`;
      if (!groups.has(key)) groups.set(key, { targetType: r.targetType, targetId: r.targetId, content: preview.get(key) ?? null, firstReportedAt: r.createdAt, reports: [] });
      groups.get(key).reports.push({ id: r.id, reason: r.reason, details: r.details, reporter: r.reporter, createdAt: r.createdAt });
    }
    return [...groups.values()].sort((a, b) => b.reports.length - a.reports.length || a.firstReportedAt - b.firstReportedAt);
  }

  /** Descarta las denuncias o elimina el contenido; en ambos casos cierra todas las pendientes de ese contenido. */
  async resolve(adminId: string, targetType: ReportTarget, targetId: string, action: ReportAction) {
    return this.prisma.$transaction(async tx => {
      const closed = await tx.report.updateMany({
        where: { targetType, targetId, status: 'PENDING' },
        data: { status: action === 'remove' ? 'REMOVED' : 'DISMISSED', resolvedAt: new Date(), resolvedById: adminId },
      });
      if (!closed.count) throw new NotFoundException('No hay denuncias pendientes para este contenido');
      if (action === 'remove') {
        if (targetType === 'post') await tx.post.deleteMany({ where: { id: targetId } });
        else await tx.product.deleteMany({ where: { id: targetId } });
      }
      return { success: true, resolved: closed.count };
    });
  }
}
