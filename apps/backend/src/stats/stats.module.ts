import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { JobsModule } from '../jobs/jobs.module';
import { Resume, ResumeSchema } from '../resumes/schemas/resume.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { AiUsage, AiUsageSchema } from '../openrouter/schemas/ai-usage.schema';
import { FinanceService } from './finance.service';
import { StatsController } from './stats.controller';
import { StatsService } from './stats.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Resume.name, schema: ResumeSchema },
      { name: User.name, schema: UserSchema },
      { name: AiUsage.name, schema: AiUsageSchema },
    ]),
    JobsModule,
  ],
  providers: [StatsService, FinanceService],
  controllers: [StatsController],
})
export class StatsModule {}
