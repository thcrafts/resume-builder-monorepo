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

export function urlMatchCandidates(raw: string): string[] {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return [];
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return [];
  url.hash = '';
  const base = `${url.origin}${url.pathname}`.replace(/\/+$/, '');
  const paths = new Set([base]);
  const withoutApply = base.replace(APPLY_SUFFIX, '').replace(/\/+$/, '');
  paths.add(withoutApply);

  // Only identifying params are kept (gh_jid on company-hosted Greenhouse).
  const kept = [...url.searchParams].filter(([k]) => ID_PARAM.test(k));
  const query = kept.length
    ? `?${kept.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`
    : '';

  const out = new Set<string>();
  for (const p of paths) {
    if (query) out.add(`${p}${query}`.toLowerCase());
    out.add(p.toLowerCase());
    // Stored without the query when it was time-valued only; keep the full
    // original form too in case the collector kept other params.
    if (url.search) out.add(`${p}${url.search}`.toLowerCase());
  }
  return [...out].filter(Boolean);
}
