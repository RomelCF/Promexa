import { RecommendationsModule } from '../recommendations/recommendations.module';
import { FriendRequestsModule } from '../friend-requests/friend-requests.module';
import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { LocationsController } from './locations.controller';
import { RouteEstimator } from '../orders/route-estimator';

@Module({
  imports: [
    FriendRequestsModule,
    RecommendationsModule,
    PassportModule.register({ defaultStrategy: 'jwt' }),

  ],
  controllers: [UsersController, LocationsController],
  providers: [UsersService, RouteEstimator],
  exports: [UsersService],
})
export class UsersModule {}
