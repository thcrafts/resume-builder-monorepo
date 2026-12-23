import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  Inject,
  Logger,
  forwardRef,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { InjectModel } from '@nestjs/mongoose';
import { ResumesGateway } from './resumes.gateway';
import { Types, Model } from 'mongoose';

import { Resume } from './schemas/resume.schema';
import {
  profileEvidence,
  type StoredAtsScore,
  type StoredHeadlineDecision,
} from './chunked-resume.builder';
import { computeStoredResumeAts } from './resume-ats.service';
import type { FromJsonDto } from './dto/from-json.dto';
import { ResumeSearchService } from '../jobs/resume-search.service';
import { normalizeCompany, normalizeTitle } from '../jobs/match';
import { withAiUsage } from '../openrouter/usage-context';

/** Resume list row: heavy fields are loaded on demand. */
type ResumeListItem = Omit<
  Resume,
  | 'resumeJson'
  | 'jobDescription'
  | 'coverLetter'
  | 'answers'
  | 'generationMeta'
  | 'conversationId'
> & {
  _id: Types.ObjectId;
  hasCoverLetter: boolean;
  hasJobDescription: boolean;
  /** ATS match against the job (null until scored). */
  ats: StoredAtsScore | null;
  /** How the headline was chosen (null for older resumes). */
  headline: StoredHeadlineDecision | null;
};
import { User } from '../users/schemas/user.schema';
import {
  ResumeData,
  ResumePDFTemplate1,
  ResumePDFTemplate2,
  ResumePDFTemplate3,
  ResumePDFTemplate4,
  ResumePDFTemplate5,
  ResumePDFTemplate6,
  ResumePDFTemplate7,
  DEFAULT_RESUME_PDF_SETTINGS,
  type ResumePdfSettings,
} from './templates';
import { AiService } from '../ai/ai.service';
import { UsersService } from '../users/users.service';
import { getResumePdfSettings } from '@resume-builder/shared';
import { formatAiProviderError } from '../ai/format-ai-error';
import { CoverLetterPdfService } from './cover-letter-pdf.service';
import {
  ResumeGenerationService,
  type GenerationOverrides,
} from './resume-generation.service';
import {
  isValidTemplate,
  MISSING_OPENROUTER_KEY_MESSAGE,
  MAX_CONCURRENT_RESUME_GENERATIONS,
  resolveHeadlineMode,
  type HeadlineMode,
} from '@resume-builder/shared';

const SAMPLE_RESUME_JSON_PATH = join(
  process.cwd(),
  'assets',
  'json',
  'sample.json',
);

export const INTERRUPTED_BY_RESTART_MESSAGE =
  'Generation was interrupted by a server restart. Retry it.';

@Injectable()
export class ResumesService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ResumesService.name);

  constructor(
    @InjectModel(Resume.name) private resumeModel: Model<Resume>,
    @InjectModel(User.name) private userModel: Model<User>,
    private aiService: AiService,
    private usersService: UsersService,
    private readonly gateway: ResumesGateway,
    private readonly coverLetterPdfService: CoverLetterPdfService,
    @Inject(forwardRef(() => ResumeGenerationService))
    private readonly resumeGenerationService: ResumeGenerationService,
    private readonly resumeSearch: ResumeSearchService,
  ) {}

  private getStoredResumeJson(resume: Resume): ResumeData {
    if (!resume.resumeJson || typeof resume.resumeJson !== 'object') {
      throw new NotFoundException('Resume JSON not found');
    }

    return resume.resumeJson as unknown as ResumeData;
  }

  async getResumeJson(id: string, userId: string): Promise<ResumeData> {
    const resume = await this.resumeModel.findOne({ _id: id, userId }).exec();

    if (!resume) {
      throw new NotFoundException(`Resume with id ${id} not found`);
    }

    return this.getStoredResumeJson(resume);
  }

  async validateApiKeyForGeneration(userId: string): Promise<void> {
    const keys = await this.usersService.getApiKeysForUser(userId);

    if (!keys.openrouter?.trim()) {
      throw new BadRequestException(MISSING_OPENROUTER_KEY_MESSAGE);
    }
  }

  async extractJobPostingFromPage(
    userId: string,
    input: {
      pageText: string;
      pageTitle?: string;
      pageUrl?: string;
      companyGuess?: string;
      roleGuess?: string;
    },
  ) {
    const apiKeys = await this.usersService.getApiKeysForUser(userId);
    return withAiUsage({ userId, purpose: 'job-extract' }, () =>
      this.aiService.extractJobPostingFromPage(input, apiKeys),
    );
  }

  async markResumeFailed(
    resumeId: string,
    userId: string,
    failureMessage?: string,
  ): Promise<void> {
    const message = failureMessage?.trim() || undefined;
    await this.resumeModel
      .updateOne(
        { _id: resumeId, userId },
        {
          status: 'failed',
          ...(message ? { failureMessage: message } : {}),
        },
      )
      .exec();
    // Applications are left alone: a job becomes Applied only when a resume
    // finishes, so a failed (re)generation never un-applies an earlier success.
    this.gateway.emitFailed(resumeId, message);
  }

  /**
   * Generation runs inside this process, so after a restart nothing is still
   * generating: resumes left "in progress" would show their job as Generating
   * forever and hold a generation slot. Runs before the server takes requests.
   */
  async onApplicationBootstrap(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    try {
      const { modifiedCount } = await this.resumeModel
        .updateMany(
          { status: 'in_progress' },
          {
            status: 'failed',
            failureMessage: INTERRUPTED_BY_RESTART_MESSAGE,
          },
        )
        .exec();
      if (modifiedCount) {
        this.logger.warn(
          `Marked ${modifiedCount} interrupted resume generation(s) as failed`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Could not mark interrupted generations: ${(error as Error).message}`,
      );
    }
  }

  async retryResume(
    resumeId: string,
    userId: string,
    userName: string,
    userTemplate?: string,
    overrides?: GenerationOverrides,
  ): Promise<void> {
    const resume = await this.resumeModel
      .findOne({ _id: resumeId, userId })
      .exec();

    if (!resume) {
      throw new NotFoundException('Resume not found');
    }

    if (resume.status !== 'failed' && resume.status !== 'completed') {
      throw new BadRequestException(
        'Only failed or completed resumes can be regenerated',
      );
    }

    if (resume.generationSource === 'manual') {
      throw new BadRequestException('Manual resumes cannot be regenerated');
    }

    await this.validateApiKeyForGeneration(userId);
    await this.assertUnderGenerationConcurrencyCap(userId);

    const queued = await this.resumeModel
      .updateOne(
        { _id: resumeId, userId, status: resume.status },
        {
          $set: {
            status: 'in_progress',
            headlineMode: resolveHeadlineMode(
              overrides?.headlineMode ?? resume.headlineMode,
            ),
          },
          $unset: { failureMessage: '', coverLetter: '' },
        },
      )
      .exec();
    if (!queued.modifiedCount) {
      throw new ConflictException('Resume generation already restarted');
    }

    this.resumeGenerationService
      .generateResume(resumeId, userId, userName, userTemplate, overrides)
      .catch((error) => {
        // generateResume already marked the resume failed.
        this.logger.error(
          `Resume ${resumeId} failed to regenerate: ${formatAiProviderError(error)}`,
        );
      });
  }

  async create(
    userId: string,
    userName: string,
    companyName: string,
    roleType: string,
    jobDescription: string,
    json: ResumeData,
    userTemplate?: string,
    conversationId?: string,
    status: string = 'completed',
    aiModel?: string,
    aiVersion?: string,
    generationSource: 'ai' | 'manual' = 'ai',
    jobId?: string,
  ) {
    const pdfSettings = await this.getResumePdfSettingsForUser(userId);
    const pdfBuffer = await this.generatePDF(
      json,
      userTemplate || 'template1',
      pdfSettings,
    );

    const resume = new this.resumeModel({
      userId,
      companyName,
      roleType,
      jobDescription,
      resumeJson: json,
      conversationId: conversationId,
      status: status,
      aiModel,
      aiVersion,
      generationSource,
      jobId,
    });

    const savedResume = await resume.save();

    return {
      resume: savedResume,
      resumeId: savedResume._id.toString(),
      pdfBuffer,
      userName,
    };
  }

  /** An explicit edit or an existing application always identifies the same record.
   * A job with several unlinked resumes needs an explicit selection. */
  async findJsonReplacement(
    userId: string,
    resumeId?: string,
    jobId?: string,
    applicationResumeId?: string,
  ) {
    if (resumeId) {
      const resume = await this.resumeModel
        .findOne({ _id: resumeId, userId })
        .exec();
      if (!resume) throw new NotFoundException('Resume not found');
      return resume;
    }
    if (!jobId) return null;
    if (applicationResumeId) {
      const linked = await this.resumeModel
        .findOne({ _id: applicationResumeId, userId })
        .exec();
      if (linked && (!linked.jobId || linked.jobId === jobId)) return linked;
    }
    // Only finished resumes are replaced: failed or still-generating ones
    // for the job never block saving (a new resume is made instead).
    const matches = await this.resumeModel
      .find({ userId, jobId, status: 'completed' })
      .limit(2)
      .exec();
    if (matches.length > 1) {
      throw new ConflictException(
        'Multiple resumes exist for this job. Open the resume you want to replace using Edit as JSON.',
      );
    }
    return matches[0] ?? null;
  }

  async replaceFromJson(
    userId: string,
    userName: string,
    existing: Resume & { _id: Types.ObjectId },
    input: FromJsonDto,
    json: ResumeData,
    userTemplate?: string,
    jobId?: string,
  ) {
    if (existing.status === 'in_progress') {
      throw new ConflictException(
        'Wait for resume generation to finish before replacing it.',
      );
    }
    if (
      input.resumeUpdatedAt &&
      new Date(input.resumeUpdatedAt).getTime() !==
        existing.updatedAt?.getTime()
    ) {
      throw new ConflictException(
        'This resume has changed. Reopen it before saving.',
      );
    }
    if (input.jobId && input.jobId !== jobId) {
      throw new ConflictException('This resume belongs to a different job.');
    }
    const pdfBuffer = await this.generatePdfFromJson(
      json,
      userTemplate,
      userId,
    );
    const user = await this.userModel
      .findById(userId, { candidateProfile: 1, companies: 1 })
      .lean()
      .exec();
    let ats: StoredAtsScore | null;
    try {
      ats = computeStoredResumeAts(
        {
          resumeJson: json as unknown as Record<string, unknown>,
          jobDescription: input.jobDescription,
          roleType: input.roleType,
        },
        user ? profileEvidence(user) : '',
      );
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      ats = null;
    }
    const resume = await this.resumeModel
      .findOneAndUpdate(
        {
          _id: existing._id,
          userId,
          updatedAt: existing.updatedAt ?? { $exists: false },
          status: { $ne: 'in_progress' },
        },
        {
          $set: {
            companyName: input.companyName,
            roleType: input.roleType,
            jobDescription: input.jobDescription,
            resumeJson: json,
            aiModel: input.aiModel,
            aiVersion: input.aiVersion,
            generationSource: 'manual',
            status: 'completed',
            ...(jobId ? { jobId } : {}),
            generationMeta: ats ? { ats } : {},
          },
          // The cover letter was written for the replaced content.
          $unset: { failureMessage: '', atsUnscorable: '', coverLetter: '' },
        },
        { new: true, strict: false },
      )
      .exec();
    if (!resume)
      throw new ConflictException(
        'This resume has changed. Reopen it before saving.',
      );
    return { resume, resumeId: String(resume._id), pdfBuffer, userName };
  }

  /**
   * Create a resume record with in_progress status (before generation starts)
   */
  async createInProgress(
    userId: string,
    companyName: string,
    roleType: string,
    jobDescription: string,
    aiModel?: string,
    aiVersion?: string,
    jobId?: string,
    headlineMode?: HeadlineMode,
  ) {
    await this.assertUnderGenerationConcurrencyCap(userId);

    const resume = new this.resumeModel({
      userId,
      companyName,
      roleType,
      jobDescription,
      status: 'in_progress',
      aiModel,
      aiVersion,
      jobId,
      headlineMode: resolveHeadlineMode(headlineMode),
    });

    const savedResume = await resume.save();
    return savedResume;
  }

  async countInProgressGenerations(userId: string): Promise<number> {
    return this.resumeModel.countDocuments({ userId, status: 'in_progress' });
  }

  async assertUnderGenerationConcurrencyCap(userId: string): Promise<void> {
    const inProgress = await this.countInProgressGenerations(userId);
    if (inProgress >= MAX_CONCURRENT_RESUME_GENERATIONS) {
      throw new BadRequestException(
        `You already have ${inProgress} resumes generating. Wait for one to finish (max ${MAX_CONCURRENT_RESUME_GENERATIONS} at once).`,
      );
    }
  }

  /**
   * Update resume with generated data and mark as completed
   */
  async updateResumeWithGeneratedData(
    resumeId: string,
    userId: string,
    userName: string,
    json: ResumeData,
    userTemplate?: string,
    conversationId?: string,
    aiModel?: string,
    aiVersion?: string,
    generationMeta?: Record<string, unknown>,
    coverLetter?: string,
  ) {
    const pdfSettings = await this.getResumePdfSettingsForUser(userId);
    const pdfBuffer = await this.generatePDF(
      json,
      userTemplate || 'template1',
      pdfSettings,
    );

    // Prepare cover letter if provided
    let coverLetterText: string | undefined;

    if (coverLetter) {
      // Ensure it's a string and format newlines
      coverLetterText = coverLetter;
      if (typeof coverLetterText !== 'string') {
        coverLetterText = String(coverLetterText);
      }
      // Replace escaped newlines with actual newlines if they exist
      coverLetterText = coverLetterText.replace(/\\n/g, '\n');
    }

    // Update the resume record
    const updateData: Record<string, unknown> = {
      resumeJson: json,
      conversationId: conversationId,
      status: 'completed',
    };

    if (aiModel) {
      updateData.aiModel = aiModel;
    }
    if (aiVersion) {
      updateData.aiVersion = aiVersion;
    }
    if (generationMeta) {
      updateData.generationMeta = generationMeta;
    }

    // Only update coverLetter if provided
    if (coverLetterText) {
      updateData.coverLetter = coverLetterText;
    }

    const resume = await this.resumeModel
      .findOneAndUpdate(
        { _id: resumeId, userId },
        { $set: updateData, $unset: { failureMessage: '' } },
        { new: true },
      )
      .exec();

    if (!resume) {
      throw new NotFoundException('Resume not found');
    }

    return { resume, pdfBuffer, userName };
  }

  /**

  /**
   * Parse questions from text and answer them in a single AI call
   * Returns array of {question: string, answer: string} objects
   */
  async parseAndAnswerQuestions(
    questionsText: string,
    resumeJson: Record<string, any>,
    jobDescription: string,
    userId: string,
    aiModel?: string,
    aiVersion?: string,
  ): Promise<Array<{ question: string; answer: string }>> {
    // Get user to check for custom questions prompt
    const user = await this.userModel.findById(userId).exec();
    if (!user) {
      throw new NotFoundException(`User with ID ${userId} not found`);
    }

    // Use user's custom prompt if available, otherwise use default
    const questionsPrompt = user.questionsPrompt || undefined;

    const apiKeys = await this.usersService.getApiKeysForUser(userId);

    return withAiUsage({ userId, purpose: 'questions' }, () =>
      this.aiService.parseAndAnswerQuestions(
        questionsText,
        resumeJson,
        jobDescription,
        questionsPrompt,
        aiModel || 'anthropic',
        aiVersion || 'anthropic/claude-sonnet-4.6',
        apiKeys,
      ),
    );
  }

  /**
   * Update cover letter for a resume
   */
  async updateCoverLetter(
    resumeId: string,
    userId: string,
    coverLetter: string,
  ): Promise<void> {
    const resume = await this.resumeModel
      .findOne({ _id: resumeId, userId })
      .exec();
    if (!resume) {
      throw new NotFoundException('Resume not found');
    }

    // Side data: leaves updatedAt alone, which the JSON editor's "this
    // resume has changed" check compares.
    await this.resumeModel
      .updateOne(
        { _id: resumeId, userId },
        { $set: { coverLetter } },
        { timestamps: false },
      )
      .exec();
  }

  /**
   * Add answered questions to a resume. One atomic `$push`, so concurrent
   * requests (two extension tabs, one resume) never drop each other's answers.
   */
  async appendAnswers(
    resumeId: string,
    userId: string,
    answers: Array<{ question: string; answer: string }>,
  ): Promise<void> {
    const cleaned = answers.map((qa) => ({
      question: String(qa.question),
      answer: String(qa.answer),
    }));
    const result = await this.resumeModel
      .updateOne(
        { _id: resumeId, userId },
        { $push: { answers: { $each: cleaned } } },
        // Side data: leaves updatedAt (the JSON editor's check) alone.
        { timestamps: false },
      )
      .exec();
    if (!result.matchedCount) {
      throw new NotFoundException('Resume not found');
    }
  }

  extractEmail(str: string) {
    return str.match(/\[([^\]]+)\]\(mailto:[^)]+\)/)?.[1] ?? str;
  }

  async generateTemplatePreviewPdf(
    template: string,
    userId: string,
  ): Promise<{ pdfBuffer: Buffer; filename: string }> {
    if (!isValidTemplate(template)) {
      throw new BadRequestException('Invalid template');
    }

    if (!existsSync(SAMPLE_RESUME_JSON_PATH)) {
      throw new NotFoundException('Sample resume JSON not found');
    }

    let sampleJson: ResumeData;
    try {
      sampleJson = JSON.parse(
        readFileSync(SAMPLE_RESUME_JSON_PATH, 'utf-8'),
      ) as ResumeData;
    } catch {
      throw new BadRequestException('Failed to parse sample resume JSON');
    }

    const pdfBuffer = await this.generatePdfFromJson(
      sampleJson,
      template,
      userId,
    );

    const filename = `${template}_preview.pdf`;

    return { pdfBuffer, filename };
  }

  async generatePdfFromJson(
    json: ResumeData,
    userTemplate?: string,
    userId?: string,
  ): Promise<Buffer> {
    const resumeData: ResumeData = {
      ...json,
      skills: Array.isArray(json.skills) ? json.skills : [],
    };
    if (resumeData.cover_letter) {
      delete resumeData.cover_letter;
    }
    if (resumeData.contact?.email?.includes('](mailto:')) {
      resumeData.contact.email = this.extractEmail(resumeData.contact.email);
    }
    const pdfSettings = userId
      ? await this.getResumePdfSettingsForUser(userId)
      : DEFAULT_RESUME_PDF_SETTINGS;
    return this.generatePDF(
      resumeData,
      userTemplate || 'template1',
      pdfSettings,
    );
  }

  private async getResumePdfSettingsForUser(
    userId: string,
  ): Promise<ResumePdfSettings> {
    const resumeSettings = await this.usersService.getResumeSettings(userId);
    return getResumePdfSettings(resumeSettings);
  }

  private async generatePDF(
    data: ResumeData,
    templateName: string = 'template1',
    pdfSettings: ResumePdfSettings = DEFAULT_RESUME_PDF_SETTINGS,
  ): Promise<Buffer> {
    // Select template based on templateName
    // For now, only template1 is available, but this structure allows for easy expansion
    if (templateName === 'template1') {
      const template = new ResumePDFTemplate1(data, pdfSettings);
      return template.generate();
    } else if (templateName === 'template2') {
      const template = new ResumePDFTemplate2(data, pdfSettings);
      return template.generate();
    } else if (templateName === 'template3') {
      const template = new ResumePDFTemplate3(data, pdfSettings);
      return template.generate();
    } else if (templateName === 'template4') {
      const template = new ResumePDFTemplate4(data, pdfSettings);
      return template.generate();
    } else if (templateName === 'template5') {
      const template = new ResumePDFTemplate5(data, pdfSettings);
      return template.generate();
    } else if (templateName === 'template6') {
      const template = new ResumePDFTemplate6(data, pdfSettings);
      return template.generate();
    } else if (templateName === 'template7') {
      const template = new ResumePDFTemplate7(data, pdfSettings);
      return template.generate();
    }

    // Default to template1 if template not found
    const template = new ResumePDFTemplate1(data, pdfSettings);
    return template.generate();
  }

  /**
   * Resume list. Returns list fields only: resume JSON, job description,
   * cover letter and answers are loaded on demand (GET /resumes/:id) — the
   * full documents made the list ~36x larger (12.8 MB for 900 resumes).
   * Text search goes through Typesense (typo-tolerant, prefix); MongoDB is the
   * fallback when Typesense is unavailable.
   */
  async findAllByUserId(
    userId: string,
    filters?: {
      companyName?: string;
      roleType?: string;
      startDate?: Date;
      endDate?: Date;
    },
  ) {
    const uid = new Types.ObjectId(userId);
    const match: Record<string, unknown> = { userId: uid };
    if (filters?.startDate || filters?.endDate) {
      match.createdAt = {
        ...(filters.startDate ? { $gte: new Date(filters.startDate) } : {}),
        ...(filters.endDate ? { $lte: new Date(filters.endDate) } : {}),
      };
    }

    const company = filters?.companyName?.trim();
    const role = filters?.roleType?.trim();
    if (company || role) {
      const ids = await this.resumeSearch
        .search(userId, {
          companyName: company,
          roleType: role,
          from: filters?.startDate,
          to: filters?.endDate,
        })
        // Any search failure falls back to MongoDB below.
        .catch(() => null);
      if (ids) {
        match._id = { $in: ids.map((id) => new Types.ObjectId(id)) };
      } else {
        // Typesense unavailable: escaped, case-insensitive substring match.
        const escape = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (company)
          match.companyName = { $regex: escape(company), $options: 'i' };
        if (role) match.roleType = { $regex: escape(role), $options: 'i' };
      }
    }

    return this.resumeModel
      .aggregate<ResumeListItem>([
        { $match: match },
        { $sort: { createdAt: -1 } },
        {
          $addFields: {
            hasCoverLetter: {
              $gt: [{ $strLenCP: { $ifNull: ['$coverLetter', ''] } }, 0],
            },
            hasJobDescription: {
              $gt: [{ $strLenCP: { $ifNull: ['$jobDescription', ''] } }, 0],
            },
            ats: { $ifNull: ['$generationMeta.ats', null] },
            headline: { $ifNull: ['$generationMeta.headline', null] },
          },
        },
        {
          $project: {
            resumeJson: 0,
            jobDescription: 0,
            coverLetter: 0,
            answers: 0,
            generationMeta: 0,
            conversationId: 0,
          },
        },
      ])
      .exec();
  }

  /** Matching resume ids for the list's search box, or null if Typesense is down. */
  searchIds(userId: string, q: string): Promise<string[] | null> {
    return this.resumeSearch.searchText(userId, q).catch(() => null);
  }

  async jobDescription(id: string, userId: string) {
    const resume = Types.ObjectId.isValid(id)
      ? await this.resumeModel
          .findOne({ _id: id, userId }, { _id: 0, jobDescription: 1 })
          .lean()
          .exec()
      : null;
    if (!resume) throw new NotFoundException('Resume not found');
    return { jobDescription: resume.jobDescription ?? '' };
  }

  async generationStatuses(ids: string[], userId: string) {
    return this.resumeModel
      .find({ _id: { $in: ids }, userId }, { _id: 1, status: 1 })
      .lean()
      .exec();
  }

  async findOne(id: string, userId: string): Promise<Resume | null> {
    return this.resumeModel.findOne({ _id: id, userId }).exec();
  }

  /**
   * This user's resume for the same job: the same board job, else the same
   * company + title (normalized like the job board's "applied before").
   * Prefers a finished one, then one still generating, then a failed one.
   */
  async findReusableResume(
    userId: string,
    jobId: string | undefined,
    company: string,
    title: string,
  ): Promise<{
    resumeId: string;
    status: 'completed' | 'in_progress' | 'failed';
  } | null> {
    const statuses = ['completed', 'in_progress', 'failed'];
    const projection = { status: 1, companyName: 1, roleType: 1, updatedAt: 1 };
    type Row = {
      _id: unknown;
      status?: string;
      companyName?: string;
      roleType?: string;
      updatedAt?: Date;
    };
    let rows: Row[] = [];
    if (jobId) {
      rows = await this.resumeModel
        .find({ userId, jobId, status: { $in: statuses } }, projection)
        .lean()
        .exec();
    }
    if (!rows.length) {
      const c = normalizeCompany(company);
      const t = normalizeTitle(title);
      if (!c || !t) return null;
      const ids = await this.resumeSearch
        .sameCompanyAndTitle(userId, company, title)
        .catch(() => null);
      const candidates: Row[] = ids
        ? ids.length
          ? await this.resumeModel
              .find(
                { _id: { $in: ids }, userId, status: { $in: statuses } },
                projection,
              )
              .lean()
              .exec()
          : []
        : await this.resumeModel
            .find({ userId, status: { $in: statuses } }, projection)
            .sort({ updatedAt: -1 })
            .limit(2000)
            .lean()
            .exec();
      rows = candidates.filter(
        (r) =>
          normalizeCompany(r.companyName ?? '') === c &&
          normalizeTitle(r.roleType ?? '') === t,
      );
    }
    const rank = (s?: string) =>
      s === 'completed' ? 0 : s === 'in_progress' ? 1 : 2;
    const best = [...rows].sort(
      (a, b) =>
        rank(a.status) - rank(b.status) ||
        new Date(b.updatedAt ?? 0).getTime() -
          new Date(a.updatedAt ?? 0).getTime(),
    )[0];
    return best
      ? {
          resumeId: String(best._id),
          status: best.status as 'completed' | 'in_progress' | 'failed',
        }
      : null;
  }

  /**
   * Tie a reused resume to the board job it is used for, unless it already
   * belongs to one: its completion then marks that job applied.
   */
  async attachJobIfMissing(
    userId: string,
    resumeId: string,
    jobId: string,
  ): Promise<void> {
    await this.resumeModel
      .updateOne(
        {
          _id: resumeId,
          userId,
          $or: [{ jobId: { $exists: false } }, { jobId: null }, { jobId: '' }],
        },
        { $set: { jobId } },
        { timestamps: false },
      )
      .exec();
  }

  /** Role and company used in file names; 404 when the resume isn't the user's. */
  async fileLabels(
    id: string,
    userId: string,
  ): Promise<{ roleType: string; companyName: string }> {
    const resume = await this.resumeModel
      .findOne({ _id: id, userId }, { roleType: 1, companyName: 1 })
      .lean()
      .exec();
    if (!resume) throw new NotFoundException(`Resume with id ${id} not found`);
    return { roleType: resume.roleType, companyName: resume.companyName };
  }

  async updateResumeMetadata(
    id: string,
    userId: string,
    updates: { companyName: string; roleType: string },
  ): Promise<Resume> {
    const resume = await this.resumeModel
      .findOneAndUpdate(
        { _id: id, userId },
        {
          companyName: updates.companyName.trim(),
          roleType: updates.roleType.trim(),
        },
        { new: true },
      )
      .exec();

    if (!resume) {
      throw new NotFoundException(`Resume with id ${id} not found`);
    }

    return resume;
  }

  async ensureCoverLetterText(
    id: string,
    userId: string,
  ): Promise<{
    coverLetterText: string;
    userName: string;
    createdAt: Date;
  }> {
    const resume = await this.resumeModel.findOne({ _id: id, userId }).exec();

    if (!resume) {
      throw new NotFoundException(`Resume with id ${id} not found`);
    }

    const user = await this.userModel.findById(userId).exec();
    if (!user) {
      throw new NotFoundException(`User with ID ${userId} not found`);
    }

    if (!user.name?.trim()) {
      throw new NotFoundException('User name not found');
    }

    const existingCoverLetter = resume.coverLetter
      ? this.coverLetterPdfService.normalizeCoverLetterText(resume.coverLetter)
      : '';

    let formattedCoverLetter = existingCoverLetter;

    if (!formattedCoverLetter) {
      if (!resume.jobDescription?.trim()) {
        throw new BadRequestException(
          'Job description not found for this resume',
        );
      }

      const resumeJson = await this.getResumeJson(id, userId);
      const aiModel = resume.aiModel || 'anthropic';

      await this.validateApiKeyForGeneration(userId);

      const apiKeys = await this.usersService.getApiKeysForUser(userId);
      const coverLetterText = await withAiUsage(
        { userId, resumeId: id, purpose: 'cover-letter' },
        () =>
          this.aiService.generateCoverLetter(
            resume.jobDescription,
            resumeJson as unknown as Record<string, unknown>,
            aiModel,
            resume.aiVersion || 'anthropic/claude-sonnet-4.6',
            apiKeys,
            user.coverLetterPrompt,
          ),
      );

      formattedCoverLetter =
        this.coverLetterPdfService.normalizeCoverLetterText(coverLetterText);
      await this.updateCoverLetter(id, userId, formattedCoverLetter);
    }

    return {
      coverLetterText: formattedCoverLetter,
      userName: user.name,
      createdAt: resume.createdAt,
    };
  }

  async downloadCoverLetterPDF(id: string, userId: string): Promise<Buffer> {
    const resume = await this.resumeModel.findOne({ _id: id, userId }).exec();

    if (!resume) {
      throw new NotFoundException(`Resume with id ${id} not found`);
    }

    if (!resume.coverLetter) {
      throw new NotFoundException('Cover letter not found for this resume');
    }

    if (!resume.userId) {
      throw new NotFoundException('Cover letter not found for this resume');
    }

    const user = await this.userModel.findOne({ _id: resume?.userId }).exec();

    if (!user) {
      throw new NotFoundException('User not found for this resume');
    }

    if (!user.name) {
      throw new NotFoundException('User name not found for this resume');
    }

    const coverLetterText = this.coverLetterPdfService.normalizeCoverLetterText(
      resume.coverLetter,
    );

    // Generate PDF from the stored cover letter text
    const pdfBuffer = await this.coverLetterPdfService.generatePdf(
      user.name,
      coverLetterText,
      resume.createdAt,
    );

    return pdfBuffer;
  }

  async downloadResumePDF(id: string, userId: string): Promise<Buffer> {
    const resume = await this.resumeModel.findOne({ _id: id, userId }).exec();

    if (!resume) throw new NotFoundException(`Resume with id ${id} not found`);

    const user = await this.usersService.findById(String(userId));
    const jsonData = this.getStoredResumeJson(resume);

    return this.generatePdfFromJson(
      jsonData,
      user.template || 'template1',
      String(userId),
    );
  }

  async delete(id: string, userId: string): Promise<void> {
    const resume = await this.resumeModel.findOne({ _id: id, userId }).exec();

    if (!resume) {
      throw new NotFoundException(`Resume with id ${id} not found`);
    }

    await this.resumeModel.findByIdAndDelete(id).exec();
    await this.resumeSearch.remove([String(id)]);
  }

  async bulkDelete(
    ids: string[],
    userId: string,
  ): Promise<{ deleted: number; failed: string[] }> {
    const failed: string[] = [];
    let deleted = 0;

    const resumes = await this.resumeModel
      .find({ _id: { $in: ids }, userId })
      .exec();

    const removed: string[] = [];
    for (const resume of resumes) {
      try {
        await this.resumeModel.findByIdAndDelete(resume._id).exec();
        removed.push(resume._id.toString());
        deleted++;
      } catch (error) {
        failed.push(resume._id.toString());
        this.logger.error(
          `Failed to delete resume ${resume._id.toString()}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    await this.resumeSearch.remove(removed);

    return { deleted, failed };
  }
}
