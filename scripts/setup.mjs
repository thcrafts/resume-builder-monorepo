#!/usr/bin/env node
/**
 * Installer / doctor. Uses only Node built-ins, so it runs right after cloning.
 *
 *   npm run setup     full setup: deps, .env, Python venv, shared build, Docker infra
 *   npm run doctor    check everything, change nothing
 *   (predev)          `--quick`: same steps, skipping what is already done —
 *                     this is what makes `npm run dev` the one command to run.
 *
 * Flags: --check  --quick  --no-infra
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ROOT, readEnvFile } from './lib/env.mjs';
import { dockerDaemonStatus, dockerHelp, ensureInfra, infraSettings, isWin, resolveCompose } from './lib/infra.mjs';
import { isWsl, windowsListeners, wslAddress } from './lib/wsl.mjs';

const args = new Set(process.argv.slice(2));
const CHECK = args.has('--check');
const QUICK = args.has('--quick');
const NO_INFRA = args.has('--no-infra');

const BACKEND_ENV = resolve(ROOT, 'apps/backend/.env');
const BACKEND_ENV_EXAMPLE = resolve(ROOT, 'apps/backend/.env.example');
const SERVICE_DIR = resolve(ROOT, 'apps/service');
const VENV_PY = isWin ? join(SERVICE_DIR, '.venv', 'Scripts', 'python.exe') : join(SERVICE_DIR, '.venv', 'bin', 'python');
const SHARED_SRC = resolve(ROOT, 'packages/shared/src');
const SHARED_DIST = resolve(ROOT, 'packages/shared/dist/index.js');

const color = (code) => (s) => (process.stdout.isTTY ? `\x1b[${code}m${s}\x1b[0m` : s);
const green = color(32);
const red = color(31);
const yellow = color(33);
const bold = color(1);

const problems = [];
const say = (msg) => console.log(`[setup] ${msg}`);
const ok = (msg) => !QUICK && console.log(`  ${green('✔')} ${msg}`);
const warn = (msg) => console.log(`  ${yellow('!')} ${msg}`);
const fail = (msg, fix) => {
  console.log(`  ${red('✖')} ${msg}${fix ? `\n      → ${fix}` : ''}`);
  problems.push(msg);
};

function run(cmd, cmdArgs, opts = {}) {
  // npm on Windows is npm.cmd and needs a shell.
  const r = spawnSync(cmd, cmdArgs, { stdio: 'inherit', cwd: ROOT, shell: isWin && cmd === 'npm', ...opts });
  return r.status === 0;
}

function newestMtime(dir) {
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    newest = Math.max(newest, entry.isDirectory() ? newestMtime(p) : statSync(p).mtimeMs);
  }
  return newest;
}

// 1. Node ------------------------------------------------------------------
function checkNode() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  // Vite 7: ^20.19.0 || >=22.12.0 (Node 21 is not supported).
  const supported = (major === 20 && minor >= 19) || (major === 22 && minor >= 12) || major >= 23;
  if (supported) return ok(`Node ${process.versions.node}`);
  fail(
    `Node ${process.versions.node} is too old (need 20.19+ or 22.12+ for Vite 7 / NestJS 11)`,
    isWin
      ? 'Install Node 22 LTS from https://nodejs.org or via nvm-windows'
      : 'curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash && nvm install 22',
  );
  process.exit(1);
}

// 2. npm dependencies ---------------------------------------------------------
function checkDeps() {
  const marker = resolve(ROOT, 'node_modules/.package-lock.json');
  const lock = resolve(ROOT, 'package-lock.json');
  const stale = !existsSync(marker) || (existsSync(lock) && statSync(lock).mtimeMs > statSync(marker).mtimeMs + 1000);
  if (!stale) return ok('npm dependencies installed');
  if (CHECK) return fail('npm dependencies are missing or out of date', 'npm install');
  say('installing npm dependencies…');
  // Slow / flaky networks: let npm retry each download, then retry the whole
  // install once more (npm resumes from its cache).
  const npmArgs = ['install', '--no-audit', '--no-fund', '--fetch-retries=5', '--fetch-retry-mintimeout=20000', '--fetch-retry-maxtimeout=120000'];
  if (!run('npm', npmArgs) && !(say('npm install failed — retrying once…'), run('npm', npmArgs))) {
    fail('npm install failed', 'check the network connection, then run: npm run setup');
  }
  else ok('npm dependencies installed');
}

// 2b. Native modules: platform binaries must exist for THIS OS (a lockfile made
// on another OS once shipped only the Windows build of sharp).
function checkNativeModules() {
  const backend = resolve(ROOT, 'apps/backend');
  const broken = ['sharp', 'bcrypt'].filter(
    (m) => spawnSync(process.execPath, ['-e', `require(${JSON.stringify(m)})`], { cwd: backend, stdio: 'ignore' }).status !== 0,
  );
  if (!broken.length) return ok('native modules (sharp, bcrypt) load');
  if (CHECK) return fail(`native module(s) not usable on this OS: ${broken.join(', ')}`, `npm rebuild ${broken.join(' ')} --include=optional`);
  say(`repairing native module(s): ${broken.join(', ')}…`);
  run('npm', ['install', '--include=optional', '--no-audit', '--no-fund']);
  run('npm', ['rebuild', ...broken]);
  const still = broken.filter(
    (m) => spawnSync(process.execPath, ['-e', `require(${JSON.stringify(m)})`], { cwd: backend, stdio: 'ignore' }).status !== 0,
  );
  if (still.length) fail(`native module(s) still not loading: ${still.join(', ')}`, 'see https://sharp.pixelplumbing.com/install');
  else ok('native modules (sharp, bcrypt) load');
}

// 3. Backend .env --------------------------------------------------------------
function checkEnv() {
  if (!existsSync(BACKEND_ENV)) {
    if (CHECK) return fail('apps/backend/.env is missing', 'npm run setup (creates it with random secrets)');
    copyFileSync(BACKEND_ENV_EXAMPLE, BACKEND_ENV);
    const text = readFileSync(BACKEND_ENV, 'utf8')
      .replace(/^ENCRYPTION_KEY=.*$/m, `ENCRYPTION_KEY=${randomBytes(32).toString('hex')}`)
      .replace(/^JWT_SECRET=.*$/m, `JWT_SECRET=${randomBytes(48).toString('hex')}`);
    writeFileSync(BACKEND_ENV, text);
    say('created apps/backend/.env with random ENCRYPTION_KEY and JWT_SECRET');
    return;
  }
  const env = readEnvFile(BACKEND_ENV);
  if (!env.ENCRYPTION_KEY || env.ENCRYPTION_KEY === 'change-me') {
    return fail('ENCRYPTION_KEY is not set in apps/backend/.env', 'set it to any long random string');
  }
  if (!env.JWT_SECRET) {
    // The backend no longer has a built-in secret: add one (everyone signs in again once).
    if (CHECK) return fail('JWT_SECRET is not set in apps/backend/.env', 'npm run setup (adds a random one)');
    const text = readFileSync(BACKEND_ENV, 'utf8');
    const line = `JWT_SECRET=${randomBytes(48).toString('hex')}`;
    writeFileSync(
      BACKEND_ENV,
      /^JWT_SECRET=.*$/m.test(text) ? text.replace(/^JWT_SECRET=.*$/m, line) : `${text.replace(/\n?$/, '\n')}${line}\n`,
    );
    say('added a random JWT_SECRET to apps/backend/.env (sign in again once)');
  }
  ok('apps/backend/.env');
}

// 4. Python job collector ------------------------------------------------------
function pythonReady() {
  return (
    existsSync(VENV_PY) &&
    spawnSync(VENV_PY, ['-c', 'import pymongo, typesense, dotenv, certifi'], { stdio: 'ignore' }).status === 0
  );
}

function checkPython() {
  if (pythonReady()) return ok('Python environment for the job collector');
  if (CHECK) return fail('Python environment is not set up', 'npm run service:setup');
  say('setting up the Python environment for the job collector…');
  if (!run(process.execPath, [join(SERVICE_DIR, 'scripts/py.mjs'), 'setup', '--dev'])) {
    fail(
      'Python setup failed',
      isWin ? 'Install Python 3.10+ from python.org' : 'sudo apt install python3 python3-venv python3-pip',
    );
  } else ok('Python environment for the job collector');
}

// 5. Shared package build -------------------------------------------------------
function checkShared() {
  const stale = !existsSync(SHARED_DIST) || newestMtime(SHARED_SRC) > statSync(SHARED_DIST).mtimeMs;
  if (!stale) return ok('@resume-builder/shared is built');
  if (CHECK) return fail('@resume-builder/shared is not built', 'npm run build -w @resume-builder/shared');
  if (!QUICK) say('building @resume-builder/shared…');
  if (!run('npm', ['run', 'build', '-w', '@resume-builder/shared'], { stdio: QUICK ? 'ignore' : 'inherit' })) {
    fail('building @resume-builder/shared failed');
  } else ok('@resume-builder/shared is built');
}

// 6. Docker + infrastructure ------------------------------------------------------
async function checkInfra() {
  if (!resolveCompose()) return fail('Docker Compose not found', dockerHelp('missing'));
  const daemon = dockerDaemonStatus();
  if (!daemon.ok) return fail('Docker is not usable', dockerHelp(daemon.reason));
  ok(`Docker${resolveCompose().viaWsl ? ' (inside WSL)' : ''}`);
  if (CHECK || NO_INFRA) return;
  if (!QUICK) say('starting Typesense (and MongoDB if needed)…');
  const result = await ensureInfra({ log: (m) => say(m) });
  if (!result.ok) {
    // No database = nothing works: stop with the fix. Search alone is optional:
    // the app runs without it and the sidebar shows a banner.
    if (result.fatal) return fail(result.problem);
    warn(`${result.problem}\n      The app will start anyway; job search is offline until Typesense answers.`);
    return;
  }
  ok(`Typesense on http://${result.host}:${result.port}${result.mongoStarted ? ' · MongoDB container started' : ''}`);
}

/**
 * Inside WSL the app is opened from a Windows browser: say where, and warn
 * when a copy started from Windows already holds the ports (then Windows
 * localhost reaches that copy, not this one).
 */
/** Users in this copy's database; null when it can't be asked. */
async function localUserCount() {
  try {
    const { mongodb } = await import('./lib/db-dump.mjs');
    const env = readEnvFile(BACKEND_ENV);
    const client = await mongodb().MongoClient.connect(env.DATABASE_URL || 'mongodb://127.0.0.1:27017/ResumeBuilder', {
      serverSelectionTimeoutMS: 2000,
    });
    try {
      return await client.db().collection('users').estimatedDocumentCount();
    } finally {
      await client.close();
    }
  } catch {
    return null;
  }
}

async function checkWsl() {
  if (!isWsl()) return;
  const address = wslAddress();
  const { mongoIsLocal, mongoPort } = infraSettings();
  const listeners = windowsListeners([5173, 3001, ...(mongoIsLocal ? [mongoPort] : [])]);
  const taken = listeners.filter((l) => l.process === 'node' && l.port !== mongoPort);
  if (taken.length) {
    const folder = taken.find((t) => t.folder)?.folder;
    warn(
      `Rolefit is also running on Windows${folder ? ` (${folder})` : ''}, on port ${taken.map((t) => t.port).join(' and ')}.\n` +
        `      In the Windows browser, localhost reaches that copy. Stop it (Ctrl+C in its terminal)` +
        `${address ? `, or open this one at https://${address}:5173` : ''}.`,
    );
  } else if (!CHECK) {
    console.log(`[setup] From Windows, open https://localhost:5173${address ? ` (or https://${address}:5173)` : ''}`);
  }
  // A MongoDB installed on Windows is not reachable from WSL: accounts made
  // with a Windows copy live there, not in this copy's database.
  const windowsMongo = mongoIsLocal && listeners.some((l) => l.port === mongoPort && l.process === 'mongod');
  if (windowsMongo && (!QUICK || (await localUserCount()) === 0)) {
    warn(
      `A MongoDB also runs on Windows (port ${mongoPort}). This copy can't reach it and uses its own database in WSL,\n` +
        `      so accounts made with a Windows copy aren't here. To bring them over: npm run db:export on Windows,\n` +
        `      then npm run db:import -- <file> here. Guide: docs/windows-and-wsl.md`,
    );
  }
}

// ---------------------------------------------------------------------------------
if (!QUICK) console.log(bold(CHECK ? '\nRolefit — doctor\n' : '\nRolefit — setup\n'));
checkNode();
checkDeps();
checkNativeModules();
checkEnv();
checkPython();
checkShared();
// After the shared build: the headline scripts import @resume-builder/shared.
if (CHECK) {
  if (run('npm', ['run', 'headline:check', '-w', 'resume-builder-backend'])) {
    ok('local headline model and references ready');
  } else {
    warn('Local semantic matching is unavailable. Run npm run headline:setup -w resume-builder-backend when online.');
  }
} else if (!QUICK) {
  // Quick development startup prepares the model in the backend's own
  // prestart hook, allowing the frontend and collector to start independently.
  say('preparing the local headline model…');
  if (!run('npm', ['run', 'headline:setup', '-w', 'resume-builder-backend'])) {
    warn('Local semantic matching is unavailable. Run npm run headline:setup -w resume-builder-backend when online.');
  }
}
await checkInfra();
await checkWsl();

if (problems.length) {
  console.log(red(`\n${problems.length} problem(s) to fix — see above.`));
  process.exit(1);
}
if (!QUICK && !CHECK) {
  console.log(green('\nAll set.'));
  console.log(`
  ${bold('npm run dev')}            start everything (infra, backend, frontend, job collector)
  npm run dev:backend    / dev:frontend / dev:service   start one piece
  npm run infra:up       / infra:down / infra:status    Docker infrastructure
  npm run doctor         check the installation

  App: https://localhost:5173   API: http://localhost:3001/api
`);
}
if (CHECK) console.log(green('\nEverything looks good.'));
