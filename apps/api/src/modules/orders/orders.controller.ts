import { Body, Controller, Get, Header, NotFoundException, Param, Patch, Post, Request, StreamableFile, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CreateOrderDto, OrderActionDto } from './dto/order.dto';
import { ORDER_ACTIONS, OrderAction } from './domain/order';
import { OrdersService } from './orders.service';

@Controller('orders')
@UseGuards(JwtAuthGuard)
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}
  @Post() create(@Request() req, @Body() body: CreateOrderDto) { return this.orders.create(req.user.userId, body); }
  @Get('purchases') purchases(@Request() req) { return this.orders.purchases(req.user.userId); }
  @Get('sales') sales(@Request() req) { return this.orders.sales(req.user.userId); }
  @Get(':id/voucher') @Header('Cache-Control', 'private, no-store') @Header('X-Content-Type-Options', 'nosniff')
  voucher(@Request() req, @Param('id') id: string) { return this.orders.voucher(req.user.userId, id); }
  @Get(':id/invoice') @Header('Cache-Control', 'private, no-store') @Header('Content-Type', 'application/pdf')
  async invoice(@Request() req, @Param('id') id: string) { return new StreamableFile(await this.orders.invoice(req.user.userId, id)); }
  @Patch(':id/:action') act(@Request() req, @Param('id') id: string, @Param('action') action: string, @Body() body: OrderActionDto) {
    if (!(ORDER_ACTIONS as readonly string[]).includes(action)) throw new NotFoundException('Acción desconocida');
    return this.orders.act(req.user.userId, id, action as OrderAction, body);
  }
}
