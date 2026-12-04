import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { IsBoolean, IsInt, ValidateIf, Max, Min } from 'class-validator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AdminGuard } from '../../common/guards/admin.guard';
import { ResilienceService } from './resilience.service';

export class UpdateResilienceDto {
  @ValidateIf((_, value) => value !== undefined) @IsInt() @Min(50) @Max(30000) timeoutMs?: number;
  @ValidateIf((_, value) => value !== undefined) @IsInt() @Min(1) @Max(100) failureThreshold?: number;
  @ValidateIf((_, value) => value !== undefined) @IsInt() @Min(100) @Max(300000) resetTimeoutMs?: number;
  @ValidateIf((_, value) => value !== undefined) @IsBoolean() fallbackEnabled?: boolean;
}

@Controller('admin/resilience/ml')
@UseGuards(JwtAuthGuard, AdminGuard)
export class ResilienceController {
  constructor(private readonly resilience: ResilienceService) {}
  @Get() get() { return this.resilience.snapshot(); }
  @Patch() update(@Body() patch: UpdateResilienceDto) { return this.resilience.update(patch); }
}
