import { Controller, Get, Post, Patch, Delete, UseGuards, Request, Body, Param, Query, Put } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ImportFavoritesDto } from './dto/import-favorites.dto';
import { MarketplaceService } from './marketplace.service';
import { CreateProductDto, CreateProductReviewDto, ProductStatusDto, UpdateProductDto, UpdateProductReviewDto } from './dto/product.dto';
@Controller('marketplace/products')
@UseGuards(JwtAuthGuard)
export class MarketplaceController {
  constructor(private readonly marketplace: MarketplaceService) {}
  @Get() list() { return this.marketplace.list(); }
  @Get('metrics') metrics(@Request() req, @Query('days') days?: string) { return this.marketplace.metrics(req.user.userId, days); }
  @Get('favorites') favorites(@Request() req) { return this.marketplace.favorites(req.user.userId); }
  @Post('favorites/import') importFavorites(@Request() req, @Body() body: ImportFavoritesDto) {
    return this.marketplace.importFavorites(req.user.userId, body.productIds);
  }
  @Put(':id/favorite') saveFavorite(@Request() req, @Param('id') id: string) { return this.marketplace.setFavorite(req.user.userId, id, true); }
  @Delete(':id/favorite') removeFavorite(@Request() req, @Param('id') id: string) { return this.marketplace.setFavorite(req.user.userId, id, false); }
  @Post(':id/view') view(@Request() req, @Param('id') id: string) { return this.marketplace.recordView(req.user.userId, id); }
  @Get(':id/reviews') reviews(@Request() req, @Param('id') id: string) { return this.marketplace.reviews(req.user.userId, id); }
  @Post(':id/reviews') createReview(@Request() req, @Param('id') id: string, @Body() body: CreateProductReviewDto) {
    return this.marketplace.createReview(req.user.userId, id, body);
  }
  @Patch(':id/reviews/me') updateReview(@Request() req, @Param('id') id: string, @Body() body: UpdateProductReviewDto) {
    return this.marketplace.updateReview(req.user.userId, id, body);
  }
  @Delete(':id/reviews/me') deleteReview(@Request() req, @Param('id') id: string) {
    return this.marketplace.deleteReview(req.user.userId, id);
  }
  @Get(':id') find(@Param('id') id: string) { return this.marketplace.find(id); }
  @Post() create(@Request() req, @Body() body: CreateProductDto) { return this.marketplace.create(req.user.userId, body); }
  @Patch(':id') update(@Request() req, @Param('id') id: string, @Body() body: UpdateProductDto) {
    return this.marketplace.update(req.user.userId, id, body);
  }
  @Patch(':id/status') status(@Request() req, @Param('id') id: string, @Body() body: ProductStatusDto) {
    return this.marketplace.status(req.user.userId, id, body.status);
  }
  @Delete(':id') remove(@Request() req, @Param('id') id: string) { return this.marketplace.remove(req.user.userId, id); }
}
