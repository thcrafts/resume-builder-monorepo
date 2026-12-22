import {
  loadSemanticEncoder,
  readReferenceVectors,
  type EncodeSentences,
  type ReferenceVector,
  type Vector,
} from './semantic-model';
import { SEMANTIC_SAMPLES } from './semantic-samples';

export interface SemanticEvidence {
  /** The original work statement is retained as the evidence identity. */
  matches: ReadonlyMap<string, ReadonlySet<string>>;
  representatives: ReadonlyMap<string, string>;
}

export interface SemanticWorkStatement {
  source: string;
  text: string;
}

export type SemanticStatus =
  | 'used'
  | 'skipped'
  | 'unavailable'
  | 'busy'
  | 'timeout'
  | 'error';

export interface SemanticResult {
  status: SemanticStatus;
  evidence?: SemanticEvidence;
  summaryStatements?: number;
}

export type MatchSemanticEvidence = (
  statements: readonly SemanticWorkStatement[],
  specialties: readonly string[],
  summary?: string,
) => Promise<SemanticResult>;

function cosineSimilarity(left: Vector, right: Vector): number {
  // The encoder normalizes each vector, so the dot product is cosine similarity.
  let score = 0;
  for (let index = 0; index < left.length; index++)
    score += left[index] * right[index];
  return score;
}

export function semanticScores(
  specialty: string,
  vector: Vector,
  references: readonly ReferenceVector[],
) {
  let positive = -1;
  let negative = -1;
  for (const reference of references) {
    if (reference.specialty !== specialty && reference.specialty !== '*')
      continue;
    const score = cosineSimilarity(vector, reference.vector);
    if (reference.negative) negative = Math.max(negative, score);
    else positive = Math.max(positive, score);
  }
  return { positive, negative, margin: positive - negative };
}

// The thresholds are validated against held-out examples in headline:evaluate.
const MIN_SIMILARITY = 0.45;
const MIN_MARGIN = 0.12;
const DUPLICATE_SIMILARITY = 0.92;

export function acceptsSemanticMatch(
  scores: ReturnType<typeof semanticScores>,
): boolean {
  return scores.positive >= MIN_SIMILARITY && scores.margin >= MIN_MARGIN;
}

type SemanticResources = {
  encode: EncodeSentences;
  references: ReferenceVector[];
};

/** One CPU session and at most one active inference per server process. */
export class SemanticMatcher {
  private resources?: Promise<SemanticResources>;
  private busy = false;

  constructor(
    private readonly load = async (): Promise<SemanticResources> => {
      const references = await readReferenceVectors();
      return { references, encode: await loadSemanticEncoder() };
    },
    private readonly deadlineMs = 500,
  ) {}

  async match(
    statements: readonly SemanticWorkStatement[],
    specialties: readonly string[],
    summary?: string,
  ): Promise<SemanticResult> {
    const unique = [
      ...new Map(
        statements.map((statement) => [
          statement.source.trim().toLowerCase(),
          statement,
        ]),
      ).values(),
    ];
    const relevant = [...new Set(specialties)].filter(
      (id) => SEMANTIC_SAMPLES[id],
    );
    if (!unique.length || !relevant.length) return { status: 'skipped' };
    if (this.busy) return { status: 'busy' };
    this.busy = true;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const work = this.doMatch(
      unique,
      relevant,
      summary,
      controller.signal,
    ).finally(() => {
      this.busy = false;
      clearTimeout(timer);
    });
    const deadline = new Promise<SemanticResult>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve({ status: 'timeout' });
      }, this.deadlineMs);
    });
    return Promise.race([work, deadline]);
  }

  private async doMatch(
    statements: SemanticWorkStatement[],
    specialties: string[],
    summary: string | undefined,
    signal: AbortSignal,
  ): Promise<SemanticResult> {
    let resources: SemanticResources;
    try {
      this.resources ??= this.load().catch((error: unknown) => {
        this.resources = undefined;
        throw error;
      });
      resources = await this.resources;
    } catch {
      return { status: 'unavailable' };
    }
    try {
      if (signal.aborted) return { status: 'timeout' };
      const summaryStatements = (summary ?? '')
        .split(/\r?\n|(?<=[.!?])\s+/)
        .map((text) => text.trim())
        .filter(
          (text) =>
            text.split(/\s+/).length >= 3 &&
            !/\b(?:never|did not|didn't|no (?:\w+ ){0,3}experience|not involved|not responsible|aspiring|learning (?:about|to)|studying|seeking to|planning to|would like to)\b/i.test(
              text,
            ),
        );
      const vectors = await resources.encode(
        [...statements.map(({ text }) => text), ...summaryStatements],
        signal,
      );
      if (signal.aborted) return { status: 'timeout' };
      const summaryVectors = vectors.slice(statements.length);
      const supportingSummaries = new Map(
        specialties.map((specialty) => [
          specialty,
          summaryVectors.filter((vector) =>
            acceptsSemanticMatch(
              semanticScores(specialty, vector, resources.references),
            ),
          ),
        ]),
      );
      const matches = new Map<string, Set<string>>();
      const representatives = new Map<string, string>();
      for (const [index, { source: statement }] of statements.entries()) {
        const vector = vectors[index];
        const duplicate = vectors
          .slice(0, index)
          .findIndex(
            (previous) =>
              cosineSimilarity(previous, vector) >= DUPLICATE_SIMILARITY,
          );
        if (duplicate >= 0) {
          const earlier = statements[duplicate].source;
          representatives.set(
            statement,
            representatives.get(earlier) ?? earlier,
          );
        }
        for (const specialty of specialties) {
          const scores = semanticScores(
            specialty,
            vector,
            resources.references,
          );
          // A summary can clarify an applied achievement that already favors
          // the specialty's positive examples. It never supplies a work item
          // or overrides a conflicting negative match.
          if (!acceptsSemanticMatch(scores)) {
            const corroborated =
              scores.margin >= MIN_MARGIN &&
              (supportingSummaries.get(specialty) ?? []).some((context) => {
                const positive = cosineSimilarity(vector, context);
                return acceptsSemanticMatch({
                  positive,
                  negative: scores.negative,
                  margin: positive - scores.negative,
                });
              });
            if (!corroborated) continue;
          }
          let supported = matches.get(specialty);
          if (!supported) matches.set(specialty, (supported = new Set()));
          supported.add(statement);
        }
      }
      return {
        status: 'used',
        evidence: { matches, representatives },
        summaryStatements: summaryStatements.length,
      };
    } catch {
      return { status: signal.aborted ? 'timeout' : 'error' };
    }
  }
}

const matcher = new SemanticMatcher();
export const matchSemanticEvidence: MatchSemanticEvidence = (
  statements,
  specialties,
  summary,
) => matcher.match(statements, specialties, summary);
