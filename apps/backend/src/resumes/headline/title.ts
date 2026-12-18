import { textHasKeyword } from '@resume-builder/shared';

const OCCUPATIONS = [
  {
    id: 'software',
    names:
      /^(?:software (?:development )?engineer|software developer|software programmer|application (?:engineer|developer)|swe|sde)$/i,
  },
  {
    id: 'software-testing',
    names:
      /^(?:(?:software )?(?:qa|quality assurance|test|testing|manual|manual qa|automation|automation qa|qa automation|test automation|automation test) (?:engineer|tester|analyst|specialist)|software (?:tester|quality engineer)|software (?:development )?engineer in test|sdet)$/i,
  },
  { id: 'data-engineer', names: /^(?:data engineer|data pipeline engineer)$/i },
  { id: 'data-analyst', names: /^data (?:analyst|analytics analyst)$/i },
  { id: 'data-scientist', names: /^data scientist$/i },
  {
    id: 'designer',
    names: /^(?:product|UX|UI\/UX|user experience) designer$/i,
  },
  { id: 'researcher', names: /^(?:UX|user experience|user) researcher$/i },
  { id: 'product-manager', names: /^product manager$/i },
  { id: 'project-manager', names: /^project manager$/i },
  { id: 'engineering-manager', names: /^(?:software )?engineering manager$/i },
  { id: 'accountant', names: /^(?:financial )?accountant$/i },
  { id: 'tax-accountant', names: /^tax accountant$/i },
] as const;

type Occupation = (typeof OCCUPATIONS)[number]['id'];
export const FOCUS_LABELS = {
  'full-stack': 'Full Stack',
  frontend: 'Frontend',
  backend: 'Backend',
  mobile: 'Mobile',
  web: 'Web',
  platform: 'Platform',
} as const;
export type Focus = keyof typeof FOCUS_LABELS;

const TECHNOLOGIES = [
  { label: 'Java', names: /^java$/i },
  { label: 'Python', names: /^python$/i },
  { label: 'JavaScript', names: /^(?:javascript|js)$/i },
  { label: 'TypeScript', names: /^(?:typescript|ts)$/i },
  { label: 'React', names: /^react(?:\.?js)?$/i },
  { label: 'Angular', names: /^angular$/i },
  { label: 'Vue', names: /^vue(?:\.?js)?$/i },
  { label: 'Node.js', names: /^node(?:[. ]?js)?$/i },
  { label: '.NET', names: /^\.?net(?: core)?$/i },
  { label: 'C#', names: /^c#$/i },
  { label: 'C++', names: /^c\+\+$/i },
  { label: 'Kotlin', names: /^kotlin$/i },
  { label: 'Swift', names: /^swift$/i },
  { label: 'Go', names: /^(?:go|golang)$/i },
  { label: 'Ruby', names: /^ruby$/i },
  { label: 'PHP', names: /^php$/i },
  { label: 'Rust', names: /^rust$/i },
] as const;
export type Technology = (typeof TECHNOLOGIES)[number]['label'];

const DOMAINS = [
  {
    label: 'Payments',
    names: /^(?:payments|payment processing)$/i,
    work: /\b(?:payment (?:processing|systems?|gateways?|APIs?)|payments platform|card transactions?)\b/i,
  },
  {
    label: 'E-commerce',
    names: /^(?:e[- ]?commerce|online retail)$/i,
    work: /\b(?:e[- ]?commerce|online retail|online shopping)\b/i,
  },
  {
    label: 'Healthcare',
    names: /^(?:healthcare|health care|healthtech)$/i,
    work: /\b(?:healthcare|health care|healthtech|electronic health records?|clinical systems?)\b/i,
  },
  {
    label: 'Financial Services',
    names: /^(?:financial services|banking|fintech)$/i,
    work: /\b(?:financial services|banking|fintech|banking systems?)\b/i,
  },
  {
    label: 'Logistics',
    names: /^(?:logistics|supply chain)$/i,
    work: /\b(?:logistics|supply chain|warehouse management)\b/i,
  },
] as const;
type Domain = (typeof DOMAINS)[number];

const SENIORITY =
  /^(Intern|Junior|Associate|Mid-Level|Senior|Staff|Principal|Lead)\s+/i;
const EMPLOYER_LEVEL =
  /\s+(?:(?:level|grade|l)\s*)?(?:[1-9]\d?|I|II|III|IV|V|VI)$/i;
const WORK_ANNOTATION =
  /^(?:remote|hybrid|on[- ]?site|full[- ]?time|part[- ]?time|contract)\b/i;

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

function readFocus(value: string): Focus | undefined {
  return (Object.keys(FOCUS_LABELS) as Focus[]).find(
    (id) => FOCUS_LABELS[id].toLowerCase() === value.toLowerCase(),
  );
}

function readTechnology(value: string): Technology | undefined {
  return TECHNOLOGIES.find(({ names }) => names.test(value))?.label;
}

function readSoftwareSpecialty(value: string):
  | {
      focus?: Focus;
      technology?: Technology;
    }
  | undefined {
  const focus = readFocus(value);
  const technology = readTechnology(value);
  if (focus || technology) return { focus, technology };

  for (const [id, label] of Object.entries(FOCUS_LABELS)) {
    const prefix = value.toLowerCase().startsWith(label.toLowerCase() + ' ');
    const suffix = value.toLowerCase().endsWith(' ' + label.toLowerCase());
    const remaining = prefix
      ? value.slice(label.length + 1)
      : suffix
        ? value.slice(0, -label.length - 1)
        : '';
    const tech = readTechnology(remaining);
    if (tech) return { focus: id as Focus, technology: tech };
  }
  return undefined;
}

export interface Role {
  occupation: Occupation;
  core: string;
  seniority: string;
  focus?: Focus;
  technology?: Technology;
  domain?: Domain;
  testing?: {
    automation: boolean;
    manual: boolean;
    aiAssisted: boolean;
  };
}

function readTitleParts(title?: string) {
  const [first, ...annotations] = normalizeTitle(title)
    .split(/\s*[,|()]\s*|\s+[-–—]\s+/)
    .filter((part) => part && !WORK_ANNOTATION.test(part));
  if (!first) return undefined;

  const level = SENIORITY.exec(first)?.[1];
  const seniority = level
    ? level[0].toUpperCase() + level.slice(1).toLowerCase()
    : '';
  const core = first.replace(SENIORITY, '').replace(EMPLOYER_LEVEL, '');
  return { core, seniority, annotations };
}

export function parseRole(title?: string): Role | undefined {
  const parts = readTitleParts(title);
  if (!parts) return undefined;
  const { core, seniority, annotations } = parts;
  const knownOccupation = OCCUPATIONS.find(({ names }) => names.test(core))?.id;
  const specialtyPrefix =
    /^(.*?) (?:Software |Application )?(?:Engineer|Developer|Programmer)$/i.exec(
      core,
    )?.[1];
  const specialized = specialtyPrefix
    ? readSoftwareSpecialty(specialtyPrefix)
    : undefined;
  const occupation = knownOccupation ?? (specialized ? 'software' : undefined);
  if (!occupation) return undefined;

  const specialties =
    occupation === 'software'
      ? [specialized, ...annotations.map(readSoftwareSpecialty)]
      : [];
  const focuses = new Set(specialties.flatMap((part) => part?.focus ?? []));
  const technologies = new Set(
    specialties.flatMap((part) => part?.technology ?? []),
  );
  if (
    focuses.size > 1 ||
    annotations.some((part) =>
      OCCUPATIONS.some(
        ({ names, id }) => id !== occupation && names.test(part),
      ),
    )
  )
    return undefined;
  const domains = DOMAINS.filter(({ names }) =>
    annotations.some((part) => names.test(part)),
  );
  const titleText = [core, ...annotations].join(' ');
  return {
    occupation,
    core,
    seniority,
    focus: [...focuses][0],
    technology:
      specialized?.technology ??
      (technologies.size === 1 ? [...technologies][0] : undefined),
    domain: domains.length === 1 ? domains[0] : undefined,
    testing:
      occupation === 'software-testing'
        ? {
            automation:
              /\b(?:automation|automated|sdet|engineer in test)\b/i.test(
                titleText,
              ),
            manual: /\bmanual\b/i.test(titleText),
            aiAssisted: AI_TEST_WORK.test(titleText),
          }
        : undefined,
  };
}

const PROFESSION_NOUN =
  /^(.+?) (Engineer|Developer|Programmer|Analyst|Scientist|Designer|Researcher|Consultant|Specialist|Architect|Manager|Tester|Accountant)$/i;

export function readProfession(title?: string) {
  const parts = readTitleParts(title);
  if (!parts) return undefined;
  const match = PROFESSION_NOUN.exec(parts.core);
  if (!match) return undefined;
  const [, subject, noun] = match;
  const family = /^(?:engineer|developer|programmer)$/i.test(noun)
    ? 'engineering'
    : noun.toLowerCase();
  return { ...parts, subject, noun, family };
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
