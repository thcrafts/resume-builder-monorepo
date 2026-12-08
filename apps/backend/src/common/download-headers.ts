import { type Response } from 'express';

function applyNoCacheHeaders(res: Response): void {
  res.setHeader(
    'Cache-Control',
    'no-store, no-cache, must-revalidate, private, max-age=0',
  );
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Surrogate-Control', 'no-store');
  res.setHeader('Vary', 'Authorization');
  res.setHeader(
    'ETag',
    `"${Date.now()}-${Math.random().toString(36).slice(2)}"`,
  );
}

/**
 * `Content-Disposition` for a download. Names may hold spaces, accents and
 * non-Latin letters: an ASCII-only `filename=` for old clients plus the
 * UTF-8 `filename*=` that browsers prefer (RFC 6266 / 5987).
 */
export function contentDisposition(filename: string): string {
  const ascii =
    filename
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\x20-\x7e]/g, '')
      .replace(/["\\]/g, '')
      .trim() || 'download';
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export function sendAttachment(
  res: Response,
  contentType: string,
  filename: string,
  body: Buffer | string,
): void {
  applyNoCacheHeaders(res);
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', contentDisposition(filename));

  if (Buffer.isBuffer(body)) {
    res.setHeader('Content-Length', body.length);
  } else {
    res.setHeader('Content-Length', Buffer.byteLength(body, 'utf-8'));
  }

  res.send(body);
}
