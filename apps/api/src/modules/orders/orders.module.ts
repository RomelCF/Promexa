import { Module } from '@nestjs/common';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { RouteEstimator } from './route-estimator';

@Module({ controllers: [OrdersController], providers: [OrdersService, RouteEstimator] })
export class OrdersModule {}
