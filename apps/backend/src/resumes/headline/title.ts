import { textHasKeyword } from '@resume-builder/shared';
import {
  DOMAINS,
  SPECIALTIES,
  TECHNOLOGIES,
  getSpecialty,
  type Domain,
  type Occupation,
  type Specialty,
  type Technology,
} from './catalog';

const SENIORITY =
  /^(Senior Staff|Senior Principal|Intern|Junior|Associate|Mid-Level|Senior|Staff|Principal|Lead)\s+/i;
const EMPLOYER_LEVEL =
  /\s+(?:(?:level|grade|l)\s*)?(?:[1-9]\d?|I|II|III|IV|V|VI)$/i;
const WORK_ANNOTATION =
  /^(?:remote|hybrid|on[- ]?site|full[- ]?time|part[- ]?time|contract)\b/i;
const PROFESSION_NOUN =
  /^(?:(.+?) )?(Engineer|Developer|Programmer|Analyst|Scientist|Designer|Researcher|Consultant|Specialist|Architect|Manager|Tester|Accountant|Administrator|Lead)$/i;
const GENERAL_SOFTWARE =
  /^(?:software(?: development)? (?:engineer|developer|programmer|consultant|specialist)|application (?:engineer|developer)|computer programmer|programmer analyst|swe|sde|developer|solutions developer|software design engineer|product engineer|product software engineer|software (?:solutions|implementation|engineering|development) (?:engineer|specialist))$/i;
const OTHER_OCCUPATIONS: Array<{ occupation: Occupation; names: RegExp }> = [
  {
    occupation: 'data-analyst',
    names: /^data (?:analyst|analytics analyst)$/i,
  },
  {
    occupation: 'data-scientist',
    names: /^(?:data scientist|applied scientist)$/i,
  },
  {
    occupation: 'designer',
    names: /^(?:product|UX|UI\/UX|user experience) designer$/i,
  },
  {
    occupation: 'researcher',
    names: /^(?:UX|user experience|user) researcher$/i,
  },
  { occupation: 'product-manager', names: /^product manager$/i },
  { occupation: 'project-manager', names: /^project manager$/i },
  { occupation: 'accountant', names: /^(?:financial )?accountant$/i },
  { occupation: 'tax-accountant', names: /^tax accountant$/i },
];

export const AI_TEST_WORK =
  /\b(?:AI[- ]assisted testing|AI[- ]powered testing|AI[- ]generated test (?:cases|scripts)|(?:AI|LLMs?) (?:to|for) (?:generate|generating|design|designing|automate|automating) test)\b/i;

export function normalizeTitle(title?: string): string {
  return (title ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\bSr\b\.?/gi, 'Senior')
    .replace(/\bJr\b\.?/gi, 'Junior')
    .replace(/\bFull[\s-]?stack\b/gi, 'Full Stack')
    .replace(/\bFront[\s-]?end\b/gi, 'Frontend')
    .replace(/\bBack[\s-]?end\b/gi, 'Backend');
}

export function occupationCore(title?: string): string {
  return normalizeTitle(title)
    .replace(SENIORITY, '')
    .replace(EMPLOYER_LEVEL, '')
    .trim();
}

/** Split descriptive posting labels without splitting hyphenated words or AI/ML. */
export function postingTitleFragments(title?: string): string[] {
  return normalizeTitle(title)
    .split(/\s*[,|()]\s*|\s+[-–—/]\s+/)
    .map((part) => part.trim())
    .filter((part) => part && !WORK_ANNOTATION.test(part));
}

/** A trusted employer label is metadata, even if it contains occupation words. */
export function normalizePostingTitle(
  title?: string,
  companyName?: string,
): string {
  const normalized = normalizeTitle(title);
  const employerKey = (value: string) =>
    value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const company = employerKey(companyName ?? '');
  if (!company) return normalized;
  const literal = escapePattern(normalizeTitle(companyName));
  const separator = String.raw`(?:\s*[,|()]\s*|\s+[-–—]\s+)`;
  const stripped = normalized
    .replace(new RegExp(`^${literal}${separator}`, 'i'), '')
    .replace(new RegExp(`${separator}${literal}\\)?$`, 'i'), '');
  if (stripped !== normalized && stripped.trim()) return stripped.trim();
  // Accept equivalent punctuation in the stored employer name.
  const parts = normalized.split(/(\s*[,|()]\s*|\s+[-–—]\s+)/);
  if (
    !parts.some(
      (part, index) => index % 2 === 0 && employerKey(part) === company,
    )
  )
    return normalized;
  return (
    parts
      .filter(
        (part, index) =>
          index % 2 === 0 && employerKey(part) !== company && part.trim(),
      )
      .join(' - ') || normalized
  );
}

function titleKey(value: string): string {
  return normalizeTitle(value)
    .toLowerCase()
    .replace(/-/g, ' ')
    .replace(/\s*\/\s*/g, '/')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapePattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

type Component =
  | { kind: 'specialty'; value: Specialty }
  | { kind: 'technology'; value: Technology }
  | { kind: 'domain'; value: Domain };

const catalogEntries: Component[] = [
  ...SPECIALTIES.map((value): Component => ({ kind: 'specialty', value })),
  ...TECHNOLOGIES.map((value): Component => ({ kind: 'technology', value })),
  ...DOMAINS.map((value): Component => ({ kind: 'domain', value })),
];

const aliases = new Map<string, Component>();
for (const component of catalogEntries) {
  for (const alias of component.value.aliases) {
    const key = titleKey(alias);
    if (!aliases.has(key)) aliases.set(key, component);
  }
}
const componentPattern = new RegExp(
  '(?<![a-z0-9+#])(?:' +
    [...aliases.keys()]
      .sort((a, b) => b.length - a.length)
      .map(escapePattern)
      .join('|') +
    ')(?![a-z0-9+#])',
  'gi',
);

function readComponents(text: string) {
  const specialties = new Map<string, Specialty>();
  const technologies = new Map<string, Technology>();
  const domains = new Map<string, Domain>();
  const remaining = titleKey(text).replace(componentPattern, (match) => {
    const component = aliases.get(match.toLowerCase())!;
    switch (component.kind) {
      case 'specialty':
        specialties.set(component.value.id, component.value);
        break;
      case 'technology':
        technologies.set(component.value.label, component.value);
        break;
      case 'domain':
        domains.set(component.value.label, component.value);
        break;
    }
    return ' ';
  });
  return {
    specialties: [...specialties.values()],
    technologies: [...technologies.values()],
    domains: [...domains.values()],
    remaining: remaining.trim().replace(/\s+/g, ' '),
  };
}

export interface Role {
  occupation: Occupation;
  core: string;
  seniority: string;
  specialties: Specialty[];
  technologies: Technology[];
  domain?: Domain;
  authority?: string;
  primary?: Specialty;
  testing?: { automation: boolean; manual: boolean; aiAssisted: boolean };
}

export function readTitleParts(title?: string) {
  const [first, ...annotations] = normalizeTitle(title)
    .split(/\s*[,|()]\s*|\s+[-–—]\s+/)
    .filter((part) => part && !WORK_ANNOTATION.test(part));
  if (!first) return undefined;
  const level = SENIORITY.exec(first)?.[1];
  return {
    core: first.replace(SENIORITY, '').replace(EMPLOYER_LEVEL, ''),
    seniority: level
      ? level
          .split(' ')
          .map((word) => word[0].toUpperCase() + word.slice(1).toLowerCase())
          .join(' ')
      : '',
    annotations,
  };
}

const SPECIALTY_ORDER = [
  'api-qa',
  'performance-qa',
  'security-qa',
  'mobile-qa',
  'frontend-qa',
  'backend-qa',
  'test-infra',
  'qa-automation',
  'manual-qa',
  'qa',
  'data-ai',
  'ai-ml',
  'game-engine',
  'multiplayer',
  'game',
  'appsec',
  'cloud-security',
  'network-security',
  'infrastructure-security',
  'iam',
  'devsecops',
  'penetration',
  'vulnerability',
  'crypto',
  'security',
  'rag',
  'llm',
  'genai',
  'agents',
  'ai-automation',
  'conversational-ai',
  'deep-learning',
  'nlp',
  'vision',
  'mlops',
  'ml-platform',
  'ai-platform',
  'prompt',
  'applied-science',
  'ml',
  'ai',
  'dbadmin',
  'etl',
  'analytics',
  'database',
  'data',
  'cicd',
  'sre',
  'devops',
  'observability',
  'infrastructure',
  'cloud',
  'full-stack',
  'design-systems',
  'accessibility',
  'frontend',
  'backend',
  'mobile',
  'microservices',
  'distributed',
  'api',
  'embedded',
  'firmware',
  'operating-systems',
  'real-time',
  'robotics',
  'automotive',
  'iot',
  'device-software',
  'graphics',
  'simulation',
  'smart-contract',
  'web3',
  'blockchain',
  'protocol',
  'defi',
  'erp',
  'crm',
  'mainframe',
  'enterprise',
  'developer-tools',
  'recommendations',
  'search',
  'gis',
  'networking',
  'research',
  'edge',
  'transformation',
  'performance',
  'automation',
  'platform',
  'integration',
  'web',
  'systems',
  'architecture',
  'leadership',
];

const priority = new Map(SPECIALTY_ORDER.map((id, index) => [id, index]));
function choosePrimary(specialties: Specialty[]): Specialty | undefined {
  return [...specialties].sort(
    (a, b) => (priority.get(a.id) ?? 999) - (priority.get(b.id) ?? 999),
  )[0];
}

function authorityOf(
  core: string,
): { occupation: Occupation; authority: string } | undefined {
  if (/^(?:cto|chief technology officer)$/i.test(core))
    return { occupation: 'executive', authority: 'CTO' };
  if (/^(?:vp|vice president) of (?:software )?engineering$/i.test(core))
    return { occupation: 'executive', authority: 'VP of Engineering' };
  if (/^head of (?:software )?engineering$/i.test(core))
    return { occupation: 'executive', authority: 'Head of Engineering' };
  if (/^director of (?:software )?engineering$/i.test(core))
    return { occupation: 'executive', authority: 'Director of Engineering' };
  if (/^(?:software )?engineering manager$/i.test(core))
    return {
      occupation: 'engineering-manager',
      authority: 'Engineering Manager',
    };
  if (/^(?:technical|engineering|software development) lead$/i.test(core))
    return { occupation: 'technical-lead', authority: 'Technical Lead' };
  return undefined;
}

/** Parse the title once into compatible occupation, specialty, technology and level components. */
export function parseRole(title?: string): Role | undefined {
  const parts = readTitleParts(title);
  if (!parts) return undefined;
  const { core, seniority, annotations } = parts;
  const authority = authorityOf(core);
  const other = OTHER_OCCUPATIONS.find(({ names }) => names.test(core));
  const coreMatch = readComponents(core);
  const coreNoun = PROFESSION_NOUN.exec(core)?.[2] ?? '';
  const knownSoftware = GENERAL_SOFTWARE.test(core);
  const knownAbbreviation =
    /^(?:sdet|swe|sde|sre|dba|software (?:development )?engineer in test)$/i.test(
      core,
    );
  if (!authority && !other && !knownSoftware && !knownAbbreviation && !coreNoun)
    return undefined;

  // A recognized annotation can clarify a specialty; a second, different
  // occupation is ambiguous. Parenthetical abbreviations remain aliases.
  const annotationParts = annotations.flatMap((part) => {
    if (authority && authorityOf(part)?.authority === authority.authority)
      return [];
    const competing =
      OTHER_OCCUPATIONS.some(({ names }) => names.test(part)) ||
      authorityOf(part) ||
      (/\b(?:engineer|developer|architect|manager|analyst|scientist|designer|researcher|tester|administrator)$/i.test(
        part,
      ) &&
        !/^(?:software (?:development )?engineer in test)$/i.test(part));
    if (competing) return [{ conflict: true, part: readComponents(part) }];
    const parsed = readComponents(part.replace(/\s+role$/i, ''));
    return parsed.remaining ? [] : [{ conflict: false, part: parsed }];
  });
  if (annotationParts.some(({ conflict }) => conflict)) return undefined;

  const specialties = [
    ...new Map(
      [
        ...coreMatch.specialties,
        ...annotationParts.flatMap(({ part }) => part.specialties),
      ].map((item) => [item.id, item]),
    ).values(),
  ];
  const technologies = [
    ...new Map(
      [
        ...coreMatch.technologies,
        ...annotationParts.flatMap(({ part }) => part.technologies),
      ].map((item) => [item.label, item]),
    ).values(),
  ];
  const domains = [
    ...new Map(
      [
        ...coreMatch.domains,
        ...annotationParts.flatMap(({ part }) => part.domains),
      ].map((item) => [item.label, item]),
    ).values(),
  ];
  const coreRemaining = coreMatch.remaining
    .replace(
      /\b(?:software|application|product|computer|engineering|development|solutions|implementation|business|hardware|integration|quality|build|release|cross|platform|design|technical|engineer|developer|programmer|analyst|scientist|designer|researcher|consultant|specialist|architect|manager|tester|accountant|administrator|lead|in|sde|swe|sdet|sre|dba)\b/g,
      '',
    )
    .trim();
  if (
    !authority &&
    !other &&
    !knownSoftware &&
    !knownAbbreviation &&
    (coreRemaining ||
      (!specialties.length && !technologies.length && !domains.length))
  )
    return undefined;
  if (
    specialties.some((item) => item.id === 'frontend') &&
    specialties.some((item) => item.id === 'backend') &&
    !specialties.some((item) => item.id === 'full-stack')
  )
    return undefined;
  const inferred = technologies.flatMap((item) =>
    item.specialty ? (getSpecialty(item.specialty) ?? []) : [],
  );
  const candidates = specialties.length ? specialties : inferred;
  const scopedFamily = ['game', 'blockchain', 'mobile', 'embedded'].find(
    (family) => candidates.some((item) => item.family === family),
  );
  const primary = choosePrimary(
    candidates.some((item) =>
      ['testing', 'security', 'ai'].includes(item.family),
    ) || !scopedFamily
      ? candidates
      : candidates.filter((item) => item.family === scopedFamily),
  );
  let occupation =
    authority?.occupation ??
    other?.occupation ??
    primary?.occupation ??
    'software';
  if (!authority && !other && /^architect$/i.test(coreNoun))
    occupation = 'architect';
  if (occupation === 'software' && /\b(?:qa|testing|test|sdet)\b/i.test(core))
    occupation = 'software-testing';
  // An ordinary programming language remains a software specialization.
  const testingTitle = [core, ...annotations].join(' ');
  return {
    occupation,
    core,
    seniority,
    specialties,
    technologies,
    primary,
    domain: domains.length === 1 ? domains[0] : undefined,
    authority: authority?.authority,
    testing:
      occupation === 'software-testing'
        ? {
            automation:
              /\b(?:automation|automated|sdet|engineer in test)\b/i.test(
                testingTitle,
              ),
            manual: /\bmanual\b/i.test(testingTitle),
            aiAssisted: AI_TEST_WORK.test(testingTitle),
          }
        : undefined,
  };
}

export function readProfession(title?: string) {
  const parts = readTitleParts(title);
  if (!parts) return undefined;
  const match = PROFESSION_NOUN.exec(parts.core);
  if (!match?.[1]) return undefined;
  const [, subject, noun] = match;
  return {
    ...parts,
    subject,
    noun,
    family: /^(?:engineer|developer|programmer)$/i.test(noun)
      ? 'engineering'
      : noun.toLowerCase(),
  };
}

function isSpecialtyPhrase(value: string): boolean {
  return (
    /^[a-z][a-z0-9+#. -]*$/i.test(value) &&
    value.length <= 80 &&
    value.split(/\s+/).length <= 6 &&
    !/\b(?:teams?|departments?|divisions?|groups?|offices?|locations?|level|grade|remote|hybrid|contract|and|or)\b/i.test(
      value,
    )
  );
}

export function specialtyLabel(value: string): string {
  return value.replace(/\b[a-z]/g, (first) => first.toUpperCase());
}

export function readUnclassifiedProfession(title?: string) {
  const role = readProfession(title);
  if (
    !role ||
    parseRole(role.core) ||
    !isSpecialtyPhrase(role.subject) ||
    role.annotations.some((part) => PROFESSION_NOUN.test(part))
  )
    return undefined;
  const annotations = role.annotations.filter(
    (part) =>
      isSpecialtyPhrase(part) &&
      textHasKeyword(part, role.subject) &&
      part.toLowerCase() !== role.subject.toLowerCase(),
  );
  return {
    ...role,
    topic: annotations.length === 1 ? annotations[0] : role.subject,
  };
}

export type UnclassifiedProfession = NonNullable<
  ReturnType<typeof readUnclassifiedProfession>
>;
