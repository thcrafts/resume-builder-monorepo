import { textHasKeyword } from '@resume-builder/shared';
import type { ResumeData } from '../templates';
import { AI_TEST_WORK, parseRole, type Role } from './title';
import {
  COMPOSITE_SPECIALTIES,
  getSpecialty,
  TECHNOLOGIES,
  type Domain,
  type Specialty,
  type Technology,
} from './catalog';
import type {
  SemanticEvidence,
  SemanticWorkStatement,
} from './semantic-matcher';

export type ResumeExperience = NonNullable<ResumeData['experience']>[number];

const WORK_PREFIXES = [
  /^(?:sold|sell(?:s|ing)?|bought|buy(?:s|ing)?|taught|teach(?:es|ing)?|drove|driv(?:e|es|ing)|served?|serving|cared?|caring|treated?|treating|diagnos(?:e|ed|ing)|prescrib(?:e|ed|ing)|counsel(?:led|ed|ing)?|provided?|providing|advised?|advising|negotiat(?:e|ed|ing)|represent(?:ed|ing)?|audited?|auditing|inspect(?:ed|ing)?|repair(?:ed|ing)?|weld(?:ed|ing)?|cook(?:ed|ing)?|prepared?|preparing|delivered?|delivering|operat(?:e|ed|ing)|transport(?:ed|ing)?|handled?|handling|coordinat(?:e|ed|ing)|delivered?|delivering|enrolled?|enrolling|interview(?:ed|ing)?|recruit(?:ed|ing)?|assess(?:ed|ing)?|record(?:ed|ing)?|dispens(?:e|ed|ing)|triaged?|triaging|guided?|guiding|instruct(?:ed|ing)?)\b/i,
  /^(?:expos(?:e|ed|ing)|collect(?:ed|ing)?|schedul(?:e|ed|ing)|exercis(?:e|ed|ing)|prevent(?:ed|ing)?|process(?:ed|ing)?|index(?:ed|ing)?|consolidat(?:e|ed|ing)|extract(?:ed|ing)?|transform(?:ed|ing)?|publish(?:ed|ing)?|sanitiz(?:e|ed|ing)|escap(?:e|ed|ing)|provision(?:ed|ing)?|synchroniz(?:e|ed|ing)|harden(?:ed|ing)?|program(?:med|ming)?|retriev(?:e|ed|ing))\b/i,
  /^(?:defin(?:e|ed|ing)|analy[sz](?:e|ed|ing)|optimi[sz](?:e|ed|ing)|evaluat(?:e|ed|ing)|improv(?:e|ed|ing)|configur(?:e|ed|ing)|administer(?:ed|ing)?|train(?:ed|ing)?|monitor(?:ed|ing)?|document(?:ed|ing)?|review(?:ed|ing)?|remediat(?:e|ed|ing)|reconcil(?:e|ed|ing)|r(?:an|un|unning)|supervis(?:e|ed|ing))\b/i,
  /^(?:(?:worked|working|work) (?:on|with)|(?:participated|participating) in|(?:contributed|contributing) to|(?:focused|focusing) on)\b/i,
  /^(?:architect(?:ed|ing)?|build(?:ing)?|built|creat(?:e|ed|ing)|deploy(?:ed|ing)?|design(?:ed|ing)?|develop(?:ed|ing)?|implement(?:ed|ing)?|integrat(?:e|ed|ing)|maintain(?:ed|ing)?|migrat(?:e|ed|ing)|operat(?:e|ed|ing)|refactor(?:ed|ing)?|ship(?:ped|ping)?|writ(?:e|ing)|wrote)\b/i,
  /^(?:test(?:ed|ing)?|automate[ds]?|automating|perform(?:ed|ing)?|execut(?:e|ed|ing)|conduct(?:ed|ing)?|validat(?:e|ed|ing)|ensur(?:e|ed|ing)|verif(?:y|ied|ying))\b/i,
  /^(?:us(?:e|ed|ing)|manag(?:e|ed|ing)|lead(?:ing)?|led|own(?:ed|ing)?|support(?:ed|ing)?)\b/i,
  /^(?:responsible for|in charge of|tasked with|(?:my|our) (?:role|work) (?:involved?|involves|include[ds]?|consisted of)|(?:my |our )?responsibilities(?: include[d]?| were|:)|(?:creation|design|development|execution)(?: and (?:execution|maintenance))? of)(?:\b|(?<=:))/i,
  /^(?:(?:front[- ]?end(?: (?:and|&) back[- ]?end)?|back[- ]?end(?: (?:and|&) front[- ]?end)?|full[- ]?stack|mobile|web|software|test|quality assurance|QA) (?:development|engineering|testing|automation|design)|manual testing|automated testing)\b/i,
];
const TEST_AUTOMATION_WORK =
  /\b(?:test automation|automation (?:testing|tests?)|automated (?:(?:and|&) manual )?(?:(?:API |UI |integration |end[- ]to[- ]end |regression )?test(?:ing|s| cases?| suites?))|automat(?:ed|ing|e|ion of) (?:\w+ ){0,3}tests?)\b/i;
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
const AUTOMATED_TEST_TOOLS = new RegExp(
  `${AUTOMATION_TEST_CONTEXT.source} (?:with|using|in) [^;\\r\\n]*\\b(?:${AUTOMATION_TOOLS.join('|')})\\b`,
  'i',
);
const MANUAL_TEST_WORK =
  /\b(?:manual (?:(?:and|&) automat(?:ed|ion) )?(?:testing|tests?|test cases?)|exploratory testing)\b/i;
const GENERAL_QA_WORK =
  /\b(?:quality assurance|software testing|QA testing|regression testing|acceptance testing|test plans?|test case (?:design|execution)|defect (?:tracking|triage))\b/i;
const PEOPLE_MANAGEMENT =
  /^(?:(?:I|we)\s+)?(?:managed|supervised) (?:(?:a team of|a|our|my|\d+) )?(?:software engineers|engineers|engineering team|software developers|direct reports)\b/i;
const USER_RESEARCH =
  /^(?:(?:I|we)\s+)?(?:conducted|ran|led)\b.*\b(?:user research|usability tests?|user interviews)\b/i;

function experienceStatements({
  responsibilities,
  achievements,
}: ResumeExperience): string[] {
  return [...(responsibilities ?? []), ...(achievements ?? [])].flatMap(
    (text) =>
      text.split(/\r?\n|(?<=[.!?])\s+(?=[A-Z])/).map(
        (line) =>
          line
            .trim()
            .replace(/^(?:[-*•]|\d+[.)])\s+/, '')
            .split(
              /\b(?:without|rather than|instead of|but not|never|did not|didn't|no (?:\w+ ){0,3}experience|not responsible for|not involved in|not using|plan(?:ning)? to|want(?:ed)? to|would like to|^learned|(?:and|also|then) learned|learned (?:about|to|how|the basics)|learning (?:to|about)|(?:and|only|currently|still) learning|studied|train(?:ed|ing) in|familiar with|exposure to)\b/i,
              1,
            )[0],
      ),
  );
}

function workDescription(statement: string): string {
  return statement
    .trim()
    .replace(
      /^(?:as an? [^,]{1,80},|as part of (?:this|my) role[:,]?|in (?:this|my) role(?: as [^,]{1,80},|[:,]?))\s*/i,
      '',
    )
    .replace(/^(?:(?:I|we)\s+)?(?:(?:am|was|were)\s+)?/i, '');
}

function describesWork(statement: string, work: string): boolean {
  return (
    work.split(/\s+/).length >= 3 &&
    !/^(?:test automation|manual testing|automated testing|frontend development|backend development)\s*[,;/]/i.test(
      work,
    ) &&
    !/\b(?:will|would|should|must|could|may|might)\s+(?:be |have )?(?:responsible|develop|implement|build|test|use)\b/i.test(
      statement,
    )
  );
}

function isAppliedWork(statement: string): boolean {
  const work = workDescription(statement);
  return (
    describesWork(statement, work) &&
    WORK_PREFIXES.some((prefix) => prefix.test(work))
  );
}

interface ExperienceEvidence {
  title?: string;
  role?: Role;
  skills: string[];
  statements: string[];
  work: string[];
}

export interface ResumeEvidence {
  entries: ExperienceEvidence[];
  history: Role[];
  statements: string[];
  work: string[];
  semantic?: SemanticEvidence;
}

/** Collect the completed résumé's evidence once, keeping role skills tied to
 * the work statements from the same experience entry. */
export function collectResumeEvidence(
  experience: readonly ResumeExperience[],
): ResumeEvidence {
  const entries = experience.map((entry): ExperienceEvidence => {
    const statements = experienceStatements(entry);
    return {
      title: entry.title,
      role: parseRole(entry.title),
      skills: Array.isArray(entry.skills) ? entry.skills : [entry.skills ?? ''],
      statements,
      work: statements.filter(isAppliedWork),
    };
  });
  return {
    entries,
    history: entries.flatMap(({ role }) => role ?? []),
    statements: entries.flatMap(({ statements }) => statements),
    work: entries.flatMap(({ work }) => work),
  };
}

function containsSkill(text: string, skill: string): boolean {
  return textHasKeyword(
    skill === 'Java' ? text.replace(/\bJava\s*Script\b/gi, '') : text,
    skill,
  );
}

function hasSkill(entry: ExperienceEvidence, skill: string): boolean {
  return entry.skills.some((text) => containsSkill(text, skill));
}

/** A mention in a recipient team's context does not establish that specialty. */
function recipientContext(statement: string) {
  return /\b(?:for|with|alongside)\s+(?:the )?([^,.]{1,60})\b(?:teams?|departments?|groups?|engineers|analysts|specialists|projects?|clients?|industry|sector)\b/i.exec(
    statement,
  );
}

function directWork(
  statement: string,
  matches: (text: string) => boolean,
): boolean {
  const collaboration = recipientContext(statement);
  const work =
    collaboration && matches(collaboration[1])
      ? statement.slice(0, collaboration.index)
      : statement;
  return matches(work);
}

/** Similarity alone cannot establish ownership. Only applied work with the
 * description of the recipient's work removed reaches the local model. */
export function semanticWorkStatements(
  evidence: ResumeEvidence,
): SemanticWorkStatement[] {
  return evidence.statements.flatMap((source) => {
    const collaboration = recipientContext(source);
    const text = (
      collaboration ? source.slice(0, collaboration.index) : source
    ).trim();
    const work = workDescription(text);
    // The model can recognize applied work expressed with verbs outside the
    // literal matching vocabulary. Experience bullets still need an action.
    const paraphrasedAction = /^[a-z]{3,}(?:ed|ing)\b/i.test(work);
    const indirect =
      /^(?:supported|collaborated|worked with|participated in|contributed to|focused on|used)\b/i.test(
        work,
      );
    const directTask =
      /^(?:contributed to (?:developing|implementing|building|designing|testing|training|maintaining)|used\b.+\bto (?:develop|implement|build|design|test|train|evaluate|automate|identify|detect|validate|classify|predict))\b/i.test(
        work,
      );
    if (
      !describesWork(text, work) ||
      (!WORK_PREFIXES.some((prefix) => prefix.test(work)) &&
        !paraphrasedAction) ||
      (indirect && !directTask) ||
      /^(?:experienced|skilled|interested|observed|attended|learned|studied|trained in|familiar|assisted)\b/i.test(
        work,
      ) ||
      /^(?:completed|earned|obtained|pursued)\b.*\b(?:course|tutorial|training|certification|certificate|bootcamp|workshop)\b/i.test(
        work,
      ) ||
      /\b(?:planned to|proposed to|intended to|potential future|training course|awareness training|coding assistant|coding assistance)\b/i.test(
        text,
      )
    )
      return [];
    return [{ source, text }];
  });
}

/** Only original experience statements accepted by the model become work
 * evidence. Keep them tied to their employment entry for skill validation. */
export function applySemanticEvidence(
  evidence: ResumeEvidence,
  semantic: SemanticEvidence,
): void {
  evidence.semantic = semantic;
  const accepted = new Set(
    [...semantic.matches.values()].flatMap((matches) => [...matches]),
  );
  for (const entry of evidence.entries) {
    entry.work = [
      ...new Set([
        ...entry.work,
        ...entry.statements.filter((statement) => accepted.has(statement)),
      ]),
    ];
  }
  evidence.work = evidence.entries.flatMap(({ work }) => work);
}

function roleHasSpecialty(role: Role, id: string): boolean {
  return (
    role.specialties.some((item) => item.id === id) ||
    role.primary?.id === id ||
    !!(role.primary && COMPOSITE_SPECIALTIES[role.primary.id]?.includes(id))
  );
}

/**
 * Frameworks and platforms that belong to one specialty: applied work naming
 * one ("Built React dashboards") is work in that specialty. JavaScript and
 * TypeScript are used on both ends, and names like Swift or Unity are also
 * ordinary words, so those never count on their own.
 */
const SPECIALTY_TECHNOLOGIES: ReadonlySet<string> = new Set([
  'React',
  'Next.js',
  'Vue',
  'Angular',
  'Svelte',
  'Nuxt',
  'HTML/CSS',
  'CSS',
  'Node.js',
  'Express.js',
  'NestJS',
  'Django',
  'FastAPI',
  'Spring Boot',
  'Laravel',
  'Ruby on Rails',
  'React Native',
  'Flutter',
  'iOS',
  'Android',
  'Kubernetes',
  'Docker',
  'AWS',
  'Azure',
  'Google Cloud',
  'PostgreSQL',
  'MongoDB',
  'Elasticsearch',
  'OpenSearch',
  'PyTorch',
  'TensorFlow',
]);

function technologyWork(specialty: Specialty, statement: string): boolean {
  return TECHNOLOGIES.some(
    (technology) =>
      technology.specialty === specialty.id &&
      SPECIALTY_TECHNOLOGIES.has(technology.label) &&
      directWork(statement, (text) =>
        technology.aliases.some((alias) => containsSkill(text, alias)),
      ),
  );
}

/** Work described in the specialty's own terms (or matched semantically). */
function explicitWork(
  specialty: Specialty,
  statement: string,
  evidence: ResumeEvidence,
): boolean {
  return (
    directWork(statement, (text) => specialty.work.test(text)) ||
    !!evidence.semantic?.matches.get(specialty.id)?.has(statement)
  );
}

function workHasSpecialty(
  specialty: Specialty,
  statement: string,
  evidence: ResumeEvidence,
): boolean {
  return (
    explicitWork(specialty, statement, evidence) ||
    technologyWork(specialty, statement)
  );
}

export function countDistinctWork(
  statements: Iterable<string>,
  evidence: ResumeEvidence,
): number {
  return new Set(
    [...statements].map((statement) =>
      (evidence.semantic?.representatives.get(statement) ?? statement)
        .trim()
        .toLowerCase(),
    ),
  ).size;
}

export function supportsDomain(
  domain: Domain,
  evidence: ResumeEvidence,
): boolean {
  return (
    evidence.history.some((role) => role.domain?.label === domain.label) ||
    evidence.work.some((statement) =>
      directWork(statement, (text) => domain.work.test(text)),
    )
  );
}

export function specialtySupport(
  specialty: Specialty,
  evidence: ResumeEvidence,
): {
  supported: boolean;
  historical: Role[];
  workCount: number;
} {
  const historical = evidence.history.filter((role) =>
    roleHasSpecialty(role, specialty.id),
  );
  const statements = evidence.work.filter((statement) =>
    workHasSpecialty(specialty, statement, evidence),
  );
  const workCount = countDistinctWork(statements, evidence);
  // Technology mentions alone need two statements; one is enough when the
  // work is described in the specialty's own terms.
  const explicitCount = countDistinctWork(
    statements.filter((statement) =>
      explicitWork(specialty, statement, evidence),
    ),
    evidence,
  );
  const composite = COMPOSITE_SPECIALTIES[specialty.id] ?? [];
  const parts = composite.map((id) =>
    specialtySupport(getSpecialty(id)!, evidence),
  );
  const supportedParts =
    parts.length > 0 && parts.every((part) => part.supported);
  return {
    supported:
      historical.length > 0 ||
      explicitCount > 0 ||
      workCount >= 2 ||
      supportedParts,
    historical: supportedParts
      ? [
          ...new Set([
            ...historical,
            ...parts.flatMap((part) => part.historical),
          ]),
        ]
      : historical,
    workCount: Math.max(
      workCount,
      supportedParts
        ? countDistinctWork(
            evidence.work.filter((statement) =>
              composite.some((id) =>
                workHasSpecialty(getSpecialty(id)!, statement, evidence),
              ),
            ),
            evidence,
          )
        : 0,
    ),
  };
}

export function technologySupport(
  technology: Technology,
  context: Specialty | undefined,
  evidence: ResumeEvidence,
  requireContext = true,
): { supported: boolean; historical: Role[]; workCount: number } {
  const matches = (text: string) =>
    technology.aliases.some((alias) => containsSkill(text, alias));
  const contexts =
    context?.id === 'full-stack'
      ? [context, getSpecialty('frontend')!, getSpecialty('backend')!]
      : context
        ? [context]
        : [];
  const relevantWork = (statement: string) =>
    contexts.some((item) => workHasSpecialty(item, statement, evidence));
  const historical = evidence.history.filter(
    (role) =>
      role.technologies.some((item) => item.label === technology.label) &&
      (!context ||
        contexts.some(
          (item) =>
            roleHasSpecialty(role, item.id) ||
            role.primary?.family === item.family,
        )),
  );
  const statements = new Set(
    evidence.work.filter(
      (statement) =>
        directWork(statement, matches) &&
        (!requireContext || !context || relevantWork(statement)),
    ),
  );
  for (const entry of evidence.entries) {
    if (!entry.skills.some(matches) || !entry.work.length) continue;
    // Role skills only corroborate technology when the same role describes relevant work.
    for (const statement of entry.work) {
      if (
        context
          ? relevantWork(statement)
          : entry.role?.occupation === 'software' &&
            directWork(statement, (text) =>
              /\b(?:software|applications?|services?|APIs?|code|features?|systems?|programs?|libraries|modules?|interfaces?)\b/i.test(
                text,
              ),
            )
      ) {
        statements.add(statement);
      }
    }
  }
  return {
    supported: historical.length > 0 || statements.size > 0,
    historical,
    workCount: countDistinctWork(statements, evidence),
  };
}

export function testingEvidence(evidence: ResumeEvidence) {
  const matches = (statement: string, ...patterns: RegExp[]) =>
    directWork(statement, (text) =>
      patterns.some((pattern) => pattern.test(text)),
    );
  const roles = evidence.history.filter(
    ({ occupation }) => occupation === 'software-testing',
  );
  const explicitAutomation =
    roles.some((role) => role.testing?.automation) ||
    evidence.work.some((statement) =>
      matches(statement, TEST_AUTOMATION_WORK, AUTOMATED_TEST_TOOLS),
    ) ||
    evidence.entries.some(
      (entry) =>
        AUTOMATION_TOOLS.some((tool) => hasSkill(entry, tool)) &&
        entry.work.some((statement) =>
          matches(statement, AUTOMATION_TEST_CONTEXT),
        ),
    );
  const explicitManual =
    roles.some((role) => role.testing?.manual) ||
    evidence.work.some((statement) => matches(statement, MANUAL_TEST_WORK));
  const aiAssisted =
    roles.some((role) => role.testing?.aiAssisted) ||
    evidence.work.some((statement) => matches(statement, AI_TEST_WORK));
  const directTasks = new Set(
    evidence.work.filter((statement) =>
      matches(
        statement,
        TEST_AUTOMATION_WORK,
        AUTOMATED_TEST_TOOLS,
        MANUAL_TEST_WORK,
        AI_TEST_WORK,
        GENERAL_QA_WORK,
      ),
    ),
  );
  for (const entry of evidence.entries) {
    if (AUTOMATION_TOOLS.some((tool) => hasSkill(entry, tool))) {
      for (const statement of entry.work.filter((text) =>
        matches(text, AUTOMATION_TEST_CONTEXT),
      ))
        directTasks.add(statement);
    }
  }
  const semanticAutomation = evidence.semantic?.matches.get('qa-automation');
  const semanticManual = evidence.semantic?.matches.get('manual-qa');
  const semanticTesting = evidence.semantic?.matches.get('qa');
  const automation = explicitAutomation || !!semanticAutomation?.size;
  const manual = explicitManual || !!semanticManual?.size;
  for (const statements of [
    semanticAutomation,
    semanticManual,
    semanticTesting,
  ]) {
    for (const statement of statements ?? []) directTasks.add(statement);
  }
  return {
    roles,
    automation,
    manual,
    aiAssisted,
    taskCount: Math.max(
      countDistinctWork(directTasks, evidence),
      Number(explicitAutomation) + Number(explicitManual) + Number(aiAssisted),
    ),
    hasTesting:
      roles.length > 0 ||
      automation ||
      manual ||
      aiAssisted ||
      !!semanticTesting?.size ||
      evidence.work.some((statement) => matches(statement, GENERAL_QA_WORK)),
  };
}

export function supportsTransferableOccupation(
  occupation: Role['occupation'],
  evidence: ResumeEvidence,
): boolean {
  return (
    (occupation === 'engineering-manager' &&
      evidence.statements.some((statement) =>
        PEOPLE_MANAGEMENT.test(statement),
      )) ||
    (occupation === 'researcher' &&
      evidence.statements.some((statement) => USER_RESEARCH.test(statement)))
  );
}

export function countSpecialtyWork(
  topic: string,
  noun: string,
  appliedWork: string[],
): number {
  const terms = topic.includes(' ')
    ? [topic]
    : [
        topic + ' ' + noun,
        ...(noun.toLowerCase() === 'engineer' ? [topic + ' engineering'] : []),
      ];
  return new Set(
    appliedWork
      .filter((statement) =>
        directWork(statement, (work) =>
          terms.some((term) => textHasKeyword(work, term)),
        ),
      )
      .map((statement) => statement.trim().toLowerCase()),
  ).size;
}
