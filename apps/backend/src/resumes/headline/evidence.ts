import { textHasKeyword } from '@resume-builder/shared';
import type { ResumeData } from '../templates';
import {
  AI_TEST_WORK,
  parseRole,
  type Focus,
  type Role,
  type Technology,
} from './title';

export type ResumeExperience = NonNullable<ResumeData['experience']>[number];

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
const WORK_PREFIXES = [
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
              /\b(?:without|rather than|instead of|but not|never|did not|didn't|no (?:\w+ ){0,3}experience|not responsible for|not involved in|not using|plan(?:ning)? to|want(?:ed)? to|would like to|learned|learning (?:to|about)|(?:and|only|currently|still) learning|studied|training in|familiar with|exposure to)\b/i,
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

function roleSupportsFocus(role: Role, focus: Focus): boolean {
  return (
    role.focus === focus ||
    (role.focus === 'full-stack' &&
      (focus === 'frontend' || focus === 'backend'))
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

export function supportsFocus(
  focus: Focus,
  roles: readonly Role[],
  work: string[],
): boolean {
  if (
    roles.some((role) => roleSupportsFocus(role, focus)) ||
    work.some((statement) => workSupportsFocus(focus, statement))
  )
    return true;
  return (
    focus === 'full-stack' &&
    supportsFocus('frontend', roles, work) &&
    supportsFocus('backend', roles, work)
  );
}

export function supportsTechnology(
  technology: Technology,
  focus: Focus | undefined,
  roles: readonly Role[],
  evidence: ResumeEvidence,
): boolean {
  return (
    roles.some(
      (role) =>
        role.technology === technology &&
        (!focus || roleSupportsFocus(role, focus)),
    ) ||
    evidence.work.some(
      (statement) =>
        containsSkill(statement, technology) &&
        (!focus || workSupportsFocus(focus, statement)),
    ) ||
    evidence.entries.some((entry) => {
      if (!hasSkill(entry, technology) || !entry.work.length) return false;
      // A role-level skill can corroborate work described in the same role.
      return focus
        ? supportsFocus(focus, entry.role ? [entry.role] : [], entry.work)
        : entry.role?.occupation === 'software';
    })
  );
}

export function testingEvidence(evidence: ResumeEvidence) {
  const roles = evidence.history.filter(
    ({ occupation }) => occupation === 'software-testing',
  );
  const automation =
    roles.some((role) => role.testing?.automation) ||
    evidence.work.some(
      (statement) =>
        TEST_AUTOMATION_WORK.test(statement) ||
        AUTOMATED_TEST_TOOLS.test(statement),
    ) ||
    evidence.entries.some(
      (entry) =>
        AUTOMATION_TOOLS.some((tool) => hasSkill(entry, tool)) &&
        entry.work.some((statement) => AUTOMATION_TEST_CONTEXT.test(statement)),
    );
  const manual =
    roles.some((role) => role.testing?.manual) ||
    evidence.work.some((statement) => MANUAL_TEST_WORK.test(statement));
  const aiAssisted =
    roles.some((role) => role.testing?.aiAssisted) ||
    evidence.work.some((statement) => AI_TEST_WORK.test(statement));
  return {
    roles,
    automation,
    manual,
    aiAssisted,
    hasTesting:
      roles.length > 0 ||
      automation ||
      manual ||
      aiAssisted ||
      evidence.work.some((statement) => GENERAL_QA_WORK.test(statement)),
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

export function countSpecialtyWork(
  topic: string,
  noun: string,
  appliedWork: string[],
): number {
  const terms = topic.includes(' ')
    ? [topic, ...(SPECIALTY_EVIDENCE_TERMS[topic.toLowerCase()] ?? [])]
    : [
        `${topic} ${noun}`,
        ...(noun.toLowerCase() === 'engineer' ? [`${topic} engineering`] : []),
      ];
  return new Set(
    appliedWork
      .filter((statement) => {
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
  ).size;
}
