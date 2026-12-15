/**
 * Candidate `canonicalUrl` keys for a browser tab URL, so the extension can
 * find the collected job a tab belongs to.
 *
 * The collector stores canonicalUrl = posting URL without time-valued query
 * params, lower-cased, no trailing slash. A tab may be the posting itself or
 * its application form, which ATSs put at a suffix (`/apply`,
 * `/application`) or behind a fragment (`#app`).
 */
const APPLY_SUFFIX = /\/(apply|application|applications\/new|apply\/?)$/i;
/** Query params that identify a posting (kept); everything else is dropped. */
const ID_PARAM =
  /^(gh_jid|jid|jobid|job_id|id|posting|req|reqid|lever-origin)$/i;

const GREENHOUSE_HOST = /^(job-)?boards(\.eu)?\.greenhouse\.io$/;
const GREENHOUSE_POSTING = /^\/[^/]+\/jobs\/(\d+)\/?$/i;

function webUrl(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
}

function greenhouseIds(url: URL) {
  const pathId = GREENHOUSE_HOST.test(url.hostname)
    ? GREENHOUSE_POSTING.exec(url.pathname.replace(APPLY_SUFFIX, ''))?.[1]
    : undefined;
  const queryIds = [...url.searchParams]
    .filter(([key]) => key.toLowerCase() === 'gh_jid')
    .map(([, value]) => value);
  const ids = new Set(pathId ? [pathId, ...queryIds] : queryIds);
  const id = ids.values().next().value;
  const valid = ids.size === 0 || (ids.size === 1 && !!id && /^\d+$/.test(id));
  return { pathId, id, valid };
}

export function greenhousePostingId(raw: string): string | undefined {
  const url = webUrl(raw);
  if (!url) return undefined;
  const { id, valid } = greenhouseIds(url);
  return valid ? id : undefined;
}

export function urlMatchCandidates(raw: string): string[] {
  const url = webUrl(raw);
  if (!url) return [];
  const { pathId, valid } = greenhouseIds(url);
  if (!valid) return [];
  url.hash = '';
  const base = `${url.origin}${url.pathname}`.replace(/\/+$/, '');
  const paths = new Set([base]);
  const withoutApply = base.replace(APPLY_SUFFIX, '').replace(/\/+$/, '');
  paths.add(withoutApply);
  if (pathId) {
    const alias = new URL(withoutApply);
    alias.hostname = url.hostname.startsWith('job-')
      ? url.hostname.slice(4)
      : `job-${url.hostname}`;
    paths.add(alias.href);
  }

  // Only identifying params are kept (gh_jid on company-hosted Greenhouse).
  const kept = [...url.searchParams].filter(([k]) => ID_PARAM.test(k));
  const hasPostingParam = kept.some(([key]) => key.toLowerCase() !== 'lever-origin');
  const query = kept.length
    ? `?${kept.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`
    : '';

  const out = new Set<string>();
  for (const p of paths) {
    if (query) out.add(`${p}${query}`.toLowerCase());
    if (!hasPostingParam || pathId) out.add(p.toLowerCase());
    // Stored without the query when it was time-valued only; keep the full
    // original form too in case the collector kept other params.
    if (url.search) out.add(`${p}${url.search}`.toLowerCase());
  }
  return [...out].filter(Boolean);
}
