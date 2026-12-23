#!/usr/bin/env node
/**
 * Cross-platform Python launcher for the job service.
 *
 *   node scripts/py.mjs setup              create .venv and install requirements
 *   node scripts/py.mjs run <args...>      python -m <args> inside .venv (auto-setup)
 *
 * Windows: bootstraps with `py -3` or `python`; venv python is .venv/Scripts/python.exe
 * Linux/macOS: bootstraps with `python3`; venv python is .venv/bin/python
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVICE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const isWin = process.platform === 'win32';
const VENV = join(SERVICE_DIR, '.venv');
const VENV_PY = isWin ? join(VENV, 'Scripts', 'python.exe') : join(VENV, 'bin', 'python');

function ok(cmd, args) {
  return spawnSync(cmd, args, { stdio: 'ignore' }).status === 0;
}

function bootstrapPython() {
  const candidates = isWin
    ? [['py', ['-3']], ['python', []], ['python3', []]]
    : [['python3', []], ['python', []]];
  for (const [cmd, pre] of candidates) {
    // Require 3.10+ (zoneinfo, modern typing).
    if (ok(cmd, [...pre, '-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)'])) {
      return [cmd, pre];
    }
  }
  return null;
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', cwd: SERVICE_DIR, ...opts });
  return r.status ?? 1;
}

function setup({ dev = false } = {}) {
  if (!existsSync(VENV_PY)) {
    const py = bootstrapPython();
    if (!py) {
      console.error(
        '[service] Python 3.10+ not found. ' +
          (isWin
            ? 'Install it from https://www.python.org/downloads/ (tick "Add to PATH").'
            : 'Install it: sudo apt install python3 python3-venv'),
      );
      process.exit(1);
    }
    console.log('[service] creating virtualenv in apps/service/.venv');
    if (run(py[0], [...py[1], '-m', 'venv', VENV]) !== 0) {
      console.error(
        '[service] could not create the virtualenv.' +
          (isWin ? '' : ' On Ubuntu/Debian run: sudo apt install python3-venv'),
      );
      process.exit(1);
    }
  }
  const req = dev ? 'requirements-dev.txt' : 'requirements.txt';
  console.log(`[service] installing ${req}`);
  // --retries/--timeout: survive slow or flaky connections to PyPI.
  if (run(VENV_PY, ['-m', 'pip', 'install', '-q', '--disable-pip-version-check', '--retries', '10', '--timeout', '60', '-r', req]) !== 0) {
    console.error('[service] pip install failed');
    process.exit(1);
  }
}

function depsInstalled() {
  return ok(VENV_PY, ['-c', 'import pymongo, typesense, dotenv']);
}

const [command, ...rest] = process.argv.slice(2);

if (command === 'setup') {
  setup({ dev: rest.includes('--dev') });
} else if (command === 'run') {
  // pytest and ruff come from requirements-dev.txt: a venv made without
  // --dev (as auto-setup does) gets them the first time they are run.
  const devTool = ['pytest', 'ruff'].includes(rest[0]);
  const missingTool = devTool && !ok(VENV_PY, ['-m', rest[0], '--version']);
  if (!existsSync(VENV_PY) || !depsInstalled() || missingTool) setup({ dev: devTool });
  const r = spawnSync(VENV_PY, ['-m', ...rest], {
    stdio: 'inherit',
    cwd: SERVICE_DIR,
    env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONUTF8: '1' },
  });
  process.exit(r.status ?? 0);
} else {
  console.error('Usage: node scripts/py.mjs setup [--dev] | run <module> [args...]');
  process.exit(2);
}
