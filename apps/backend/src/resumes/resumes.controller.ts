import type { AuthedRequest } from 'src/auth/authed-request';
import {
  Controller,
  Post,
  Get,
  Delete,
  Put,
  UseGuards,
  Body,
  Request,
  UsePipes,
  Param,
  Res,
  Query,
  NotFoundException,
  BadRequestException,
  HttpException,
  Logger,
  ForbiddenException,
} from '@nestjs/common';
import { type Response } from 'express';

import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { ZodValidationPipe } from 'src/validation.pipe';
import { ResumesService } from './resumes.service';
import { ResumeGenerationService } from './resume-generation.service';
import {
  type BulkDeleteResumeDto,
  bulkDeleteResumeSchema,
} from './dto/bulk-delete-resume.dto';
import {
  type FilterResumeDto,
  filterResumeSchema,
} from './dto/filter-resume.dto';
import {
  type GenerateResumeDto,
  generateResumeSchema,
} from './dto/generate-resume.dto';
import {
  type AnswerQuestionsDto,
  answerQuestionsSchema,
} from './dto/answer-questions.dto';
import {
  type ExtractJobPostingDto,
  extractJobPostingSchema,
} from './dto/extract-job-posting.dto';
import { type FromJsonDto, fromJsonSchema } from './dto/from-json.dto';
import {
  type RegenerateResumeDto,
  regenerateResumeSchema,
} from './dto/regenerate-resume.dto';
import {
  type UpdateResumeDto,
  updateResumeSchema,
} from './dto/update-resume.dto';
import { sendAttachment } from '../common/download-headers';
import { formatAiProviderError } from '../ai/format-ai-error';
import {
  downloadFileName,
  messageFromBody,
  resolveHeadlineMode,
  uploadFileName,
} from '@resume-builder/shared';
import { isLocalRequest } from '../common/local-request';
import { ResumeFolderService } from './resume-folder.service';
import { ParseObjectIdPipe } from '../common/object-id.pipe';
import { AiSpendLimit, RequestThrottlerGuard } from '../common/throttle';
import { folderCheckSchema } from './dto/folder-check.dto';
import { JobApplicationsService } from '../jobs/job-applications.service';
import { BoardLinkService } from '../jobs/board-link.service';
import {
  linkJobSchema,
  resumeApplicationSchema,
} from './dto/resume-application.dto';
import { sanitizeResumeJson, sendSseOnce } from './resume-json';

@Controller('resumes')
export class ResumesController {
  private readonly logger = new Logger(ResumesController.name);

  constructor(
    private resumesService: ResumesService,
    private resumeGenerationService: ResumeGenerationService,
    private jobApplications: JobApplicationsService,
    private boardLink: BoardLinkService,
    private resumeFolder: ResumeFolderService,
  ) {}

  /** Only the browser on the computer running the backend may use its folders. */
  private assertLocal(req: AuthedRequest): void {
    if (!isLocalRequest(req)) {
      throw new ForbiddenException(
        'The resume folder is only available on the computer running the app.',
      );
    }
  }

  /** Where this app saves resumes, and whether this browser may use it. */
  @UseGuards(JwtAuthGuard)
  @Get('folder')
  async folderStatus(@Request() req: AuthedRequest) {
    const local = isLocalRequest(req);
    if (!local) return { local, folder: null, exists: false };
    return { local, ...(await this.resumeFolder.status(req.user._id)) };
  }

  /** Check a folder path (default: the saved one); `create` makes it. */
  @UseGuards(JwtAuthGuard)
  @Post('folder/check')
  async checkFolder(
    @Request() req: AuthedRequest,
    @Body(new ZodValidationPipe(folderCheckSchema))
    body: { path?: string; create?: boolean },
  ) {
    this.assertLocal(req);
    return this.resumeFolder.check(
      req.user._id,
      body.path,
      body.create === true,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Get()
  @UsePipes(new ZodValidationPipe(filterResumeSchema))
  async findAll(
    @Request() req: AuthedRequest,
    @Query() filters: FilterResumeDto,
  ) {
    const resumes = await this.resumesService.findAllByUserId(
      req.user._id,
      filters,
    );
    const links = await this.jobApplications.linksForResumes(
      req.user._id,
      resumes,
    );
    return resumes.map((r) => {
      const job = links.get(String(r._id)) ?? null;
      return {
        ...r,
        job,
        // Applied / Rejected kept on the resume: its job isn't on the board.
        offBoard: job
          ? null
          : { appliedAt: r.appliedAt ?? null, failedAt: r.failedAt ?? null },
      };
    });
  }

  /**
   * Ids of the user's resumes whose company or role match `q` (Typesense).
   * Only ids travel: the client already holds the list and filters it, so a
   * keystroke costs one small request. `ids: null` = search offline.
   */
  @UseGuards(JwtAuthGuard)
  @Get('search')
  async search(@Request() req: AuthedRequest, @Query('q') q?: string) {
    const text = typeof q === 'string' ? q.slice(0, 200) : '';
    return { ids: await this.resumesService.searchIds(req.user._id, text) };
  }

  @UseGuards(JwtAuthGuard)
  @Get('templates/:template/preview')
  async downloadTemplatePreview(
    @Request() req: AuthedRequest,
    @Param('template') template: string,
    @Res() res: Response,
  ) {
    const { pdfBuffer, filename } =
      await this.resumesService.generateTemplatePreviewPdf(
        template,
        req.user._id,
      );

    sendAttachment(res, 'application/pdf', filename, pdfBuffer);
  }

  @UseGuards(JwtAuthGuard, RequestThrottlerGuard)
  @AiSpendLimit()
  @Post('generate')
  @UsePipes(new ZodValidationPipe(generateResumeSchema))
  async generate(
    @Request() req: AuthedRequest,
    @Body() generateResumeDto: GenerateResumeDto,
    @Res() res: Response,
  ) {
    // Set headers for Server-Sent Events
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no'); // Disable nginx buffering

    try {
      // A job prefilled, then rewritten for another company, isn't linked.
      generateResumeDto.jobId = await this.boardLink.jobIdForCompany(
        generateResumeDto.jobId,
        generateResumeDto.companyName,
      );
      // The extension never makes a second resume for a job: it gets the
      // existing one (or the failed one is retried). The web app can.
      if (generateResumeDto.reuseExisting) {
        const existing = await this.resumesService.findReusableResume(
          req.user._id,
          generateResumeDto.jobId,
          generateResumeDto.companyName,
          generateResumeDto.roleType,
        );
        // Found by company and role, the resume may not know this board job
        // yet: link it, so the job shows Applied (now, or when it finishes).
        const jobId = generateResumeDto.jobId;
        if (existing && jobId) {
          await this.boardLink.linkToJob(
            req.user._id,
            existing.resumeId,
            jobId,
          );
        }
        if (existing?.status === 'failed') {
          await this.resumesService.retryResume(
            existing.resumeId,
            req.user._id,
          );
          sendSseOnce(res, {
            type: 'started',
            resumeId: existing.resumeId,
            retried: true,
          });
          return;
        }
        if (existing) {
          sendSseOnce(res, {
            type: 'existing',
            resumeId: existing.resumeId,
            status: existing.status,
          });
          return;
        }
      }

      await this.resumesService.validateApiKeyForGeneration(req.user._id);

      // Create resume record with in_progress status first
      const resumeRecord = await this.resumesService.createInProgress(
        req.user._id,
        generateResumeDto.companyName,
        generateResumeDto.roleType,
        generateResumeDto.jobDescription,
        generateResumeDto.aiModel,
        generateResumeDto.aiVersion,
        generateResumeDto.jobId,
        resolveHeadlineMode(
          generateResumeDto.headlineMode ?? req.user.headlineMode,
        ),
      );
      // The job is marked applied when generation completes (ResumeGenerationService).

      // Send resume ID immediately so frontend can redirect
      sendSseOnce(res, {
        type: 'started',
        resumeId: resumeRecord._id.toString(),
      });

      // Generate in the background; the record is updated when done and the
      // client hears about it over the socket (PDFs are rendered on download).
      this.resumeGenerationService
        .generateResume(resumeRecord._id.toString(), req.user._id)
        .catch((error) => {
          // generateResume already marked the resume failed.
          this.logger.error(
            `Resume ${resumeRecord._id.toString()} failed: ${formatAiProviderError(error)}`,
          );
        });
    } catch (error) {
      // HttpExceptions carry a response body; anything else just a message.
      const err = error as
        | { getResponse?: () => unknown; message?: string }
        | null
        | undefined;
      const body =
        typeof err?.getResponse === 'function' ? err.getResponse() : undefined;
      sendSseOnce(res, {
        type: 'error',
        message:
          messageFromBody(body) || err?.message || 'Failed to generate resume',
      });
    }
  }

  @UseGuards(JwtAuthGuard, RequestThrottlerGuard)
  @AiSpendLimit()
  @Post('extract-job-posting')
  @UsePipes(new ZodValidationPipe(extractJobPostingSchema))
  async extractJobPosting(
    @Request() req: AuthedRequest,
    @Body() extractJobPostingDto: ExtractJobPostingDto,
  ) {
    await this.resumesService.validateApiKeyForGeneration(req.user._id);
    return this.resumesService.extractJobPostingFromPage(
      req.user._id,
      extractJobPostingDto,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Post('from-json')
  @UsePipes(new ZodValidationPipe(fromJsonSchema))
  async generateFromJson(
    @Request() req: AuthedRequest,
    @Body() fromJsonDto: FromJsonDto,
    @Res() res: Response,
  ) {
    const json = sanitizeResumeJson(fromJsonDto.jsonContent);
    if (!fromJsonDto.resumeId) {
      // A job prefilled, then rewritten for another company, isn't linked.
      fromJsonDto.jobId = await this.boardLink.jobIdForCompany(
        fromJsonDto.jobId,
        fromJsonDto.companyName,
      );
    }

    const application =
      !fromJsonDto.resumeId && fromJsonDto.jobId
        ? await this.jobApplications.forJob(req.user._id, fromJsonDto.jobId)
        : null;
    const existing = await this.resumesService.findJsonReplacement(
      req.user._id,
      fromJsonDto.resumeId,
      fromJsonDto.jobId,
      application?.resumeId ?? undefined,
    );
    let jobId = existing?.jobId;
    if (existing && !jobId) {
      if (application?.resumeId === String(existing._id)) {
        jobId = fromJsonDto.jobId;
      } else {
        const links = await this.jobApplications.linksForResumes(req.user._id, [
          existing,
        ]);
        jobId = links.get(String(existing._id))?.id;
      }
    }
    const { pdfBuffer, userName, resumeId } = existing
      ? await this.resumesService.replaceFromJson(
          req.user._id,
          req.user.name,
          existing,
          fromJsonDto,
          json,
          req.user.template,
          jobId,
        )
      : await this.resumesService.create(
          req.user._id,
          req.user.name,
          fromJsonDto.companyName,
          fromJsonDto.roleType,
          fromJsonDto.jobDescription,
          json,
          req.user.template,
          'completed',
          fromJsonDto.aiModel,
          fromJsonDto.aiVersion,
          'manual',
          fromJsonDto.jobId,
        );
    // Editing an existing record preserves its application state. A fresh
    // one marks its board job applied (found by company + title when none was
    // chosen), or is Applied "not on board".
    if (!fromJsonDto.resumeId && application?.resumeId !== resumeId) {
      await this.boardLink.linkFinishedResume(req.user._id, resumeId);
    }
    // The web app names files after the account only: "Eric Wang.pdf".
    const filename = uploadFileName(userName);
    // Lets the web app save this resume into the resume folder.
    res.setHeader('X-Resume-Id', resumeId);
    sendAttachment(res, 'application/pdf', filename, pdfBuffer);
  }

  @UseGuards(JwtAuthGuard, RequestThrottlerGuard)
  @AiSpendLimit()
  @Post('answer-questions')
  @UsePipes(new ZodValidationPipe(answerQuestionsSchema))
  async answerQuestions(
    @Request() req: AuthedRequest,
    @Body() answerQuestionsDto: AnswerQuestionsDto,
  ) {
    // Get resume with job description
    const resume = await this.resumesService.findOne(
      answerQuestionsDto.resumeId,
      req.user._id,
    );

    if (!resume) {
      throw new NotFoundException('Resume not found');
    }

    if (!resume.jobDescription) {
      throw new NotFoundException('Job description not found for this resume');
    }

    const resumeJson = await this.resumesService.getResumeJson(
      answerQuestionsDto.resumeId,
      req.user._id,
    );

    // Same clear 400 as Generate when no OpenRouter key is set.
    await this.resumesService.validateApiKeyForGeneration(req.user._id);

    // Parse questions from text and answer them in a single AI call. AI /
    // provider failures become a readable 400, not "Internal server error".
    let qaPairs: Array<{ question: string; answer: string }>;
    try {
      qaPairs = await this.resumesService.parseAndAnswerQuestions(
        answerQuestionsDto.questions,
        resumeJson,
        resume.jobDescription,
        req.user._id,
        resume.aiModel,
        resume.aiVersion,
      );
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(formatAiProviderError(error));
    }

    if (qaPairs.length === 0) {
      throw new NotFoundException(
        'No valid questions and answers could be generated from the provided text',
      );
    }

    // Ensure all answers are plain strings
    const cleanedQaPairs = qaPairs.map((qa) => ({
      question: String(qa.question),
      answer: String(qa.answer),
    }));

    // Appended atomically: two tabs answering for the same resume both keep theirs.
    await this.resumesService.appendAnswers(
      answerQuestionsDto.resumeId,
      req.user._id,
      cleanedQaPairs,
    );

    return {
      questions: cleanedQaPairs.map((qa) => qa.question),
      answers: cleanedQaPairs.map((qa) => qa.answer),
    };
  }

  @UseGuards(JwtAuthGuard)
  @Get(':id/download')
  async downloadResume(
    @Request() req: AuthedRequest,
    @Param('id', ParseObjectIdPipe) id: string,
    @Query('name') name: string | undefined,
    @Res() res: Response,
  ) {
    const { roleType, companyName } = await this.resumesService.fileLabels(
      id,
      req.user._id,
    );
    const pdfBuffer = await this.resumesService.downloadResumePDF(
      id,
      req.user._id,
    );
    // The web app's files are just the account name ("Eric Wang.pdf");
    // `?name=full` (the extension's saved copies) adds role and company.
    const filename = downloadFileName(
      'resume',
      req.user.name,
      name === 'full' ? { role: roleType, company: companyName } : null,
    );
    sendAttachment(res, 'application/pdf', filename, pdfBuffer);
  }

  /**
   * Render the resume (or `?kind=cover-letter`) into the user's resume
   * folder: "Eric Wang.pdf" from the web app, or with `?name=full` (the
   * extension) "Eric Wang_Software Engineer_Acme.pdf".
   */
  @UseGuards(JwtAuthGuard)
  @Post(':id/save-to-folder')
  async saveToFolder(
    @Request() req: AuthedRequest,
    @Param('id', ParseObjectIdPipe) id: string,
    @Query('kind') kind: string | undefined,
    @Query('name') name: string | undefined,
  ) {
    this.assertLocal(req);
    return this.resumeFolder.save(
      req.user._id,
      req.user.name,
      id,
      kind === 'cover-letter' ? 'cover-letter' : 'resume',
      name === 'full',
    );
  }

  @UseGuards(JwtAuthGuard)
  @Post(':id/retry')
  async retry(
    @Request() req: AuthedRequest,
    @Param('id', ParseObjectIdPipe) id: string,
  ) {
    await this.resumesService.retryResume(id, req.user._id);

    return { message: 'Resume generation restarted' };
  }

  @UseGuards(JwtAuthGuard)
  @Post(':id/regenerate')
  @UsePipes(new ZodValidationPipe(regenerateResumeSchema))
  async regenerate(
    @Request() req: AuthedRequest,
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() regenerateDto: RegenerateResumeDto,
  ) {
    // Model options apply to this run. Headline tailoring is saved on the resume.
    await this.resumesService.retryResume(id, req.user._id, {
      mode: regenerateDto.mode,
      model: regenerateDto.model,
      headlineMode: regenerateDto.headlineMode,
    });

    return { message: 'Resume regeneration started' };
  }

  @UseGuards(JwtAuthGuard)
  @Get(':id/download-cover-letter')
  async downloadCoverLetter(
    @Request() req: AuthedRequest,
    @Param('id', ParseObjectIdPipe) id: string,
    @Query('format') format: string | undefined,
    @Query('name') name: string | undefined,
    @Res() res: Response,
  ) {
    const normalizedFormat = (format || 'pdf').toLowerCase();
    const { roleType, companyName } = await this.resumesService.fileLabels(
      id,
      req.user._id,
    );
    const fileName = (userName: string, extension: string) =>
      downloadFileName(
        'cover-letter',
        userName,
        name === 'full' ? { role: roleType, company: companyName } : null,
        extension,
      );

    if (normalizedFormat === 'txt') {
      const { coverLetterText, userName } =
        await this.resumesService.ensureCoverLetterText(id, req.user._id);
      sendAttachment(
        res,
        'text/plain; charset=utf-8',
        fileName(userName, 'txt'),
        coverLetterText,
      );
      return;
    }

    if (normalizedFormat !== 'pdf') {
      throw new BadRequestException(
        `Unsupported cover letter format: ${format}. Use pdf or txt.`,
      );
    }

    const { userName } = await this.resumesService.ensureCoverLetterText(
      id,
      req.user._id,
    );
    const pdfBuffer = await this.resumesService.downloadCoverLetterPDF(
      id,
      req.user._id,
    );

    sendAttachment(
      res,
      'application/pdf',
      fileName(userName, 'pdf'),
      pdfBuffer,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Get('generation-statuses')
  generationStatuses(
    @Request() req: AuthedRequest,
    @Query('ids') ids?: string,
  ) {
    const requested = typeof ids === 'string' ? ids.split(',') : [];
    if (
      !requested.length ||
      requested.length > 100 ||
      requested.some((id) => !/^[a-f0-9]{24}$/i.test(id))
    ) {
      throw new BadRequestException('Provide 1 to 100 resume IDs');
    }
    return this.resumesService.generationStatuses(requested, req.user._id);
  }

  @UseGuards(JwtAuthGuard)
  @Get(':id/job-description')
  jobDescription(
    @Request() req: AuthedRequest,
    @Param('id', ParseObjectIdPipe) id: string,
  ) {
    return this.resumesService.jobDescription(id, req.user._id);
  }

  @UseGuards(JwtAuthGuard)
  @Get(':id')
  async findOne(
    @Request() req: AuthedRequest,
    @Param('id', ParseObjectIdPipe) id: string,
  ) {
    const resume = await this.resumesService.findOne(id, req.user._id);
    if (!resume) throw new NotFoundException('Resume not found');
    return resume;
  }

  /** Applied / Rejected / Not applied, for a board job's resume or one not on the board. */
  @UseGuards(JwtAuthGuard)
  @Put(':id/application')
  async setApplication(
    @Request() req: AuthedRequest,
    @Param('id', ParseObjectIdPipe) id: string,
    @Body(new ZodValidationPipe(resumeApplicationSchema))
    body: { applied?: boolean; failed?: boolean },
  ) {
    return this.boardLink.setApplication(req.user._id, id, body);
  }

  /** The extension used this resume for a board job: mark that job Applied. */
  @UseGuards(JwtAuthGuard)
  @Post(':id/link-job')
  async linkJob(
    @Request() req: AuthedRequest,
    @Param('id', ParseObjectIdPipe) id: string,
    @Body(new ZodValidationPipe(linkJobSchema)) body: { jobId: string },
  ) {
    await this.boardLink.linkToJob(req.user._id, id, body.jobId);
    return { linked: true };
  }

  @UseGuards(JwtAuthGuard)
  @Put(':id')
  @UsePipes(new ZodValidationPipe(updateResumeSchema))
  async update(
    @Request() req: AuthedRequest,
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() updateResumeDto: UpdateResumeDto,
  ) {
    return this.resumesService.updateResumeMetadata(
      id,
      req.user._id,
      updateResumeDto,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Delete('bulk/delete')
  @UsePipes(new ZodValidationPipe(bulkDeleteResumeSchema))
  async bulkDelete(
    @Request() req: AuthedRequest,
    @Body() bulkDeleteDto: BulkDeleteResumeDto,
  ) {
    const result = await this.resumesService.bulkDelete(
      bulkDeleteDto.ids,
      req.user._id,
    );
    return result;
  }

  @UseGuards(JwtAuthGuard)
  @Delete(':id')
  async delete(
    @Request() req: AuthedRequest,
    @Param('id', ParseObjectIdPipe) id: string,
  ) {
    await this.resumesService.delete(id, req.user._id);
    return { message: 'Resume deleted successfully' };
  }
}
