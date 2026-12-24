/**
 * Matching a resume to a job by company + job title. Case, punctuation,
 * accents and legal suffixes are ignored, so "Stripe, Inc." matches
 * "stripe" and "Sr. Backend Engineer" matches "sr backend engineer".
 * Used for "applied before" warnings and to link resumes made without a
 * board job to the board job they were for.
 */

const LEGAL_SUFFIXES = new Set([
  'inc',
  'incorporated',
  'llc',
  'ltd',
  'limited',
  'gmbh',
  'corp',
  'corporation',
  'co',
  'company',
  'plc',
  'sa',
  'bv',
  'ag',
  'pty',
  'llp',
]);

function words(text: string | null | undefined): string[] {
  return (text ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function normalizeCompany(name: string | null | undefined): string {
  const w = words(name);
  while (w.length > 1 && LEGAL_SUFFIXES.has(w[w.length - 1])) w.pop();
  return w.join(' ');
}

export function normalizeTitle(title: string | null | undefined): string {
  return words(title).join(' ');
}

/**
 * Same company, also when one spelling runs the words together
 * ("Motorolasolutions" = "Motorola Solutions, Inc.").
 */
export function sameCompany(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const ca = normalizeCompany(a);
  const cb = normalizeCompany(b);
  if (!ca || !cb) return false;
  return ca === cb || ca.replace(/ /g, '') === cb.replace(/ /g, '');
}

/**
 * Looser than sameCompany, for "is this still the prefilled job's company?":
 * also when every word of one name is in the other ("Zillow" and
 * "ZINC Zillow, Inc."). Clearly different companies don't match.
 */
export function relatedCompany(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  if (sameCompany(a, b)) return true;
  const wa = normalizeCompany(a).split(' ').filter(Boolean);
  const wb = normalizeCompany(b).split(' ').filter(Boolean);
  if (!wa.length || !wb.length) return false;
  const [short, long] = wa.length <= wb.length ? [wa, wb] : [wb, wa];
  const words = new Set(long);
  return short.every((w) => words.has(w));
}

export function sameCompanyAndTitle(
  a: { company?: string | null; title?: string | null },
  b: { company?: string | null; title?: string | null },
): boolean {
  const ca = normalizeCompany(a.company);
  const ta = normalizeTitle(a.title);
  return (
    !!ca &&
    !!ta &&
    ca === normalizeCompany(b.company) &&
    ta === normalizeTitle(b.title)
  );
}

/**
 * The resume is for this job: same company (see sameCompany) and the same
 * normalized title.
 */
export function matchesJob(
  resume: { company?: string | null; title?: string | null },
  job: { company?: string | null; title?: string | null },
): boolean {
  const title = normalizeTitle(resume.title);
  return (
    !!title &&
    sameCompany(resume.company, job.company) &&
    title === normalizeTitle(job.title)
  );
}

/**
 * Share of the shorter title's words found in the other (0..1):
 * "Senior Mobile Engineer" vs "Senior Mobile Engineer (Android)" = 1.
 */
export function titleOverlap(
  a: string | null | undefined,
  b: string | null | undefined,
): number {
  const wa = new Set(words(a));
  const wb = new Set(words(b));
  if (!wa.size || !wb.size) return 0;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared += 1;
  return shared / Math.min(wa.size, wb.size);
}
