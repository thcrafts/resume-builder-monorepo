import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  MODEL_DIRECTORY,
  MODEL_FILES,
  MODEL_REVISION,
  REFERENCE_FILE,
  SEMANTIC_MODEL,
  type EncodeSentences,
  createReferenceFile,
  loadSemanticEncoder,
  readReferenceVectors,
} from '../src/resumes/headline/semantic-model';

import {
  TITLE_REFERENCE_FILE,
  createTitleReferenceFile,
  readTitleReferences,
} from '../src/resumes/headline/semantic-title';

const checksum = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');

const args = new Set(process.argv.slice(2));
const checkOnly = args.has('--check');
const startup = args.has('--startup') && !checkOnly;

async function setup() {
  // A missing model must not leave the normal development startup waiting on
  // unreliable connectivity. Explicit setup can take longer on slow networks.
  const startupDownloadSignal = startup
    ? AbortSignal.timeout(30_000)
    : undefined;
  for (const [file, expected] of Object.entries(MODEL_FILES)) {
    const path = resolve(MODEL_DIRECTORY, SEMANTIC_MODEL, file);
    const existing = await readFile(path).catch(() => undefined);
    if (existing && checksum(existing) === expected) continue;
    if (checkOnly)
      throw new Error(`Missing or invalid local model file: ${file}`);
    console.log(`[headline] Downloading ${file}`);
    const response = await fetch(
      `https://huggingface.co/${SEMANTIC_MODEL}/resolve/${MODEL_REVISION}/${file}`,
      {
        signal: startupDownloadSignal ?? AbortSignal.timeout(120_000),
      },
    );
    if (!response.ok)
      throw new Error(
        `Model download failed: HTTP ${response.status} (${file})`,
      );
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (checksum(bytes) !== expected)
      throw new Error(`Incorrect model checksum: ${file}`);
    await mkdir(dirname(path), { recursive: true });
    const temporary = `${path}.${process.pid}.tmp`;
    try {
      await writeFile(temporary, bytes);
      await rename(temporary, path);
    } finally {
      await rm(temporary, { force: true });
    }
  }
  const indexes = [
    {
      label: 'technical work',
      file: REFERENCE_FILE,
      check: readReferenceVectors,
      build: createReferenceFile,
    },
    {
      label: 'occupation titles and work',
      file: TITLE_REFERENCE_FILE,
      check: readTitleReferences,
      build: (encode: EncodeSentences) =>
        createTitleReferenceFile(encode, (completed, total) =>
          console.log(
            `[headline] Prepared ${completed}/${total} occupational references.`,
          ),
        ),
    },
  ];
  let encoder: Awaited<ReturnType<typeof loadSemanticEncoder>> | undefined;
  for (const index of indexes) {
    try {
      await index.check();
      continue;
    } catch (error) {
      if (checkOnly) throw error;
      console.log(
        `[headline] Computing ${index.label} reference embeddings on CPU (one-time setup).`,
      );
    }
    encoder ??= await loadSemanticEncoder();
    const temporary = `${index.file}.${process.pid}.tmp`;
    try {
      await writeFile(temporary, await index.build(encoder));
      await rename(temporary, index.file);
    } finally {
      await rm(temporary, { force: true });
    }
  }
  console.log('[headline] Local model and reference embeddings ready.');
}

setup().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  if (startup) {
    console.warn(`[headline] Local semantic matching unavailable: ${message}`);
    console.warn(
      '[headline] Continuing with deterministic headline rules. Run npm run headline:setup -w resume-builder-backend to retry.',
    );
    return;
  }
  console.error('[headline] Setup failed:', message);
  process.exitCode = 1;
});
