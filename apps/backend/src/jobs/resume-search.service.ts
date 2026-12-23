import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import { Resume } from '../resumes/schemas/resume.schema';
import { normalizeCompany, normalizeTitle } from './match';

/** Resumes scanned when the search index is unavailable. */
const RESUME_SCAN_LIMIT = 2000;
import {
  type TypesenseSearch,
  type TypesenseSearchResult,
  TypesenseService,
  tsValue,
} from './typesense.service';

const RESUMES_COLLECTION = 'resumes';
const PAGE = 250;
const SYNC_OVERLAP_MS = 2_000;
const MAX_PAGES = 8; // up to 2,000 hits per search

const RESUMES_SCHEMA = {
  name: RESUMES_COLLECTION,
  fields: [
    { name: 'userId', type: 'string', facet: true },
    { name: 'companyName', type: 'string' },
    { name: 'roleType', type: 'string' },
    // Normalized copies for exact "applied before" lookups.
    { name: 'companyNorm', type: 'string', facet: true },
    { name: 'titleNorm', type: 'string', facet: true },
    { name: 'status', type: 'string', facet: true, optional: true },
    { name: 'jobId', type: 'string', optional: true },
    { name: 'createdAt', type: 'int64', sort: true },
  ],
  default_sorting_field: 'createdAt',
  token_separators: ['-', '/', '+', '.', '&', ','],
};

type IndexedResume = Pick<
  Resume,
  'companyName' | 'roleType' | 'status' | 'jobId' | 'createdAt'
> & {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  updatedAt?: Date;
};

/**
 * Typesense index of resumes (company / role / date / status) for fast,
 * typo-tolerant search and exact "applied before" lookups.
 *
 * Kept in sync lazily and incrementally: before searching a user's resumes,
 * every resume of that user updated since the last sync is upserted (one
 * indexed Mongo query). Deletes are pushed explicitly. If Typesense is down,
 * callers fall back to MongoDB.
 */
@Injectable()
export class ResumeSearchService implements OnModuleInit {
  private readonly logger = new Logger(ResumeSearchService.name);
  private ready = false;
  private readonly syncState = new Map<
    string,
    { since: Date; recent: Map<string, string> }
  >();
  private readonly syncing = new Map<string, Promise<boolean>>();

  constructor(
    @InjectModel(Resume.name) private resumeModel: Model<Resume>,
    private typesense: TypesenseService,
  ) {}

  async onModuleInit() {
    await this.ensureReady();
  }

  private async ensureReady(): Promise<boolean> {
    if (this.ready) return true;
    this.ready = await this.typesense.ensureCollection(RESUMES_SCHEMA);
    if (!this.ready) this.syncState.clear(); // full resync once it is back
    return this.ready;
  }

  static toDoc(r: IndexedResume) {
    return {
      id: String(r._id),
      userId: String(r.userId),
      companyName: r.companyName ?? '',
      roleType: r.roleType ?? '',
      companyNorm: normalizeCompany(r.companyName),
      titleNorm: normalizeTitle(r.roleType),
      ...(r.status ? { status: r.status } : {}),
      ...(r.jobId ? { jobId: r.jobId } : {}),
      createdAt: Math.floor(new Date(r.createdAt).getTime() / 1000),
    };
  }

  /** Upsert this user's resumes changed since the last sync. */
  syncUser(userIdInput: string): Promise<boolean> {
    // req.user._id is an ObjectId at runtime despite its string type.
    const userId = String(userIdInput);
    const pending = this.syncing.get(userId);
    if (pending) return pending;
    const task = this.doSync(userId).finally(() => this.syncing.delete(userId));
    this.syncing.set(userId, task);
    return task;
  }

  private async doSync(userId: string): Promise<boolean> {
    if (!(await this.ensureReady())) return false;
    const previous = this.syncState.get(userId);
    const startedAt = new Date();
    try {
      const changed = await this.resumeModel
        .find(
          {
            userId: new Types.ObjectId(userId),
            // 2s overlap: writes that land while we read are picked up next time.
            ...(previous
              ? {
                  updatedAt: {
                    $gte: new Date(previous.since.getTime() - SYNC_OVERLAP_MS),
                  },
                }
              : {}),
          },
          {
            companyName: 1,
            roleType: 1,
            status: 1,
            jobId: 1,
            createdAt: 1,
            updatedAt: 1,
            userId: 1,
          },
        )
        .lean<IndexedResume[]>()
        .exec();
      const recent = new Map<string, string>();
      const docs: ReturnType<typeof ResumeSearchService.toDoc>[] = [];
      for (const resume of changed) {
        const doc = ResumeSearchService.toDoc(resume);
        const signature = JSON.stringify(doc);
        if (
          resume.updatedAt &&
          +resume.updatedAt >= +startedAt - SYNC_OVERLAP_MS
        ) {
          recent.set(doc.id, signature);
        }
        if (previous?.recent.get(doc.id) !== signature) docs.push(doc);
      }
      if (docs.length) {
        const failed = await this.typesense.importDocuments(
          RESUMES_COLLECTION,
          docs,
        );
        if (failed) {
          this.logger.warn(`${failed} resume(s) failed to index`);
          return false;
        }
      }
      this.syncState.set(userId, { since: startedAt, recent });
      return true;
    } catch (error) {
      this.logger.warn(`Resume index sync failed: ${(error as Error).message}`);
      this.ready = false;
      return false;
    }
  }

  async remove(ids: string[]): Promise<void> {
    if (!ids.length || !this.ready) return;
    try {
      await this.typesense.deleteDocuments(RESUMES_COLLECTION, ids);
    } catch (error) {
      this.logger.warn(
        `Resume index delete failed: ${(error as Error).message}`,
      );
    }
  }

  private async searchIdsByField(
    queries: Array<Pick<TypesenseSearch, 'q' | 'query_by' | 'filter_by'>>,
  ): Promise<string[][]> {
    const page = (i: number, n: number): TypesenseSearch => ({
      ...queries[i],
      sort_by: 'createdAt:desc',
      per_page: PAGE,
      page: n,
      // Every word must match (no dropping words for broader results).
      drop_tokens_threshold: 0,
      prefix: true,
      include_fields: 'id',
      highlight_fields: 'none',
    });
    const ids = (result: TypesenseSearchResult) =>
      (result.hits ?? []).map(({ document }) => document.id);
    const first = await this.typesense.multiSearch(
      queries.map((_, i) => page(i, 1)),
      RESUMES_COLLECTION,
    );
    const matches = first.map(ids);
    const remaining = first.flatMap((result, i) =>
      Array.from(
        {
          length: Math.max(
            0,
            Math.min(MAX_PAGES, Math.ceil(result.found / PAGE)) - 1,
          ),
        },
        (_, offset) => ({ i, search: page(i, offset + 2) }),
      ),
    );
    if (remaining.length) {
      const results = await this.typesense.multiSearch(
        remaining.map(({ search }) => search),
        RESUMES_COLLECTION,
      );
      results.forEach((result, i) =>
        matches[remaining[i].i].push(...ids(result)),
      );
    }
    return matches;
  }

  private async searchIds(
    params: Pick<TypesenseSearch, 'q' | 'query_by' | 'filter_by'>,
  ): Promise<string[]> {
    const [ids] = await this.searchIdsByField([params]);
    return ids;
  }

  /**
   * Resume ids (newest first) whose company / role match the typed text, or
   * null when Typesense cannot answer (caller falls back to MongoDB).
   */
  async search(
    userId: string,
    opts: { companyName?: string; roleType?: string; from?: Date; to?: Date },
  ): Promise<string[] | null> {
    userId = String(userId);
    if (!(await this.syncUser(userId))) return null;
    const filters = [`userId:=${tsValue(userId)}`];
    const from = opts.from ? Math.floor(opts.from.getTime() / 1000) : null;
    const to = opts.to ? Math.floor(opts.to.getTime() / 1000) : null;
    if (from !== null || to !== null)
      filters.push(`createdAt:[${from ?? 0}..${to ?? 4102444800}]`);
    const company = opts.companyName?.trim();
    const role = opts.roleType?.trim();
    try {
      if (company && role) {
        // Both boxes filled: each must match its own field.
        const filter_by = filters.join(' && ');
        const [companyIds, roleIds] = await this.searchIdsByField([
          { q: company, query_by: 'companyName', filter_by },
          { q: role, query_by: 'roleType', filter_by },
        ]);
        const matchingRoles = new Set(roleIds);
        return companyIds.filter((id) => matchingRoles.has(id));
      }
      return await this.searchIds({
        q: company || role || '*',
        query_by: company ? 'companyName' : 'roleType',
        filter_by: filters.join(' && '),
      });
    } catch {
      return null;
    }
  }

  /**
   * One search box over company AND role (typo-tolerant, prefix): every word
   * must match one of the two fields. Ids newest first, or null when
   * Typesense cannot answer (the client then filters locally).
   */
  async searchText(userIdInput: string, q: string): Promise<string[] | null> {
    const userId = String(userIdInput);
    const text = q.trim();
    if (!text) return [];
    if (!(await this.syncUser(userId))) return null;
    try {
      return await this.searchIds({
        q: text,
        query_by: 'companyName,roleType',
        filter_by: `userId:=${tsValue(userId)}`,
      });
    } catch {
      return null;
    }
  }

  /**
   * This user's resumes for the same company and job title (normalized:
   * "Acme, Inc." = "ACME"), from the index when it answers, else from the
   * newest RESUME_SCAN_LIMIT resumes in MongoDB. `projection` fields are
   * returned; companyName and roleType are always included.
   */
  async findSameCompanyAndTitle<T extends { _id: unknown }>(
    userId: string,
    company: string,
    title: string,
    options: { projection: Record<string, number>; statuses?: string[] },
  ): Promise<(T & { companyName?: string; roleType?: string })[]> {
    const c = normalizeCompany(company);
    const t = normalizeTitle(title);
    if (!c || !t) return [];
    const statusFilter = options.statuses
      ? { status: { $in: options.statuses } }
      : {};
    const projection = { ...options.projection, companyName: 1, roleType: 1 };
    const ids = await this.sameCompanyAndTitle(userId, company, title).catch(
      () => null,
    );
    type Row = T & { companyName?: string; roleType?: string };
    const rows: Row[] = ids
      ? ids.length
        ? await this.resumeModel
            .find<Row>(
              {
                _id: { $in: ids },
                userId,
                ...statusFilter,
              },
              projection,
            )
            .lean<Row[]>()
            .exec()
        : []
      : await this.resumeModel
          .find<Row>({ userId, ...statusFilter }, projection)
          .sort({ createdAt: -1 })
          .limit(RESUME_SCAN_LIMIT)
          .lean<Row[]>()
          .exec();
    return rows.filter(
      (r) =>
        normalizeCompany(r.companyName ?? '') === c &&
        normalizeTitle(r.roleType ?? '') === t,
    );
  }

  /** Exact company + title matches for "applied before", or null to fall back. */
  async sameCompanyAndTitle(
    userId: string,
    company: string,
    title: string,
  ): Promise<string[] | null> {
    userId = String(userId);
    const c = normalizeCompany(company);
    const t = normalizeTitle(title);
    if (!c || !t) return [];
    if (!(await this.syncUser(userId))) return null;
    try {
      return await this.searchIds({
        q: '*',
        query_by: 'companyName',
        filter_by: `userId:=${tsValue(userId)} && companyNorm:=${tsValue(c)} && titleNorm:=${tsValue(t)}`,
      });
    } catch {
      return null;
    }
  }
}
