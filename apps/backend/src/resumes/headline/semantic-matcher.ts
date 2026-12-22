import {
  cosineSimilarity,
  loadSemanticEncoder,
  readReferenceVectors,
  type EncodeSentences,
  type ReferenceVector,
  type Vector,
} from './semantic-model';
import { SEMANTIC_SAMPLES } from './semantic-samples';
import { COMPOSITE_SPECIALTIES } from './catalog';
import type { TitleCandidate } from './occupation-catalog';
import {
  occupationEvidenceScorer,
  rankSemanticTitles,
  readTitleReferences,
  type OccupationIndex,
} from './semantic-title';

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

export interface TitleSemanticResult extends SemanticResult {
  candidates?: TitleCandidate[];
}

function uniqueStatements(
  statements: readonly SemanticWorkStatement[],
): SemanticWorkStatement[] {
  return [
    ...new Map(
      statements.map((statement) => [
        statement.source.trim().toLowerCase(),
        statement,
      ]),
    ).values(),
  ];
}

function summaryWork(summary?: string): string[] {
  return (summary ?? '')
    .split(/\r?\n|(?<=[.!?])\s+/)
    .map((text) => text.trim())
    .filter(
      (text) =>
        text.split(/\s+/).length >= 3 &&
        !/\b(?:never|did not|didn't|no (?:\w+ ){0,3}experience|not involved|not responsible|aspiring|learning (?:about|to)|studying|seeking to|planning to|would like to)\b/i.test(
          text,
        ),
    );
}

function matchEncoded(
  statements: SemanticWorkStatement[],
  vectors: Vector[],
  summaries: Vector[],
  specialties: readonly string[],
  references: ReferenceVector[],
) {
  const supportingSummaries = new Map(
    specialties.map((specialty) => [
      specialty,
      summaries.filter((vector) =>
        acceptsSemanticMatch(semanticScores(specialty, vector, references)),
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
      representatives.set(statement, representatives.get(earlier) ?? earlier);
    }
    for (const specialty of specialties) {
      const scores = semanticScores(specialty, vector, references);
      // Summary context corroborates actual achievements and cannot override
      // a conflicting negative match or supply a new work statement.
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
  return { matches, representatives };
}

function candidateSpecialties(candidates: readonly TitleCandidate[]): string[] {
  const ids = new Set<string>();
  for (const { role } of candidates) {
    if (!role) continue;
    const specialties = [
      ...role.specialties,
      ...(role.primary ? [role.primary] : []),
    ];
    for (const specialty of specialties)
      for (const id of COMPOSITE_SPECIALTIES[specialty.id] ?? [specialty.id])
        ids.add(id);
    if (role.occupation === 'software-testing') {
      ids.add('qa');
      if (role.testing?.automation) ids.add('qa-automation');
      if (role.testing?.manual) ids.add('manual-qa');
    }
  }
  return [...ids].filter((id) => SEMANTIC_SAMPLES[id]);
}

/** One model session, one active inference, and a shared deadline for title
 * classification and the accompanying evidence evaluation. */
export class SemanticMatcher {
  private resources?: Promise<SemanticResources>;
  private occupationIndex?: Promise<OccupationIndex | undefined>;
  private busy = false;

  constructor(
    private readonly load = async (): Promise<SemanticResources> => {
      const references = await readReferenceVectors();
      return { references, encode: await loadSemanticEncoder() };
    },
    private readonly deadlineMs = 500,
    private readonly loadOccupationIndex = readTitleReferences,
  ) {}

  private async run<T extends SemanticResult>(
    operation: (
      resources: SemanticResources,
      signal: AbortSignal,
    ) => Promise<T>,
  ): Promise<T | SemanticResult> {
    if (this.busy) return { status: 'busy' };
    this.busy = true;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const work = (async (): Promise<T | SemanticResult> => {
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
        if (controller.signal.aborted) return { status: 'timeout' };
        return await operation(resources, controller.signal);
      } catch {
        return { status: controller.signal.aborted ? 'timeout' : 'error' };
      }
    })().finally(() => {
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

  async match(
    statements: readonly SemanticWorkStatement[],
    specialties: readonly string[],
    summary?: string,
  ): Promise<SemanticResult> {
    const unique = uniqueStatements(statements);
    const relevant = [...new Set(specialties)].filter(
      (id) => SEMANTIC_SAMPLES[id],
    );
    if (!unique.length || !relevant.length) return { status: 'skipped' };
    return this.run(async (resources, signal) => {
      const summaries = summaryWork(summary);
      const vectors = await resources.encode(
        [...unique.map(({ text }) => text), ...summaries],
        signal,
      );
      signal.throwIfAborted();
      return {
        status: 'used',
        evidence: matchEncoded(
          unique,
          vectors.slice(0, unique.length),
          vectors.slice(unique.length),
          relevant,
          resources.references,
        ),
        summaryStatements: summaries.length,
      };
    });
  }

  async classify(
    queries: readonly string[],
    candidates: readonly TitleCandidate[],
    statements: readonly SemanticWorkStatement[],
    summary?: string,
  ): Promise<TitleSemanticResult> {
    const unique = uniqueStatements(statements);
    if (!queries.length && !candidates.length) return { status: 'skipped' };
    if (this.busy) return { status: 'busy' };
    const needsIndex =
      queries.length > 0 || candidates.some(({ occupation }) => occupation);
    // Read the occupational index while the shared encoder initializes.
    const indexPromise = needsIndex
      ? (this.occupationIndex ??= this.loadOccupationIndex().catch(() => {
          this.occupationIndex = undefined;
          return undefined;
        }))
      : undefined;
    return this.run(async (resources, signal): Promise<TitleSemanticResult> => {
      const index = await indexPromise;
      if (needsIndex && !index)
        return { status: 'unavailable', candidates: [...candidates] };
      signal.throwIfAborted();
      const summaries = summaryWork(summary);
      // When classification is uncertain, embed the title, completed work,
      // and summary together and reuse the vectors for both decisions.
      const texts = [
        ...queries,
        ...unique.map(({ text }) => text),
        ...summaries,
      ];
      const vectors = texts.length ? await resources.encode(texts, signal) : [];
      signal.throwIfAborted();
      const titleVectors = vectors.slice(0, queries.length);
      const classified = candidates.length
        ? candidates.length <= 6 || !index || !titleVectors.length
          ? [...candidates]
          : candidates
              .map((candidate) => {
                const reference = index.byId.get(candidate.id);
                return {
                  ...candidate,
                  similarity: reference
                    ? Math.max(
                        ...titleVectors.map((vector) =>
                          cosineSimilarity(vector, reference.title),
                        ),
                      )
                    : candidate.similarity,
                };
              })
              .sort((a, b) => b.similarity - a.similarity)
              .slice(0, 6)
        : rankSemanticTitles(index!, titleVectors);
      const work = vectors.slice(
        queries.length,
        queries.length + unique.length,
      );
      const summaryVectors = vectors.slice(queries.length + unique.length);
      const evidence = matchEncoded(
        unique,
        work,
        summaryVectors,
        candidateSpecialties(classified),
        resources.references,
      );
      if (index && work.length) {
        const negatives = resources.references
          .filter(({ specialty, negative }) => specialty === '*' && negative)
          .map(({ vector }) => vector);
        for (const candidate of classified.filter(
          ({ occupation, role }) =>
            occupation &&
            !role?.primary &&
            !role?.authority &&
            role?.occupation !== 'software',
        )) {
          signal.throwIfAborted();
          const accepts = occupationEvidenceScorer(
            index,
            candidate,
            classified,
            negatives,
          );
          const assessments = work.map((vector) =>
            accepts(vector, summaryVectors),
          );
          const hasStrongWork = assessments.some(({ strong }) => strong);
          const accepted = unique
            .filter(
              (_, i) =>
                assessments[i].strong ||
                (hasStrongWork && assessments[i].compatible),
            )
            .map(({ source }) => source);
          if (accepted.length)
            evidence.matches.set(candidate.id, new Set(accepted));
        }
      }
      return {
        status: 'used',
        candidates: classified,
        evidence,
        summaryStatements: summaries.length,
      };
    });
  }
}

const matcher = new SemanticMatcher();
export const matchSemanticEvidence: MatchSemanticEvidence = (
  statements,
  specialties,
  summary,
) => matcher.match(statements, specialties, summary);
export const classifySemanticTitles = (
  queries: readonly string[],
  candidates: readonly TitleCandidate[],
  statements: readonly SemanticWorkStatement[],
  summary?: string,
) => matcher.classify(queries, candidates, statements, summary);
