/**
 * Shared Docker / infrastructure helpers (no npm dependencies — runs before
 * `npm install`). Used by scripts/compose.mjs and scripts/setup.mjs.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { resolve } from 'node:path';
import { ROOT, sharedEnv } from './env.mjs';

export const isWin = process.platform === 'win32';
const DEV_DIR = resolve(ROOT, '.dev');
/** Runtime overrides discovered at startup (e.g. Typesense via the WSL IP). */
export const INFRA_ENV_FILE = resolve(DEV_DIR, 'infra.env');

export function infraSettings() {
  const env = sharedEnv();
  const dbUrl = env.DATABASE_URL || 'mongodb://127.0.0.1:27017/ResumeBuilder';
  let mongoHost = '127.0.0.1';
  let mongoPort = 27017;
  try {
    const u = new URL(dbUrl.replace(/^mongodb(\+srv)?:/, 'http:'));
    mongoHost = u.hostname || mongoHost;
    mongoPort = Number(u.port) || 27017;
  } catch {
    // keep defaults
  }
  return {
    typesensePort: env.TYPESENSE_PORT || '8118',
    typesenseApiKey: env.TYPESENSE_API_KEY || 'dev-typesense-key',
    mongoHost,
    mongoPort,
    mongoIsLocal: ['localhost', '127.0.0.1', '::1'].includes(mongoHost),
  };
}

function composeEnv() {
  const s = infraSettings();
  return {
    ...process.env,
    TYPESENSE_PORT: s.typesensePort,
    TYPESENSE_API_KEY: s.typesenseApiKey,
    MONGO_PORT: String(s.mongoPort),
    // Published on localhost only, except for Docker inside WSL serving a
    // Windows-side backend: that one may reach Typesense through the WSL IP.
    INFRA_BIND: process.env.INFRA_BIND || (cachedCompose?.viaWsl ? '0.0.0.0' : '127.0.0.1'),
    // Forward these into WSL when Docker lives there.
    WSLENV: ['TYPESENSE_PORT', 'TYPESENSE_API_KEY', 'MONGO_PORT', 'INFRA_BIND', process.env.WSLENV].filter(Boolean).join(':'),
  };
}

function works(cmd, args) {
  return spawnSync(cmd, args, { stdio: 'ignore', env: composeEnv() }).status === 0;
}

let cachedCompose;
/** `docker compose` (v2), `docker-compose` (v1), or Docker inside WSL on Windows. */
export function resolveCompose() {
  if (cachedCompose !== undefined) return cachedCompose;
  if (works('docker', ['compose', 'version'])) cachedCompose = { cmd: 'docker', pre: ['compose'] };
  else if (works('docker-compose', ['version'])) cachedCompose = { cmd: 'docker-compose', pre: [] };
  else if (isWin && works('wsl', ['docker', 'compose', 'version'])) {
    cachedCompose = { cmd: 'wsl', pre: ['--cd', ROOT, 'docker', 'compose'], viaWsl: true };
  } else cachedCompose = null;
  return cachedCompose;
}

/** Is the Docker daemon reachable (and are we allowed to use it)? */
export function dockerDaemonStatus() {
  const c = resolveCompose();
  if (!c) return { ok: false, reason: 'missing' };
  const docker = c.viaWsl ? ['wsl', ['docker', 'info']] : ['docker', ['info']];
  const r = spawnSync(docker[0], docker[1], { encoding: 'utf8', env: composeEnv() });
  if (r.status === 0) return { ok: true };
  const text = `${r.stderr || ''}${r.stdout || ''}`;
  return { ok: false, reason: /permission denied/i.test(text) ? 'permission' : 'daemon' };
}

export function dockerHelp(reason) {
  if (reason === 'missing') {
    return isWin
      ? 'Install Docker Desktop, or Docker Engine inside WSL (Ubuntu) — it is used automatically.'
      : 'Install Docker Engine + compose plugin: https://docs.docker.com/engine/install/ubuntu/';
  }
  if (reason === 'permission') {
    return 'Your user cannot access Docker. Run: sudo usermod -aG docker $USER  (then log out and back in)';
  }
  return isWin ? 'Start Docker Desktop (or the WSL distro that runs Docker).' : 'Start Docker: sudo systemctl start docker';
}

function compose(args, { quiet = false } = {}) {
  const c = resolveCompose();
  if (!c) return false;
  const r = spawnSync(c.cmd, [...c.pre, ...args], {
    cwd: ROOT,
    stdio: quiet ? 'ignore' : 'inherit',
    env: composeEnv(),
  });
  return r.status === 0;
}

export function portOpen(host, port, timeoutMs = 1500) {
  return new Promise((done) => {
    const socket = net.connect({ host, port: Number(port) });
    const finish = (ok) => {
      socket.destroy();
      done(ok);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

export async function typesenseHealthy(host, port) {
  try {
    const res = await fetch(`http://${host}:${port}/health`, { signal: AbortSignal.timeout(2000) });
    return res.ok;
  } catch {
    return false;
  }
}

function wslIp() {
  const r = spawnSync('wsl', ['hostname', '-I'], { encoding: 'utf8' });
  const ip = (r.stdout || '').replace(/\0/g, '').trim().split(/\s+/)[0];
  return /^\d+\.\d+\.\d+\.\d+$/.test(ip) ? ip : null;
}

function writeInfraEnv(vars) {
  const entries = Object.entries(vars).filter(([, v]) => v);
  if (!entries.length) {
    if (existsSync(INFRA_ENV_FILE)) rmSync(INFRA_ENV_FILE);
    return;
  }
  mkdirSync(DEV_DIR, { recursive: true });
  writeFileSync(
    INFRA_ENV_FILE,
    `# Written by scripts/setup.mjs at ${new Date().toISOString()} — do not edit.\n` +
      entries.map(([k, v]) => `${k}=${v}`).join('\n') +
      '\n',
  );
}

/** True when an image of these services is not available locally (or unknown). */
function imagesMissing(profile, services) {
  const c = resolveCompose();
  const listed = spawnSync(c.cmd, [...c.pre, ...profile, 'config', '--images', ...services], {
    encoding: 'utf8',
    env: composeEnv(),
  });
  if (listed.status !== 0) return true;
  const images = listed.stdout.split(/\s+/).filter(Boolean);
  const [cmd, pre] = c.viaWsl ? ['wsl', ['docker']] : ['docker', []];
  return (
    !images.length ||
    images.some((image) => spawnSync(cmd, [...pre, 'image', 'inspect', image], { stdio: 'ignore' }).status !== 0)
  );
}

/**
 * Start Typesense (and MongoDB when the configured local Mongo is not running),
 * wait until healthy, and record how to reach Typesense for the other processes.
 */
export async function ensureInfra({ log = console.log, mongo = 'auto', timeoutMs = 90_000 } = {}) {
  const s = infraSettings();
  const c = resolveCompose();
  if (!c) return { ok: false, problem: dockerHelp('missing') };
  const daemon = dockerDaemonStatus();
  if (!daemon.ok) return { ok: false, problem: dockerHelp(daemon.reason) };

  let startMongo = mongo === true;
  if (mongo === 'auto' && s.mongoIsLocal && !(await portOpen(s.mongoHost, s.mongoPort))) {
    startMongo = true;
    log(`MongoDB is not running on ${s.mongoHost}:${s.mongoPort} — starting it in Docker`);
  }
  const services = ['typesense', ...(startMongo ? ['mongo'] : [])];
  const profile = startMongo ? ['--profile', 'mongo'] : [];
  // Pull only when an image is missing (not on every start, which needs the
  // network). Downloads can drop on flaky networks ("connection reset by
  // peer"): retry; `up` then uses whatever is available locally.
  for (let attempt = 1; attempt <= 3 && imagesMissing(profile, services); attempt++) {
    if (compose([...profile, 'pull', '--quiet', ...services], { quiet: true })) break;
    if (attempt < 3) {
      log(`downloading Docker images failed (attempt ${attempt}/3); retrying in ${attempt * 5}s…`);
      await new Promise((r) => setTimeout(r, attempt * 5000));
    }
  }
  if (!compose([...profile, 'up', '-d', ...services])) {
    return {
      ok: false,
      fatal: startMongo,
      problem:
        'docker compose up failed (see the output above). If an image download failed, check the network and run again. ' +
        dockerHelp('daemon'),
    };
  }

  const deadline = Date.now() + timeoutMs;
  let host = 'localhost';
  let healthy = false;
  let triedWsl = false;
  while (Date.now() < deadline) {
    if (await typesenseHealthy(host, s.typesensePort)) {
      healthy = true;
      break;
    }
    // Docker-in-WSL: Windows' localhost forwarding (wslrelay) can go stale
    // after sleep. The container is still reachable on the WSL VM's IP.
    if (c.viaWsl && !triedWsl && Date.now() > deadline - timeoutMs + 15_000) {
      triedWsl = true;
      const ip = wslIp();
      if (ip && (await typesenseHealthy(ip, s.typesensePort))) {
        log(`localhost:${s.typesensePort} is not forwarded from WSL; using the WSL IP ${ip} instead`);
        host = ip;
        healthy = true;
        break;
      }
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  if (startMongo) {
    const mongoDeadline = Date.now() + 30_000;
    while (Date.now() < mongoDeadline && !(await portOpen(s.mongoHost, s.mongoPort))) {
      await new Promise((r) => setTimeout(r, 1000));
    }
    if (!(await portOpen(s.mongoHost, s.mongoPort))) {
      return {
        ok: false,
        fatal: true,
        problem: `MongoDB did not start on ${s.mongoHost}:${s.mongoPort}. Check: npm run infra:status (or install MongoDB locally).`,
      };
    }
  }
  writeInfraEnv({ TYPESENSE_HOST: host === 'localhost' ? null : host });
  if (!healthy) {
    return {
      ok: false,
      problem:
        `Typesense did not answer on port ${s.typesensePort} within ${Math.round(timeoutMs / 1000)}s.` +
        (c.viaWsl ? ' If Docker runs in WSL, try: wsl --shutdown  (then run again).' : ''),
      host,
      viaWsl: !!c.viaWsl,
    };
  }
  return { ok: true, host, port: s.typesensePort, mongoStarted: startMongo, viaWsl: !!c.viaWsl };
}

export function stopInfra() {
  return compose(['--profile', 'mongo', 'stop']);
}
