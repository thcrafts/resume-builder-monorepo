import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  MODEL_DIRECTORY,
  MODEL_FILES,
  MODEL_REVISION,
  REFERENCE_FILE,
  SEMANTIC_MODEL,
  createReferenceFile,
  loadSemanticEncoder,
  readReferenceVectors,
} from '../src/resumes/headline/semantic-model';

const checksum = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');

async function setup() {
  for (const [file, expected] of Object.entries(MODEL_FILES)) {
    const path = resolve(MODEL_DIRECTORY, SEMANTIC_MODEL, file);
    const existing = await readFile(path).catch(() => undefined);
    if (existing && checksum(existing) === expected) continue;
    console.log(`[headline] Downloading ${file}`);
    const response = await fetch(
      `https://huggingface.co/${SEMANTIC_MODEL}/resolve/${MODEL_REVISION}/${file}`,
      {
        signal: AbortSignal.timeout(120_000),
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
  try {
    await readReferenceVectors();
    console.log('[headline] Local model and reference embeddings ready.');
    return;
  } catch {
    console.log('[headline] Computing reference embeddings on CPU.');
  }
  const encode = await loadSemanticEncoder();
  const temporary = `${REFERENCE_FILE}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, await createReferenceFile(encode));
    await rename(temporary, REFERENCE_FILE);
  } finally {
    await rm(temporary, { force: true });
  }
  console.log('[headline] Local model and reference embeddings ready.');
}

setup().catch((error: unknown) => {
  console.error(
    '[headline] Setup failed:',
    error instanceof Error ? error.message : error,
  );
  process.exitCode = 1;
});
