import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;
const USER_AGENT =
  'Mozilla/5.0 (compatible; ResumeBuilder/1.0; +job description preview)';

/** True for loopback, private, link-local, CGNAT and other non-public addresses. */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith('::ffff:')) return isPrivateAddress(v6.slice(7));
  return (
    v6 === '::' ||
    v6 === '::1' ||
    v6.startsWith('fc') ||
    v6.startsWith('fd') ||
    v6.startsWith('fe80')
  );
}

async function assertPublicUrl(raw: string): Promise<URL> {
  const url = new URL(raw);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Only http(s) job URLs can be fetched');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Refusing to fetch a local address');
  }
  const addresses = isIP(host)
    ? [{ address: host }]
    : await lookup(host, { all: true });
  if (addresses.some((a) => isPrivateAddress(a.address))) {
    throw new Error('Refusing to fetch a private address');
  }
  return url;
}

async function readCapped(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel();
      break;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Fetch a public job page as HTML, re-validating every redirect hop (SSRF guard). */
export async function fetchJobPageHtml(rawUrl: string): Promise<string> {
  let current = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const url = await assertPublicUrl(current);
    const res = await fetch(url, {
      redirect: 'manual',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml',
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      current = new URL(res.headers.get('location')!, url).toString();
      continue;
    }
    if (!res.ok) throw new Error(`Job page returned HTTP ${res.status}`);
    return readCapped(res);
  }
  throw new Error('Too many redirects');
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === '#') {
      const n =
        code[1].toLowerCase() === 'x'
          ? parseInt(code.slice(2), 16)
          : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[code.toLowerCase()] ?? m;
  });
}

/** HTML fragment → readable multi-line text (lists become "- " lines). */
export function htmlToText(html: string): string {
  let text =
    html.includes('&lt;') && !html.includes('<') ? decodeEntities(html) : html;
  text = text
    .replace(
      /<(script|style|noscript|svg|nav|footer|header)[^>]*>[\s\S]*?<\/\1>/gi,
      ' ',
    )
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<h[1-6][^>]*>/gi, '\n\n')
    .replace(
      /<\/(p|div|h[1-6]|ul|ol|tr|section|article|blockquote)\s*>/gi,
      '\n',
    )
    .replace(/<[^>]+>/g, ' ');
  text = decodeEntities(text);
  const lines: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/[^\S\r\n]+/g, ' ').trim();
    if (line === '-') continue;
    if (!line && (!lines.length || !lines[lines.length - 1])) continue;
    lines.push(line);
  }
  return lines.join('\n').trim();
}

interface JsonLdJobPosting {
  '@type'?: string | string[];
  title?: string;
  description?: string;
  hiringOrganization?: { name?: string } | string;
}

function asPostings(node: unknown): JsonLdJobPosting[] {
  if (!node || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(asPostings);
  const obj = node as Record<string, unknown>;
  const type = obj['@type'];
  const isPosting = Array.isArray(type)
    ? type.includes('JobPosting')
    : type === 'JobPosting';
  return [
    ...(isPosting ? [obj as JsonLdJobPosting] : []),
    ...asPostings(obj['@graph']),
  ];
}

/** Most ATS job pages embed schema.org JobPosting JSON-LD: free, exact, no AI needed. */
export function extractJsonLdJobPosting(
  html: string,
): { title?: string; company?: string; description: string } | null {
  const re =
    /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of html.matchAll(re)) {
    try {
      for (const posting of asPostings(JSON.parse(match[1].trim()))) {
        const description = htmlToText(String(posting.description ?? ''));
        if (description.length >= 120) {
          const org = posting.hiringOrganization;
          return {
            title: posting.title?.trim(),
            company: typeof org === 'string' ? org : org?.name?.trim(),
            description,
          };
        }
      }
    } catch {
      // malformed JSON-LD block: try the next one
    }
  }
  return null;
}

/** Visible text of the whole page, for AI extraction or as a last resort. */
export function pageText(html: string): { title: string; text: string } {
  const title = decodeEntities(
    html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '',
  ).trim();
  const body = html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html;
  return { title, text: htmlToText(body) };
}
