import { messageFromBody } from "@resume-builder/shared";

/**
 * What to tell the user about a failed request: the server's reason when it
 * gave one (including validation details), else the error's own message
 * (e.g. "Network Error"), else `fallback`.
 */
export function errorMessage(error: unknown, fallback: string): string {
  const err = error as { isAxiosError?: boolean; response?: { data?: unknown }; message?: unknown };
  const fromServer = messageFromBody(err?.response?.data);
  if (fromServer) return fromServer;
  const own = typeof err?.message === "string" ? err.message : "";
  // Axios's own text ("Request failed with status code 400") says nothing.
  if (own && !/^Request failed with status code \d+$/.test(own)) return own;
  return fallback;
}

/** The server's error `code` (e.g. FOLDER_MISSING) and extra fields, if any. */
export function errorData(error: unknown): { code?: string; folder?: string } {
  const data = (error as { response?: { data?: unknown } })?.response?.data;
  return data && typeof data === "object" ? (data as { code?: string; folder?: string }) : {};
}
