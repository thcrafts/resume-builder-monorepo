// npm run test:scripts  (needs MongoDB on 127.0.0.1:27017; skipped otherwise)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { ROOT } from './env.mjs';
import { DumpError, exportDatabase, hasData, importDatabase, keyFingerprint, mongodb, verifyDump } from './db-dump.mjs';
import { portOpen } from './infra.mjs';

const URL = 'mongodb://127.0.0.1:27017';
const SRC = 'rolefit-dumptest-src';
const DST = 'rolefit-dumptest-dst';
const { MongoClient, BSON } = mongodb();
const { ObjectId, Binary, Decimal128, Long, EJSON } = BSON;

test('keyFingerprint is stable, key-specific and does not contain the key', () => {
  const key = 'a'.repeat(64);
  assert.equal(keyFingerprint(key), keyFingerprint(key));
  assert.notEqual(keyFingerprint(key), keyFingerprint(`${key}b`));
  assert.equal(keyFingerprint(key).length, 16);
  assert.ok(!keyFingerprint(key).includes('aaaa'));
  assert.equal(keyFingerprint(''), null);
  assert.equal(keyFingerprint(undefined), null);
});

const mongoUp = await portOpen('127.0.0.1', 27017);

describe('database export / import', { skip: !mongoUp && 'MongoDB is not running on 127.0.0.1:27017' }, () => {
  let client;
  let dir;
  const userId = new ObjectId();
  const docs = [
    {
      _id: userId,
      email: 'ann@example.invalid',
      password: '$2b$10$abcdefghijklmnopqrstuv',
      apiKey: new Binary(Buffer.from([0, 1, 2, 250, 255])),
      createdAt: new Date('2026-01-02T03:04:05.678Z'),
      spend: Decimal128.fromString('12.3456'),
      tokens: Long.fromString('9007199254740993'),
      nested: { tags: ['a', 'b'], when: new Date(0) },
    },
    { _id: new ObjectId(), email: 'bob@example.invalid', createdAt: new Date() },
  ];

  before(async () => {
    client = await MongoClient.connect(URL, { serverSelectionTimeoutMS: 3000 });
    dir = mkdtempSync(join(tmpdir(), 'rolefit-dump-'));
    const src = client.db(SRC);
    await src.dropDatabase();
    await src.collection('users').insertMany(docs);
    await src.collection('users').createIndex({ email: 1 }, { unique: true });
    await src.collection('resumes').insertMany(
      Array.from({ length: 2500 }, (_, i) => ({ userId, title: `Engineer ${i}`, n: i })),
    );
    await src.collection('resumes').createIndex({ userId: 1, n: -1 });
    await src.collection('resumes').createIndex({ title: 'text' }, { weights: { title: 3 }, name: 'title_text' });
    await src.createCollection('empty');
    const day = 24 * 60 * 60 * 1000;
    await src.collection('jobs').insertMany([
      { _id: 'recent', postedAt: new Date(Date.now() - 2 * day), duplicateOf: null, indexed: true },
      { _id: 'old', postedAt: new Date(Date.now() - 100 * day), duplicateOf: null, indexed: true },
      { _id: 'dupe', postedAt: new Date(Date.now() - 2 * day), duplicateOf: 'recent', indexed: true },
    ]);
    await src.collection('collector_state').insertMany([
      { _id: 'lease', owner: 'old-pc:1234', expiresAt: new Date(Date.now() + 60_000) },
      { _id: 'himalayas_backfill', value: null },
    ]);
  });

  after(async () => {
    await client?.db(SRC).dropDatabase();
    await client?.db(DST).dropDatabase();
    await client?.close();
    rmSync(dir, { recursive: true, force: true });
    for (const f of readdirSync(resolve(ROOT, '.dev', 'backups'), { withFileTypes: true }).filter((e) => e.name.includes(DST))) {
      rmSync(resolve(ROOT, '.dev', 'backups', f.name));
    }
  });

  test('round trip keeps every document, BSON type and index', async () => {
    const file = join(dir, 'roundtrip.ndjson.gz');
    const counts = await exportDatabase(client.db(SRC), file, { encryptionKey: 'k1' });
    assert.deepEqual(counts, { collector_state: 2, empty: 0, jobs: 3, resumes: 2500, users: 2 });

    const { header } = await verifyDump(file);
    assert.equal(header.db, SRC);
    assert.equal(header.keyFingerprint, keyFingerprint('k1'));

    const result = await importDatabase(client.db(DST), file);
    assert.deepEqual(result.counts, counts);

    const canonical = (list) => list.map((d) => EJSON.stringify(d, { relaxed: false })).sort();
    for (const name of ['users', 'resumes', 'jobs', 'collector_state']) {
      const [a, b] = await Promise.all(
        [SRC, DST].map((db) => client.db(db).collection(name).find().toArray()),
      );
      assert.deepEqual(canonical(b), canonical(a), `${name} documents differ`);
    }
    const user = await client.db(DST).collection('users').findOne({ _id: userId });
    assert.ok(user.apiKey instanceof Binary);
    assert.ok(user.createdAt instanceof Date);

    const indexes = async (db, name) =>
      (await client.db(db).collection(name).indexes()).map(({ name: n, key, unique }) => ({ n, key, unique })).sort((x, y) => x.n.localeCompare(y.n));
    assert.deepEqual(await indexes(DST, 'users'), await indexes(SRC, 'users'));
    assert.deepEqual(await indexes(DST, 'resumes'), await indexes(SRC, 'resumes'));
    await assert.rejects(client.db(DST).collection('users').insertOne({ email: 'ann@example.invalid' }), /duplicate key/);
    assert.equal(await client.db(DST).collection('resumes').countDocuments({ $text: { $search: 'Engineer' } }), 2500);
    assert.ok((await client.db(DST).listCollections({ name: 'empty' }).toArray()).length === 1);
  });

  test('a cut-off file is refused before the target is touched', async () => {
    const full = join(dir, 'full.ndjson.gz');
    await exportDatabase(client.db(SRC), full);
    const cut = join(dir, 'cut.ndjson.gz');
    const header = { format: 'rolefit-db-export', version: 1, db: SRC, collections: ['users'] };
    writeFileSync(
      cut,
      gzipSync(`${JSON.stringify(header)}\n${JSON.stringify({ collection: 'users', indexes: [] })}\n${EJSON.stringify({ d: docs[1] })}\n`),
    );
    await importDatabase(client.db(DST), full);
    await assert.rejects(importDatabase(client.db(DST), cut), (e) => e instanceof DumpError && e.code === 'TRUNCATED');
    assert.equal(await client.db(DST).collection('resumes').countDocuments(), 2500, 'target was modified');
  });

  test('other files are refused', async () => {
    const other = join(dir, 'other.gz');
    writeFileSync(other, gzipSync('{"hello":1}\n'));
    await assert.rejects(verifyDump(other), (e) => e.code === 'NOT_AN_EXPORT');
    const plain = join(dir, 'plain.json');
    writeFileSync(plain, '{"format":"rolefit-db-export"}\n');
    await assert.rejects(verifyDump(plain), (e) => e.code === 'CORRUPT');
  });

  test('hasData', async () => {
    assert.equal(await hasData(client.db(SRC)), true);
    assert.equal(await hasData(client.db('rolefit-dumptest-none')), false);
  });

  describe('npm run db:import refuses', () => {
    let file;
    const cli = (args, env = {}) =>
      spawnSync(process.execPath, [resolve(ROOT, 'scripts/db.mjs'), ...args], {
        encoding: 'utf8',
        env: { ...process.env, DATABASE_URL: `${URL}/${DST}`, ENCRYPTION_KEY: 'k1', PORT: '1', ...env },
      });

    before(async () => {
      file = join(dir, 'cli.ndjson.gz');
      await exportDatabase(client.db(SRC), file, { encryptionKey: 'k1' });
      await importDatabase(client.db(DST), file); // the target now has data
    });

    test('a database that has data, without --replace', () => {
      const r = cli(['import', file]);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /already has data \(2 users\)/);
      assert.match(r.stderr, /--replace/);
    });

    test('a different ENCRYPTION_KEY, without --ignore-key', () => {
      const r = cli(['import', file, '--replace'], { ENCRYPTION_KEY: 'k2' });
      assert.equal(r.status, 1);
      assert.match(r.stderr, /ENCRYPTION_KEY .* differs/);
    });

    test('while the app is running', async () => {
      const server = createServer().listen(0, '127.0.0.1');
      await new Promise((ok) => server.once('listening', ok));
      try {
        const r = cli(['import', file, '--replace'], { PORT: String(server.address().port) });
        assert.equal(r.status, 1);
        assert.match(r.stderr, /app is running/);
      } finally {
        server.close();
      }
    });

    test('and with --replace backs up, then imports', async () => {
      const r = cli(['import', file, '--replace']);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /backing up the current/);
      assert.match(r.stdout, /done: 2507 documents/);
      assert.ok(readdirSync(resolve(ROOT, '.dev', 'backups')).some((f) => f.includes(`${DST}-before-import`)));
      // Data from another computer: recent jobs go back into search, its collector lock is dropped.
      assert.match(r.stdout, /1 recent jobs queued for job search/);
      assert.match(r.stdout, /cleared the other computer's collector lock/);
      const indexed = Object.fromEntries(
        (await client.db(DST).collection('jobs').find().toArray()).map((j) => [j._id, j.indexed]),
      );
      assert.deepEqual(indexed, { recent: false, old: true, dupe: true });
      const state = await client.db(DST).collection('collector_state').find().toArray();
      assert.deepEqual(state.map((d) => d._id), ['himalayas_backfill']);
    });
  });
});
