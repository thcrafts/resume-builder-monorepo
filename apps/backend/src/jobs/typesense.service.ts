import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export const TYPESENSE_JOBS_COLLECTION = 'jobs';
const UNAVAILABLE =
  'Job search unavailable — is Docker/Typesense running? Start it with `npm run infra:up`.';

export interface TypesenseJobDoc {
  id: string;
  title: string;
  company: string;
  url?: string;
  location?: string;
  regions: string[];
  platform: string;
  postedAt: number;
  postedDate: string;
  firstSeenAt: number;
  hasSalary: boolean;
  closed: boolean;
  employmentType?: string;
}

export interface TypesenseSearch {
  q: string;
  query_by: string;
  filter_by?: string;
  sort_by?: string;
  facet_by?: string;
  max_facet_values?: number;
  per_page: number;
  page?: number;
}

export interface TypesenseSearchResult {
  found: number;
  hits?: Array<{ document: TypesenseJobDoc }>;
  facet_counts?: Array<{
    field_name: string;
    counts: Array<{ value: string; count: number }>;
  }>;
  error?: string;
  code?: number;
}

/** Escape a value for a Typesense filter_by clause. */
export function tsValue(value: string): string {
  return '`' + value.replace(/`/g, '') + '`';
}

/** Minimal Typesense HTTP client (only the endpoints we use). */
@Injectable()
export class TypesenseService {
  private readonly logger = new Logger(TypesenseService.name);
  private readonly baseUrl: string;
  private readonly apiKey: string;

  constructor(config: ConfigService) {
    const ts = config.get<{
      host: string;
      port: number;
      protocol: string;
      apiKey: string;
    }>('typesense')!;
    this.baseUrl = `${ts.protocol}://${ts.host}:${ts.port}`;
    this.apiKey = ts.apiKey;
  }

  async multiSearch(
    searches: TypesenseSearch[],
    collection = TYPESENSE_JOBS_COLLECTION,
  ): Promise<TypesenseSearchResult[]> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/multi_search`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-TYPESENSE-API-KEY': this.apiKey,
        },
        body: JSON.stringify({
          searches: searches.map((s) => ({ collection, ...s })),
        }),
        signal: AbortSignal.timeout(8000),
      });
    } catch (error) {
      this.logger.warn(`Typesense unreachable: ${(error as Error).message}`);
      throw new ServiceUnavailableException(UNAVAILABLE);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      this.logger.warn(`Typesense ${res.status}: ${text.slice(0, 200)}`);
      throw new ServiceUnavailableException(UNAVAILABLE);
    }
    const body = (await res.json()) as { results: TypesenseSearchResult[] };
    for (const r of body.results) {
      if (r.error) {
        // 404 = collection not created yet (collector has not run): treat as empty.
        if (r.code === 404) return searches.map(() => ({ found: 0, hits: [] }));
        this.logger.warn(`Typesense search error: ${r.error}`);
        throw new ServiceUnavailableException(UNAVAILABLE);
      }
    }
    return body.results;
  }

  async health(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/health`, {
        signal: AbortSignal.timeout(2000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }
}
