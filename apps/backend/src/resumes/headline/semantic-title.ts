import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  candidateFromOccupation,
  distinctCandidates,
  equivalentOccupations,
  occupationalDataVersion,
  occupationalRecords,
  sameOccupationalFamily,
  sameOccupationalGroup,
  technicalTitleReferences,
  type TitleCandidate,
} from './occupation-catalog';
import { SEMANTIC_SAMPLES } from './semantic-samples';
import {
  cosineSimilarity,
  MODEL_DIRECTORY,
  MODEL_REVISION,
  SEMANTIC_MODEL,
  VECTOR_DIMENSIONS,
  type EncodeSentences,
  type Vector,
} from './semantic-model';

export const TITLE_REFERENCE_FILE = resolve(
  MODEL_DIRECTORY,
  'occupation-embeddings.bin',
);
// Keep title and applied-work similarity independently calibrated. Short job
// titles and long experience statements have different score distributions.
const MIN_TITLE_SIMILARITY = 0.48;
const TITLE_CANDIDATE_WINDOW = 0.1;
const MIN_OCCUPATION_SIMILARITY = 0.44;
const MIN_OCCUPATION_MARGIN = 0.06;
const REFERENCES_PER_TITLE = 8;

interface TitleReference {
  candidate: TitleCandidate;
  title: Vector;
  work: Vector[];
}

export interface OccupationIndex {
  references: TitleReference[];
  byId: Map<string, TitleReference>;
  neighbours: Map<string, TitleReference[]>;
}

let definitions: { candidates: TitleCandidate[]; version: Buffer } | undefined;
function indexDefinitions() {
  if (definitions) return definitions;
  const technical = technicalTitleReferences();
  const candidates = [
    ...technical,
    ...occupationalRecords().map(
      (record): TitleCandidate => ({
        id: record.id,
        title: record.title,
        occupation: record,
        similarity: 1,
      }),
    ),
  ];
  const version = createHash('sha256')
    .update(
      JSON.stringify([
        SEMANTIC_MODEL,
        MODEL_REVISION,
        'q8-occupation-v2',
        occupationalDataVersion(),
        technical.map(({ id, title }) => [id, title]),
        SEMANTIC_SAMPLES,
      ]),
    )
    .digest();
  definitions = { candidates, version };
  return definitions;
}

/** Changes whenever the occupation reference embeddings must be rebuilt. */
export function titleReferenceVersion(): string {
  return indexDefinitions().version.toString('hex');
}

function referenceTexts(candidate: TitleCandidate): string[] {
  const record = candidate.occupation;
  const samples = candidate.role?.primary
    ? SEMANTIC_SAMPLES[candidate.role.primary.id]
    : undefined;
  const description = record?.description || samples?.[0] || candidate.title;
  const sentences = description
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => sentence.split(/\s+/).length >= 4)
    .slice(0, 3);
  const terms = new Set(
    (candidate.title + ' ' + description).toLowerCase().match(/[a-z]{4,}/g) ??
      [],
  );
  const tasks = (record?.tasks ?? samples ?? [])
    .filter((task) => task.split(/\s+/).length >= 3)
    .map((task) => {
      const words = task.toLowerCase().match(/[a-z]{4,}/g) ?? [];
      return {
        task,
        relevance:
          words.filter((word) => terms.has(word)).length /
          Math.sqrt(Math.max(1, words.length)),
      };
    })
    .sort((a, b) => b.relevance - a.relevance)
    .slice(0, 3)
    .map(({ task }) => task);
  const work = [description, ...sentences, ...tasks].map((text) =>
    text.slice(0, 700),
  );
  while (work.length < REFERENCES_PER_TITLE - 1)
    work.push(description.slice(0, 700));
  return [candidate.title, ...work];
}

/** Store normalized float32 vectors in a compact binary cache. The title
 * index is loaded only when an unresolved or nontechnical occupation needs it. */
export async function createTitleReferenceFile(
  encode: EncodeSentences,
  onProgress?: (completed: number, total: number) => void,
): Promise<Buffer> {
  const { candidates, version } = indexDefinitions();
  const buffer = Buffer.alloc(
    version.length +
      candidates.length * REFERENCES_PER_TITLE * VECTOR_DIMENSIONS * 4,
  );
  version.copy(buffer);
  const output = new Float32Array(
    buffer.buffer,
    buffer.byteOffset + version.length,
  );
  for (let start = 0; start < candidates.length; start += 128) {
    const batch = candidates.slice(start, start + 128);
    const texts = batch.flatMap(referenceTexts);
    const unique = [...new Set(texts)].sort((a, b) => a.length - b.length);
    const vectors = await encode(unique);
    if (
      vectors.length !== unique.length ||
      vectors.some((vector) => vector.length !== VECTOR_DIMENSIONS)
    )
      throw new Error('Invalid occupational embedding output');
    const encoded = new Map(
      unique.map((text, index) => [text, vectors[index]]),
    );
    for (const [index, text] of texts.entries())
      output.set(
        encoded.get(text)!,
        (start * REFERENCES_PER_TITLE + index) * VECTOR_DIMENSIONS,
      );
    const completed = start + batch.length;
    if (completed % 512 === 0 || completed === candidates.length)
      onProgress?.(completed, candidates.length);
  }
  return buffer;
}

export async function readTitleReferences(): Promise<OccupationIndex> {
  const { candidates, version } = indexDefinitions();
  const buffer = await readFile(TITLE_REFERENCE_FILE);
  if (
    buffer.length !==
      version.length +
        candidates.length * REFERENCES_PER_TITLE * VECTOR_DIMENSIONS * 4 ||
    !buffer.subarray(0, version.length).equals(version)
  )
    throw new Error(
      'Occupational reference embeddings missing or stale. Run headline:setup.',
    );
  const data = new Float32Array(
    buffer.buffer,
    buffer.byteOffset + version.length,
  );
  if (!data.every(Number.isFinite))
    throw new Error('Invalid occupational reference embeddings');
  const references = candidates.map((candidate, index): TitleReference => {
    const offset = index * REFERENCES_PER_TITLE * VECTOR_DIMENSIONS;
    return {
      candidate,
      title: data.subarray(offset, offset + VECTOR_DIMENSIONS),
      work: Array.from({ length: REFERENCES_PER_TITLE - 1 }, (_, i) =>
        data.subarray(
          offset + (i + 1) * VECTOR_DIMENSIONS,
          offset + (i + 2) * VECTOR_DIMENSIONS,
        ),
      ),
    };
  });
  return {
    references,
    byId: new Map(
      references.map((reference) => [reference.candidate.id, reference]),
    ),
    neighbours: new Map(),
  };
}

export function rankSemanticTitles(
  index: OccupationIndex,
  queries: readonly Vector[],
): TitleCandidate[] {
  if (!queries.length) return [];
  const scored = index.references
    .map(({ candidate, title }) => ({
      ...candidate,
      similarity: Math.max(
        ...queries.map((query) => cosineSimilarity(query, title)),
      ),
    }))
    .filter(({ similarity }) => similarity >= MIN_TITLE_SIMILARITY)
    .sort((a, b) => b.similarity - a.similarity);
  if (!scored.length) return [];
  return distinctCandidates(
    scored
      .filter(
        ({ similarity }) =>
          similarity >= scored[0].similarity - TITLE_CANDIDATE_WINDOW,
      )
      .map((candidate) =>
        candidate.occupation
          ? candidateFromOccupation(candidate.occupation, candidate.similarity)
          : candidate,
      ),
  ).slice(0, 6);
}

function workSimilarity(vector: Vector, reference: TitleReference): number {
  return Math.max(
    ...reference.work.map((work) => cosineSimilarity(vector, work)),
  );
}

/** Compare to neighbouring occupations as well as generic irrelevant work.
 * The title's similarity never counts as evidence of the candidate's skills. */
export function occupationEvidenceScorer(
  index: OccupationIndex,
  candidate: TitleCandidate,
  alternatives: readonly TitleCandidate[],
  negatives: readonly Vector[],
) {
  const reference = index.byId.get(candidate.id);
  if (!reference) return () => ({ strong: false, compatible: false });
  const positiveIds = new Set([
    candidate.id,
    ...(candidate.occupation
      ? equivalentOccupations(candidate.occupation).map(({ id }) => id)
      : []),
  ]);
  const positives = [...positiveIds].flatMap((id) => index.byId.get(id) ?? []);
  const relevantRival = (other: TitleReference) =>
    !positiveIds.has(other.candidate.id) &&
    !sameOccupationalFamily(candidate.occupation, other.candidate.occupation);
  const competing = alternatives.flatMap((alternative) => {
    const other = index.byId.get(alternative.id);
    return other && relevantRival(other) ? [other] : [];
  });
  let neighbours = index.neighbours.get(candidate.id);
  if (!neighbours) {
    neighbours = index.references
      .filter(
        (other) =>
          relevantRival(other) &&
          !sameOccupationalGroup(
            candidate.occupation,
            other.candidate.occupation,
          ),
      )
      .map((other) => ({
        other,
        similarity: cosineSimilarity(reference.title, other.title),
      }))
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, 3)
      .map(({ other }) => other);
    index.neighbours.set(candidate.id, neighbours);
  }
  const rivals = [...new Set([...competing, ...neighbours])];
  const positiveSimilarity = (vector: Vector) =>
    Math.max(...positives.map((item) => workSimilarity(vector, item)));
  return (statement: Vector, summaries: readonly Vector[]) => {
    const direct = positiveSimilarity(statement);
    const genericNegative = Math.max(
      -1,
      ...negatives.map((vector) => cosineSimilarity(statement, vector)),
    );
    const rival = Math.max(
      -1,
      ...rivals.map((other) => workSimilarity(statement, other)),
    );
    const positive = Math.max(
      direct,
      ...summaries
        .filter(
          (summary) =>
            positiveSimilarity(summary) >= MIN_OCCUPATION_SIMILARITY &&
            direct >= MIN_OCCUPATION_SIMILARITY - MIN_OCCUPATION_MARGIN,
        )
        .map((summary) => cosineSimilarity(statement, summary)),
    );
    const supported =
      positive >= MIN_OCCUPATION_SIMILARITY &&
      positive - genericNegative >= MIN_OCCUPATION_MARGIN;
    return {
      strong: supported && direct - rival >= MIN_OCCUPATION_MARGIN,
      // Work shared by neighboring occupations can corroborate a distinct,
      // strongly supported achievement, but cannot establish the role alone.
      compatible: supported && direct >= rival - 0.04,
    };
  };
}
