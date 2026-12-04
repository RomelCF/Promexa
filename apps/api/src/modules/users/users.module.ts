import { RecommendationsModule } from '../recommendations/recommendations.module';
import { FriendRequestsModule } from '../friend-requests/friend-requests.module';
import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [
    FriendRequestsModule,
    RecommendationsModule,
    PassportModule.register({ defaultStrategy: 'jwt' }),

  ],
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
