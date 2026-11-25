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
import { TypesenseService } from './typesense.service';

@Module({
  imports: [
    ConfigModule,
    MongooseModule.forFeature([
      { name: Job.name, schema: JobSchema },
      { name: JobApplication.name, schema: JobApplicationSchema },
    ]),
    UsersModule,
    AiModule,
  ],
  providers: [JobsService, JobApplicationsService, TypesenseService],
  controllers: [JobsController],
  exports: [JobApplicationsService, TypesenseService, MongooseModule],
})
export class JobsModule {}
