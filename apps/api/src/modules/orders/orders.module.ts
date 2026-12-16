import { Module } from '@nestjs/common';
import { ChatModule } from '../chat/chat.module';
import { StorageModule } from '../storage/storage.module';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { RouteEstimator } from './route-estimator';

@Module({ imports: [ChatModule, StorageModule], controllers: [OrdersController], providers: [OrdersService, RouteEstimator] })
export class OrdersModule {}
