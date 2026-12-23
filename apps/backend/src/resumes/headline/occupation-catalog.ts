import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SPECIALTIES } from './catalog';
import { parseRole, normalizeTitle, occupationCore, type Role } from './title';

export interface OccupationalReference {
  id: string;
  code: string;
  title: string;
  aliases: string[];
  description: string;
  tasks: string[];
  regulated?: boolean;
}

export interface TitleCandidate {
  id: string;
  title: string;
  role?: Role;
  occupation?: OccupationalReference;
  similarity: number;
  requestedTitle?: string;
}

export const OCCUPATION_DATA = resolve(
  __dirname,
  '../../../assets/headline/occupations.json',
);

function key(value: string): string {
  return normalizeTitle(value)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+#/]+/gu, ' ')
    .trim();
}

function alternateKeys(title: string): string[] {
  const normalized = key(title);
  const withoutAbbreviation = key(title.replace(/\s*\([A-Z0-9]{2,12}\)$/, ''));
  return [...new Set([normalized, withoutAbbreviation])];
}

export function singularTitle(title: string): string {
  // O*NET canonical occupational groups often use a plural title.
  return title
    .replace(/\b([a-z]{3,})(?:ies)\b$/i, '$1y')
    .replace(/(?<![sui])s$/i, '');
}

let catalog:
  | {
      records: OccupationalReference[];
      canonical: Map<string, OccupationalReference[]>;
      aliases: Map<string, OccupationalReference[]>;
      version: string;
    }
  | undefined;

/** Read the catalog now (backend startup), not inside the first request. */
export function preloadOccupationCatalog(): void {
  loadCatalog();
}

function loadCatalog() {
  if (catalog) return catalog;
  const bytes = readFileSync(OCCUPATION_DATA);
  const records = JSON.parse(bytes.toString('utf8')) as OccupationalReference[];
  const canonical = new Map<string, OccupationalReference[]>();
  const aliases = new Map<string, OccupationalReference[]>();
  function add(
    index: Map<string, OccupationalReference[]>,
    title: string,
    record: OccupationalReference,
  ) {
    const normalized = key(title);
    if (!normalized) return;
    const items = index.get(normalized) ?? [];
    if (!items.includes(record)) items.push(record);
    index.set(normalized, items);
  }
  for (const record of records) {
    add(canonical, record.title, record);
    if (record.id.startsWith('onet:'))
      add(canonical, singularTitle(record.title), record);
    for (const title of record.aliases)
      for (const alias of alternateKeys(title)) add(aliases, alias, record);
  }
  catalog = {
    records,
    canonical,
    aliases,
    version: createHash('sha256').update(bytes).digest('hex'),
  };
  return catalog;
}

export function occupationalRecords(): readonly OccupationalReference[] {
  return loadCatalog().records;
}
export function occupationalDataVersion(): string {
  return loadCatalog().version;
}

/** A common canonical label from ESCO and O*NET describes one candidate.
 * Different meanings of a shared alternate title remain distinct. */
export function distinctCandidates(
  candidates: TitleCandidate[],
): TitleCandidate[] {
  const unique = new Map<string, TitleCandidate>();
  for (const candidate of candidates) {
    const role = candidate.role;
    const identity = role?.primary
      ? `${role.occupation}:${role.primary.id}:${role.technologies
          .map(({ label }) => label)
          .sort()
          .join(',')}`
      : role
        ? `${role.occupation}:${role.authority ?? key(role.core)}`
        : key(candidate.title);
    const previous = unique.get(identity);
    if (!previous || candidate.similarity > previous.similarity)
      unique.set(identity, candidate);
  }
  return [...unique.values()];
}

export function candidateFromOccupation(
  record: OccupationalReference,
  similarity = 1,
): TitleCandidate {
  return {
    id: record.id,
    title: record.title,
    role: parseRole(record.title),
    occupation: record,
    similarity,
  };
}

export function candidateFromRole(role: Role, title: string): TitleCandidate {
  return { id: `technical:${key(title)}`, title, role, similarity: 1 };
}

export function exactOccupationCandidates(title: string): TitleCandidate[] {
  const { canonical, aliases } = loadCatalog();
  for (const label of [title, occupationCore(title)]) {
    const normalized = key(label);
    const matches = canonical.get(normalized) ?? aliases.get(normalized);
    if (matches?.length)
      return distinctCandidates(
        matches.map((record) => ({
          ...candidateFromOccupation(record),
          requestedTitle: occupationCore(title),
        })),
      );
  }
  return [];
}

export function technicalTitleReferences(): TitleCandidate[] {
  return distinctCandidates(
    SPECIALTIES.flatMap((specialty) => {
      const title = specialty.headline ?? `${specialty.label} Engineer`;
      const role = parseRole(title);
      return role?.primary?.id === specialty.id
        ? [candidateFromRole(role, title)]
        : [];
    }),
  );
}

/** Cross-source records with an explicit canonical-to-alias match describe
 * equivalent occupations. Shared generic aliases alone are insufficient. */
const equivalences = new Map<string, OccupationalReference[]>();
export function equivalentOccupations(
  record: OccupationalReference,
): OccupationalReference[] {
  const cached = equivalences.get(record.id);
  if (cached) return cached;
  const { canonical, aliases } = loadCatalog();
  const source = record.id.split(':')[0];
  const matches = [
    ...(canonical.get(key(record.title)) ?? []),
    ...(aliases.get(key(record.title)) ?? []),
    ...record.aliases.flatMap((alias) => canonical.get(key(alias)) ?? []),
  ];
  const words = (title: string) =>
    new Set(
      key(title)
        .split(' ')
        .map(singularTitle)
        .filter(
          (word) =>
            word.length > 2 && !['and', 'the', 'for', 'with'].includes(word),
        ),
    );
  const originalWords = words(record.title);
  const related = (other: OccupationalReference) => {
    const otherWords = words(other.title);
    const overlap = [...otherWords].filter((word) =>
      originalWords.has(word),
    ).length;
    return (
      overlap >= Math.max(1, Math.min(2, originalWords.size, otherWords.size))
    );
  };
  const records = [
    ...new Set([
      record,
      ...matches.filter(
        (other) =>
          other.id.split(':')[0] !== source &&
          !other.id.startsWith('isco:') &&
          related(other),
      ),
    ]),
  ];
  equivalences.set(record.id, records);
  return records;
}

export function sameOccupationalFamily(
  left?: OccupationalReference,
  right?: OccupationalReference,
): boolean {
  if (!left || !right) return false;
  if (left.id === right.id || key(left.title) === key(right.title)) return true;
  if (left.id.startsWith('onet:') && right.id.startsWith('onet:'))
    return left.code.split('.')[0] === right.code.split('.')[0];
  if (left.id.startsWith('onet:') || right.id.startsWith('onet:'))
    return equivalentOccupations(left).some((record) => record.id === right.id);
  return left.code.slice(0, 4) === right.code.slice(0, 4);
}

/** Adjacent unit groups may share real applied work. They are useful
 * comparison candidates for classification, not automatic counter-evidence. */
export function sameOccupationalGroup(
  left?: OccupationalReference,
  right?: OccupationalReference,
): boolean {
  if (!left || !right) return false;
  if (sameOccupationalFamily(left, right)) return true;
  if (left.id.startsWith('onet:') !== right.id.startsWith('onet:'))
    return false;
  return left.code.slice(0, 2) === right.code.slice(0, 2);
}

export function matchesOccupationTitle(
  title: string | undefined,
  record: OccupationalReference,
): boolean {
  if (!title) return false;
  const titleKey = key(occupationCore(title));
  if (
    key(record.title) === titleKey ||
    (record.id.startsWith('onet:') &&
      key(singularTitle(record.title)) === titleKey)
  )
    return true;
  const matches = exactOccupationCandidates(title);
  return (
    matches.length === 1 &&
    (matches[0].id === record.id || key(matches[0].title) === key(record.title))
  );
}

/** Titles implying licensure, protected professional status or authority
 * require documented occupational history before changing profession. */
export function requiresOccupationalHistory(
  record: OccupationalReference,
): boolean {
  return (
    !!record.regulated ||
    (record.id.startsWith('onet:')
      ? /^(?:11|23|29|31|33)-/.test(record.code)
      : /^(?:0|1|22|32|261)/.test(record.code)) ||
    /\b(?:chief|director|manager|head of|supervisor|licensed|registered|certified)\b/i.test(
      record.title,
    )
  );
}

export function hasDocumentedTitleClaims(
  title: string,
  history: readonly (string | undefined)[],
): boolean {
  const claims =
    occupationCore(title).match(
      /\b(?:licensed|registered|certified|chief|director|manager|supervisor|principal|head of)\b/gi,
    ) ?? [];
  return claims.every((claim) =>
    history.some(
      (entry) => !!entry && ` ${key(entry)} `.includes(` ${key(claim)} `),
    ),
  );
}

export function occupationalHeadline(title: string, seniority = ''): string {
  const words = occupationCore(title).split(' ');
  const formatted = words
    .map((word, index) =>
      index && /^(?:and|of|in|for|with|the|to)$/i.test(word)
        ? word.toLowerCase()
        : word[0]?.toUpperCase() + word.slice(1),
    )
    .join(' ');
  return [seniority, formatted].filter(Boolean).join(' ');
}
