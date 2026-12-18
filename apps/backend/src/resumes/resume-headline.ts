import {
  resolveHeadlineMode,
  textHasKeyword,
  type HeadlineMode,
} from '@resume-builder/shared';
import type { ResumeData } from './templates';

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
const FOCUS_LABELS = {
  'full-stack': 'Full Stack',
  frontend: 'Frontend',
  backend: 'Backend',
  mobile: 'Mobile',
  web: 'Web',
  platform: 'Platform',
} as const;
type Focus = keyof typeof FOCUS_LABELS;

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
type Technology = (typeof TECHNOLOGIES)[number]['label'];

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

const FRONTEND_WORK =
  /\b(?:(?:front[- ]?end|client[- ]side) (?:development|engineering|applications?|features?|components?|interfaces?)|user interfaces?|web interfaces?|UI components?|React components?|(?:built|build(?:ing)?|develop(?:ed|ing)?|design(?:ed|ing)?|implement(?:ed|ing)?|maintain(?:ed|ing)?|work(?:ed|ing)? on|responsible for) (?:the )?front[- ]?end)\b/i;
const BACKEND_WORK =
  /\b(?:back[- ]?end (?:development|engineering|architecture|services?|systems?|logic|applications?)|server[- ]side (?:development|engineering|services?|logic|applications?)|microservices?|API (?:design|development|implementation)|(?:built|build(?:ing)?|develop(?:ed|ing)?|design(?:ed|ing)?|implement(?:ed|ing)?|creat(?:e|ed|ing)|maintain(?:ed|ing)?|work(?:ed|ing)? on|responsible for) (?:\w+ ){0,4}(?:APIs?|back[- ]?end))\b/i;
const FOCUS_WORK: Record<Exclude<Focus, 'full-stack'>, RegExp> = {
  frontend: FRONTEND_WORK,
  backend: BACKEND_WORK,
  mobile: /\b(?:mobile (?:apps?|applications?|development)|iOS|Android)\b/i,
  web: /\b(?:web (?:apps?|applications?|development)|websites?)\b/i,
  platform:
    /\b(?:platform engineering|developer platforms?|infrastructure platforms?)\b/i,
};
const APPLIED_WORK =
  /^(?:(?:worked|working|work) (?:on|with)|(?:participated|participating) in|(?:contributed|contributing) to|(?:focused|focusing) on|architect(?:ed|ing)?|build(?:ing)?|built|creat(?:e|ed|ing)|deploy(?:ed|ing)?|design(?:ed|ing)?|develop(?:ed|ing)?|implement(?:ed|ing)?|integrat(?:e|ed|ing)|maintain(?:ed|ing)?|migrat(?:e|ed|ing)|operat(?:e|ed|ing)|refactor(?:ed|ing)?|ship(?:ped|ping)?|writ(?:e|ing)|wrote|test(?:ed|ing)?|automate[ds]?|automating|perform(?:ed|ing)?|execut(?:e|ed|ing)|conduct(?:ed|ing)?|validat(?:e|ed|ing)|ensur(?:e|ed|ing)|verif(?:y|ied|ying)|us(?:e|ed|ing)|manag(?:e|ed|ing)|lead(?:ing)?|led|own(?:ed|ing)?|support(?:ed|ing)?)\b/i;
const ROLE_RESPONSIBILITY =
  /^(?:responsible for|in charge of|tasked with|(?:my|our) (?:role|work) (?:involved?|involves|include[ds]?|consisted of)|(?:my |our )?responsibilities(?: include[d]?| were|:)|(?:creation|design|development|execution)(?: and (?:execution|maintenance))? of)(?:\b|(?<=:))/i;
const RESPONSIBILITY =
  /^(?:(?:front[- ]?end(?: (?:and|&) back[- ]?end)?|back[- ]?end(?: (?:and|&) front[- ]?end)?|full[- ]?stack|mobile|web|software|test|quality assurance|QA) (?:development|engineering|testing|automation|design)|manual testing|automated testing)\b/i;
const TEST_AUTOMATION_WORK =
  /\b(?:test automation|automation (?:testing|tests?)|automated (?:(?:and|&) manual )?(?:(?:API |UI |integration |end[- ]to[- ]end |regression )?test(?:ing|s| cases?| suites?))|automat(?:ed|ing|e|ion of) (?:\w+ ){0,3}tests?)\b/i;
const AUTOMATED_TEST_TOOLS =
  /\b(?:end[- ]to[- ]end|e2e|regression|integration|UI|browser) test(?:ing|s| suites?| cases?) (?:with|using|in) [^;\r\n]*\b(?:playwright|selenium|cypress|appium|puppeteer|testcafe)\b/i;
const AUTOMATION_TOOLS = [
  'Playwright',
  'Selenium',
  'Cypress',
  'Appium',
  'Puppeteer',
  'TestCafe',
];
const AUTOMATION_TEST_CONTEXT =
  /\b(?:end[- ]to[- ]end|e2e|regression|integration|UI|browser) test(?:ing|s| suites?| cases?)\b/i;
const MANUAL_TEST_WORK =
  /\b(?:manual (?:(?:and|&) automat(?:ed|ion) )?(?:testing|tests?|test cases?)|exploratory testing)\b/i;
const GENERAL_QA_WORK =
  /\b(?:quality assurance|software testing|QA testing|regression testing|acceptance testing|test plans?|test case (?:design|execution)|defect (?:tracking|triage))\b/i;
const AI_TEST_WORK =
  /\b(?:AI[- ]assisted testing|AI[- ]powered testing|AI[- ]generated test (?:cases|scripts)|(?:AI|LLMs?) (?:to|for) (?:generate|generating|design|designing|automate|automating) test)\b/i;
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

interface Role {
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

function parseRole(title?: string): Role | undefined {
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

type ResumeExperience = NonNullable<ResumeData['experience']>[number];

function experienceHasSkill(entry: ResumeExperience, skill: string): boolean {
  const skills = Array.isArray(entry.skills)
    ? entry.skills
    : [entry.skills ?? ''];
  return skills.some((text) =>
    textHasKeyword(
      skill === 'Java' ? text.replace(/\bJava\s*Script\b/gi, '') : text,
      skill,
    ),
  );
}

function experienceStatements(
  experience: readonly ResumeExperience[],
): string[] {
  return experience.flatMap(({ responsibilities, achievements }) =>
    [...(responsibilities ?? []), ...(achievements ?? [])].flatMap((text) =>
      text.split(/\r?\n|(?<=[.!?])\s+(?=[A-Z])/).map(
        (line) =>
          line
            .trim()
            .replace(/^(?:[-*•]|\d+[.)])\s+/, '')
            .split(
              /\b(?:without|rather than|instead of|but not|never|did not|didn't|no (?:\w+ ){0,3}experience|not responsible for|not involved in|not using|plan(?:ning)? to|want(?:ed)? to|would like to|learned|learning (?:to|about)|(?:and|only|currently|still) learning|studied|training in|familiar with|exposure to)\b/i,
              1,
            )[0],
      ),
    ),
  );
}

function isAppliedWork(statement: string): boolean {
  const work = statement
    .trim()
    .replace(
      /^(?:as an? [^,]{1,80},|as part of (?:this|my) role[:,]?|in (?:this|my) role(?: as [^,]{1,80},|[:,]?))\s*/i,
      '',
    )
    .replace(/^(?:(?:I|we)\s+)?(?:(?:am|was|were)\s+)?/i, '');
  return (
    work.split(/\s+/).length >= 3 &&
    !/^(?:test automation|manual testing|automated testing|frontend development|backend development)\s*[,;/]/i.test(
      work,
    ) &&
    (APPLIED_WORK.test(work) ||
      ROLE_RESPONSIBILITY.test(work) ||
      RESPONSIBILITY.test(work)) &&
    !/\b(?:will|would|should|must|could|may|might)\s+(?:be |have )?(?:responsible|develop|implement|build|test|use)\b/i.test(
      statement,
    )
  );
}

function workSupportsFocus(focus: Focus, statement: string): boolean {
  if (focus === 'full-stack') {
    return (
      /\bfull[- ]?stack\b/i.test(statement) ||
      (FRONTEND_WORK.test(statement) && BACKEND_WORK.test(statement))
    );
  }
  return FOCUS_WORK[focus].test(statement);
}

function supportsFocus(
  focus: Focus,
  roles: Role[],
  statements: string[],
): boolean {
  if (roles.some((role) => role.focus === focus)) return true;
  const applied = statements.filter(isAppliedWork);
  const front =
    roles.some(
      (role) => role.focus === 'frontend' || role.focus === 'full-stack',
    ) || applied.some((statement) => FRONTEND_WORK.test(statement));
  const back =
    roles.some(
      (role) => role.focus === 'backend' || role.focus === 'full-stack',
    ) || applied.some((statement) => BACKEND_WORK.test(statement));
  if (focus === 'full-stack')
    return (
      (front && back) ||
      applied.some((statement) => workSupportsFocus(focus, statement))
    );
  if (focus === 'frontend') return front;
  if (focus === 'backend') return back;
  return applied.some((statement) => workSupportsFocus(focus, statement));
}

function supportsTechnology(
  technology: Technology,
  focus: Focus | undefined,
  roles: Role[],
  statements: string[],
  experience: readonly ResumeExperience[],
): boolean {
  return (
    roles.some(
      (role) =>
        role.technology === technology &&
        (!focus ||
          role.focus === focus ||
          (role.focus === 'full-stack' &&
            (focus === 'frontend' || focus === 'backend'))),
    ) ||
    statements.some((statement) => {
      if (!isAppliedWork(statement)) return false;
      const text =
        technology === 'Java'
          ? statement.replace(/\bJava\s*Script\b/gi, '')
          : statement;
      return (
        textHasKeyword(text, technology) &&
        (!focus || workSupportsFocus(focus, statement))
      );
    }) ||
    experience.some((entry) => {
      if (!experienceHasSkill(entry, technology)) return false;
      const applied = experienceStatements([entry]).filter(isAppliedWork);
      if (!applied.length) return false;
      const historicalRole = parseRole(entry.title);
      // Role-level skills can corroborate work described in that same role.
      return focus
        ? supportsFocus(focus, historicalRole ? [historicalRole] : [], applied)
        : historicalRole?.occupation === 'software';
    })
  );
}

function supportedSeniority(target: Role, history: Role[]): string {
  return (
    history.find(({ seniority }) => seniority && seniority === target.seniority)
      ?.seniority ?? ''
  );
}

const PROFESSION_NOUN =
  /^(.+?) (Engineer|Developer|Programmer|Analyst|Scientist|Designer|Researcher|Consultant|Specialist|Architect|Manager|Tester|Accountant)$/i;

function readProfession(title?: string) {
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

function specialtyLabel(value: string): string {
  return value.replace(/\b[a-z]/g, (first) => first.toUpperCase());
}

// Concept aliases complement phrase matching without assigning every possible
// profession to a fixed occupation list.
const SPECIALTY_EVIDENCE_TERMS: Record<string, readonly string[]> = {
  'application security': [
    'AppSec',
    'secure code review',
    'application vulnerability assessment',
    'threat modeling',
  ],
};

function matchingSpecialtyWork(
  topic: string,
  noun: string,
  statements: string[],
): string[] {
  const terms = topic.includes(' ')
    ? [topic, ...(SPECIALTY_EVIDENCE_TERMS[topic.toLowerCase()] ?? [])]
    : [
        `${topic} ${noun}`,
        ...(noun.toLowerCase() === 'engineer' ? [`${topic} engineering`] : []),
      ];
  return [
    ...new Set(
      statements
        .filter((statement) => {
          if (!isAppliedWork(statement)) return false;
          const collaboration =
            /\b(?:for|with|alongside)\s+(?:the )?([^,.]{1,60})\b(?:teams?|departments?|groups?|engineers|analysts|specialists|projects?|clients?|industry|sector)\b/i.exec(
              statement,
            );
          // Work delivered to another specialist's team does not itself establish
          // the specialist occupation.
          const work =
            collaboration &&
            terms.some((term) => textHasKeyword(collaboration[1], term))
              ? statement.slice(0, collaboration.index)
              : statement;
          return terms.some((term) => textHasKeyword(work, term));
        })
        .map((statement) => statement.trim().toLowerCase()),
    ),
  ];
}

/** For an unlisted profession, require direct generated work evidence or an
 * official historical title. A related occupation needs repeated evidence
 * before Adaptive changes the candidate's professional identity. */
function selectUnclassifiedHeadline(
  profileTitle: string,
  postingTitle: string | undefined,
  experience: readonly ResumeExperience[],
  statements: string[],
  mode: HeadlineMode,
): string {
  const target = readProfession(postingTitle);
  if (
    !target ||
    parseRole(target.core) ||
    !isSpecialtyPhrase(target.subject) ||
    target.annotations.some((part) => PROFESSION_NOUN.test(part))
  )
    return profileTitle;
  const profile = readProfession(profileTitle);
  const historical = experience.flatMap(
    ({ title }) => readProfession(title) ?? [],
  );
  const matchingRoles = historical.filter(
    (role) => role.family === target.family,
  );
  const sameSubject = (a: string, b: string) =>
    a.toLowerCase() === b.toLowerCase();
  const annotations = target.annotations.filter(
    (part) =>
      isSpecialtyPhrase(part) &&
      textHasKeyword(part, target.subject) &&
      !sameSubject(part, target.subject),
  );
  const topic = annotations.length === 1 ? annotations[0] : target.subject;
  const specificHistory = matchingRoles.filter((role) =>
    sameSubject(role.subject, topic),
  );
  const occupationHistory = matchingRoles.filter((role) =>
    sameSubject(role.subject, target.subject),
  );
  const applied = matchingSpecialtyWork(topic, target.noun, statements);
  const supportedTopic = specificHistory.length > 0 || applied.length > 0;
  const related = profile !== undefined && profile.family === target.family;
  const sameOccupation =
    related &&
    (sameSubject(profile.subject, target.subject) ||
      sameSubject(profile.subject, topic));

  if (!supportedTopic) {
    if (mode !== 'adaptive' || !occupationHistory.length) return profileTitle;
    const seniority = sameOccupation
      ? profile.seniority
      : occupationHistory.find((role) => role.seniority === target.seniority)
          ?.seniority;
    return [seniority, specialtyLabel(target.core)].filter(Boolean).join(' ');
  }
  const focusedTitle =
    related && !textHasKeyword(profileTitle, topic)
      ? `${profileTitle} | ${specialtyLabel(topic)}`
      : profileTitle;
  if (mode === 'balanced') return focusedTitle;
  if (
    !specificHistory.length &&
    !occupationHistory.length &&
    (!related || applied.length < 2)
  )
    return focusedTitle;

  const seniority = sameOccupation
    ? profile.seniority
    : [...specificHistory, ...occupationHistory].find(
        (role) => role.seniority === target.seniority,
      )?.seniority;
  return [seniority, specialtyLabel(topic), specialtyLabel(target.noun)]
    .filter(Boolean)
    .join(' ');
}

function selectTestingHeadline(
  profileTitle: string,
  profile: Role | undefined,
  target: Role,
  history: Role[],
  statements: string[],
  experience: readonly ResumeExperience[],
  mode: HeadlineMode,
): string {
  const testingRoles = history.filter(
    ({ occupation }) => occupation === 'software-testing',
  );
  const applied = statements.filter(isAppliedWork);
  const automation =
    testingRoles.some((role) => role.testing?.automation) ||
    applied.some(
      (statement) =>
        TEST_AUTOMATION_WORK.test(statement) ||
        AUTOMATED_TEST_TOOLS.test(statement),
    ) ||
    experience.some(
      (entry) =>
        AUTOMATION_TOOLS.some((tool) => experienceHasSkill(entry, tool)) &&
        experienceStatements([entry]).some(
          (statement) =>
            isAppliedWork(statement) && AUTOMATION_TEST_CONTEXT.test(statement),
        ),
    );
  const manual =
    testingRoles.some((role) => role.testing?.manual) ||
    applied.some((statement) => MANUAL_TEST_WORK.test(statement));
  const aiAssisted =
    testingRoles.some((role) => role.testing?.aiAssisted) ||
    applied.some((statement) => AI_TEST_WORK.test(statement));
  const testing =
    testingRoles.length > 0 ||
    automation ||
    manual ||
    aiAssisted ||
    applied.some((statement) => GENERAL_QA_WORK.test(statement));
  if (
    !testing ||
    (profile?.occupation !== 'software' &&
      profile?.occupation !== 'software-testing' &&
      !testingRoles.length)
  )
    return profileTitle;

  const targetAutomation = target.testing?.automation && automation;
  const targetManual = target.testing?.manual && manual;
  const targetAi = target.testing?.aiAssisted && aiAssisted;

  if (mode === 'balanced') {
    if (profile?.occupation === 'software-testing') {
      if (targetAutomation && !profile.testing?.automation)
        return `${profileTitle} | Test Automation`;
      if (targetManual && !profile.testing?.manual)
        return `${profileTitle} | Manual Testing`;
      return profileTitle;
    }
    if (profile?.occupation !== 'software') return profileTitle;
    const specialty = targetAutomation ? 'Test Automation' : 'Software Testing';
    return /\b(?:software testing|test automation|quality assurance)\b/i.test(
      profileTitle,
    )
      ? profileTitle
      : `${profileTitle} | ${specialty}`;
  }

  const level =
    profile?.occupation === 'software-testing'
      ? profile.seniority
      : supportedSeniority(target, testingRoles);
  const automationTitle =
    /\b(?:automation|automated|sdet|engineer in test)\b/i.test(target.core);
  const targetEngineer = /\bengineer\b/i.test(target.core);
  const engineeringEvidence =
    automation ||
    testingRoles.some((role) => /\b(?:engineer|sdet)\b/i.test(role.core));
  const role =
    automationTitle && targetAutomation
      ? 'QA Automation Engineer'
      : targetEngineer && engineeringEvidence
        ? 'QA Engineer'
        : 'QA Tester';
  const base = [level, role].filter(Boolean).join(' ');
  const methods = [
    targetManual ? 'Manual' : '',
    targetAutomation && role !== 'QA Automation Engineer' ? 'Automated' : '',
    targetAi ? 'AI-Assisted' : '',
  ].filter(Boolean);
  if (!methods.length) return base;
  const specialty =
    methods.length === 1 && methods[0] === 'Automated'
      ? 'Test Automation'
      : `${methods.length > 1 ? `${methods.slice(0, -1).join(', ')} & ${methods.at(-1)}` : methods[0]} Testing`;
  return `${base} | ${specialty}`;
}

export function selectResumeHeadline(input: {
  profileTitle?: string;
  postingTitle?: string;
  experience?: readonly ResumeExperience[];
  mode?: HeadlineMode;
}): string | undefined {
  const profileTitle = normalizeTitle(input.profileTitle ?? '');
  if (!profileTitle) return undefined;
  const mode = resolveHeadlineMode(input.mode);
  if (mode === 'strict') return profileTitle;

  const profile = parseRole(profileTitle);
  const target = parseRole(input.postingTitle);
  const experience = input.experience ?? [];
  const statements = experienceStatements(experience);
  if (!target)
    return selectUnclassifiedHeadline(
      profileTitle,
      input.postingTitle,
      experience,
      statements,
      mode,
    );
  const history = experience.flatMap(({ title }) => parseRole(title) ?? []);
  if (target.occupation === 'software-testing') {
    return selectTestingHeadline(
      profileTitle,
      profile,
      target,
      history,
      statements,
      experience,
      mode,
    );
  }

  const sameOccupation = profile?.occupation === target.occupation;
  if (!sameOccupation && mode !== 'adaptive') return profileTitle;
  const targetHistory = history.filter(
    ({ occupation }) => occupation === target.occupation,
  );
  const relevantRoles = targetHistory;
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
  if (
    target.technology &&
    !supportsTechnology(
      target.technology,
      target.focus,
      relevantRoles,
      statements,
      experience,
    )
  )
    return profileTitle;
  const domain =
    mode === 'adaptive' &&
    target.domain &&
    (relevantRoles.some(
      (role) => role.domain?.label === target.domain?.label,
    ) ||
      statements.some(
        (statement) =>
          isAppliedWork(statement) && target.domain?.work.test(statement),
      ))
      ? target.domain.label
      : undefined;
  if (sameOccupation && !target.focus && !target.technology) {
    return domain && !profileTitle.toLowerCase().includes(domain.toLowerCase())
      ? `${profileTitle} | ${domain}`
      : profileTitle;
  }

  const level = sameOccupation
    ? profile.seniority
    : supportedSeniority(target, targetHistory);
  const role =
    target.focus || target.technology
      ? [
          target.technology,
          target.focus ? FOCUS_LABELS[target.focus] : 'Software',
          'Engineer',
        ]
          .filter(Boolean)
          .join(' ')
      : target.core;
  const title = [level, role].filter(Boolean).join(' ');
  return domain ? `${title} | ${domain}` : title;
}
