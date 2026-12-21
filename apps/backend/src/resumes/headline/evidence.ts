import { textHasKeyword } from '@resume-builder/shared';
import type { ResumeData } from '../templates';
import { AI_TEST_WORK, parseRole, type Role } from './title';
import {
  getSpecialty,
  type Domain,
  type Specialty,
  type Technology,
} from './catalog';

export type ResumeExperience = NonNullable<ResumeData['experience']>[number];

const WORK_PREFIXES = [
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
              /\b(?:without|rather than|instead of|but not|never|did not|didn't|no (?:\w+ ){0,3}experience|not responsible for|not involved in|not using|plan(?:ning)? to|want(?:ed)? to|would like to|learned|learning (?:to|about)|(?:and|only|currently|still) learning|studied|train(?:ed|ing) in|familiar with|exposure to)\b/i,
              1,
            )[0],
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
    WORK_PREFIXES.some((prefix) => prefix.test(work)) &&
    !/\b(?:will|would|should|must|could|may|might)\s+(?:be |have )?(?:responsible|develop|implement|build|test|use)\b/i.test(
      statement,
    )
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
function directWork(
  statement: string,
  matches: (text: string) => boolean,
): boolean {
  const collaboration =
    /\b(?:for|with|alongside)\s+(?:the )?([^,.]{1,60})\b(?:teams?|departments?|groups?|engineers|analysts|specialists|projects?|clients?|industry|sector)\b/i.exec(
      statement,
    );
  const work =
    collaboration && matches(collaboration[1])
      ? statement.slice(0, collaboration.index)
      : statement;
  return matches(work);
}

const COMPOSITE_SPECIALTIES: Readonly<Record<string, readonly string[]>> = {
  'full-stack': ['frontend', 'backend'],
  'ai-ml': ['ai', 'ml'],
  'data-ai': ['data', 'ai'],
};

function roleHasSpecialty(role: Role, id: string): boolean {
  return (
    role.specialties.some((item) => item.id === id) ||
    role.primary?.id === id ||
    !!(role.primary && COMPOSITE_SPECIALTIES[role.primary.id]?.includes(id))
  );
}

function workHasSpecialty(specialty: Specialty, statement: string): boolean {
  return directWork(statement, (text) => specialty.work.test(text));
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
    workHasSpecialty(specialty, statement),
  );
  const workCount = new Set(
    statements.map((statement) => statement.trim().toLowerCase()),
  ).size;
  const composite = COMPOSITE_SPECIALTIES[specialty.id] ?? [];
  const parts = composite.map((id) =>
    specialtySupport(getSpecialty(id)!, evidence),
  );
  const supportedParts =
    parts.length > 0 && parts.every((part) => part.supported);
  return {
    supported: historical.length > 0 || workCount > 0 || supportedParts,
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
        ? new Set(
            evidence.work
              .filter((statement) =>
                composite.some((id) =>
                  workHasSpecialty(getSpecialty(id)!, statement),
                ),
              )
              .map((statement) => statement.trim().toLowerCase()),
          ).size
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
    contexts.some((item) => workHasSpecialty(item, statement));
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
    evidence.work
      .filter(
        (statement) =>
          directWork(statement, matches) &&
          (!requireContext || !context || relevantWork(statement)),
      )
      .map((statement) => statement.trim().toLowerCase()),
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
        statements.add(statement.trim().toLowerCase());
      }
    }
  }
  return {
    supported: historical.length > 0 || statements.size > 0,
    historical,
    workCount: statements.size,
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
  const automation =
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
  const manual =
    roles.some((role) => role.testing?.manual) ||
    evidence.work.some((statement) => matches(statement, MANUAL_TEST_WORK));
  const aiAssisted =
    roles.some((role) => role.testing?.aiAssisted) ||
    evidence.work.some((statement) => matches(statement, AI_TEST_WORK));
  const directTasks = new Set(
    evidence.work
      .filter((statement) =>
        matches(
          statement,
          TEST_AUTOMATION_WORK,
          AUTOMATED_TEST_TOOLS,
          MANUAL_TEST_WORK,
          AI_TEST_WORK,
          GENERAL_QA_WORK,
        ),
      )
      .map((statement) => statement.trim().toLowerCase()),
  );
  for (const entry of evidence.entries) {
    if (AUTOMATION_TOOLS.some((tool) => hasSkill(entry, tool))) {
      for (const statement of entry.work.filter((text) =>
        matches(text, AUTOMATION_TEST_CONTEXT),
      ))
        directTasks.add(statement.trim().toLowerCase());
    }
  }
  return {
    roles,
    automation,
    manual,
    aiAssisted,
    taskCount: Math.max(
      directTasks.size,
      Number(automation) + Number(manual) + Number(aiAssisted),
    ),
    hasTesting:
      roles.length > 0 ||
      automation ||
      manual ||
      aiAssisted ||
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
