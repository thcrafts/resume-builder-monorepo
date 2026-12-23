#!/usr/bin/env node
/**
 * Move the app's data between computers (e.g. Windows → WSL).
 *
 *   npm run db:export [-- --out <file>]
 *       Write the whole database (DATABASE_URL in apps/backend/.env) to
 *       .dev/backups/rolefit-<db>-<time>.ndjson.gz. Changes nothing.
 *
 *   npm run db:import -- <file> [--replace] [--ignore-key]
 *       Load an export into this copy's database. Refuses when the database
 *       already has data unless --replace (then it is backed up first), and
 *       when ENCRYPTION_KEY differs from the exporting copy's (stored API
 *       keys would not decrypt) unless --ignore-key.
 *
 * Both take --db-url <url> and --db <name> to use another database.
 * Guide: docs/windows-and-wsl.md
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT, sharedEnv } from './lib/env.mjs';
import {
  DumpError,
  defaultDumpName,
  exportDatabase,
  hasData,
  importDatabase,
  keyFingerprint,
  mongodb,
  verifyDump,
} from './lib/db-dump.mjs';
import { ensureInfra, infraSettings, isWin, portOpen } from './lib/infra.mjs';
import { isWsl } from './lib/wsl.mjs';

const DEFAULT_URL = 'mongodb://127.0.0.1:27017/ResumeBuilder';
const BACKUP_DIR = resolve(ROOT, '.dev', 'backups');

function parseArgs(argv) {
  const flags = new Set();
  const values = {};
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (['--out', '--db-url', '--db'].includes(arg)) values[arg.slice(2)] = argv[(i += 1)];
    else if (arg.startsWith('--')) flags.add(arg.slice(2));
    else positional.push(arg);
  }
  return { flags, values, positional };
}

const fail = (message) => {
  console.error(`\n[db] ${message}`);
  process.exit(1);
};

/** In WSL, accept a Windows path (D:\…) as typed in the Windows terminal. */
function localPath(path) {
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(path);
  if (m && isWsl()) return `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}`;
  return resolve(path);
}

/** The same file as seen from WSL (/mnt/d/…), for the Windows → WSL step. */
function wslPathOf(path) {
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(path);
  return m ? `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}` : null;
}

function databaseName(url, override) {
  if (override) return override;
  try {
    const name = new URL(url.replace(/^mongodb(\+srv)?:/, 'http:')).pathname.replace(/^\//, '');
    return decodeURIComponent(name) || 'ResumeBuilder';
  } catch {
    return 'ResumeBuilder';
  }
}

function printCounts(counts) {
  const width = Math.max(...Object.keys(counts).map((n) => n.length), 10);
  for (const [name, n] of Object.entries(counts)) console.log(`  ${name.padEnd(width)} ${n}`);
}

async function connect(url) {
  const { MongoClient } = mongodb();
  try {
    return await MongoClient.connect(url, { serverSelectionTimeoutMS: 5000 });
  } catch (error) {
    return fail(`Can't reach MongoDB at ${url} (${error.message}).`);
  }
}

async function appRunning(env) {
  return portOpen('127.0.0.1', Number(env.PORT) || 3001);
}

async function runExport({ values }) {
  const env = sharedEnv();
  const url = values['db-url'] || env.DATABASE_URL || DEFAULT_URL;
  const name = databaseName(url, values.db);
  if (await appRunning(env)) {
    console.log('[db] The app seems to be running: stop it (Ctrl+C on npm run dev) for an exact copy.');
  }
  const out = values.out ? resolve(values.out) : resolve(BACKUP_DIR, defaultDumpName(name));
  const client = await connect(url);
  try {
    const db = client.db(name);
    if (!(await hasData(db))) fail(`The database "${name}" is empty; nothing to export.`);
    console.log(`[db] exporting "${name}"…`);
    const counts = await exportDatabase(db, out, { encryptionKey: env.ENCRYPTION_KEY });
    printCounts(counts);
    console.log(`\n[db] saved ${out}`);
    const fromWsl = isWin ? wslPathOf(out) : null;
    if (fromWsl) console.log(`     (from WSL: ${fromWsl})`);
    console.log(
      '\n     It contains password hashes and encrypted API keys: keep it private and delete it after importing.' +
        '\n     To import it elsewhere: npm run db:import -- <file>  (guide: docs/windows-and-wsl.md)',
    );
  } finally {
    await client.close();
  }
}

/** Days of jobs the collector indexes when it builds a new search index (store.py). */
const REINDEX_DAYS = 45;

/**
 * The imported data comes from another computer:
 * - its jobs say "already in search", but this computer's Typesense may not
 *   have them (e.g. npm run dev ran before the import and created an empty
 *   index): flag recent jobs so the collector pushes them again;
 * - the other computer's collector lease would make this one wait.
 */
async function afterImport(db, counts) {
  if ('jobs' in counts) {
    const since = new Date(Date.now() - REINDEX_DAYS * 24 * 60 * 60 * 1000);
    const { modifiedCount } = await db
      .collection('jobs')
      .updateMany({ postedAt: { $gte: since }, duplicateOf: null }, { $set: { indexed: false } });
    if (modifiedCount) console.log(`  ✔ ${modifiedCount} recent jobs queued for job search (the collector adds them)`);
  }
  if ('collector_state' in counts) {
    const { deletedCount } = await db.collection('collector_state').deleteOne({ _id: 'lease' });
    if (deletedCount) console.log("  ✔ cleared the other computer's collector lock");
  }
}

async function runImport({ flags, values, positional }) {
  const [input] = positional;
  if (!input) fail('Usage: npm run db:import -- <export file> [--replace] [--ignore-key]');
  const file = localPath(input);
  if (!existsSync(file)) fail(`${file} doesn't exist.`);

  const env = sharedEnv();
  const url = values['db-url'] || env.DATABASE_URL || DEFAULT_URL;
  const name = databaseName(url, values.db);
  if (await appRunning(env)) fail('The app is running: stop it first (Ctrl+C on npm run dev), then import.');

  console.log(`[db] checking ${file}…`);
  let header;
  let counts;
  try {
    ({ header, counts } = await verifyDump(file));
  } catch (error) {
    if (error instanceof DumpError) fail(error.message);
    throw error;
  }
  console.log(`     database "${header.db}" exported ${header.createdAt} (MongoDB ${header.mongoVersion ?? '?'})`);
  printCounts(counts);

  const localKey = keyFingerprint(env.ENCRYPTION_KEY);
  if (header.keyFingerprint && header.keyFingerprint !== localKey && !flags.has('ignore-key')) {
    fail(
      "ENCRYPTION_KEY in apps/backend/.env differs from the exporting copy's, so saved OpenRouter API keys wouldn't decrypt.\n" +
        "     Copy ENCRYPTION_KEY from the other copy's apps/backend/.env (from WSL, the Windows copy is under /mnt/<drive>/…)\n" +
        '     into this one and run the import again — or add --ignore-key and re-enter API keys in Settings.',
    );
  }

  const settings = infraSettings();
  if (settings.mongoIsLocal && !(await portOpen(settings.mongoHost, settings.mongoPort))) {
    const result = await ensureInfra({ mongo: true });
    if (!result.ok) fail(result.problem ?? 'MongoDB could not be started.');
  }

  const client = await connect(url);
  try {
    const db = client.db(name);
    if (await hasData(db)) {
      if (!flags.has('replace')) {
        const users = await db.collection('users').estimatedDocumentCount();
        fail(
          `The database "${name}" already has data (${users} user${users === 1 ? '' : 's'}).\n` +
            '     Add --replace to overwrite it; it is backed up to .dev/backups/ first.',
        );
      }
      const backup = resolve(BACKUP_DIR, defaultDumpName(name, 'before-import'));
      console.log(`[db] backing up the current "${name}" to ${backup}…`);
      await exportDatabase(db, backup, { encryptionKey: env.ENCRYPTION_KEY });
    }
    console.log(`[db] importing into "${name}"…`);
    const result = await importDatabase(db, file, {
      onCollection: (collection, n) => console.log(`  ✔ ${collection} (${n})`),
    });
    await afterImport(db, result.counts);
    console.log(
      `\n[db] done: ${Object.values(result.counts).reduce((a, b) => a + b, 0)} documents.` +
        '\n     Start the app (npm run dev) and sign in with your existing account; search catches up on its own.' +
        '\n     Delete the export file when you no longer need it.',
    );
  } catch (error) {
    if (error instanceof DumpError) fail(error.message);
    throw error;
  } finally {
    await client.close();
  }
}

const [command, ...rest] = process.argv.slice(2);
const args = parseArgs(rest);
if (command === 'export') await runExport(args);
else if (command === 'import') await runImport(args);
else fail('Usage: node scripts/db.mjs export|import …  (see docs/windows-and-wsl.md)');
