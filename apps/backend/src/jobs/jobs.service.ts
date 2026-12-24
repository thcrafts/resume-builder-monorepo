import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, Model } from 'mongoose';

import { AiService } from '../ai/ai.service';
import { UsersService } from '../users/users.service';
import { ListJobsDto } from './dto/jobs.dto';
import {
  ApplicationState,
  JobApplicationsService,
  JobGeneration,
} from './job-applications.service';
import {
  extractJsonLdJobPosting,
  fetchJobPageHtml,
  pageText,
} from './job-page';
import { Job } from './schemas/job.schema';
import { urlMatchCandidates, workablePostingFromUrl } from './url-match';
import { withAiUsage } from '../openrouter/usage-context';
import {
  TypesenseJobDoc,
  TypesenseSearch,
  TypesenseSearchResult,
  TypesenseService,
  tsValue,
} from './typesense.service';

/** Descriptions shorter than this are treated as missing and enriched on open. */
const MIN_DESCRIPTION_CHARS = 200;
const ENRICH_RETRY_MS = 24 * 3600 * 1000;
const MAX_FILTER_IDS = 1500;
const FACET_CACHE_LIMIT = 128;
const FACET_CACHE_MS = 30_000;
const JOB_LIST_FIELDS =
  'id,title,company,url,location,regions,platform,postedAt,hasSalary,closed,employmentType';
/** Same rule as the collector: a "Location: X / hybrid" line beats an ATS remote flag. */
const NON_REMOTE_LOCATION_LINE =
  /\b(?:location|work(?:place)? (?:type|model|arrangement)|working pattern)\s*[:-]\s*[^.\n]{0,60}?\b(?:hybrid|on[- ]?site|in[- ]?office)\b/i;

export function mentionsNonRemote(description: string): boolean {
  return NON_REMOTE_LOCATION_LINE.test(description.slice(0, 1500));
}

export interface JobListItem {
  id: string;
  title: string;
  company: string;
  url: string;
  location: string;
  regions: string[];
  platform: string;
  postedAt: string;
  hasSalary: boolean;
  closed: boolean;
  employmentType: string | null;
  application: ApplicationState | null;
  /** Resume generating for this job, or its last generation failed (not applied jobs only). */
  generation: JobGeneration | null;
}

/** Response types exported for the jobs controller's inferred return type. */
export interface JobSection {
  items: JobListItem[];
  total: number;
  page: number;
  hasMore: boolean;
}

export interface FacetCount {
  value: string;
  count: number;
}

/** Build the shared Typesense filter for a list request (date window + chips). */
export function buildBaseFilter(
  dto: Pick<ListJobsDto, 'from' | 'to' | 'hideClosed'>,
): string[] {
  const from = Math.floor(dto.from.getTime() / 1000);
  const to = Math.floor(dto.to.getTime() / 1000) - 1;
  const parts = [`postedAt:[${from}..${to}]`];
  if (dto.hideClosed) parts.push('closed:=false');
  return parts;
}

export function buildChipFilter(
  dto: Pick<ListJobsDto, 'regions' | 'platforms'>,
): string[] {
  const parts: string[] = [];
  if (dto.regions.length)
    parts.push(`regions:=[${dto.regions.map(tsValue).join(',')}]`);
  if (dto.platforms.length)
    parts.push(`platform:=[${dto.platforms.map(tsValue).join(',')}]`);
  return parts;
}

/** Split applied ids according to the outcome filter. */
export function selectAppliedIds(
  applications: Map<string, ApplicationState>,
  outcome: ListJobsDto['outcome'],
): { all: string[]; shown: string[] } {
  const all = [...applications.keys()];
  const shown = all.filter((id) => {
    const failed = applications.get(id)!.failedAt !== null;
    return outcome === 'all' || (outcome === 'failed' ? failed : !failed);
  });
  return {
    all: all.slice(0, MAX_FILTER_IDS),
    shown: shown.slice(0, MAX_FILTER_IDS),
  };
}

/** Jobs in the Generating section: a resume is in progress and the job is not applied. */
export function selectGeneratingIds(
  applications: Map<string, ApplicationState>,
  generations: Map<string, JobGeneration>,
): string[] {
  return [...generations]
    .filter(([id, g]) => g.status === 'generating' && !applications.has(id))
    .map(([id]) => id)
    .slice(0, MAX_FILTER_IDS);
}

@Injectable()
export class JobsService {
  private readonly logger = new Logger(JobsService.name);
  private readonly enrichModel: string;
  private readonly facets = new Map<
    string,
    { expiresAt: number; result: TypesenseSearchResult }
  >();
  private readonly enriching = new Map<string, Promise<void>>();

  constructor(
    @InjectModel(Job.name) private jobModel: Model<Job>,
    private typesense: TypesenseService,
    private applications: JobApplicationsService,
    private usersService: UsersService,
    private aiService: AiService,
    config: ConfigService,
    @InjectConnection() private connection: Connection,
  ) {
    this.enrichModel = config.get<string>('jobs.enrichModel')!;
  }

  private toItem(
    doc: TypesenseJobDoc,
    application: ApplicationState | null,
    generation: JobGeneration | null,
  ): JobListItem {
    return {
      id: doc.id,
      title: doc.title,
      company: doc.company,
      url: doc.url ?? '',
      location: doc.location ?? '',
      regions: doc.regions ?? [],
      platform: doc.platform,
      postedAt: new Date(doc.postedAt * 1000).toISOString(),
      hasSalary: doc.hasSalary,
      closed: doc.closed,
      employmentType: doc.employmentType ?? null,
      application,
      // Applied wins: generation state only matters for jobs not applied yet.
      generation: application ? null : generation,
    };
  }

  async list(userId: string, dto: ListJobsDto) {
    if (dto.view === 'preview' && dto.outcome === 'failed') {
      return { ids: [], total: 0 };
    }
    const [applications, generations] = await Promise.all([
      this.applications.forRange(userId, dto.from, dto.to),
      this.applications.generationStates(userId),
    ]);
    const { all, shown } = selectAppliedIds(applications, dto.outcome);
    const generatingIds = selectGeneratingIds(applications, generations);
    // Not applied = neither applied nor generating.
    const elsewhere = [...all, ...generatingIds];
    const base = buildBaseFilter(dto);
    const chips = buildChipFilter(dto);
    const q = dto.q || '*';
    const common = {
      q,
      query_by: 'title,company,location',
      sort_by: dto.q ? '_text_match:desc,postedAt:desc' : 'postedAt:desc',
      per_page: dto.perPage,
      highlight_fields: 'none', // the sidebar does not render highlights
      include_fields: JOB_LIST_FIELDS,
    };

    const notApplied: TypesenseSearch = {
      ...common,
      page: dto.notAppliedPage,
      filter_by: [
        ...base,
        ...chips,
        ...(elsewhere.length ? [`id:!=[${elsewhere.join(',')}]`] : []),
      ].join(' && '),
    };
    if (dto.view === 'preview') {
      const [result] = await this.typesense.multiSearch([
        { ...notApplied, include_fields: 'id' },
      ]);
      return {
        ids: (result?.hits ?? []).map(({ document }) => document.id),
        total: result?.found ?? 0,
      };
    }
    // At most a handful (generation is capped per user): one page, no paging.
    const generating: TypesenseSearch | null = generatingIds.length
      ? {
          ...common,
          page: 1,
          filter_by: [
            ...base,
            ...chips,
            `id:[${generatingIds.join(',')}]`,
          ].join(' && '),
        }
      : null;
    const applied: TypesenseSearch | null = shown.length
      ? {
          ...common,
          page: dto.appliedPage,
          filter_by: [...base, ...chips, `id:[${shown.join(',')}]`].join(
            ' && ',
          ),
        }
      : null;
    // Facet counts ignore the chip filters so every chip shows how many it would add.
    const facets: TypesenseSearch = {
      q,
      query_by: common.query_by,
      filter_by: base.join(' && '),
      facet_by: 'regions,platform',
      max_facet_values: 30,
      per_page: 0,
      // Facets depend only on the public job index and the requested window/query.
      highlight_fields: 'none',
    };
    const facetKey = JSON.stringify(facets);
    const cached = !dto.view ? this.facets.get(facetKey) : undefined;
    const cachedFacets =
      cached && cached.expiresAt > Date.now() ? cached.result : null;

    // When "Rejected only" is selected, only the applied section is relevant.
    const rejectedOnly = dto.outcome === 'failed';
    const searches = [
      rejectedOnly || dto.view === 'applied' ? null : notApplied,
      rejectedOnly || dto.view ? null : generating,
      dto.view === 'notApplied' ? null : applied,
      dto.view || cachedFacets ? null : facets,
    ];
    const live = searches.filter((s): s is TypesenseSearch => s !== null);
    const results = live.length ? await this.typesense.multiSearch(live) : [];
    const byIndex: Array<TypesenseSearchResult | null> = [];
    let k = 0;
    for (const s of searches) byIndex.push(s ? results[k++] : null);

    const facetResult = cachedFacets ?? byIndex[3];
    if (!cachedFacets && facetResult?.facet_counts) {
      this.facets.delete(facetKey);
      this.facets.set(facetKey, {
        expiresAt: Date.now() + FACET_CACHE_MS,
        result: facetResult,
      });
      if (this.facets.size > FACET_CACHE_LIMIT) {
        const oldest = this.facets.keys().next();
        if (!oldest.done) this.facets.delete(oldest.value);
      }
    }

    const section = (
      r: TypesenseSearchResult | null,
      pageNo: number,
    ): JobSection => {
      const items = (r?.hits ?? []).map((h) =>
        this.toItem(
          h.document,
          applications.get(h.document.id) ?? null,
          generations.get(h.document.id) ?? null,
        ),
      );
      const total = r?.found ?? 0;
      return {
        items,
        total,
        page: pageNo,
        hasMore: pageNo * dto.perPage < total,
      };
    };
    const facetOf = (field: string): FacetCount[] =>
      (facetResult?.facet_counts ?? [])
        .find((f) => f.field_name === field)
        ?.counts.map((c) => ({ value: c.value, count: c.count })) ?? [];

    return {
      notApplied: section(byIndex[0], dto.notAppliedPage),
      generating: section(byIndex[1], 1),
      applied: section(byIndex[2], dto.appliedPage),
      facets: { regions: facetOf('regions'), platforms: facetOf('platform') },
      totalInWindow: facetResult?.found ?? 0,
    };
  }

  /**
   * Which collected job a browser tab is (the extension asks), plus earlier
   * applications to the same company + title. Matches the posting or its
   * application form URL; without a match, the company/title the extension
   * read from the page still drive the "applied before" check.
   */
  async match(
    userId: string,
    input: { url?: string; company?: string; title?: string },
  ) {
    const keys = input.url ? urlMatchCandidates(input.url) : [];
    const projection = {
      title: 1,
      company: 1,
      url: 1,
      closedAt: 1,
      duplicateOf: 1,
    };
    const hitLimit = 5;
    let hits = keys.length
      ? await this.jobModel
          .find(
            {
              $or: [
                { canonicalUrl: { $in: keys } },
                // The collector keeps a #fragment in canonicalUrl; the tab URL
                // has none. Anchored prefixes, so each one is an index range.
                ...keys.map((k) => ({
                  canonicalUrl: {
                    $regex: `^${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}#`,
                  },
                })),
              ],
            },
            projection,
          )
          .limit(hitLimit)
          .lean()
          .exec()
      : [];
    if (!hits.length && input.url) {
      const workable = workablePostingFromUrl(input.url);
      if (workable) {
        // Company feeds store the board slug and Workable shortcode separately.
        // The collector's platformKey/boardSlug index bounds the fallback to that board.
        const { boardSlug, code } = workable;
        const codes = [
          ...new Set([code, code.toUpperCase(), code.toLowerCase()]),
        ];
        hits = await this.jobModel
          .find(
            { platformKey: 'workable', boardSlug, externalId: { $in: codes } },
            projection,
          )
          .limit(hitLimit)
          .lean()
          .exec();
      }
    }
    // Several stored URLs can describe one posting through duplicateOf.
    // At the limit there may be additional identities outside the result.
    const identities = new Set(hits.map((hit) => hit.duplicateOf ?? hit._id));
    let job =
      identities.size === 1 && hits.length < hitLimit
        ? (hits.find((hit) => !hit.duplicateOf) ?? hits[0])
        : null;
    if (job?.duplicateOf) {
      const original = await this.jobModel
        .findById(job.duplicateOf, projection)
        .lean()
        .exec();
      job = original && !original.duplicateOf ? original : null;
    }
    const company = job?.company ?? input.company?.trim() ?? '';
    const title = job?.title ?? input.title?.trim() ?? '';
    const [application, appliedBefore] = await Promise.all([
      job ? this.applications.forJob(userId, job._id) : null,
      company && title
        ? this.applications.appliedBefore(userId, company, title)
        : [],
    ]);
    return {
      job: job
        ? {
            id: job._id,
            title: job.title,
            company: job.company,
            url: job.url,
            closed: !!job.closedAt,
            application,
          }
        : null,
      appliedBefore,
    };
  }

  async detail(userId: string, jobId: string) {
    let job = await this.jobModel.findById(jobId).lean().exec();
    if (!job) throw new NotFoundException('Job not found');

    if (
      (job.description ?? '').length < MIN_DESCRIPTION_CHARS &&
      this.shouldEnrich(job)
    ) {
      await this.enrichOnce(userId, job);
      job = (await this.jobModel.findById(jobId).lean().exec()) ?? job;
    }
    const [application, appliedBefore] = await Promise.all([
      this.applications.forJob(userId, jobId),
      this.applications.appliedBefore(userId, job.company, job.title),
    ]);
    const description = job.description ?? '';
    return {
      id: job._id,
      title: job.title,
      company: job.company,
      location: job.location ?? '',
      regions: job.regions ?? [],
      platform: job.platform,
      url: job.url,
      postedAt: job.postedAt,
      dateOnly: !!job.dateOnly,
      salary: job.salary ?? null,
      employmentType: job.employmentType ?? null,
      closed: !!job.closedAt,
      description,
      descriptionSource: job.descriptionSource ?? null,
      descriptionMissing: description.trim().length < 40,
      nonRemoteHint: mentionsNonRemote(description),
      application,
      /** Same company + job title applied to before (resumes or marked jobs). */
      appliedBefore,
    };
  }

  private shouldEnrich(job: Job): boolean {
    return (
      !job.enrichAttemptAt ||
      Date.now() - new Date(job.enrichAttemptAt).getTime() > ENRICH_RETRY_MS
    );
  }

  /** De-duplicate concurrent enrichment of the same job (double clicks, two tabs). */
  private enrichOnce(userId: string, job: Job): Promise<void> {
    const pending = this.enriching.get(job._id);
    if (pending) return pending;
    const task = this.enrich(userId, job).finally(() =>
      this.enriching.delete(job._id),
    );
    this.enriching.set(job._id, task);
    return task;
  }

  /**
   * The collector guessed this board's name from its slug ("3y-health" ->
   * "3Y Health"); the posting's schema.org data has the real one. Fix every
   * job of the board and cache it for the collector (company_names).
   */
  private async upgradeCompanyName(job: Job, name: string): Promise<void> {
    const clean = name.trim();
    if (!clean || job.companySource === 'ats' || job.companySource === 'jsonld')
      return;
    const key = `${job.platformKey}|${job.boardSlug.toLowerCase()}`;
    await this.connection
      .collection<{ _id: string }>('company_names')
      .updateOne(
        { _id: key },
        { $set: { name: clean, source: 'jsonld', resolvedAt: new Date() } },
        { upsert: true },
      );
    // indexed:false -> the collector pushes the new name to Typesense on its next flush.
    await this.jobModel
      .updateMany(
        {
          platformKey: job.platformKey,
          boardSlug: job.boardSlug,
          companySource: { $nin: ['ats', 'jsonld'] },
        },
        { $set: { company: clean, companySource: 'jsonld', indexed: false } },
      )
      .exec();
  }

  /**
   * Fill a missing description, cheapest source first:
   * 1. schema.org JobPosting JSON-LD on the job page (free, exact)
   * 2. the user's OpenRouter key with the cheap JOB_ENRICH_MODEL
   * 3. raw visible page text
   */
  private async enrich(userId: string, job: Job): Promise<void> {
    const update: Partial<Job> = { enrichAttemptAt: new Date() };
    try {
      const html = await fetchJobPageHtml(job.url);
      const jsonLd = extractJsonLdJobPosting(html);
      if (jsonLd) {
        update.description = jsonLd.description.slice(0, 40_000);
        update.descriptionSource = 'jsonld';
        if (jsonLd.company) await this.upgradeCompanyName(job, jsonLd.company);
      } else {
        const { title, text } = pageText(html);
        const keys = await this.usersService.getApiKeysForUser(userId);
        if (keys.openrouter?.trim() && text.length >= 80) {
          try {
            const extracted = await withAiUsage(
              { userId, purpose: 'job-extract' },
              () =>
                this.aiService.extractJobPostingFromPage(
                  {
                    pageText: text.slice(0, 40_000),
                    pageTitle: title,
                    pageUrl: job.url,
                    companyGuess: job.company,
                    roleGuess: job.title,
                  },
                  keys,
                  this.enrichModel,
                ),
            );
            update.description = extracted.jobDescription.slice(0, 40_000);
            update.descriptionSource = 'ai';
          } catch (error) {
            this.logger.warn(
              `AI extraction failed for job ${job._id}: ${(error as Error).message}`,
            );
          }
        }
        if (!update.description && text.length >= MIN_DESCRIPTION_CHARS) {
          update.description = text.slice(0, 20_000);
          update.descriptionSource = 'page';
        }
      }
    } catch (error) {
      this.logger.warn(
        `Could not fetch job page for ${job._id}: ${(error as Error).message}`,
      );
    }
    await this.jobModel.updateOne({ _id: job._id }, { $set: update }).exec();
  }
}
