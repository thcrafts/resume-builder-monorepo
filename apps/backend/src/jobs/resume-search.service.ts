import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import { Resume } from '../resumes/schemas/resume.schema';
import { normalizeCompany, normalizeTitle } from './match';
import { TypesenseService, tsValue } from './typesense.service';

export const RESUMES_COLLECTION = 'resumes';
const PAGE = 250;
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
  private readonly syncedUntil = new Map<string, Date>();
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
    if (!this.ready) this.syncedUntil.clear(); // full resync once it is back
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
    const since = this.syncedUntil.get(userId);
    const startedAt = new Date();
    try {
      const changed = await this.resumeModel
        .find(
          {
            userId: new Types.ObjectId(userId),
            // 2s overlap: writes that land while we read are picked up next time.
            ...(since
              ? { updatedAt: { $gte: new Date(since.getTime() - 2000) } }
              : {}),
          },
          {
            companyName: 1,
            roleType: 1,
            status: 1,
            jobId: 1,
            createdAt: 1,
            userId: 1,
          },
        )
        .lean<IndexedResume[]>()
        .exec();
      const failed = await this.typesense.importDocuments(
        RESUMES_COLLECTION,
        changed.map((r) => ResumeSearchService.toDoc(r)),
      );
      if (failed) this.logger.warn(`${failed} resume(s) failed to index`);
      this.syncedUntil.set(userId, startedAt);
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

  private async searchIds(params: {
    q: string;
    query_by: string;
    filter_by: string;
  }): Promise<string[] | null> {
    const page = (n: number) => ({
      ...params,
      sort_by: 'createdAt:desc',
      per_page: PAGE,
      page: n,
      // Every word must match (no dropping words for broader results).
      drop_tokens_threshold: 0,
      prefix: true,
      // Only ids are needed; skip highlighting and other fields.
      include_fields: 'id',
      highlight_fields: 'none',
    });
    const ids = (r: { hits?: Array<{ document: unknown }> }) =>
      (r.hits ?? []).map((h) => (h.document as { id: string }).id);
    const [first] = await this.typesense.multiSearch(
      [page(1)],
      RESUMES_COLLECTION,
    );
    const pages = Math.min(MAX_PAGES, Math.ceil(first.found / PAGE));
    if (pages <= 1) return ids(first);
    // Remaining pages in one round trip.
    const rest = await this.typesense.multiSearch(
      Array.from({ length: pages - 1 }, (_, i) => page(i + 2)),
      RESUMES_COLLECTION,
    );
    return [first, ...rest].flatMap(ids);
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
        const [a, b] = await Promise.all([
          this.searchIds({
            q: company,
            query_by: 'companyName',
            filter_by: filters.join(' && '),
          }),
          this.searchIds({
            q: role,
            query_by: 'roleType',
            filter_by: filters.join(' && '),
          }),
        ]);
        const inB = new Set(b ?? []);
        return (a ?? []).filter((id) => inB.has(id));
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
