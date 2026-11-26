#!/usr/bin/env node
/**
 * Infrastructure (Typesense + optional MongoDB) via Docker Compose.
 *
 *   node scripts/compose.mjs up [--mongo|--no-mongo]   start + wait until healthy
 *   node scripts/compose.mjs status                    show what is running
 *   node scripts/compose.mjs down                      stop the containers
 *   node scripts/compose.mjs watch                     used by `npm run dev`:
 *        stays alive, warns if Typesense goes away, stops containers on Ctrl+C.
 *        Never exits with an error, so one infra hiccup does not kill the app.
 *
 * MongoDB is started automatically when DATABASE_URL points at this machine
 * and nothing is listening there. Works with Docker Desktop, Docker Engine on
 * Ubuntu, or Docker inside WSL.
 */
import { readFileSync, existsSync } from 'node:fs';
import {
  INFRA_ENV_FILE,
  ensureInfra,
  infraSettings,
  portOpen,
  resolveCompose,
  stopInfra,
  typesenseHealthy,
} from './lib/infra.mjs';

const log = (msg) => console.log(`[infra] ${msg}`);
const [command = 'up', ...rest] = process.argv.slice(2);

function typesenseHost() {
  if (!existsSync(INFRA_ENV_FILE)) return 'localhost';
  const m = readFileSync(INFRA_ENV_FILE, 'utf8').match(/^TYPESENSE_HOST=(.+)$/m);
  return m ? m[1].trim() : 'localhost';
}

async function status() {
  const s = infraSettings();
  const host = typesenseHost();
  const c = resolveCompose();
  log(`docker: ${c ? (c.viaWsl ? 'Docker inside WSL' : c.cmd) : 'not found'}`);
  log(`typesense: ${(await typesenseHealthy(host, s.typesensePort)) ? 'healthy' : 'NOT reachable'} on http://${host}:${s.typesensePort}`);
  log(`mongodb:   ${(await portOpen(s.mongoHost, s.mongoPort)) ? 'reachable' : 'NOT reachable'} on ${s.mongoHost}:${s.mongoPort}`);
}

if (command === 'down') {
  stopInfra();
  log('containers stopped');
} else if (command === 'status') {
  await status();
} else if (command === 'up') {
  const mongo = rest.includes('--mongo') ? true : rest.includes('--no-mongo') ? false : 'auto';
  const result = await ensureInfra({ log, mongo });
  if (!result.ok) {
    console.error(`\n[infra] ${result.problem}\n`);
    process.exit(1);
  }
  log(`Typesense ready on http://${result.host}:${result.port}${result.viaWsl ? ' (Docker in WSL)' : ''}`);
  if (result.mongoStarted) log('MongoDB container is running');
} else if (command === 'watch') {
  // Infra is started by `predev` (scripts/setup.mjs --quick) before the app starts.
  const s = infraSettings();
  let healthy = true;
  const check = async () => {
    const ok = await typesenseHealthy(typesenseHost(), s.typesensePort);
    if (!ok && healthy) log('Typesense is not answering — search is offline until it is back (npm run infra:up)');
    if (ok && !healthy) log('Typesense is back');
    healthy = ok;
  };
  await check();
  if (healthy) log(`watching Typesense on http://${typesenseHost()}:${s.typesensePort}`);
  setInterval(check, 30_000);
  const stop = () => {
    stopInfra();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
} else {
  console.error('Usage: node scripts/compose.mjs up [--mongo|--no-mongo] | status | down | watch');
  process.exit(2);
}
