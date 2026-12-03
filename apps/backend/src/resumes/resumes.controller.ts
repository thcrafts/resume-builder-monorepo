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
} from '@nestjs/common';
import { type Response } from 'express';

import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { ZodValidationPipe } from 'src/validation.pipe';
import { ResumesService } from './resumes.service';
import { ResumeGenerationService } from './resume-generation.service';
import { ResumeAtsService } from './resume-ats.service';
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
  type UpdateResumeDto,
  updateResumeSchema,
} from './dto/update-resume.dto';
import { sendAttachment } from '../common/download-headers';
import { formatAiProviderError } from '../ai/format-ai-error';
import { sanitizeFilename } from '@resume-builder/shared';
import { JobApplicationsService } from '../jobs/job-applications.service';

@Controller('resumes')
export class ResumesController {
  constructor(
    private resumesService: ResumesService,
    private resumeGenerationService: ResumeGenerationService,
    private jobApplications: JobApplicationsService,
    private resumeAts: ResumeAtsService,
  ) {}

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
    // Resumes built from a collected job carry its posting link and applied/failed state.
    const jobs = await this.jobApplications.linksFor(
      req.user._id,
      resumes.map((r) => r.jobId).filter((id): id is string => !!id),
    );
    return resumes.map((r) => ({
      ...r,
      job: r.jobId ? (jobs.get(r.jobId) ?? null) : null,
    }));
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

  @UseGuards(JwtAuthGuard)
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
      );
      // The job is marked applied when generation completes (ResumeGenerationService).

      // Send resume ID immediately so frontend can redirect
      res.write(
        `data: ${JSON.stringify({
          type: 'started',
          resumeId: resumeRecord._id.toString(),
        })}\n\n`,
      );
      res.end();

      // Generate resume asynchronously in the background (this will update the record when done)
      // PDF is generated and saved to disk, but not sent in response
      // User can download it manually using the download button
      this.resumeGenerationService
        .generateResume(
          resumeRecord._id.toString(),
          req.user._id,
          req.user.name,
          req.user.template,
          generateResumeDto.industry,
        )
        .catch((error) => {
          const message = formatAiProviderError(error);
          console.error('Error generating resume in background:', message);
          void this.resumesService.markResumeFailed(
            resumeRecord._id.toString(),
            req.user._id,
            message,
          );
        });
    } catch (error) {
      // HttpExceptions carry a response body; anything else just a message.
      const err = error as
        | { getResponse?: () => unknown; message?: string }
        | null
        | undefined;
      const response =
        typeof err?.getResponse === 'function' ? err.getResponse() : undefined;
      const rawMessage =
        (typeof response === 'object' &&
        response !== null &&
        'message' in response
          ? (response as { message?: string | string[] }).message
          : undefined) || err?.message;
      const message = Array.isArray(rawMessage)
        ? rawMessage.join(', ')
        : rawMessage || 'Failed to generate resume';

      res.write(
        `data: ${JSON.stringify({
          type: 'error',
          message,
        })}\n\n`,
      );
      res.end();
    }
  }

  @UseGuards(JwtAuthGuard)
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
    const json = { ...fromJsonDto.jsonContent };
    if (json.cover_letter) {
      delete json.cover_letter;
    }

    if (json.contact?.email?.includes('](mailto:')) {
      json.contact.email =
        json.contact.email.match(/\[([^\]]+)\]\(mailto:[^)]+\)/)?.[1] ??
        json.contact.email;
    }

    const { pdfBuffer, userName, resumeId } = await this.resumesService.create(
      req.user._id,
      req.user.name,
      fromJsonDto.companyName,
      fromJsonDto.roleType,
      fromJsonDto.jobDescription,
      json,
      req.user.template,
      undefined,
      'completed',
      fromJsonDto.aiModel,
      fromJsonDto.aiVersion,
      'manual',
      fromJsonDto.jobId,
    );
    await this.jobApplications.markFromResume(
      req.user._id,
      fromJsonDto.jobId,
      resumeId,
    );
    const filename = `${sanitizeFilename(userName)}.pdf`;
    sendAttachment(res, 'application/pdf', filename, pdfBuffer);
  }

  @UseGuards(JwtAuthGuard)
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

    // Get existing answers and append new ones
    const existingAnswers = resume.answers || [];
    const cleanedExistingAnswers = existingAnswers.map((qa) => ({
      question: String(qa.question),
      answer: String(qa.answer),
    }));

    const allAnswers = [...cleanedExistingAnswers, ...cleanedQaPairs];

    // Update the resume with new answers
    await this.resumesService.updateAnswers(
      answerQuestionsDto.resumeId,
      req.user._id,
      allAnswers,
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
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const pdfBuffer = await this.resumesService.downloadResumePDF(
      id,
      req.user._id,
    );
    const userName = req.user.name;

    // Set headers for PDF download - use user name for consistent filename
    const filename = `${sanitizeFilename(userName)}.pdf`;
    sendAttachment(res, 'application/pdf', filename, pdfBuffer);
  }

  @UseGuards(JwtAuthGuard)
  @Get(':id/download-json')
  async downloadResumeJSON(
    @Request() req: AuthedRequest,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const jsonContent = await this.resumesService.downloadResumeJSON(
      id,
      req.user._id,
    );
    const userName = req.user.name;

    // Set headers for JSON download - use user name for consistent filename
    const filename = `${sanitizeFilename(userName)}.json`;
    sendAttachment(res, 'application/json', filename, jsonContent);
  }

  @UseGuards(JwtAuthGuard)
  @Post(':id/retry')
  async retry(@Request() req: AuthedRequest, @Param('id') id: string) {
    await this.resumesService.retryResume(
      id,
      req.user._id,
      req.user.name,
      req.user.template,
    );

    return { message: 'Resume generation restarted' };
  }

  @UseGuards(JwtAuthGuard)
  @Post(':id/regenerate')
  async regenerate(@Request() req: AuthedRequest, @Param('id') id: string) {
    await this.resumesService.retryResume(
      id,
      req.user._id,
      req.user.name,
      req.user.template,
    );

    return { message: 'Resume regeneration started' };
  }

  @UseGuards(JwtAuthGuard)
  @Post(':id/generate-cover-letter')
  async generateCoverLetter(
    @Request() req: AuthedRequest,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const { pdfBuffer, userName } =
      await this.resumesService.generateCoverLetterForResume(id, req.user._id);

    const filename = `${sanitizeFilename(userName)}_Cover_Letter.pdf`;

    sendAttachment(res, 'application/pdf', filename, pdfBuffer);
  }

  @UseGuards(JwtAuthGuard)
  @Get(':id/download-cover-letter')
  async downloadCoverLetter(
    @Request() req: AuthedRequest,
    @Param('id') id: string,
    @Query('format') format: string | undefined,
    @Res() res: Response,
  ) {
    const normalizedFormat = (format || 'pdf').toLowerCase();

    if (normalizedFormat === 'txt') {
      const { coverLetterText, userName } =
        await this.resumesService.ensureCoverLetterText(id, req.user._id);
      sendAttachment(
        res,
        'text/plain; charset=utf-8',
        `${sanitizeFilename(userName)}_Cover_Letter.txt`,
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
      `${sanitizeFilename(userName)}_Cover_Letter.pdf`,
      pdfBuffer,
    );
  }

  /** ATS match score against the resume's job (computed once for older resumes). */
  @UseGuards(JwtAuthGuard)
  @Get(':id/ats')
  async ats(@Request() req: AuthedRequest, @Param('id') id: string) {
    return this.resumeAts.getAts(id, req.user._id);
  }

  @UseGuards(JwtAuthGuard)
  @Get(':id')
  async findOne(@Request() req: AuthedRequest, @Param('id') id: string) {
    return this.resumesService.findOne(id, req.user._id);
  }

  @UseGuards(JwtAuthGuard)
  @Put(':id')
  @UsePipes(new ZodValidationPipe(updateResumeSchema))
  async update(
    @Request() req: AuthedRequest,
    @Param('id') id: string,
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
  async delete(@Request() req: AuthedRequest, @Param('id') id: string) {
    await this.resumesService.delete(id, req.user._id);
    return { message: 'Resume deleted successfully' };
  }
}
