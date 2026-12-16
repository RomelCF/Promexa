import { Body, Controller, Get, NotFoundException, Param, Patch, Post, Request, UseGuards } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { ReportTarget } from '@prisma/client';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AdminGuard } from '../../common/guards/admin.guard';
import { REPORT_ACTIONS, REPORT_TARGETS, ReportAction, ReportsService } from './reports.service';

const trim = ({ value }) => (typeof value === 'string' ? value.trim() : value);

export class CreateReportDto {
  @IsIn(REPORT_TARGETS) targetType: ReportTarget;
  @IsString() @IsNotEmpty() @MaxLength(100) targetId: string;
  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(100) reason: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(500) details?: string;
}

@Controller('reports')
@UseGuards(JwtAuthGuard)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Post() create(@Request() req, @Body() body: CreateReportDto) {
    return this.reports.create(req.user.userId, body.targetType, body.targetId, body.reason, body.details);
  }

  @Get('admin') @UseGuards(AdminGuard) queue() { return this.reports.queue(); }

  @Patch('admin/:targetType/:targetId/:action') @UseGuards(AdminGuard)
  resolve(@Request() req, @Param('targetType') targetType: string, @Param('targetId') targetId: string, @Param('action') action: string) {
    if (!(REPORT_TARGETS as readonly string[]).includes(targetType) || !(REPORT_ACTIONS as readonly string[]).includes(action)) {
      throw new NotFoundException('Acción desconocida');
    }
    return this.reports.resolve(req.user.userId, targetType as ReportTarget, targetId, action as ReportAction);
  }
}
