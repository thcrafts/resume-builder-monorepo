import { Logger } from '@nestjs/common';

/**
 * Historical hard-coded secret. Kept ONLY as a fallback so existing sessions
 * keep working until JWT_SECRET is set; set JWT_SECRET in apps/backend/.env
 * (any long random string) — every user then signs in again once.
 */
const LEGACY_FALLBACK_SECRET = '$Kisn&*2Z12kA';
let warned = false;

export function resolveJwtSecret(configured: string | undefined): string {
  const secret = configured?.trim();
  if (secret) return secret;
  if (!warned) {
    warned = true;
    new Logger('Auth').warn(
      'JWT_SECRET is not set — using the legacy built-in secret. Set JWT_SECRET in apps/backend/.env.',
    );
  }
  return LEGACY_FALLBACK_SECRET;
}
