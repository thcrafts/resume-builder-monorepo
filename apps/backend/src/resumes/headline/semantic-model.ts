import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  SEMANTIC_NEGATIVES,
  SEMANTIC_SAMPLES,
  SPECIALTY_NEGATIVES,
} from './semantic-samples';

export const SEMANTIC_MODEL = 'Xenova/all-MiniLM-L6-v2';
export const MODEL_REVISION = '751bff3';
export const MODEL_DIRECTORY = resolve(
  __dirname,
  '../../../.dev/headline-models',
);
export const REFERENCE_FILE = resolve(
  MODEL_DIRECTORY,
  'reference-embeddings.json',
);
export const MODEL_FILES = {
  'config.json':
    '7135149f7cffa1a573466c6e4d8423ed73b62fd2332c575bf738a0d033f70df7',
  'tokenizer.json':
    'da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0',
  'tokenizer_config.json':
    '9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3',
  'onnx/model_quantized.onnx':
    'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1',
};

export const VECTOR_DIMENSIONS = 384;
export type Vector = readonly number[] | Float32Array;

export function cosineSimilarity(left: Vector, right: Vector): number {
  // Embedding vectors are normalized during inference.
  let score = 0;
  for (let index = 0; index < left.length; index++)
    score += left[index] * right[index];
  return score;
}
export type EncodeSentences = (
  sentences: string[],
  signal?: AbortSignal,
) => Promise<Vector[]>;

const referenceSamples = [
  ...Object.entries(SEMANTIC_SAMPLES).flatMap(([specialty, texts]) =>
    texts.map((text) => ({ specialty, text, negative: false })),
  ),
  ...Object.entries(SPECIALTY_NEGATIVES).flatMap(([specialty, texts]) =>
    texts.map((text) => ({ specialty, text, negative: true })),
  ),
  ...SEMANTIC_NEGATIVES.map((text) => ({
    specialty: '*',
    text,
    negative: true,
  })),
];

export interface ReferenceVector {
  specialty: string;
  negative: boolean;
  vector: Vector;
}

const referenceVersion = createHash('sha256')
  .update(
    JSON.stringify([SEMANTIC_MODEL, MODEL_REVISION, 'q8', referenceSamples]),
  )
  .digest('hex');

/** Changes whenever the technical reference embeddings must be rebuilt. */
export function referenceDataVersion(): string {
  return referenceVersion;
}

/** Only the explicitly provisioned local model is usable during generation. */
export async function loadSemanticEncoder(): Promise<EncodeSentences> {
  const { env, pipeline } = await import('@huggingface/transformers');
  env.localModelPath = MODEL_DIRECTORY;
  env.allowRemoteModels = false;
  const extractor = await pipeline('feature-extraction', SEMANTIC_MODEL, {
    device: 'cpu',
    dtype: 'q8',
    local_files_only: true,
    session_options: { intraOpNumThreads: 1, interOpNumThreads: 1 },
  });
  return async (sentences, signal) => {
    const vectors: Vector[] = [];
    // Avoid padding every sentence to the longest sentence in a large batch.
    for (let start = 0; start < sentences.length; start += 16) {
      signal?.throwIfAborted();
      const tensor = await extractor(sentences.slice(start, start + 16), {
        pooling: 'mean',
        normalize: true,
      });
      vectors.push(...(tensor.tolist() as number[][]));
    }
    return vectors;
  };
}

export async function createReferenceFile(
  encode: EncodeSentences,
): Promise<string> {
  const vectors = await encode(referenceSamples.map(({ text }) => text));
  return JSON.stringify({ version: referenceVersion, vectors });
}

export async function readReferenceVectors(): Promise<ReferenceVector[]> {
  const { version, vectors } = JSON.parse(
    await readFile(REFERENCE_FILE, 'utf8'),
  ) as {
    version?: string;
    vectors?: number[][];
  };
  if (
    version !== referenceVersion ||
    vectors?.length !== referenceSamples.length ||
    vectors.some(
      (vector) =>
        vector.length !== VECTOR_DIMENSIONS || !vector.every(Number.isFinite),
    )
  ) {
    throw new Error(
      'Headline reference embeddings are missing or stale. Run npm run headline:setup -w resume-builder-backend.',
    );
  }
  return referenceSamples.map(({ specialty, negative }, index) => ({
    specialty,
    negative,
    vector: vectors[index],
  }));
}
