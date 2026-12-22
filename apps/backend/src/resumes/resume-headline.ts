import {
  resolveHeadlineMode,
  textHasKeyword,
  type HeadlineMode,
} from '@resume-builder/shared';
import {
  COMPOSITE_SPECIALTIES,
  getSpecialty,
  type Specialty,
  type Technology,
} from './headline/catalog';
import {
  applySemanticEvidence,
  collectResumeEvidence,
  countSpecialtyWork,
  semanticWorkStatements,
  specialtySupport,
  supportsDomain,
  technologySupport,
  supportsTransferableOccupation,
  testingEvidence,
  type ResumeEvidence,
  type ResumeExperience,
} from './headline/evidence';
import {
  matchSemanticEvidence,
  type MatchSemanticEvidence,
  type SemanticStatus,
} from './headline/semantic-matcher';
import {
  normalizeTitle,
  normalizePostingTitle,
  parseRole,
  readProfession,
  readUnclassifiedProfession,
  specialtyLabel,
  type Role,
  type UnclassifiedProfession,
} from './headline/title';

type SelectionReason =
  | 'strict'
  | 'missing-profile-title'
  | 'ambiguous-or-unknown-title'
  | 'original-identity'
  | 'insufficient-generated-evidence'
  | 'supported-specialty'
  | 'supported-partial-specialty'
  | 'supported-occupation';
interface HeadlineDecision {
  headline: string | undefined;
  mode: HeadlineMode;
  reason: SelectionReason;
  semanticStatus?: SemanticStatus;
  semanticDetail?: string;
}

interface HeadlineInput {
  profileTitle?: string;
  postingTitle?: string;
  companyName?: string;
  experience?: readonly ResumeExperience[];
  summary?: string;
  mode?: HeadlineMode;
}

function relatedTechnical(profile: Role | undefined): boolean {
  return (
    !!profile &&
    [
      'software',
      'ai',
      'cloud',
      'data-engineer',
      'data-analyst',
      'data-scientist',
      'database-admin',
      'software-testing',
      'security',
      'architect',
      'technical-lead',
    ].includes(profile.occupation)
  );
}

function appendSpecialty(title: string, label: string): string {
  return textHasKeyword(title, label) ? title : title + ' | ' + label;
}

function destinationSeniority(
  profile: Role | undefined,
  target: Role,
  history: readonly Role[],
): string {
  if (profile?.occupation === target.occupation) return profile.seniority;
  return profile?.seniority &&
    history.some((role) => role.seniority === profile.seniority)
    ? profile.seniority
    : '';
}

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
  const related = profile !== undefined && profile.family === target.family;
  const sameOccupation =
    related &&
    (sameSubject(profile.subject, target.subject) ||
      sameSubject(profile.subject, target.topic));
  const history = [...specificHistory, ...occupationHistory];
  const seniority = sameOccupation
    ? profile.seniority
    : profile?.seniority &&
        history.some((role) => role.seniority === profile.seniority)
      ? profile.seniority
      : '';
  if (!specificHistory.length && !applied) {
    return mode === 'adaptive' && occupationHistory.length
      ? [seniority, specialtyLabel(target.core)].filter(Boolean).join(' ')
      : profileTitle;
  }
  // A single unknown word is insufficient to infer a new profession from work.
  // A matching historical title remains direct evidence.
  if (!history.length && !target.topic.includes(' ')) return profileTitle;
  const focused = related
    ? appendSpecialty(profileTitle, specialtyLabel(target.topic))
    : profileTitle;
  if (mode === 'balanced' || (!history.length && (!related || applied < 2)))
    return focused;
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
  const { roles, automation, manual, aiAssisted, hasTesting, taskCount } =
    testingEvidence(evidence);
  const subtype =
    target.primary &&
    !['qa', 'qa-automation', 'manual-qa'].includes(target.primary.id)
      ? target.primary
      : undefined;
  const specific = subtype ? specialtySupport(subtype, evidence) : undefined;
  if (
    (!hasTesting && !specific?.supported) ||
    (!relatedTechnical(profile) && !roles.length)
  )
    return profileTitle;

  const targetAutomation = target.testing?.automation && automation;
  const targetManual = target.testing?.manual && manual;
  const targetAi = target.testing?.aiAssisted && aiAssisted;
  const focused =
    profile?.occupation === 'software-testing'
      ? targetAutomation && !profile.testing?.automation
        ? appendSpecialty(profileTitle, 'Test Automation')
        : targetManual && !profile.testing?.manual
          ? appendSpecialty(profileTitle, 'Manual Testing')
          : profileTitle
      : relatedTechnical(profile)
        ? appendSpecialty(
            profileTitle,
            specific?.supported && subtype
              ? subtype.label
              : targetAutomation
                ? 'Test Automation'
                : 'Software Testing',
          )
        : profileTitle;
  if (
    mode === 'balanced' ||
    (profile?.occupation !== 'software-testing' &&
      !roles.length &&
      taskCount < 2 &&
      (specific?.workCount ?? 0) < 2)
  )
    return focused;

  const seniority = destinationSeniority(profile, target, roles);
  if (
    subtype &&
    specific?.supported &&
    (specific.historical.length ||
      specific.workCount >= 2 ||
      profile?.occupation === 'software-testing')
  ) {
    return [seniority, subtype.headline ?? subtype.label + ' Engineer']
      .filter(Boolean)
      .join(' ');
  }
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
  if (methods.length === 1)
    return (
      base +
      ' | ' +
      (methods[0] === 'Automated' ? 'Test Automation' : methods[0] + ' Testing')
    );
  return (
    base +
    ' | ' +
    methods.slice(0, -1).join(', ') +
    ' & ' +
    methods.at(-1) +
    ' Testing'
  );
}

function roleLabel(
  specialty: Specialty | undefined,
  technology: Technology | undefined,
  target: Role,
  secondary?: Specialty,
): string {
  if (target.occupation === 'architect') {
    return specialty && specialty.id !== 'architecture'
      ? specialty.label.replace(
          / (?:Infrastructure|Engineering|Software)$/,
          '',
        ) + ' Architect'
      : 'Software Architect';
  }
  if (technology && specialty) {
    if (
      specialty.id === 'mobile' &&
      [
        'iOS',
        'Android',
        'React Native',
        'Flutter',
        'Swift',
        'Kotlin',
        'Xamarin',
        '.NET MAUI',
      ].includes(technology.label)
    )
      return technology.label + ' Engineer';
    if (
      target.occupation !== 'software' &&
      technology.specialty === specialty.id
    )
      return technology.label + ' Engineer';
    return technology.label + ' ' + specialty.label + ' Engineer';
  }
  if (technology)
    return (
      technology.label +
      (target.occupation === 'software' &&
      target.primary?.family !== 'mobile' &&
      target.primary?.family !== 'game' &&
      target.primary?.family !== 'enterprise'
        ? ' Software Engineer'
        : ' Engineer')
    );
  if (specialty && secondary)
    return `${specialty.label} ${secondary.label} Engineer`;
  return (
    specialty?.headline ??
    (specialty ? specialty.label + ' Engineer' : target.core)
  );
}

function selectKnownHeadline(
  profileTitle: string,
  profile: Role | undefined,
  target: Role,
  evidence: ResumeEvidence,
  mode: HeadlineMode,
): {
  headline: string;
  partial: boolean;
  occupationChanged: boolean;
  supported?: boolean;
} {
  const keep = {
    headline: profileTitle,
    partial: false,
    occupationChanged: false,
  };
  const sameOccupation = profile?.occupation === target.occupation;
  const history = evidence.history.filter(
    (role) => role.occupation === target.occupation,
  );
  const seniority = destinationSeniority(profile, target, history);

  if (target.occupation === 'executive') {
    const exact = history.some((role) => role.authority === target.authority);
    return mode === 'adaptive' && exact && target.authority
      ? {
          headline: target.authority,
          partial: false,
          occupationChanged: !sameOccupation,
        }
      : keep;
  }
  if (
    target.occupation === 'engineering-manager' ||
    target.occupation === 'technical-lead'
  ) {
    // Actual people-management work supports the manager occupation. The
    // explicit executive levels above always require a historical title.
    const management =
      target.occupation === 'engineering-manager' &&
      supportsTransferableOccupation(target.occupation, evidence);
    const lead =
      target.occupation === 'technical-lead' &&
      specialtySupport(getSpecialty('leadership')!, evidence).workCount >= 2;
    return mode === 'adaptive' &&
      (history.length || (relatedTechnical(profile) && (management || lead)))
      ? {
          headline: [seniority, target.authority ?? target.core]
            .filter(Boolean)
            .join(' '),
          partial: false,
          occupationChanged: !sameOccupation,
        }
      : keep;
  }
  if (target.occupation === 'software-testing') {
    const headline = selectTestingHeadline(
      profileTitle,
      profile,
      target,
      evidence,
      mode,
    );
    return {
      headline,
      partial: false,
      occupationChanged: !sameOccupation && !headline.startsWith(profileTitle),
    };
  }

  let selected: Specialty | undefined;
  let support: ReturnType<typeof specialtySupport> | undefined;
  const requested = target.primary
    ? [
        target.primary,
        ...target.specialties.filter((item) => item.id !== target.primary?.id),
      ]
    : target.specialties;
  const compositeParts =
    target.primary?.id && target.primary.id !== 'full-stack'
      ? (COMPOSITE_SPECIALTIES[target.primary.id] ?? [])
      : [];
  for (const id of compositeParts) requested.push(getSpecialty(id)!);
  for (const candidate of requested) {
    if (
      candidate.occupation !== target.occupation &&
      candidate.occupation !== 'software' &&
      target.occupation !== 'architect' &&
      !compositeParts.includes(candidate.id)
    )
      continue;
    const result = specialtySupport(candidate, evidence);
    if (result.supported) {
      selected = candidate;
      support = result;
      break;
    }
  }

  // Test technology against its own work context. If a requested technology is
  // missing, the independently supported specialty is still a valid headline.
  let technology: Technology | undefined;
  let techEvidence: ReturnType<typeof technologySupport> | undefined;
  for (const candidate of target.technologies) {
    const context = target.specialties.length
      ? (selected ?? target.primary)
      : candidate.specialty
        ? getSpecialty(candidate.specialty)
        : undefined;
    const result = technologySupport(
      candidate,
      context,
      evidence,
      target.specialties.length > 0 || target.occupation !== 'software',
    );
    if (result.supported) {
      technology = candidate;
      techEvidence = result;
      break;
    }
  }
  const secondary =
    selected &&
    ['ai', 'web3', 'blockchain', 'mobile', 'cloud', 'backend', 'game'].includes(
      selected.id,
    )
      ? target.specialties.find(
          (item) =>
            item.id !== selected.id &&
            [
              'frontend',
              'backend',
              'platform',
              'infrastructure',
              'integration',
            ].includes(item.id) &&
            specialtySupport(item, evidence).supported,
        )
      : undefined;
  const partial =
    (target.primary !== undefined && selected?.id !== target.primary.id) ||
    target.technologies.some((item) => item.label !== technology?.label);
  // A technology-only posting uses its natural technology headline. Its
  // inferred family helps evidence matching without adding an extra label.
  const displayedSpecialty =
    technology && !target.specialties.length ? undefined : selected;

  const domain =
    mode === 'adaptive' &&
    target.domain &&
    supportsDomain(target.domain, evidence)
      ? target.domain.label
      : undefined;

  if (target.occupation === 'architect') {
    const architecture = specialtySupport(
      getSpecialty('architecture')!,
      evidence,
    );
    if (!architecture.supported && !history.length) return keep;
    if (
      (mode === 'balanced' && !sameOccupation) ||
      (!sameOccupation &&
        !history.length &&
        (!relatedTechnical(profile) || architecture.workCount < 2))
    ) {
      return relatedTechnical(profile)
        ? {
            headline: appendSpecialty(profileTitle, 'Software Architecture'),
            partial,
            occupationChanged: false,
          }
        : keep;
    }
    return {
      headline: [seniority, roleLabel(selected, technology, target)]
        .filter(Boolean)
        .join(' '),
      partial,
      occupationChanged: !sameOccupation,
    };
  }

  if (!selected && !technology) {
    // Nontechnical/unspecialized occupations may be supported by an official
    // historical title. A generic equivalent software title stays intact.
    if (sameOccupation)
      return domain
        ? {
            headline: appendSpecialty(profileTitle, domain),
            partial,
            occupationChanged: false,
          }
        : keep;
    if (
      mode === 'adaptive' &&
      !target.primary &&
      !target.technologies.length &&
      (history.length ||
        supportsTransferableOccupation(target.occupation, evidence))
    ) {
      return {
        headline: [seniority, target.core].filter(Boolean).join(' '),
        partial,
        occupationChanged: true,
      };
    }
    return keep;
  }
  const destination = selected?.occupation ?? target.occupation;
  const effectiveTarget = { ...target, occupation: destination };
  const equivalent = profile?.occupation === destination;
  if (equivalent) {
    const base = [
      profile.seniority,
      roleLabel(displayedSpecialty, technology, effectiveTarget, secondary),
    ]
      .filter(Boolean)
      .join(' ');
    return {
      headline: domain ? appendSpecialty(base, domain) : base,
      partial,
      occupationChanged: false,
      supported: true,
    };
  }
  const qualifier = technology
    ? [technology.label, displayedSpecialty?.label].filter(Boolean).join(' ')
    : [selected?.label, secondary?.label].filter(Boolean).join(' ');
  const focused = relatedTechnical(profile)
    ? appendSpecialty(profileTitle, qualifier)
    : profileTitle;
  const matchingHistory = [
    ...(support?.historical ?? []),
    ...(techEvidence?.historical ?? []),
  ].filter((role) => role.occupation === destination);
  const tasks = Math.max(support?.workCount ?? 0, techEvidence?.workCount ?? 0);
  if (
    mode === 'balanced' ||
    (!matchingHistory.length && (!relatedTechnical(profile) || tasks < 2))
  ) {
    return { headline: focused, partial, occupationChanged: false };
  }
  const level = destinationSeniority(profile, effectiveTarget, matchingHistory);
  const title = [
    level,
    roleLabel(displayedSpecialty, technology, effectiveTarget, secondary),
  ]
    .filter(Boolean)
    .join(' ');
  return {
    headline: domain ? appendSpecialty(title, domain) : title,
    partial,
    occupationChanged: true,
  };
}

/** The completed experience section supplies the evidence. The saved title
 * establishes professional identity and the fallback. */
function selectHeadlineDecision(
  input: HeadlineInput,
  prepared?: { profile: Role; target: Role; evidence: ResumeEvidence },
): HeadlineDecision {
  const profileTitle = normalizeTitle(input.profileTitle);
  const mode = resolveHeadlineMode(input.mode);
  if (!profileTitle)
    return { headline: undefined, mode, reason: 'missing-profile-title' };
  if (mode === 'strict')
    return { headline: profileTitle, mode, reason: 'strict' };

  const profile = prepared?.profile ?? parseRole(profileTitle);
  const postingTitle = normalizePostingTitle(
    input.postingTitle,
    input.companyName,
  );
  const target = prepared?.target ?? parseRole(postingTitle);
  if (!target) {
    const profession = readUnclassifiedProfession(postingTitle);
    if (!profession)
      return {
        headline: profileTitle,
        mode,
        reason: 'ambiguous-or-unknown-title',
      };
    const headline = selectUnclassifiedHeadline(
      profileTitle,
      profession,
      prepared?.evidence ?? collectResumeEvidence(input.experience ?? []),
      mode,
    );
    return {
      headline,
      mode,
      reason:
        headline === profileTitle
          ? 'insufficient-generated-evidence'
          : 'supported-specialty',
    };
  }
  if (
    profile?.occupation === target.occupation &&
    !target.primary &&
    !target.technologies.length &&
    !target.authority &&
    (mode === 'balanced' || !target.domain)
  ) {
    return { headline: profileTitle, mode, reason: 'original-identity' };
  }
  const result = selectKnownHeadline(
    profileTitle,
    profile,
    target,
    prepared?.evidence ?? collectResumeEvidence(input.experience ?? []),
    mode,
  );
  return {
    headline: result.headline,
    mode,
    reason:
      result.headline === profileTitle
        ? result.supported
          ? result.partial
            ? 'supported-partial-specialty'
            : 'original-identity'
          : 'insufficient-generated-evidence'
        : result.occupationChanged
          ? 'supported-occupation'
          : result.partial
            ? 'supported-partial-specialty'
            : 'supported-specialty',
  };
}

export function selectResumeHeadlineDecision(
  input: HeadlineInput,
): HeadlineDecision {
  return selectHeadlineDecision(input);
}

function unresolvedSpecialties(
  profile: Role,
  target: Role,
  evidence: ResumeEvidence,
  mode: HeadlineMode,
): string[] {
  const requested = new Set(target.specialties.map(({ id }) => id));
  if (target.primary) requested.add(target.primary.id);
  // Authority, domain and named technologies still use explicit evidence.
  if (target.authority || target.occupation === 'architect') return [];

  if (target.occupation === 'software-testing') {
    const testing = testingEvidence(evidence);
    const needsTasks =
      mode === 'adaptive' &&
      profile.occupation !== target.occupation &&
      !testing.roles.length &&
      testing.taskCount < 2;
    if (!testing.hasTesting || needsTasks) requested.add('qa');
    else requested.delete('qa');
    if (target.testing?.automation && (!testing.automation || needsTasks))
      requested.add('qa-automation');
    else requested.delete('qa-automation');
    if (target.testing?.manual && (!testing.manual || needsTasks))
      requested.add('manual-qa');
    else requested.delete('manual-qa');
  }

  const unresolved = new Set<string>();
  for (const id of requested) {
    const specialty = getSpecialty(id);
    if (!specialty) continue;
    const support = specialtySupport(specialty, evidence);
    const occupationChange =
      mode === 'adaptive' && profile.occupation !== specialty.occupation;
    if (
      support.supported &&
      (!occupationChange || support.historical.length || support.workCount >= 2)
    )
      continue;
    const parts = COMPOSITE_SPECIALTIES[id] ?? [id];
    for (const part of parts) unresolved.add(part);
  }
  return [...unresolved];
}

/** Semantic evidence is an optional, bounded step before the existing mode
 * policy. The synchronous selector remains available for deterministic callers. */
export async function selectResumeHeadlineWithSemantics(
  input: HeadlineInput,
  match: MatchSemanticEvidence = matchSemanticEvidence,
): Promise<HeadlineDecision> {
  const mode = resolveHeadlineMode(input.mode);
  if (mode === 'strict') {
    return {
      ...selectHeadlineDecision(input),
      semanticStatus: 'skipped',
      semanticDetail: 'strict mode',
    };
  }
  const profile = parseRole(input.profileTitle);
  const target = parseRole(
    normalizePostingTitle(input.postingTitle, input.companyName),
  );
  if (!profile || !target || !relatedTechnical(profile)) {
    return {
      ...selectHeadlineDecision(input),
      semanticStatus: 'skipped',
      semanticDetail: !target
        ? 'posting title unclassified'
        : !profile
          ? 'profile title unclassified'
          : 'profile occupation outside semantic scope',
    };
  }
  const evidence = collectResumeEvidence(input.experience ?? []);
  const prepared = { profile, target, evidence };
  const specialties = unresolvedSpecialties(profile, target, evidence, mode);
  const statements = specialties.length ? semanticWorkStatements(evidence) : [];
  if (!statements.length)
    return {
      ...selectHeadlineDecision(input, prepared),
      semanticStatus: 'skipped',
      semanticDetail: specialties.length
        ? 'no eligible experience statements'
        : 'no unresolved specialty',
    };

  const result = await match(statements, specialties, input.summary).catch(
    () => ({
      status: 'error' as const,
    }),
  );
  if ('evidence' in result && result.evidence)
    applySemanticEvidence(evidence, result.evidence);
  const accepted = new Set(
    [...(evidence.semantic?.matches.values() ?? [])].flatMap((matches) => [
      ...matches,
    ]),
  ).size;
  const summaryStatements =
    'summaryStatements' in result ? result.summaryStatements : undefined;
  return {
    ...selectHeadlineDecision(input, prepared),
    semanticStatus: result.status,
    semanticDetail:
      result.status === 'used'
        ? `${statements.length} eligible work statements, ${accepted} accepted${summaryStatements ? `, ${summaryStatements} summary statements checked` : ''}`
        : `${statements.length} eligible work statements`,
  };
}

export function selectResumeHeadline(input: HeadlineInput): string | undefined {
  return selectResumeHeadlineDecision(input).headline;
}
