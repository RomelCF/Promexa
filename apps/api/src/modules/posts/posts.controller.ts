import {
  Controller,
  UseGuards,
  Request,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  HttpCode,
  HttpStatus,
  BadRequestException,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PostsService } from './posts.service';
import { ReportsService } from '../reports/reports.service';

@Controller('posts')
@UseGuards(JwtAuthGuard)
export class PostsController {
  constructor(private readonly postsService: PostsService, private readonly reports: ReportsService) {}

  @Get()
  findAll(@Request() req, @Query('category') category?: string) {
    return this.postsService.findAll(category, req.user.userId || req.user.id);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(
    @Request() req,
    @Body()
    body: {
      authorId: string;
      authorAvatar: string;
      isVerified: boolean;
      content: string;
      mediaUrl?: string;
      hasProduct?: boolean;
      productId?: string;
      tags?: string[];
    }
  ) {
    const userId = req.user.userId || req.user.id;
    return this.postsService.create({ ...body, authorId: userId,
      authorAvatar: req.user.avatar, isVerified: req.user.isVerified });
  }

  @Patch(':id')
  update(
    @Request() req,
    @Param('id') id: string,
    @Body() body: { content: string }
  ) {
    if (!body?.content?.trim()) {
      throw new BadRequestException('El contenido no puede estar vacío');
    }
    const userId = req.user.userId || req.user.id;
    return this.postsService.update(id, userId, body.content.trim());
  }

  @Delete(':id')
  remove(@Request() req, @Param('id') id: string) {
    const userId = req.user.userId || req.user.id;
    return this.postsService.remove(id, userId);
  }

  @Post(':id/report')
  @HttpCode(HttpStatus.OK)
  report(
    @Request() req,
    @Param('id') id: string,
    @Body() body: { reason: string; details?: string }
  ) {
    if (typeof body?.reason !== 'string' || !body.reason.trim() || (body.details !== undefined && typeof body.details !== 'string')) {
      throw new BadRequestException('Debes indicar un motivo de denuncia');
    }
    const userId = req.user.userId || req.user.id;
    return this.reports.create(
      userId,
      'post',
      id,
      body.reason.trim().slice(0, 100),
      body.details?.trim().slice(0, 500)
    );
  }

  @Post(':id/like')
  @HttpCode(HttpStatus.OK)
  toggleLike(@Request() req, @Param('id') id: string) {
    return this.postsService.toggleLike(id, req.user.userId || req.user.id);
  }

  @Post(':id/bookmark')
  @HttpCode(HttpStatus.OK)
  toggleBookmark(@Request() req, @Param('id') id: string) {
    return this.postsService.toggleBookmark(id, req.user.userId || req.user.id);
  }

  @Post(':id/comments')
  @HttpCode(HttpStatus.CREATED)
  addComment(
    @Request() req,
    @Param('id') id: string,
    @Body()
    body: {
      author?: string;
      authorAvatar?: string;
      isVerified?: boolean;
      text: string;
    }
  ) {
    if (!body?.text?.trim()) {
      throw new BadRequestException('El comentario no puede estar vacío');
    }
    return this.postsService.addComment(
      id,
      req.user.userId,
      req.user.name,
      req.user.avatar,
      req.user.isVerified,
      body.text.trim()
    );
  }
}
