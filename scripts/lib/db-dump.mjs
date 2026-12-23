/**
 * Export / import a whole MongoDB database as one gzip file of EJSON lines,
 * so the data can move between computers (e.g. Windows → WSL) without
 * mongodump. Uses the backend's own `mongodb` driver: no extra install.
 *
 * File format (one JSON value per line, canonical EJSON so ObjectId, Date,
 * Binary, Decimal128 … keep their types):
 *   {"format":"rolefit-db-export","version":1,"db":…,"keyFingerprint":…}
 *   {"collection":"users","options":{…},"indexes":[…]}
 *   {"d":{…document…}}            (repeated)
 *   {"collection":"resumes",…}    (next collection)
 *   {"end":true,"counts":{"users":5,…}}
 * A file without the last line is cut off and is refused on import.
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';
import { PassThrough } from 'node:stream';
import { createGunzip, createGzip } from 'node:zlib';
import { ROOT } from './env.mjs';

export const FORMAT = 'rolefit-db-export';
export const FORMAT_VERSION = 1;
const BATCH = 1000;

let driver;
/** The backend's mongodb driver ({ MongoClient, BSON }). */
export function mongodb() {
  driver ??= createRequire(resolve(ROOT, 'apps/backend/package.json'))('mongodb');
  return driver;
}

/** Short, one-way fingerprint of ENCRYPTION_KEY: shows whether two .env files match without revealing the key. */
export function keyFingerprint(key) {
  return key ? createHash('sha256').update(`rolefit-encryption-key:${key}`).digest('hex').slice(0, 16) : null;
}

export class DumpError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** "rolefit-ResumeBuilder-20261223-0815.ndjson.gz" */
export function defaultDumpName(dbName, label = '', now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  return `rolefit-${dbName}${label ? `-${label}` : ''}-${stamp}.ndjson.gz`;
}

async function userCollections(db) {
  const list = await db.listCollections({ type: 'collection' }).toArray();
  return list.filter((c) => !c.name.startsWith('system.')).sort((a, b) => a.name.localeCompare(b.name));
}

/** True when any collection holds a document. */
export async function hasData(db) {
  for (const c of await userCollections(db)) {
    if ((await db.collection(c.name).estimatedDocumentCount()) > 0) return true;
  }
  return false;
}

/**
 * Write every collection of `db` (documents and indexes) to `file`.
 * Read-only on the database. Returns the document count per collection.
 */
export async function exportDatabase(db, file, { encryptionKey } = {}) {
  const { EJSON } = mongodb().BSON;
  mkdirSync(dirname(file), { recursive: true });
  const lines = new PassThrough();
  // 0600: the file holds password hashes and encrypted API keys.
  const done = pipeline(lines, createGzip(), createWriteStream(file, { mode: 0o600 }));
  const write = async (value) => {
    if (!lines.write(`${EJSON.stringify(value, { relaxed: false })}\n`)) await once(lines, 'drain');
  };
  const counts = {};
  try {
    const info = await db.admin().serverInfo().catch(() => ({}));
    const collections = await userCollections(db);
    await write({
      format: FORMAT,
      version: FORMAT_VERSION,
      db: db.databaseName,
      mongoVersion: info.version ?? null,
      createdAt: new Date().toISOString(),
      keyFingerprint: keyFingerprint(encryptionKey),
      collections: collections.map((c) => c.name),
    });
    for (const c of collections) {
      const collection = db.collection(c.name);
      await write({ collection: c.name, options: c.options ?? {}, indexes: await collection.indexes() });
      let n = 0;
      for await (const doc of collection.find({}, { batchSize: BATCH })) {
        await write({ d: doc });
        n += 1;
      }
      counts[c.name] = n;
    }
    await write({ end: true, counts });
    lines.end();
    await done;
  } catch (error) {
    lines.destroy(error);
    await done.catch(() => {});
    throw error;
  }
  return counts;
}

// Canonical EJSON: numbers in the marker lines come back as Int32/Double
// objects, so compare them with Number(…).
async function* readDumpLines(file) {
  const { EJSON } = mongodb().BSON;
  const input = createReadStream(file).pipe(createGunzip());
  const rl = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      if (line) yield EJSON.parse(line, { relaxed: false });
    }
  } catch (error) {
    throw new DumpError('CORRUPT', `${file} can't be read (${error.message}). Export it again.`);
  } finally {
    rl.close();
    input.destroy();
  }
}

/**
 * Read the whole file once and check it is complete and consistent (end
 * marker present, document counts match) before anything is overwritten.
 */
export async function verifyDump(file) {
  let header = null;
  let current = null;
  const counts = {};
  let ended = null;
  for await (const value of readDumpLines(file)) {
    if (!header) {
      if (value.format !== FORMAT) throw new DumpError('NOT_AN_EXPORT', `${file} is not a Rolefit database export.`);
      if (Number(value.version) > FORMAT_VERSION) {
        throw new DumpError('NEWER_FORMAT', `${file} was written by a newer version (format ${value.version}); update this copy first.`);
      }
      header = value;
    } else if (ended) {
      throw new DumpError('CORRUPT', `${file} has data after its end marker.`);
    } else if (value.collection) {
      current = value.collection;
      counts[current] = 0;
    } else if (value.d !== undefined) {
      if (!current) throw new DumpError('CORRUPT', `${file} has a document before any collection.`);
      counts[current] += 1;
    } else if (value.end) {
      ended = value;
    }
  }
  if (!header) throw new DumpError('NOT_AN_EXPORT', `${file} is empty.`);
  if (!ended) {
    throw new DumpError('TRUNCATED', `${file} is incomplete (no end marker): the export was interrupted. Export it again.`);
  }
  for (const [name, expected] of Object.entries(ended.counts ?? {})) {
    if ((counts[name] ?? 0) !== Number(expected)) {
      throw new DumpError('COUNT_MISMATCH', `${file}: ${name} has ${counts[name] ?? 0} documents, its end marker says ${Number(expected)}.`);
    }
  }
  return { header, counts };
}

/** listIndexes output → createIndex arguments (text indexes are stored as _fts/_ftsx). */
function indexArgs(spec) {
  const { key, v: _v, ns: _ns, weights, textIndexVersion: _t, ...options } = spec;
  if (key._fts === 'text') {
    const rebuilt = {};
    for (const [field, value] of Object.entries(key)) {
      if (field === '_fts') for (const f of Object.keys(weights ?? {})) rebuilt[f] = 'text';
      else if (field !== '_ftsx') rebuilt[field] = value;
    }
    return [rebuilt, { ...options, weights }];
  }
  return [key, options];
}

/**
 * Replace the contents of `db` with an export file. The caller decides
 * whether the target may be overwritten (see scripts/db.mjs). The file is
 * verified in full first; only then is the target database dropped and
 * rewritten. Returns the header and the counts per collection.
 */
export async function importDatabase(db, file, { onCollection } = {}) {
  const { header } = await verifyDump(file);
  await db.dropDatabase();
  const counts = {};
  let current = null;
  let batch = [];
  let ended = null;

  const flush = async () => {
    if (batch.length) await current.collection.insertMany(batch, { ordered: false });
    current.count += batch.length;
    batch = [];
  };
  const finish = async () => {
    if (!current) return;
    await flush();
    for (const spec of current.indexes) {
      if (spec.name === '_id_') continue;
      const [key, options] = indexArgs(spec);
      await current.collection.createIndex(key, options);
    }
    counts[current.name] = current.count;
    onCollection?.(current.name, current.count);
    current = null;
  };

  let first = true;
  for await (const value of readDumpLines(file)) {
    if (first) {
      first = false; // the header, already checked
      continue;
    }
    if (ended) throw new DumpError('CORRUPT', `${file} has data after its end marker.`);
    if (value.collection) {
      await finish();
      const { autoIndexId: _a, ...options } = value.options ?? {};
      await db.createCollection(value.collection, options);
      current = { name: value.collection, collection: db.collection(value.collection), indexes: value.indexes ?? [], count: 0 };
    } else if (value.d !== undefined) {
      if (!current) throw new DumpError('CORRUPT', `${file} has a document before any collection.`);
      batch.push(value.d);
      if (batch.length >= BATCH) await flush();
    } else if (value.end) {
      await finish();
      ended = value;
    }
  }
  if (!ended) {
    throw new DumpError('TRUNCATED', `${file} is incomplete (no end marker): the export was interrupted. Export it again.`);
  }
  for (const [name, expected] of Object.entries(ended.counts ?? {})) {
    if (counts[name] !== Number(expected)) {
      throw new DumpError('COUNT_MISMATCH', `${name}: imported ${counts[name] ?? 0} documents, the export has ${Number(expected)}.`);
    }
  }
  return { header, counts };
}
