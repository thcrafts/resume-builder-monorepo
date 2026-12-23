import {
  Injectable,
  NotFoundException,
  Inject,
  Logger,
  forwardRef,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';

import { Resume } from './schemas/resume.schema';
import { User } from '../users/schemas/user.schema';
import { UsersService } from '../users/users.service';
import { ResumesGateway } from './resumes.gateway';
import { ResumesService } from './resumes.service';
import { formatAiProviderError } from '../ai/format-ai-error';
import {
  DEFAULT_GENERATION_MODE,
  isGenerationMode,
  resolveHeadlineMode,
  type GenerationMode,
  type HeadlineMode,
} from '@resume-builder/shared';
import { withAiUsage } from '../openrouter/usage-context';
import { ChunkedResumeBuilder } from './chunked-resume.builder';
import { selectResumeHeadlineWithSemantics } from './resume-headline';
import { JobApplicationsService } from '../jobs/job-applications.service';

/** Per-run choices (Regenerate); unset fields use the user's settings. */
export interface GenerationOverrides {
  mode?: GenerationMode;
  headlineMode?: HeadlineMode;
  /** OpenRouter model id that runs every step instead of the mode's models. */
  model?: string;
}

@Injectable()
export class ResumeGenerationService {
  private readonly logger = new Logger(ResumeGenerationService.name);

  constructor(
    @InjectModel(Resume.name) private resumeModel: Model<Resume>,
    @InjectModel(User.name) private userModel: Model<User>,
    private readonly usersService: UsersService,
    private readonly gateway: ResumesGateway,
    private readonly chunkedBuilder: ChunkedResumeBuilder,
    @Inject(forwardRef(() => ResumesService))
    private readonly resumesService: ResumesService,
    private readonly jobApplications: JobApplicationsService,
  ) {}

  /**
   * Builds the resume and saves it. On any failure the resume is marked
   * failed here (once), then the error is rethrown for the caller to log.
   */
  async generateResume(
    resumeId: string,
    userId: string,
    userName: string,
    userTemplate?: string,
    overrides: GenerationOverrides = {},
  ) {
    try {
      const resume = await this.resumeModel
        .findOne({ _id: resumeId, userId })
        .exec();
      if (!resume) {
        throw new NotFoundException('Resume not found');
      }

      const user = await this.userModel.findById(userId).exec();
      if (!user) {
        throw new NotFoundException(`User with ID ${userId} not found`);
      }

      const apiKeys = await this.usersService.getApiKeysForUser(userId);
      const resumeSettings = await this.usersService.getResumeSettings(userId);

      const mode = isGenerationMode(overrides.mode)
        ? overrides.mode
        : isGenerationMode(user.generationMode)
          ? user.generationMode
          : DEFAULT_GENERATION_MODE;
      const { resumeJson, threadId, primaryModel, generationMeta } =
        await withAiUsage({ userId, resumeId, purpose: 'resume', mode }, () =>
          this.chunkedBuilder.run({
            mode,
            model: overrides.model,
            resumeId,
            jobDescription: resume.jobDescription,
            roleType: resume.roleType,
            apiKeys,
            resumeSettings,
            user: {
              name: user.name,
              contacts: user.contacts ?? [],
              candidateProfile: user.candidateProfile ?? {
                professionalTitle: '',
                education: [],
                certifications: [],
                baselineSkills: [],
              },
              companies: user.companies ?? [],
              summaryExperienceYears: user.summaryExperienceYears,
              instructions: user.instructions,
              experiencePrompt: user.experiencePrompt,
            },
          }),
        );

      if (resumeJson.cover_letter) {
        delete resumeJson.cover_letter;
      }

      // Select the headline from the completed experience section after the
      // existing generator and ATS pass have finished.
      const headlineMode = resolveHeadlineMode(
        overrides.headlineMode ?? resume.headlineMode,
      );
      const {
        headline,
        reason,
        titleClassification,
        semanticStatus,
        semanticDetail,
      } = await selectResumeHeadlineWithSemantics({
        profileTitle: user.candidateProfile?.professionalTitle,
        postingTitle: resume.roleType,
        companyName: resume.companyName,
        experience: resumeJson.experience,
        summary: resumeJson.summary,
        mode: headlineMode,
      });

      const {
        resume: updatedResume,
        pdfBuffer,
        userName: savedUserName,
      } = await this.resumesService.updateResumeWithGeneratedData(
        resumeId,
        userId,
        userName,
        headline ? { ...resumeJson, title: headline } : resumeJson,
        userTemplate,
        threadId,
        primaryModel.split('/')[0],
        primaryModel,
        generationMeta,
      );

      this.logger.log(
        `Resume ${resumeId} generated (headline mode: ${headlineMode}, headline: ${headline ?? resumeJson.title ?? ''}, reason: ${reason}, title classification: ${titleClassification ?? 'unknown'}, semantic evidence: ${semanticStatus}${semanticDetail ? ` (${semanticDetail})` : ''})`,
      );

      // Only a finished resume counts as applying to the job it was built for
      // (covers Generate, Retry and Regenerate). Before emitDone so the job
      // board, which refreshes on that event, already sees it.
      await this.jobApplications.markFromResume(userId, resume.jobId, resumeId);

      this.gateway.emitDone(resumeId);

      return {
        resume: updatedResume,
        pdfBuffer,
        userName: savedUserName,
      };
    } catch (error) {
      const message = formatAiProviderError(error);
      await this.resumesService.markResumeFailed(resumeId, userId, message);
      throw error;
    }
  }
}
