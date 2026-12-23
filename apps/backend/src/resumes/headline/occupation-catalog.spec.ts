import { selectResumeHeadlineWithSemantics } from '../resume-headline';
import {
  candidateFromRole,
  exactOccupationCandidates,
  occupationalRecords,
} from './occupation-catalog';
import { parseRole } from './title';
import type { TitleSemanticResult } from './semantic-matcher';

const profileTitle = 'Senior Software Engineer';
const aiWork = [
  'Developed AI applications to automate document analysis.',
  'Implemented artificial intelligence systems for customer workflows.',
];
const securityWork = [
  'Implemented input validation to prevent SQL injection attacks.',
  'Remediated cross-site scripting vulnerabilities in production applications.',
];

function evidence(id: string, work: string[]): TitleSemanticResult {
  return {
    status: 'used',
    evidence: {
      matches: new Map([[id, new Set(work)]]),
      representatives: new Map(),
    },
  };
}

describe('worldwide occupation catalog', () => {
  it('includes every released ESCO occupation, every ISCO unit group and all O*NET occupation records', () => {
    const records = occupationalRecords();
    expect(records.filter(({ id }) => id.startsWith('esco:'))).toHaveLength(
      3039,
    );
    const isco = records.filter(({ id }) => id.startsWith('isco:'));
    expect(isco).toHaveLength(436);
    expect(new Set(isco.map(({ code }) => code[0])).size).toBe(10);
    expect(records.filter(({ id }) => id.startsWith('onet:'))).toHaveLength(
      1016,
    );
    expect(new Set(records.map(({ id }) => id)).size).toBe(records.length);
    expect(
      records.every(({ title }) => exactOccupationCandidates(title).length > 0),
    ).toBe(true);
  });

  it.each([
    'Financial Analyst',
    'Plumber',
    'Registered Nurse',
    'Primary School Teacher',
    'Aircraft Mechanic',
    'Agricultural Worker',
    'Translator',
    'Retail Salesperson',
  ])('classifies %s through exact titles or alternatives', (title) => {
    expect(exactOccupationCandidates(title).length).toBeGreaterThan(0);
  });

  it('does not reduce two explicit professions to the first fragment', () => {
    expect(
      exactOccupationCandidates('Software Engineer, Product Manager'),
    ).toEqual([]);
  });

  it('recognizes a protected profession only with the documented title', async () => {
    const result = await selectResumeHeadlineWithSemantics({
      profileTitle: 'Senior Healthcare Assistant',
      postingTitle: 'Registered Nurse',
      mode: 'adaptive',
      experience: [{ title: 'Registered Nurse' }],
    });
    expect(result.headline).toBe('Registered Nurse');
    expect(result.semanticStatus).toBe('skipped');
  });

  it('uses semantic classification for a previously unknown occupation', async () => {
    const ai = candidateFromRole(parseRole('AI Engineer')!, 'AI Engineer');
    const classify = jest.fn(() =>
      Promise.resolve({ ...evidence('ai', aiWork), candidates: [ai] }),
    );
    const result = await selectResumeHeadlineWithSemantics(
      {
        profileTitle,
        postingTitle: 'Intelligent Systems Builder',
        mode: 'adaptive',
        experience: [{ title: profileTitle, achievements: aiWork }],
      },
      undefined,
      classify,
    );
    expect(classify).toHaveBeenCalledTimes(1);
    expect(result.headline).toBe('AI Engineer');
    expect(result.titleClassification).toContain('semantic used');
  });

  it('evaluates competing job title fragments instead of skipping semantics', async () => {
    const classify = jest.fn<
      ReturnType<
        NonNullable<Parameters<typeof selectResumeHeadlineWithSemantics>[2]>
      >,
      Parameters<
        NonNullable<Parameters<typeof selectResumeHeadlineWithSemantics>[2]>
      >
    >((_queries, candidates) =>
      Promise.resolve({
        ...evidence('appsec', securityWork),
        candidates: [...candidates],
      }),
    );
    const result = await selectResumeHeadlineWithSemantics(
      {
        profileTitle,
        postingTitle: 'QA Engineer / Application Security Engineer',
        mode: 'adaptive',
        experience: [{ title: profileTitle, achievements: securityWork }],
      },
      undefined,
      classify,
    );
    expect(classify.mock.calls[0][1]).toHaveLength(2);
    expect(result.headline).toBe('Application Security Engineer');
    expect(result.titleClassification).toContain('2 candidates evaluated');
  });

  it('does not use a summary or occupational reference as candidate work', async () => {
    const occupation = exactOccupationCandidates('Plumber')[0];
    const classify = jest.fn(() =>
      Promise.resolve({
        ...evidence(occupation.id, [
          'Installed pipe systems.',
          'Repaired leaking pipes.',
        ]),
        candidates: [occupation],
      }),
    );
    const result = await selectResumeHeadlineWithSemantics(
      {
        profileTitle,
        postingTitle: 'Plumber',
        mode: 'adaptive',
        summary: 'Installed pipe systems. Repaired leaking pipes.',
        experience: [
          {
            title: profileTitle,
            achievements: ['Built a customer dashboard.'],
          },
        ],
      },
      undefined,
      classify,
    );
    expect(result.headline).toBe(profileTitle);
  });
});
