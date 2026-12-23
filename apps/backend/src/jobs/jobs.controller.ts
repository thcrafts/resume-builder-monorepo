import { OutboundFetchLimit, RequestThrottlerGuard } from '../common/throttle';
import {
  Body,
  Controller,
  Get,
  Param,
  Put,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';

import type { AuthedRequest } from 'src/auth/authed-request';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { ZodValidationPipe } from 'src/validation.pipe';
import {
  jobIdSchema,
  type ListJobsDto,
  listJobsSchema,
  type SetAppliedDto,
  setAppliedSchema,
  type SetFailedDto,
  setFailedSchema,
} from './dto/jobs.dto';
import { JobApplicationsService } from './job-applications.service';
import { JobsService } from './jobs.service';
import { BoardJobFinder } from './board-job-finder.service';

class JobIdPipe extends ZodValidationPipe<string> {
  constructor() {
    super(jobIdSchema);
  }
  transform(value: unknown) {
    // Params are not covered by ZodValidationPipe's body/query check.
    return super.transform(value, { type: 'query' });
  }
}

@UseGuards(JwtAuthGuard)
@Controller('jobs')
export class JobsController {
  constructor(
    private jobsService: JobsService,
    private applications: JobApplicationsService,
    private finder: BoardJobFinder,
  ) {}

  @Get()
  list(
    @Request() req: AuthedRequest,
    @Query(new ZodValidationPipe(listJobsSchema)) query: ListJobsDto,
  ) {
    return this.jobsService.list(req.user._id, query);
  }

  /** The collected job a URL belongs to (browser extension). */
  @Get('match')
  match(
    @Request() req: AuthedRequest,
    @Query('url') url?: string,
    @Query('company') company?: string,
    @Query('title') title?: string,
  ) {
    const clip = (v?: string, n = 2000) =>
      typeof v === 'string' ? v.slice(0, n) : undefined;
    return this.jobsService.match(req.user._id, {
      url: clip(url),
      company: clip(company, 200),
      title: clip(title, 200),
    });
  }

  /**
   * Board jobs for a company + title typed in the resume form: `exact` ones
   * are linked automatically when there is only one; the form offers the
   * rest. Empty while search is offline.
   */
  @Get('lookup')
  async lookup(
    @Request() req: AuthedRequest,
    @Query('company') company?: string,
    @Query('title') title?: string,
  ) {
    const clip = (v?: string) =>
      typeof v === 'string' ? v.slice(0, 200) : undefined;
    const { exact, similar } = await this.finder.find(
      clip(company),
      clip(title),
    );
    const jobs = [...exact, ...similar];
    const applied = await this.applications.forJobs(
      req.user._id,
      jobs.map((j) => j.id),
    );
    return {
      jobs: jobs.map((j) => ({ ...j, application: applied.get(j.id) ?? null })),
    };
  }

  // Opening a job may fetch the posting page from the employer's site.
  @Get(':id')
  @UseGuards(RequestThrottlerGuard)
  @OutboundFetchLimit()
  detail(@Request() req: AuthedRequest, @Param('id', JobIdPipe) id: string) {
    return this.jobsService.detail(req.user._id, id);
  }

  @Put(':id/application')
  async setApplied(
    @Request() req: AuthedRequest,
    @Param('id', JobIdPipe) id: string,
    @Body(new ZodValidationPipe(setAppliedSchema)) body: SetAppliedDto,
  ) {
    return {
      application: await this.applications.setApplied(
        req.user._id,
        id,
        body.applied,
      ),
    };
  }

  @Put(':id/application/failed')
  async setFailed(
    @Request() req: AuthedRequest,
    @Param('id', JobIdPipe) id: string,
    @Body(new ZodValidationPipe(setFailedSchema)) body: SetFailedDto,
  ) {
    return {
      application: await this.applications.setFailed(
        req.user._id,
        id,
        body.failed,
      ),
    };
  }
}
