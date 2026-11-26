/**
 * "Did I apply to this before?" matching: company + job title only.
 * Case, punctuation and legal suffixes are ignored so that
 * "Stripe, Inc." matches "stripe" and "Sr. Backend Engineer" matches
 * "sr backend engineer".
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
