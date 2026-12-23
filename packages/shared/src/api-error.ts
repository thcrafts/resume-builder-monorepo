/**
 * The human-readable reason in an API error body. Nest sends
 * `{ message: string | string[] }`; request validation (zod) sends
 * `{ fieldErrors: { field: string[] }, formErrors: string[] }`.
 */
export function messageFromBody(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const { message, fieldErrors, formErrors } = body as {
    message?: unknown;
    fieldErrors?: unknown;
    formErrors?: unknown;
  };
  if (typeof message === 'string' && message.trim()) return message;
  if (Array.isArray(message)) {
    const parts = message.filter((m): m is string => typeof m === 'string');
    if (parts.length) return parts.join(', ');
  }
  const parts: string[] = [];
  if (Array.isArray(formErrors))
    parts.push(...formErrors.filter((m): m is string => typeof m === 'string'));
  if (fieldErrors && typeof fieldErrors === 'object') {
    for (const [field, errors] of Object.entries(
      fieldErrors as Record<string, unknown>,
    )) {
      const first = Array.isArray(errors)
        ? errors.find((e) => typeof e === 'string')
        : undefined;
      if (first) parts.push(`${field}: ${first}`);
    }
  }
  return parts.length ? parts.join('; ') : undefined;
}
