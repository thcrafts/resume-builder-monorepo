import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ResumesService } from './resumes.service';
import { ResumesController } from './resumes.controller';
import { ResumesGateway } from './resumes.gateway';
import { Resume, ResumeSchema } from './schemas/resume.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { UsersModule } from '../users/users.module';
import { AiModule } from '../ai/ai.module';
import { JobsModule } from '../jobs/jobs.module';
import { ResumeGenerationService } from './resume-generation.service';
import { CoverLetterPdfService } from './cover-letter-pdf.service';
import { ChunkedResumeBuilder } from './chunked-resume.builder';
import { ResumeAtsService } from './resume-ats.service';
import { ResumeFolderService } from './resume-folder.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Resume.name, schema: ResumeSchema },
      { name: User.name, schema: UserSchema },
    ]),
    UsersModule,
    AiModule,
    JobsModule,
  ],
  providers: [
    ResumesService,
    ResumesGateway,
    CoverLetterPdfService,
    ResumeGenerationService,
    ChunkedResumeBuilder,
    ResumeAtsService,
    ResumeFolderService,
  ],
  controllers: [ResumesController],
})
export class ResumesModule {}
