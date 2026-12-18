import {
  resolveHeadlineMode,
  textHasKeyword,
  type HeadlineMode,
} from '@resume-builder/shared';
import {
  collectResumeEvidence,
  countSpecialtyWork,
  supportsFocus,
  supportsTechnology,
  supportsTransferableOccupation,
  testingEvidence,
  type ResumeEvidence,
  type ResumeExperience,
} from './headline/evidence';
import {
  FOCUS_LABELS,
  normalizeTitle,
  parseRole,
  readProfession,
  readUnclassifiedProfession,
  specialtyLabel,
  type Role,
  type UnclassifiedProfession,
} from './headline/title';

function supportedSeniority(
  requested: string,
  history: readonly { seniority: string }[],
): string {
  return (
    history.find(({ seniority }) => seniority && seniority === requested)
      ?.seniority ?? ''
  );
}

/** A related, unlisted occupation needs repeated direct work evidence or an
 * official historical title before Adaptive changes the professional identity. */
function selectUnclassifiedHeadline(
  profileTitle: string,
  target: UnclassifiedProfession,
  evidence: ResumeEvidence,
  mode: HeadlineMode,
): string {
  const profile = readProfession(profileTitle);
  const matchingRoles = evidence.entries
    .flatMap(({ title }) => readProfession(title) ?? [])
    .filter((role) => role.family === target.family);
  const sameSubject = (a: string, b: string) =>
    a.toLowerCase() === b.toLowerCase();
  const specificHistory = matchingRoles.filter((role) =>
    sameSubject(role.subject, target.topic),
  );
  const occupationHistory = matchingRoles.filter((role) =>
    sameSubject(role.subject, target.subject),
  );
  const applied = countSpecialtyWork(target.topic, target.noun, evidence.work);
  const supportedTopic = specificHistory.length > 0 || applied > 0;
  const related = profile !== undefined && profile.family === target.family;
  const sameOccupation =
    related &&
    (sameSubject(profile.subject, target.subject) ||
      sameSubject(profile.subject, target.topic));
  const seniority = sameOccupation
    ? profile.seniority
    : supportedSeniority(target.seniority, [
        ...specificHistory,
        ...occupationHistory,
      ]);

  if (!supportedTopic) {
    if (mode !== 'adaptive' || !occupationHistory.length) return profileTitle;
    return [seniority, specialtyLabel(target.core)].filter(Boolean).join(' ');
  }

  const focusedTitle =
    related && !textHasKeyword(profileTitle, target.topic)
      ? `${profileTitle} | ${specialtyLabel(target.topic)}`
      : profileTitle;
  if (
    mode === 'balanced' ||
    (!specificHistory.length &&
      !occupationHistory.length &&
      (!related || applied < 2))
  )
    return focusedTitle;

  return [seniority, specialtyLabel(target.topic), specialtyLabel(target.noun)]
    .filter(Boolean)
    .join(' ');
}

function selectTestingHeadline(
  profileTitle: string,
  profile: Role | undefined,
  target: Role,
  evidence: ResumeEvidence,
  mode: HeadlineMode,
): string {
  const { roles, automation, manual, aiAssisted, hasTesting } =
    testingEvidence(evidence);
  if (
    !hasTesting ||
    (profile?.occupation !== 'software' &&
      profile?.occupation !== 'software-testing' &&
      !roles.length)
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

  const seniority =
    profile?.occupation === 'software-testing'
      ? profile.seniority
      : supportedSeniority(target.seniority, roles);
  const automationTitle =
    /\b(?:automation|automated|sdet|engineer in test)\b/i.test(target.core);
  const targetEngineer = /\bengineer\b/i.test(target.core);
  const engineeringEvidence =
    automation ||
    roles.some((role) => /\b(?:engineer|sdet)\b/i.test(role.core));
  const role =
    automationTitle && targetAutomation
      ? 'QA Automation Engineer'
      : targetEngineer && engineeringEvidence
        ? 'QA Engineer'
        : 'QA Tester';
  const base = [seniority, role].filter(Boolean).join(' ');
  const methods = [
    targetManual ? 'Manual' : '',
    targetAutomation && role !== 'QA Automation Engineer' ? 'Automated' : '',
    targetAi ? 'AI-Assisted' : '',
  ].filter(Boolean);
  if (!methods.length) return base;
  if (methods.length === 1) {
    const specialty =
      methods[0] === 'Automated' ? 'Test Automation' : `${methods[0]} Testing`;
    return `${base} | ${specialty}`;
  }
  return `${base} | ${methods.slice(0, -1).join(', ')} & ${methods.at(-1)} Testing`;
}

/** Select the final professional headline from the completed résumé. The
 * original profile title provides the professional identity and safe fallback. */
export function selectResumeHeadline(input: {
  profileTitle?: string;
  postingTitle?: string;
  experience?: readonly ResumeExperience[];
  mode?: HeadlineMode;
}): string | undefined {
  const profileTitle = normalizeTitle(input.profileTitle);
  if (!profileTitle) return undefined;
  const mode = resolveHeadlineMode(input.mode);
  if (mode === 'strict') return profileTitle;

  const profile = parseRole(profileTitle);
  const target = parseRole(input.postingTitle);
  if (!target) {
    const profession = readUnclassifiedProfession(input.postingTitle);
    return profession
      ? selectUnclassifiedHeadline(
          profileTitle,
          profession,
          collectResumeEvidence(input.experience ?? []),
          mode,
        )
      : profileTitle;
  }
  if (target.occupation === 'software-testing') {
    return selectTestingHeadline(
      profileTitle,
      profile,
      target,
      collectResumeEvidence(input.experience ?? []),
      mode,
    );
  }

  const sameOccupation = profile?.occupation === target.occupation;
  if (!sameOccupation && mode !== 'adaptive') return profileTitle;
  if (
    sameOccupation &&
    !target.focus &&
    !target.technology &&
    (mode === 'balanced' || !target.domain)
  )
    return profileTitle;
  const evidence = collectResumeEvidence(input.experience ?? []);
  const targetHistory = evidence.history.filter(
    ({ occupation }) => occupation === target.occupation,
  );
  if (
    !sameOccupation &&
    !targetHistory.length &&
    !supportsTransferableOccupation(target.occupation, evidence)
  )
    return profileTitle;

  if (
    target.focus &&
    !supportsFocus(target.focus, targetHistory, evidence.work)
  )
    return profileTitle;
  if (
    target.technology &&
    !supportsTechnology(
      target.technology,
      target.focus,
      targetHistory,
      evidence,
    )
  )
    return profileTitle;

  const domain =
    mode === 'adaptive' &&
    target.domain &&
    (targetHistory.some(
      (role) => role.domain?.label === target.domain?.label,
    ) ||
      evidence.work.some((statement) => target.domain?.work.test(statement)))
      ? target.domain.label
      : undefined;
  if (sameOccupation && !target.focus && !target.technology) {
    return domain && !profileTitle.toLowerCase().includes(domain.toLowerCase())
      ? `${profileTitle} | ${domain}`
      : profileTitle;
  }

  const seniority = sameOccupation
    ? profile.seniority
    : supportedSeniority(target.seniority, targetHistory);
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
  const title = [seniority, role].filter(Boolean).join(' ');
  return domain ? `${title} | ${domain}` : title;
}
