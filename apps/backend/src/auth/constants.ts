/**
 * The secret that signs login tokens. There is no built-in fallback: a
 * secret in the source code would let anyone with the repository sign
 * tokens. `npm run setup` / `npm run dev` write a random JWT_SECRET into
 * apps/backend/.env when it is missing.
 */
export function resolveJwtSecret(configured: string | undefined): string {
  const secret = configured?.trim();
  if (!secret) {
    throw new Error(
      'JWT_SECRET is not set. Add a long random JWT_SECRET to apps/backend/.env (npm run setup writes one).',
    );
  }
  return secret;
}
