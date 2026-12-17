import {
  resolveHeadlineMode,
  type CompanyEntry,
  type HeadlineMode,
} from '@resume-builder/shared';

const OCCUPATIONS = [
  {
    id: 'software',
    names:
      /^(?:software (?:development )?engineer|software developer|application developer|swe|sde)$/i,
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
const FOCUS_LABELS = {
  'full-stack': 'Full Stack',
  frontend: 'Frontend',
  backend: 'Backend',
  'java-backend': 'Java Backend',
} as const;
type Focus = keyof typeof FOCUS_LABELS;

const SENIORITY =
  /^(Intern|Junior|Associate|Mid-Level|Senior|Staff|Principal|Lead)\s+/i;
const EMPLOYER_LEVEL =
  /\s+(?:(?:level|grade|l)\s*)?(?:[1-9]\d?|I|II|III|IV|V|VI)$/i;
const WORK_ANNOTATION =
  /^(?:remote|hybrid|on[- ]?site|full[- ]?time|part[- ]?time|contract)\b/i;

const FRONTEND_WORK =
  /\b(?:frontend|front[- ]end|client[- ]side|user interfaces?|UI components?|React components?)\b/i;
const BACKEND_WORK =
  /\b(?:backend|back[- ]end|server[- ]side|APIs?|microservices?)\b/i;
const APPLIED_WORK =
  /^(?:(?:I|we)\s+)?(?:architected|built|created|deployed|designed|developed|implemented|integrated|maintained|migrated|operated|refactored|shipped|wrote)\b/i;
const JAVA = /\bJava\b(?!\s*Script\b)/i;
const PAYMENTS_WORK =
  /\b(?:payment (?:processing|systems?|gateways?|APIs?)|payments platform|card transactions?)\b/i;
const PEOPLE_MANAGEMENT =
  /^(?:(?:I|we)\s+)?(?:managed|supervised) (?:(?:a team of|a|our|my|\d+) )?(?:software engineers|engineers|engineering team|software developers|direct reports)\b/i;
const USER_RESEARCH =
  /^(?:(?:I|we)\s+)?(?:conducted|ran|led)\b.*\b(?:user research|usability tests?|user interviews)\b/i;

function normalizeTitle(title?: string): string {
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

interface Role {
  occupation: Occupation;
  core: string;
  seniority: string;
  focus?: Focus;
  payments: boolean;
}

function parseRole(title?: string): Role | undefined {
  const [first, ...annotations] = normalizeTitle(title)
    .split(/\s*[,|()]\s*|\s+[-–—]\s+/)
    .filter((part) => part && !WORK_ANNOTATION.test(part));
  if (!first) return undefined;

  const level = SENIORITY.exec(first)?.[1];
  const seniority = level
    ? level[0].toUpperCase() + level.slice(1).toLowerCase()
    : '';
  const core = first.replace(SENIORITY, '').replace(EMPLOYER_LEVEL, '');
  const specialized =
    /^(Java Backend|Full Stack|Frontend|Backend) (?:Software )?(?:Engineer|Developer)$/i.exec(
      core,
    );
  const occupation = specialized
    ? 'software'
    : OCCUPATIONS.find(({ names }) => names.test(core))?.id;
  if (!occupation) return undefined;

  const suffixFocus = annotations.flatMap((part) => readFocus(part) ?? []);
  const focus = specialized ? readFocus(specialized[1]) : suffixFocus[0];
  const distinctFocus = new Set([focus, ...suffixFocus].filter(Boolean));
  if (
    distinctFocus.size > 1 ||
    (focus && occupation !== 'software') ||
    annotations.some((part) =>
      OCCUPATIONS.some(
        ({ names, id }) => id !== occupation && names.test(part),
      ),
    )
  )
    return undefined;
  return {
    occupation,
    core,
    seniority,
    focus,
    payments: annotations.some((part) =>
      /^(?:payments|payment processing)$/i.test(part),
    ),
  };
}

type Employment = Pick<CompanyEntry, 'title' | 'mission' | 'context'>;

function experienceStatements(companies: readonly Employment[]): string[] {
  return companies.flatMap(({ mission, context }) =>
    [mission ?? '', context ?? ''].flatMap((text) =>
      text.split(/\r?\n|(?<=[.!?])\s+(?=[A-Z])/).map(
        (line) =>
          line
            .trim()
            .replace(/^(?:[-*•]|\d+[.)])\s+/, '')
            .split(
              /\b(?:without|rather than|instead of|but not|never used)\b/i,
              1,
            )[0],
      ),
    ),
  );
}

function supportsFocus(
  focus: Focus,
  roles: Role[],
  statements: string[],
): boolean {
  if (roles.some((role) => role.focus === focus)) return true;
  const applied = statements.filter((statement) =>
    APPLIED_WORK.test(statement),
  );
  const front =
    roles.some(
      (role) => role.focus === 'frontend' || role.focus === 'full-stack',
    ) || applied.some((statement) => FRONTEND_WORK.test(statement));
  const back =
    roles.some(
      (role) =>
        role.focus === 'backend' ||
        role.focus === 'java-backend' ||
        role.focus === 'full-stack',
    ) || applied.some((statement) => BACKEND_WORK.test(statement));
  if (focus === 'java-backend') {
    return applied.some(
      (statement) => JAVA.test(statement) && BACKEND_WORK.test(statement),
    );
  }
  if (focus === 'full-stack') return front && back;
  return focus === 'frontend' ? front : back;
}

export function selectResumeHeadline(input: {
  profileTitle?: string;
  postingTitle?: string;
  companies: readonly Employment[];
  mode?: HeadlineMode;
}): string | undefined {
  const profileTitle = normalizeTitle(input.profileTitle ?? '');
  if (!profileTitle) return undefined;
  const mode = resolveHeadlineMode(input.mode);
  if (mode === 'strict') return profileTitle;

  const profile = parseRole(profileTitle);
  const target = parseRole(input.postingTitle);
  if (!target) return profileTitle;
  const sameOccupation = profile?.occupation === target.occupation;
  if (!sameOccupation && mode !== 'adaptive') return profileTitle;

  const history = input.companies.flatMap(
    ({ title }) => parseRole(title) ?? [],
  );
  const statements = experienceStatements(input.companies);
  const targetHistory = history.filter(
    ({ occupation }) => occupation === target.occupation,
  );
  const relevantRoles =
    sameOccupation && profile ? [profile, ...targetHistory] : targetHistory;
  if (!sameOccupation && !targetHistory.length) {
    const transferable =
      (target.occupation === 'engineering-manager' &&
        statements.some((text) => PEOPLE_MANAGEMENT.test(text))) ||
      (target.occupation === 'researcher' &&
        statements.some((text) => USER_RESEARCH.test(text)));
    if (!transferable) return profileTitle;
  }

  if (target.focus && !supportsFocus(target.focus, relevantRoles, statements))
    return profileTitle;
  const payments =
    mode === 'adaptive' &&
    target.payments &&
    statements.some(
      (statement) =>
        APPLIED_WORK.test(statement) && PAYMENTS_WORK.test(statement),
    );
  if (sameOccupation && !target.focus && !payments) return profileTitle;

  const level = sameOccupation
    ? profile.seniority
    : targetHistory.find(
        ({ seniority }) => seniority && seniority === target.seniority,
      )?.seniority;
  const role = target.focus
    ? FOCUS_LABELS[target.focus] + ' Engineer'
    : target.core;
  const title = [level, role].filter(Boolean).join(' ');
  return payments ? title + ' | Payments' : title;
}
