import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';

import { AiModule } from '../ai/ai.module';
import { UsersModule } from '../users/users.module';
import { JobApplicationsService } from './job-applications.service';
import { JobsController } from './jobs.controller';
import { JobsService } from './jobs.service';
import {
  JobApplication,
  JobApplicationSchema,
} from './schemas/job-application.schema';
import { Job, JobSchema } from './schemas/job.schema';
import { Resume, ResumeSchema } from '../resumes/schemas/resume.schema';
import { TypesenseService } from './typesense.service';
import { ResumeSearchService } from './resume-search.service';
import { BoardJobFinder } from './board-job-finder.service';
import { BoardLinkService } from './board-link.service';

@Module({
  imports: [
    ConfigModule,
    MongooseModule.forFeature([
      { name: Job.name, schema: JobSchema },
      { name: JobApplication.name, schema: JobApplicationSchema },
      // 'Applied before' checks, and linking resumes to board jobs.
      { name: Resume.name, schema: ResumeSchema },
    ]),
    UsersModule,
    AiModule,
  ],
  providers: [
    JobsService,
    JobApplicationsService,
    TypesenseService,
    ResumeSearchService,
    BoardJobFinder,
    BoardLinkService,
  ],
  controllers: [JobsController],
  exports: [
    JobApplicationsService,
    BoardJobFinder,
    BoardLinkService,
    TypesenseService,
    ResumeSearchService,
    MongooseModule,
  ],
})
export class JobsModule {}
