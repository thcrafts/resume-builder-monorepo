/**
 * Grant or revoke the super admin flag. Intentionally CLI-only: no HTTP API
 * can set `isSuperAdmin`.
 *
 *   npm run sa -w resume-builder-backend -- --email you@example.com
 *   npm run sa -w resume-builder-backend -- --email you@example.com --revoke
 *   npm run sa -w resume-builder-backend -- --list
 *
 * The user must sign in again (or refresh) for the UI to show the change.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import mongoose from 'mongoose';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const envFile = resolve(__dirname, '..', '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const uri = process.env.DATABASE_URL;
  if (!uri) throw new Error('DATABASE_URL is not set (apps/backend/.env)');

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10_000 });
  const users = mongoose.connection.collection('users');

  if (process.argv.includes('--list')) {
    const rows = await users
      .find({ isSuperAdmin: true }, { projection: { email: 1, name: 1 } })
      .toArray();
    console.log(
      rows.length
        ? rows.map((u) => `  ${u.email} (${u.name})`).join('\n')
        : '  (none)',
    );
    return;
  }

  const email = arg('email')?.trim().toLowerCase();
  if (!email) {
    console.error('Usage: --email <address> [--revoke] | --list');
    process.exitCode = 2;
    return;
  }
  const revoke = process.argv.includes('--revoke');
  const escaped = email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const result = await users.updateOne(
    { email: { $regex: `^${escaped}$`, $options: 'i' } },
    { $set: { isSuperAdmin: !revoke } },
  );
  if (!result.matchedCount) {
    console.error(`No user with email ${email}`);
    process.exitCode = 1;
    return;
  }
  console.log(
    `${revoke ? 'Revoked' : 'Granted'} super admin for ${email}. Sign in again to see it.`,
  );
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
