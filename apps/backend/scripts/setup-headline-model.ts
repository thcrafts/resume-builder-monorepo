/*
 * Local headline model: downloads the encoder and builds its reference
 * embeddings under .dev/headline-models.
 *
 *   headline:setup              full setup in the foreground
 *   headline:setup --check      verify only, never download (doctor)
 *   headline:setup --startup    backend prestart: returns at once; anything
 *                               missing is prepared by a background process
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, openSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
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
  referenceDataVersion,
} from '../src/resumes/headline/semantic-model';

import {
  TITLE_REFERENCE_FILE,
  createTitleReferenceFile,
  readTitleReferences,
  titleReferenceVersion,
} from '../src/resumes/headline/semantic-title';

const READY_STAMP = resolve(MODEL_DIRECTORY, '.ready.json');
const FAILED_MARK = resolve(MODEL_DIRECTORY, '.setup-failed.json');
const RUNNING_MARK = resolve(MODEL_DIRECTORY, '.setup-running');
const SETUP_LOG = resolve(MODEL_DIRECTORY, 'setup.log');
/** After a failed background setup, starts skip the network this long. */
const RETRY_AFTER_MS = 60 * 60 * 1000;
/** Per file; the background and explicit setups never block a start. */
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;

const args = new Set(process.argv.slice(2));
const checkOnly = args.has('--check');
const startup = args.has('--startup') && !checkOnly;
const background = args.has('--background');

const checksum = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');

const modelPath = (file: string) =>
  resolve(MODEL_DIRECTORY, SEMANTIC_MODEL, file);

/** What a finished setup looks like: versions plus each file's size/time. */
async function expectedStamp() {
  const files: Record<string, string | null> = {};
  for (const path of [
    ...Object.keys(MODEL_FILES).map(modelPath),
    REFERENCE_FILE,
    TITLE_REFERENCE_FILE,
  ]) {
    const info = await stat(path).catch(() => undefined);
    files[path] = info ? `${info.size}:${Math.round(info.mtimeMs)}` : null;
  }
  return JSON.stringify({
    model: `${SEMANTIC_MODEL}@${MODEL_REVISION}`,
    references: referenceDataVersion(),
    titles: titleReferenceVersion(),
    files,
  });
}

/** Fast: no hashing of the model, no reading of the embeddings. */
async function isReady(): Promise<boolean> {
  const stamp = await readFile(READY_STAMP, 'utf8').catch(() => '');
  return !!stamp && stamp === (await expectedStamp());
}

/** Download with a resumable .part file and a checksum check. */
async function download(file: string, expected: string): Promise<void> {
  const path = modelPath(file);
  const part = `${path}.part`;
  await mkdir(dirname(path), { recursive: true });
  const have = (await stat(part).catch(() => undefined))?.size ?? 0;
  console.log(
    `[headline] Downloading ${file}${have ? ` (resuming at ${have} bytes)` : ''}`,
  );
  const response = await fetch(
    `https://huggingface.co/${SEMANTIC_MODEL}/resolve/${MODEL_REVISION}/${file}`,
    {
      headers: have ? { Range: `bytes=${have}-` } : {},
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    },
  );
  if (!response.ok || !response.body)
    throw new Error(`Model download failed: HTTP ${response.status} (${file})`);
  // 206 continues the partial file; 200 means the server sent it all again.
  const out = createWriteStream(part, {
    flags: response.status === 206 ? 'a' : 'w',
  });
  try {
    for await (const chunk of response.body as AsyncIterable<Uint8Array>)
      if (!out.write(chunk))
        await new Promise<void>((done) => out.once('drain', () => done()));
  } finally {
    await new Promise<void>((done, fail) =>
      out.end((error?: Error | null) => (error ? fail(error) : done())),
    );
  }
  const bytes = await readFile(part);
  if (checksum(bytes) !== expected) {
    await rm(part, { force: true });
    throw new Error(`Incorrect model checksum: ${file}`);
  }
  await rename(part, path);
}

async function setup() {
  for (const [file, expected] of Object.entries(MODEL_FILES)) {
    const existing = await readFile(modelPath(file)).catch(() => undefined);
    if (existing && checksum(existing) === expected) continue;
    if (checkOnly)
      throw new Error(`Missing or invalid local model file: ${file}`);
    await download(file, expected);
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
  await writeFile(READY_STAMP, await expectedStamp());
  await rm(FAILED_MARK, { force: true });
  console.log('[headline] Local model and reference embeddings ready.');
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** backend prestart: never waits on the network or on CPU-heavy setup. */
async function startupCheck() {
  if (await isReady()) return;
  const running = Number(await readFile(RUNNING_MARK, 'utf8').catch(() => ''));
  if (running && alive(running)) {
    console.log(
      `[headline] Local model setup is still running in the background (log: ${SETUP_LOG}).`,
    );
    return;
  }
  const failed = JSON.parse(
    await readFile(FAILED_MARK, 'utf8').catch(() => '{}'),
  ) as { at?: number; message?: string };
  if (failed.at && Date.now() - failed.at < RETRY_AFTER_MS) {
    console.warn(
      `[headline] Local model unavailable (${failed.message ?? 'setup failed'}); headlines use the rules. It is retried within the hour, or now with: npm run headline:setup -w resume-builder-backend`,
    );
    return;
  }
  await mkdir(MODEL_DIRECTORY, { recursive: true });
  const log = openSync(SETUP_LOG, 'w');
  const child = spawn(
    process.execPath,
    [
      require.resolve('ts-node/dist/bin.js'),
      // @resume-builder/shared from source: its build may not exist yet.
      '-r',
      'tsconfig-paths/register',
      '--transpile-only',
      __filename,
      '--background',
    ],
    {
      cwd: resolve(__dirname, '..'),
      detached: true,
      stdio: ['ignore', log, log],
      windowsHide: true,
    },
  );
  child.unref();
  console.log(
    `[headline] Preparing the local model in the background (log: ${SETUP_LOG}). Headlines use the rules until it is ready.`,
  );
}

async function backgroundSetup() {
  await mkdir(MODEL_DIRECTORY, { recursive: true });
  await writeFile(RUNNING_MARK, String(process.pid));
  try {
    await setup();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await writeFile(FAILED_MARK, JSON.stringify({ at: Date.now(), message }));
    throw error;
  } finally {
    await rm(RUNNING_MARK, { force: true });
  }
}

async function check() {
  if (await isReady()) console.log('[headline] Local model ready.');
  else await setup();
}

(startup
  ? startupCheck()
  : background
    ? backgroundSetup()
    : checkOnly
      ? check()
      : setup()
).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  if (startup) {
    // A start must never fail because of the optional model.
    console.warn(`[headline] Local model check failed: ${message}`);
    return;
  }
  console.error('[headline] Setup failed:', message);
  process.exitCode = 1;
});
