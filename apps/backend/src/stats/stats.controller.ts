import {
  Controller,
  Get,
  Param,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';

import type { AuthedRequest } from 'src/auth/authed-request';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { SuperAdminGuard } from 'src/auth/super-admin.guard';
import { ZodValidationPipe } from 'src/validation.pipe';
import { type StatsQueryDto, statsQuerySchema } from './stats.dto';
import { StatsService } from './stats.service';

@UseGuards(JwtAuthGuard)
@Controller()
export class StatsController {
  constructor(private stats: StatsService) {}

  @Get('stats/me')
  me(
    @Request() req: AuthedRequest,
    @Query(new ZodValidationPipe(statsQuerySchema)) q: StatsQueryDto,
  ) {
    return this.stats.forUser(req.user._id, q);
  }

  @Get('jobs-status')
  collectorStatus(@Request() req: AuthedRequest) {
    return this.stats.collectorStatus(req.user.isSuperAdmin);
  }

  @UseGuards(SuperAdminGuard)
  @Get('admin/stats')
  overview(@Query(new ZodValidationPipe(statsQuerySchema)) q: StatsQueryDto) {
    return this.stats.overview(q);
  }

  @UseGuards(SuperAdminGuard)
  @Get('admin/stats/users/:id')
  user(
    @Param('id') id: string,
    @Query(new ZodValidationPipe(statsQuerySchema)) q: StatsQueryDto,
  ) {
    return this.stats.forUserAsAdmin(id, q);
  }
}
