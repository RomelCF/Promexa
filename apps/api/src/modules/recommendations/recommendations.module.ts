import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { RecommendationClient } from './recommendation.client';
import { ResilienceService } from './resilience.service';
import { ResilienceController } from './resilience.controller';
import { SocialGraphService } from './social-graph.service';

@Module({ imports: [PassportModule.register({ defaultStrategy: 'jwt' })],
  controllers: [ResilienceController], providers: [ResilienceService, RecommendationClient, SocialGraphService], exports: [RecommendationClient, SocialGraphService] })
export class RecommendationsModule {}
