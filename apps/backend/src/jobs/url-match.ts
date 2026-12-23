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

const WORKABLE_POSTING = /^\/([a-z0-9_-]+)\/j\/([a-z0-9]+)(?:\/apply)?\/?$/i;

function webUrl(raw: string): URL | null {
  try {
    const url = new URL(raw.trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

function workablePosting(url: URL) {
  if (url.hostname !== 'apply.workable.com') return null;
  const match = WORKABLE_POSTING.exec(url.pathname);
  if (!match) return null;
  const [, board, code] = match;
  return { boardSlug: board.toLowerCase(), code };
}

export function workablePostingFromUrl(raw: string) {
  const url = webUrl(raw);
  return url ? workablePosting(url) : null;
}

export function urlMatchCandidates(raw: string): string[] {
  const url = webUrl(raw);
  if (!url) return [];
  url.hash = '';
  const base = `${url.origin}${url.pathname}`.replace(/\/+$/, '');
  const paths = new Set([base]);
  const withoutApply = base.replace(APPLY_SUFFIX, '').replace(/\/+$/, '');
  paths.add(withoutApply);
  if (workablePosting(url)) paths.add(`${withoutApply}/apply`);

  // Only identifying params are kept (gh_jid on company-hosted Greenhouse).
  const kept = [...url.searchParams].filter(([k]) => ID_PARAM.test(k));
  const query = kept.length
    ? `?${kept.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`
    : '';

  const out = new Set<string>();
  for (const p of paths) {
    // Stored without the query when it was time-valued only; keep the full
    // original form too in case the collector kept other params. The
    // collector only trims a trailing slash at the very end, so
    // "/careers/?gh_jid=1" stays stored with its slash before the query.
    for (const q of new Set([query, url.search].filter(Boolean))) {
      out.add(`${p}${q}`.toLowerCase());
      out.add(`${p}/${q}`.toLowerCase());
    }
    out.add(p.toLowerCase());
  }
  return [...out].filter(Boolean);
}
