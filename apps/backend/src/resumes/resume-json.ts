import type { Response } from 'express';
import type { ResumeData } from './templates';

/**
 * A resume JSON as stored and rendered: no `cover_letter` (cover letters
 * are written separately), and a Markdown mailto link in the email
 * ("[a@b.c](mailto:a@b.c)") reduced to the address.
 */
export function sanitizeResumeJson(json: ResumeData): ResumeData {
  const { cover_letter: _coverLetter, ...rest } = json;
  const email = rest.contact?.email;
  if (email?.includes('](mailto:')) {
    rest.contact = {
      ...rest.contact,
      email: /\[([^\]]+)\]\(mailto:[^)]+\)/.exec(email)?.[1] ?? email,
    };
  }
  return rest;
}

/** One Server-Sent Event, then the end of the stream. */
export function sendSseOnce(res: Response, payload: Record<string, unknown>) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
  res.end();
}
