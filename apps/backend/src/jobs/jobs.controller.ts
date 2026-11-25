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
  ) {}

  @Get()
  list(
    @Request() req: AuthedRequest,
    @Query(new ZodValidationPipe(listJobsSchema)) query: ListJobsDto,
  ) {
    return this.jobsService.list(req.user._id, query);
  }

  @Get(':id')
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
