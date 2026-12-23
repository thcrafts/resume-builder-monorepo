import { Injectable, BadRequestException, Logger } from '@nestjs/common';
import {
  validateCandidateProfile,
  DEFAULT_JD_EXTRACTION_MODEL,
  DEFAULT_SUMMARY_MODEL,
  DEFAULT_SKILLS_MODEL,
  DEFAULT_EXPERIENCE_MODEL,
  EXPERIENCE_MODEL_FALLBACK,
  DEFAULT_EXPERIENCE_SKILLS_MODEL,
  EXPERIENCE_CONCURRENCY_LIMIT,
  sortCompaniesByOrder,
  getMostRecentCompany,
  computeYearsOfExperienceFromEducation,
  buildCompactJdContextForPrompt,
  collectJdTechStackSkills,
  collectKeyModernBaselineSkills,
  collectMandatoryJdExperience,
  planJdTechStackPerCompany,
  isTitleSimilarToJd,
  computeSoftwareEngineeringCareerYears,
  extractJdKeywords,
  jdFocus,
  normalizeSkillCategories,
  profileSupportsKeyword,
  scoreResume,
  type AtsScore,
  type CompanyEntry,
} from '@resume-builder/shared';
import { AiService, JD_FOCUS_CHARS } from '../ai/ai.service';
import {
  addSupportedKeywordsToSkills,
  applyAtsFix,
  selectFixKeywords,
} from '../ai/apply-ats-fix';
import { OpenRouterModelsService } from '../ai/openrouter-models.service';
import { assembleResumeJson } from '../ai/assemble-resume-json';
import { normalizeResumeExperienceBullets } from '../ai/normalize-resume-json';
import { cleanText } from '../ai/clean-text';
import type { UserApiKeys } from '../ai/user-api-keys';
import type { ResumeSettings } from '@resume-builder/shared';
import { withAiUsage } from '../openrouter/usage-context';
import type { GenerationMode, HeadlineMode } from '@resume-builder/shared';
import { ResumesGateway } from './resumes.gateway';
import {
  selectResumeHeadlineWithSemantics,
  type HeadlineDecision,
} from './resume-headline';

export interface GenerationStepMeta {
  step: string;
  model: string;
  company?: string;
}

export interface ChunkedGenerationResult {
  resumeJson: ReturnType<typeof normalizeResumeExperienceBullets>;
  threadId: string;
  /** The model that wrote the summary — shown as the resume's model. */
  primaryModel: string;
  generationMeta: {
    chunked: true;
    mode: GenerationMode;
    steps: GenerationStepMeta[];
    ats: StoredAtsScore;
    /** Why the resume carries its headline (shown in the resume list). */
    headline: StoredHeadlineDecision;
  };
}

/** What a resume keeps of its headline decision. */
export type StoredHeadlineDecision = Pick<
  HeadlineDecision,
  'mode' | 'reason' | 'titleClassification' | 'semanticStatus'
> & { headline: string };

/** What a resume keeps of its ATS check (shown in the list and after generating). */
export interface StoredAtsScore {
  score: number;
  /** Score before the ATS pass (Skills additions + AI edits). */
  before: number;
  titleMatch: number;
  required: AtsScore['required'];
  preferred: AtsScore['preferred'];
  breakdown: AtsScore['breakdown'];
  /** Keywords the ATS pass added to Skills or worked into the text. */
  added: string[];
  /** Required keywords the profile does not back — never added. */
  unsupported: string[];
}

export function toStoredAts(
  score: AtsScore,
  before: number,
  added: string[],
  unsupported: string[],
): StoredAtsScore {
  return {
    score: score.score,
    before,
    titleMatch: score.titleMatch,
    required: score.required,
    preferred: score.preferred,
    breakdown: score.breakdown,
    added,
    unsupported,
  };
}

/** Text of everything the candidate entered — what can back a keyword. */
export function profileEvidence(user: {
  candidateProfile?: {
    professionalTitle?: string;
    baselineSkills?: Array<{ category?: string; items?: string[] }>;
    certifications?: unknown[];
  } | null;
  companies?: Array<Partial<CompanyEntry>> | null;
}): string {
  const profile = user.candidateProfile;
  return [
    profile?.professionalTitle ?? '',
    ...(Array.isArray(profile?.baselineSkills)
      ? profile.baselineSkills
      : []
    ).flatMap((category) => category?.items ?? []),
    ...(Array.isArray(profile?.certifications)
      ? profile.certifications
      : []
    ).map((certification) =>
      typeof certification === 'string'
        ? certification
        : JSON.stringify(certification),
    ),
    ...(Array.isArray(user.companies) ? user.companies : []).flatMap(
      (company) => [
        company?.title,
        company?.product,
        company?.mission,
        company?.context,
      ],
    ),
  ]
    .filter(Boolean)
    .join('\n');
}

/** Per-step models for one run. */
export interface StepModels {
  jdExtraction: string;
  summary: string;
  experience: string;
  skills: string;
  experienceSkills: string;
}

@Injectable()
export class ChunkedResumeBuilder {
  private readonly logger = new Logger(ChunkedResumeBuilder.name);

  constructor(
    private readonly aiService: AiService,
    private readonly modelsService: OpenRouterModelsService,
    private readonly gateway: ResumesGateway,
  ) {}

  private async resolveModelId(
    preferred: string,
    fallback: string,
  ): Promise<string> {
    try {
      const catalog = await this.modelsService.getCatalog();
      const allIds = catalog.providers.flatMap((p) =>
        p.models.map((m) => m.id),
      );
      if (allIds.includes(preferred)) {
        return preferred;
      }
      if (allIds.includes(fallback)) {
        this.logger.warn(
          `Model ${preferred} not in catalog; falling back to ${fallback}`,
        );
        return fallback;
      }
    } catch {
      // use preferred if catalog fetch fails
    }
    return preferred;
  }

  /**
   * normal: the tuned per-step defaults. optimized: every step on the
   * cheapest vetted economy model OpenRouter lists right now. A chosen
   * model (Regenerate) runs every step instead.
   */
  async resolveStepModels(
    mode: GenerationMode,
    model?: string,
  ): Promise<StepModels> {
    if (model) {
      return {
        jdExtraction: model,
        summary: model,
        experience: model,
        skills: model,
        experienceSkills: model,
      };
    }
    if (mode === 'optimized') {
      const economy = await this.modelsService.getEconomyModel();
      return {
        jdExtraction: economy,
        summary: economy,
        experience: economy,
        skills: economy,
        experienceSkills: economy,
      };
    }
    const [summary, experience, skills, experienceSkills] = await Promise.all([
      this.resolveModelId(DEFAULT_SUMMARY_MODEL, DEFAULT_SUMMARY_MODEL),
      this.resolveModelId(DEFAULT_EXPERIENCE_MODEL, EXPERIENCE_MODEL_FALLBACK),
      this.resolveModelId(DEFAULT_SKILLS_MODEL, DEFAULT_SKILLS_MODEL),
      this.resolveModelId(
        DEFAULT_EXPERIENCE_SKILLS_MODEL,
        DEFAULT_EXPERIENCE_SKILLS_MODEL,
      ),
    ]);
    return {
      jdExtraction: DEFAULT_JD_EXTRACTION_MODEL,
      summary,
      experience,
      skills,
      experienceSkills,
    };
  }

  private async runWithConcurrency<T, R>(
    items: T[],
    limit: number,
    fn: (item: T, index: number) => Promise<R>,
  ): Promise<R[]> {
    const results = new Array<R>(items.length);
    let nextIndex = 0;

    const workers = Array.from(
      { length: Math.min(limit, items.length) },
      async () => {
        while (nextIndex < items.length) {
          const current = nextIndex++;
          results[current] = await fn(items[current], current);
        }
      },
    );

    await Promise.all(workers);
    return results;
  }

  async run(options: {
    resumeId: string;
    jobDescription: string;
    /** Target JD role title used for title-family JD weave and summary years. */
    roleType?: string;
    user: {
      name: string;
      contacts: Parameters<typeof assembleResumeJson>[0]['contacts'];
      candidateProfile: Parameters<
        typeof assembleResumeJson
      >[0]['candidateProfile'];
      companies: CompanyEntry[];
      /** Cached SE years from company dates (number-only user field). */
      summaryExperienceYears?: number;
      instructions?: string;
      experiencePrompt?: string;
    };
    apiKeys: UserApiKeys;
    resumeSettings: ResumeSettings;
    mode?: GenerationMode;
    /** Run every step on this model instead of the mode's models. */
    model?: string;
    /** strict / balanced / adaptive headline tailoring. */
    headlineMode?: HeadlineMode;
    /** The employer, stripped from postings like "Acme - Backend Engineer". */
    companyName?: string;
  }): Promise<ChunkedGenerationResult> {
    const mode = options.mode ?? 'normal';
    const validation = validateCandidateProfile({
      name: options.user.name,
      contacts: options.user.contacts,
      candidateProfile: options.user.candidateProfile,
      companies: options.user.companies,
    });

    if (!validation.valid) {
      throw new BadRequestException(
        `Profile incomplete: ${validation.errors.join('; ')}`,
      );
    }

    const steps: GenerationStepMeta[] = [];
    const sortedCompanies = sortCompaniesByOrder(options.user.companies);
    const cleanedJd = cleanText(options.jobDescription);

    const models = await this.resolveStepModels(mode, options.model);
    const {
      summary: summaryModel,
      experience: experienceModel,
      skills: skillsModel,
      experienceSkills: experienceSkillsModel,
    } = models;

    const profileTitle = options.user.candidateProfile.professionalTitle.trim();

    this.gateway.emitProgress(options.resumeId, { step: 'jd-requirements' });

    const jdAlignment = await withAiUsage({ step: 'jd-requirements' }, () =>
      this.aiService.extractJdRequirements(
        cleanedJd,
        options.apiKeys,
        models.jdExtraction,
      ),
    );
    steps.push({ step: 'jd-requirements', model: models.jdExtraction });

    const mostRecentCompany = getMostRecentCompany(sortedCompanies);
    const jdRoleTitle = options.roleType?.trim() || profileTitle;
    const companySummaries = sortedCompanies.map(
      (c) => `${c.company}: ${c.product}`,
    );
    // Prefer top-level number cache, then recompute from DB companies,
    // then education as last resort. Never rewrite candidateProfile for this.
    const yearsOfExperience =
      options.user.summaryExperienceYears ??
      computeSoftwareEngineeringCareerYears(sortedCompanies) ??
      computeYearsOfExperienceFromEducation(
        options.user.candidateProfile.education,
      );
    // The part of the posting that matters (role, requirements), not just its start.
    const focusedJd = jdFocus(cleanedJd, JD_FOCUS_CHARS);
    const summaryJobContext = buildCompactJdContextForPrompt(
      jdAlignment,
      focusedJd,
    );
    const skillsJobContext = buildCompactJdContextForPrompt(
      jdAlignment,
      focusedJd,
    );

    const experienceSystem = this.aiService.buildExperienceSystemInstructions({
      experiencePrompt: options.user.experiencePrompt,
      companySkillsCount: options.resumeSettings.companySkillsCount,
      achievementsCount: options.resumeSettings.achievementsCount,
    });

    const jdTechStackSkills = collectJdTechStackSkills(jdAlignment);
    const keyModernSkills = collectKeyModernBaselineSkills(
      options.user.candidateProfile.baselineSkills,
    );
    const mandatoryJdExperience = collectMandatoryJdExperience(jdAlignment);
    const jdSkillsByCompanyId = planJdTechStackPerCompany(
      sortedCompanies,
      jdTechStackSkills,
      { jdRoleTitle },
    );

    // The most recent role always carries the job skills the candidate
    // really has, even when its title is in another family.
    const evidence = profileEvidence(options.user);
    const supportedJdSkills = jdTechStackSkills.filter((skill) =>
      profileSupportsKeyword(skill, evidence),
    );
    const isJdEligible = (company: CompanyEntry) =>
      isTitleSimilarToJd(company.title, jdRoleTitle) ||
      (company.id === mostRecentCompany?.id && supportedJdSkills.length > 0);
    if (
      mostRecentCompany &&
      !isTitleSimilarToJd(mostRecentCompany.title, jdRoleTitle) &&
      supportedJdSkills.length > 0
    ) {
      jdSkillsByCompanyId.set(mostRecentCompany.id, supportedJdSkills);
    }

    const eligibleCompanies = sortedCompanies.filter(isJdEligible);
    const mostRecentEligibleCompany = eligibleCompanies[0] ?? null;
    const eligibleRecencyById = new Map(
      eligibleCompanies.map((company, index) => [company.id, index]),
    );

    const total = sortedCompanies.length;
    const experienceByCompanyId = new Map<
      string,
      Awaited<ReturnType<AiService['generateCompanyExperience']>>
    >();

    await this.runWithConcurrency(
      sortedCompanies,
      EXPERIENCE_CONCURRENCY_LIMIT,
      async (company, index) => {
        this.gateway.emitProgress(options.resumeId, {
          step: 'experience',
          index: index + 1,
          total,
        });

        const jdEligible = isJdEligible(company);
        const eligibleRecency = eligibleRecencyById.get(company.id);

        try {
          const result = await withAiUsage({ step: 'experience' }, () =>
            this.aiService.generateCompanyExperience(
              cleanedJd,
              company,
              experienceSystem,
              options.apiKeys,
              experienceModel,
              {
                jdAlignment,
                isMostRecent:
                  jdEligible && company.id === mostRecentEligibleCompany?.id,
                recencyRank:
                  eligibleRecency ??
                  (company.id === mostRecentCompany?.id ? 0 : index),
                assignedJdSkills: jdSkillsByCompanyId.get(company.id) ?? [],
                keyModernSkills,
                companySkillsCount: options.resumeSettings.companySkillsCount,
                achievementsCount: options.resumeSettings.achievementsCount,
                experienceSkillsModel,
                jdEligible,
              },
            ),
          );
          experienceByCompanyId.set(company.id, result);
          steps.push({
            step: 'experience',
            model: experienceModel,
            company: company.company,
          });
          return result;
        } catch (error) {
          const message =
            error instanceof Error ? error.message : 'Unknown error';
          throw new Error(
            `Experience generation failed for ${company.company}: ${message}`,
          );
        }
      },
    );

    // One headline for the whole resume, chosen from the generated
    // experience before the summary is written: the summary, the PDF title
    // and the ATS score all use it. Past job titles are never changed.
    this.gateway.emitProgress(options.resumeId, { step: 'title' });
    const headlineDecision = await this.chooseHeadline({
      profileTitle,
      postingTitle: options.roleType,
      companyName: options.companyName,
      mode: options.headlineMode,
      experience: normalizeResumeExperienceBullets(
        assembleResumeJson({
          name: options.user.name,
          contacts: options.user.contacts,
          candidateProfile: options.user.candidateProfile,
          companies: options.user.companies,
          finalTitle: profileTitle,
          summary: '',
          skills: [],
          experienceByCompanyId,
        }),
        options.resumeSettings.achievementsCount,
        options.resumeSettings.companySkillsCount,
      ).experience,
    });
    const finalTitle = headlineDecision.headline;
    steps.push({
      step: 'title',
      model: finalTitle === profileTitle ? 'profile' : 'job title',
    });

    const skillsContext = {
      companies: sortedCompanies.map((company) => ({
        company: company.company,
        title: company.title,
        product: company.product,
        mission: company.mission,
        roleSkills: experienceByCompanyId.get(company.id)?.skills ?? [],
      })),
    };

    // The summary is written for the chosen headline; skills never needed
    // the summary, so the two run side by side.
    this.gateway.emitProgress(options.resumeId, { step: 'summary' });
    const [summaryResult, skillsResult] = await Promise.all([
      withAiUsage({ step: 'summary' }, () =>
        this.aiService.generateSummaryChunk(
          summaryJobContext,
          finalTitle,
          companySummaries,
          options.user.instructions,
          options.apiKeys,
          summaryModel,
          yearsOfExperience,
          jdTechStackSkills,
          keyModernSkills,
          mandatoryJdExperience,
        ),
      ),
      withAiUsage({ step: 'skills' }, () =>
        this.aiService.generateSkillsChunk(
          skillsJobContext,
          options.user.candidateProfile.baselineSkills,
          options.resumeSettings,
          options.apiKeys,
          skillsModel,
          skillsContext,
          jdTechStackSkills,
        ),
      ),
    ]);
    steps.push({ step: 'summary', model: summaryModel });
    steps.push({ step: 'skills', model: skillsModel });

    const assembled = assembleResumeJson({
      name: options.user.name,
      contacts: options.user.contacts,
      candidateProfile: options.user.candidateProfile,
      companies: options.user.companies,
      finalTitle,
      summary: summaryResult.summary,
      skills: skillsResult.skills,
      experienceByCompanyId,
    });

    const normalized = normalizeResumeExperienceBullets(
      assembled,
      options.resumeSettings.achievementsCount,
      options.resumeSettings.companySkillsCount,
    );

    this.gateway.emitProgress(options.resumeId, { step: 'ats' });
    const { resumeJson, ats } = await this.atsPass({
      resumeJson: normalized,
      jobDescription: cleanedJd,
      jobTitle: jdRoleTitle,
      jdAlignment,
      evidence,
      resumeSettings: options.resumeSettings,
      apiKeys: options.apiKeys,
      model: experienceModel,
      steps,
    });

    return {
      resumeJson,
      threadId: `chunked-${options.resumeId}`,
      primaryModel: summaryModel,
      generationMeta: {
        chunked: true,
        mode,
        steps,
        ats,
        headline: headlineDecision,
      },
    };
  }

  /** The tailored headline, or the profile title when none applies. */
  private async chooseHeadline(
    input: Parameters<typeof selectResumeHeadlineWithSemantics>[0] & {
      profileTitle: string;
    },
  ): Promise<StoredHeadlineDecision> {
    const decision = await selectResumeHeadlineWithSemantics(input);
    const headline = decision.headline || input.profileTitle;
    this.logger.log(
      `Headline (mode: ${decision.mode}): ${headline} — reason: ${decision.reason}, title classification: ${decision.titleClassification ?? 'unknown'}, semantic evidence: ${decision.semanticStatus ?? 'skipped'}${decision.semanticDetail ? ` (${decision.semanticDetail})` : ''}`,
    );
    return {
      headline,
      mode: decision.mode,
      reason: decision.reason,
      titleClassification: decision.titleClassification,
      semanticStatus: decision.semanticStatus,
    };
  }

  /**
   * Score the resume against the job, put supported missing keywords into
   * Skills, and — when required keywords are still missing from the summary
   * and bullets — let one AI edit pass work them in. Never fails the run.
   */
  private async atsPass(input: {
    resumeJson: ChunkedGenerationResult['resumeJson'];
    jobDescription: string;
    jobTitle: string;
    jdAlignment: Awaited<ReturnType<AiService['extractJdRequirements']>>;
    evidence: string;
    resumeSettings: ResumeSettings;
    apiKeys: UserApiKeys;
    model: string;
    steps: GenerationStepMeta[];
  }): Promise<{
    resumeJson: ChunkedGenerationResult['resumeJson'];
    ats: StoredAtsScore;
  }> {
    const keywords = extractJdKeywords(input.jobDescription, {
      required: [
        ...input.jdAlignment.languages,
        ...input.jdAlignment.requiredSkills,
      ],
      preferred: input.jdAlignment.preferredSkills ?? [],
    });
    const before = scoreResume(input.resumeJson, input.jobTitle, keywords);
    let resumeJson = input.resumeJson;
    const added: string[] = [];

    const withSkills = addSupportedKeywordsToSkills(
      resumeJson.skills ?? [],
      [...keywords.required, ...keywords.preferred],
      {
        evidence: input.evidence,
        resumeText: JSON.stringify(resumeJson),
        enabled: normalizeSkillCategories(input.resumeSettings.skillCategories),
      },
    );
    resumeJson = { ...resumeJson, skills: withSkills.skills };
    added.push(...withSkills.added);

    const midScore = scoreResume(resumeJson, input.jobTitle, keywords);
    const targets = selectFixKeywords(midScore, input.evidence);
    if (targets.length > 0) {
      try {
        const roles = (resumeJson.experience ?? []).slice(0, 3);
        const fix = await withAiUsage({ step: 'ats-fix' }, () =>
          this.aiService.improveAtsCoverage(
            {
              keywords: targets,
              summary: resumeJson.summary ?? '',
              roles: roles.map((r) => ({
                title: r.title ?? '',
                bullets: r.achievements ?? [],
              })),
            },
            input.apiKeys,
            input.model,
          ),
        );
        const result = applyAtsFix(resumeJson, fix, {
          keywords: targets,
          roleMap: roles.map((_, i) => i),
        });
        resumeJson = result.resume;
        added.push(...result.applied);
        input.steps.push({ step: 'ats-fix', model: input.model });
      } catch (error) {
        this.logger.warn(
          `ATS keyword pass failed; keeping the resume as generated. ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    const after = scoreResume(resumeJson, input.jobTitle, keywords);
    const unsupported = after.required.missing.filter(
      (k) => !profileSupportsKeyword(k, input.evidence),
    );
    return {
      resumeJson,
      ats: toStoredAts(after, before.score, [...new Set(added)], unsupported),
    };
  }
}
