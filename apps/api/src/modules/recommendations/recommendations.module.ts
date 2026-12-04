import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { RecommendationClient } from './recommendation.client';
import { ResilienceService } from './resilience.service';
import { ResilienceController } from './resilience.controller';

@Module({ imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
  controllers: [ResilienceController], providers: [ResilienceService, RecommendationClient], exports: [RecommendationClient] })
export class RecommendationsModule {}
