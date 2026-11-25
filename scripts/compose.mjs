#!/usr/bin/env node
/**
 * Cross-platform Docker Compose launcher.
 *
 *   node scripts/compose.mjs up [--mongo]   start infra, wait for Typesense, stay alive
 *   node scripts/compose.mjs down           stop infra containers
 *
 * Picks, in order: `docker compose` (v2), `docker-compose` (v1), and on Windows
 * without a native Docker CLI, Docker inside the default WSL distro.
 * Never calls sudo.
 */
import { spawnSync } from 'node:child_process';
import { relative } from 'node:path';
import { ROOT, sharedEnv } from './lib/env.mjs';

const isWin = process.platform === 'win32';
const env = sharedEnv();
const port = env.TYPESENSE_PORT || '8118';
const apiKey = env.TYPESENSE_API_KEY || 'dev-typesense-key';
const composeEnv = {
  ...process.env,
  TYPESENSE_PORT: port,
  TYPESENSE_API_KEY: apiKey,
  // Forward these into WSL when Docker lives there.
  WSLENV: ['TYPESENSE_PORT', 'TYPESENSE_API_KEY', process.env.WSLENV]
    .filter(Boolean)
    .join(':'),
};

function works(cmd, args) {
  const r = spawnSync(cmd, args, { stdio: 'ignore', env: composeEnv, shell: false });
  return r.status === 0;
}

function resolveCompose() {
  if (works('docker', ['compose', 'version'])) return { cmd: 'docker', pre: ['compose'] };
  if (works('docker-compose', ['version'])) return { cmd: 'docker-compose', pre: [] };
  if (isWin && works('wsl', ['docker', 'compose', 'version'])) {
    return { cmd: 'wsl', pre: ['--cd', ROOT, 'docker', 'compose'], viaWsl: true };
  }
  return null;
}

function fail(message) {
  console.error(`\n[infra] ${message}\n`);
  process.exit(1);
}

const compose = resolveCompose();
if (!compose) {
  fail(
    [
      'Docker Compose was not found.',
      isWin
        ? 'Install Docker Desktop, or install Docker Engine inside WSL (Ubuntu) — this script uses it automatically.'
        : 'Install Docker Engine + the compose plugin: https://docs.docker.com/engine/install/ubuntu/',
    ].join('\n'),
  );
}

function run(args, { allowFail = false } = {}) {
  const r = spawnSync(compose.cmd, [...compose.pre, ...args], {
    cwd: ROOT,
    stdio: 'inherit',
    env: composeEnv,
  });
  if (r.status !== 0 && !allowFail) {
    const hint = isWin
      ? 'Is the Docker daemon running?'
      : 'Is the Docker daemon running? If you see "permission denied", add your user to the docker group:\n  sudo usermod -aG docker $USER   (then log out and back in)';
    fail(`docker compose ${args.join(' ')} failed. ${hint}`);
  }
  return r.status === 0;
}

async function typesenseHealthy() {
  try {
    const res = await fetch(`http://localhost:${port}/health`, { signal: AbortSignal.timeout(2000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function up(withMongo) {
  const services = ['typesense', ...(withMongo ? ['mongo'] : [])];
  const profile = withMongo ? ['--profile', 'mongo'] : [];
  run([...profile, 'up', '-d', ...services]);

  const deadline = Date.now() + 90_000;
  while (!(await typesenseHealthy())) {
    if (Date.now() > deadline) {
      fail(`Typesense did not become healthy on http://localhost:${port} within 90s.`);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  const where = compose.viaWsl ? ' (Docker in WSL)' : '';
  console.log(`[infra] Typesense ready on http://localhost:${port}${where}`);
  if (withMongo) console.log('[infra] MongoDB container started on localhost:27017');
}

function down() {
  run(['--profile', 'mongo', 'stop'], { allowFail: true });
  console.log('[infra] containers stopped');
}

const [command = 'up', ...rest] = process.argv.slice(2);
const withMongo = rest.includes('--mongo');
const keepAlive = rest.includes('--watch');

if (command === 'down') {
  down();
} else if (command === 'up') {
  await up(withMongo);
  if (keepAlive) {
    // Used by `npm run dev`: stay alive so concurrently keeps the process group,
    // warn if Typesense goes away, and stop the containers on Ctrl+C.
    // (If the process is hard-killed the container simply keeps running and is
    // reused on the next `npm run dev`.)
    let warned = false;
    setInterval(async () => {
      const ok = await typesenseHealthy();
      if (!ok && !warned) console.warn('[infra] Typesense health check failing');
      warned = !ok;
    }, 30_000);
    const stop = () => {
      down();
      process.exit(0);
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  }
} else {
  console.error(`Usage: node ${relative(process.cwd(), process.argv[1])} up [--mongo] [--watch] | down`);
  process.exit(2);
}
