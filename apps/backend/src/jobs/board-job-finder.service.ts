import { Injectable, Logger } from '@nestjs/common';

import { matchesJob, sameCompany, titleOverlap } from './match';
import { TypesenseJobDoc, TypesenseService } from './typesense.service';

/** A board job that may be the one a resume was made for. */
export interface BoardJobCandidate {
  id: string;
  title: string;
  company: string;
  url: string;
  postedAt: string;
  closed: boolean;
  /** Same company and title: the resume is linked to it automatically. */
  exact: boolean;
}

export interface BoardJobMatches {
  /** Newest first. Exactly one = link it. */
  exact: BoardJobCandidate[];
  /** Same company, similar title: offered in the form, never linked automatically. */
  similar: BoardJobCandidate[];
}

const EMPTY: BoardJobMatches = { exact: [], similar: [] };
/** Similar = this share of the shorter title's words appear in the other. */
const SIMILAR_TITLE = 0.6;
const FIELDS = 'id,title,company,url,postedAt,closed';

/**
 * Finds board jobs by company + title, for resumes made without one (typed
 * in by hand, retried, from JSON, an extension page the board doesn't know
 * by URL).
 */
@Injectable()
export class BoardJobFinder {
  private readonly logger = new Logger(BoardJobFinder.name);

  constructor(private readonly typesense: TypesenseService) {}

  /** Never throws: without search there is simply no match. */
  async find(
    company: string | null | undefined,
    title: string | null | undefined,
    limit = 5,
  ): Promise<BoardJobMatches> {
    const c = company?.trim().slice(0, 200);
    const t = title?.trim().slice(0, 200);
    if (!c || !t) return EMPTY;
    let docs: TypesenseJobDoc[];
    try {
      // Company + title words, and everything at the company (for run-together
      // names and similar titles). Typesense also splits/joins tokens.
      const results = await this.typesense.multiSearch([
        {
          q: `${c} ${t}`,
          query_by: 'company,title',
          sort_by: '_text_match:desc,postedAt:desc',
          per_page: 30,
          include_fields: FIELDS,
          highlight_fields: 'none',
        },
        {
          q: c,
          query_by: 'company',
          sort_by: '_text_match:desc,postedAt:desc',
          per_page: 50,
          include_fields: FIELDS,
          highlight_fields: 'none',
        },
      ]);
      const byId = new Map<string, TypesenseJobDoc>();
      for (const r of results)
        for (const h of r.hits ?? []) byId.set(h.document.id, h.document);
      docs = [...byId.values()];
    } catch (error) {
      this.logger.warn(
        `Board job lookup unavailable: ${(error as Error).message}`,
      );
      return EMPTY;
    }
    const resume = { company: c, title: t };
    const newestFirst = (a: TypesenseJobDoc, b: TypesenseJobDoc) =>
      b.postedAt - a.postedAt;
    const toCandidate = (d: TypesenseJobDoc, exact: boolean) => ({
      id: d.id,
      title: d.title,
      company: d.company,
      url: d.url ?? '',
      postedAt: new Date(d.postedAt * 1000).toISOString(),
      closed: !!d.closed,
      exact,
    });
    const exact = docs.filter((d) => matchesJob(resume, d)).sort(newestFirst);
    const similar = docs
      .filter(
        (d) =>
          !matchesJob(resume, d) &&
          sameCompany(c, d.company) &&
          titleOverlap(t, d.title) >= SIMILAR_TITLE,
      )
      .sort(
        (a, b) =>
          titleOverlap(t, b.title) - titleOverlap(t, a.title) ||
          newestFirst(a, b),
      );
    return {
      exact: exact.slice(0, limit).map((d) => toCandidate(d, true)),
      similar: similar.slice(0, limit).map((d) => toCandidate(d, false)),
    };
  }
}
