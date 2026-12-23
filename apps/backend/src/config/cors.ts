/** Browser origins from FRONTEND_URL (comma-separated), read at request time. */
function configuredOrigins(): string[] {
  return (process.env.FRONTEND_URL || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

/**
 * Requests without an Origin (same origin, curl, the extension's service
 * worker) are always allowed. With FRONTEND_URL set only those origins are;
 * without it any origin in development, none in production.
 */
export function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  const allowed = configuredOrigins();
  if (allowed.length) return allowed.includes(origin);
  return process.env.NODE_ENV !== 'production';
}

/**
 * Shared by the HTTP API and the Socket.IO gateway. The origin is checked
 * per request: the gateway's options are built when its module is imported,
 * before .env is loaded, so FRONTEND_URL must not be read up front.
 */
export function getCorsOptions() {
  return {
    origin: (
      origin: string | undefined,
      callback: (error: Error | null, allow?: boolean) => void,
    ) => callback(null, isAllowedOrigin(origin)),
    credentials: true,
    // Download names and the from-JSON resume id, when the API is cross-origin.
    exposedHeaders: ['Content-Disposition', 'X-Resume-Id'],
  };
}
