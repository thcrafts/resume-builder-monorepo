import { selectResumeHeadlineWithSemantics } from '../resume-headline';
import { COMPOSITE_SPECIALTIES, SPECIALTIES } from './catalog';
import { collectResumeEvidence, semanticWorkStatements } from './evidence';
import {
  acceptsSemanticMatch,
  SemanticMatcher,
  type MatchSemanticEvidence,
  type SemanticResult,
  type SemanticWorkStatement,
} from './semantic-matcher';
import { SEMANTIC_SAMPLES } from './semantic-samples';

const profileTitle = 'Senior Software Engineer';
const securityWork = [
  'Prevented script injection by encoding untrusted user input.',
  'Hardened request handling to prevent unauthorized access to records.',
];
const input = (
  achievements: string[],
  mode: 'strict' | 'balanced' | 'adaptive',
) => ({
  profileTitle,
  postingTitle: 'Senior Application Security Engineer II',
  experience: [{ title: profileTitle, achievements }],
  mode,
});

function matched(
  specialty: string,
  statements: readonly SemanticWorkStatement[],
  representatives = new Map<string, string>(),
): SemanticResult {
  return {
    status: 'used',
    evidence: {
      matches: new Map([
        [specialty, new Set(statements.map(({ source }) => source))],
      ]),
      representatives,
    },
  };
}

describe('semantic headline evidence', () => {
  it('has sample coverage for every eligible specialty', () => {
    for (const specialty of SPECIALTIES) {
      if (
        COMPOSITE_SPECIALTIES[specialty.id] ||
        ['architecture', 'leadership'].includes(specialty.id)
      )
        continue;
      expect(SEMANTIC_SAMPLES[specialty.id]?.length).toBeGreaterThan(0);
    }
    expect(
      Object.keys(SEMANTIC_SAMPLES).every((id) =>
        SPECIALTIES.some((item) => item.id === id),
      ),
    ).toBe(true);
  });

  it('skips inference for strict mode, established evidence, and empty experience', async () => {
    const match = jest.fn<
      ReturnType<MatchSemanticEvidence>,
      Parameters<MatchSemanticEvidence>
    >();
    expect(
      (
        await selectResumeHeadlineWithSemantics(
          input(securityWork, 'strict'),
          match,
        )
      ).headline,
    ).toBe(profileTitle);
    expect(
      (
        await selectResumeHeadlineWithSemantics(
          input(['Performed application security reviews.'], 'balanced'),
          match,
        )
      ).headline,
    ).toBe(`${profileTitle} | Application Security`);
    expect(
      (await selectResumeHeadlineWithSemantics(input([], 'adaptive'), match))
        .headline,
    ).toBe(profileTitle);
    expect(match).not.toHaveBeenCalled();
  });

  it('uses the generated achievements, target specialties, and existing mode requirements', async () => {
    const match = jest.fn<
      ReturnType<MatchSemanticEvidence>,
      Parameters<MatchSemanticEvidence>
    >((statements) => Promise.resolve(matched('appsec', statements)));
    expect(
      (
        await selectResumeHeadlineWithSemantics(
          input(securityWork.slice(0, 1), 'balanced'),
          match,
        )
      ).headline,
    ).toBe(`${profileTitle} | Application Security`);
    expect(
      (
        await selectResumeHeadlineWithSemantics(
          input(securityWork.slice(0, 1), 'adaptive'),
          match,
        )
      ).headline,
    ).toBe(`${profileTitle} | Application Security`);
    expect(
      (
        await selectResumeHeadlineWithSemantics(
          input(securityWork, 'adaptive'),
          match,
        )
      ).headline,
    ).toBe('Application Security Engineer');
    expect(match).toHaveBeenLastCalledWith(
      securityWork.map((source) => ({ source, text: source })),
      ['appsec'],
      undefined,
    );
  });

  it('reports an already supported, identical headline as original identity', async () => {
    const decision = await selectResumeHeadlineWithSemantics({
      profileTitle: 'Senior Backend Engineer',
      postingTitle: 'Backend Engineer II',
      experience: [
        {
          title: 'Backend Engineer',
          achievements: ['Built REST APIs for customer workflows.'],
        },
      ],
      mode: 'balanced',
    });
    expect(decision).toMatchObject({
      headline: 'Senior Backend Engineer',
      reason: 'original-identity',
      semanticStatus: 'skipped',
    });
  });

  it('accepts semantic paraphrases without a predefined work verb and passes the generated summary as context', async () => {
    const achievement =
      'Protected customer services against injection by validating untrusted parameters.';
    const summary =
      'Built secure software and prevented application vulnerabilities.';
    const match = jest.fn<
      ReturnType<MatchSemanticEvidence>,
      Parameters<MatchSemanticEvidence>
    >((statements) => Promise.resolve(matched('appsec', statements)));
    const decision = await selectResumeHeadlineWithSemantics(
      { ...input([achievement], 'balanced'), summary },
      match,
    );
    expect(decision.headline).toBe(`${profileTitle} | Application Security`);
    expect(decision.semanticDetail).toContain('1 accepted');
    expect(match).toHaveBeenCalledWith(
      [{ source: achievement, text: achievement }],
      ['appsec'],
      summary,
    );
    expect(
      (
        await selectResumeHeadlineWithSemantics(
          { ...input([], 'adaptive'), summary },
          match,
        )
      ).headline,
    ).toBe(profileTitle);
    expect(match).toHaveBeenCalledTimes(1);
  });

  it('keeps the meaning of learned models and rejects credential-only achievements', () => {
    const genuine =
      'Developed an intelligent service that uses learned models to interpret customer queries.';
    const achievements = [
      genuine,
      'Completed an advanced machine learning certification course.',
      'Studied security engineering.',
      'Developed API features and learned Java.',
    ];
    expect(
      semanticWorkStatements(
        collectResumeEvidence([{ title: profileTitle, achievements }]),
      ),
    ).toEqual([
      { source: genuine, text: genuine },
      { source: 'Developed API features ', text: 'Developed API features' },
    ]);
  });

  it('counts paraphrased work and single statements only once for an occupation change', async () => {
    const match: MatchSemanticEvidence = (statements) =>
      Promise.resolve(
        matched(
          'appsec',
          statements,
          new Map([[securityWork[1], securityWork[0]]]),
        ),
      );
    expect(
      (
        await selectResumeHeadlineWithSemantics(
          input(securityWork, 'adaptive'),
          match,
        )
      ).headline,
    ).toBe(`${profileTitle} | Application Security`);
  });

  it('removes training and third-party recipient work before inference', () => {
    const achievements = [
      'Trained in application security techniques.',
      'Supported the security team.',
      'Developed customer forms for the application security team.',
      'Used a chatbot for coding assistance.',
    ];
    expect(
      semanticWorkStatements(
        collectResumeEvidence([{ title: profileTitle, achievements }]),
      ),
    ).toEqual([{ source: achievements[2], text: 'Developed customer forms' }]);
    // A two-word action is insufficient after the recipient context is removed.
    expect(
      semanticWorkStatements(
        collectResumeEvidence([
          {
            title: profileTitle,
            achievements: ['Developed tools for the security team.'],
          },
        ]),
      ),
    ).toEqual([]);
  });

  it.each(['unavailable', 'busy', 'timeout', 'error'] as const)(
    'keeps the deterministic result when semantic inference is %s',
    async (status) => {
      const match: MatchSemanticEvidence = () => Promise.resolve({ status });
      const decision = await selectResumeHeadlineWithSemantics(
        input(securityWork, 'adaptive'),
        match,
      );
      expect(decision).toMatchObject({
        headline: profileTitle,
        semanticStatus: status,
      });
    },
  );

  it('does not promote an unsupported programming language or seniority', async () => {
    const match: MatchSemanticEvidence = (statements) =>
      Promise.resolve(matched('backend', statements));
    const decision = await selectResumeHeadlineWithSemantics(
      {
        profileTitle,
        postingTitle: 'Principal Java Backend Engineer',
        experience: [
          {
            title: profileTitle,
            achievements: ['Implemented transaction processing logic.'],
          },
        ],
        mode: 'adaptive',
      },
      match,
    );
    expect(decision.headline).toBe('Senior Backend Engineer');
  });

  it('combines semantic and explicit testing evidence without adding AI-assisted testing', async () => {
    const match: MatchSemanticEvidence = (statements) =>
      Promise.resolve(
        matched(
          'qa-automation',
          statements.filter(({ source }) => source.includes('scripts')),
        ),
      );
    const decision = await selectResumeHeadlineWithSemantics(
      {
        profileTitle,
        postingTitle: 'QA Tester - Manual, Automation & AI-Assisted Testing',
        experience: [
          {
            title: profileTitle,
            achievements: [
              'Performed manual testing of user workflows.',
              'Created scripts that simulate checkout actions and assert expected outcomes.',
            ],
          },
        ],
        mode: 'adaptive',
      },
      match,
    );
    expect(decision.headline).toBe('QA Tester | Manual & Automated Testing');
  });
});

describe('local semantic matcher', () => {
  const statement = {
    source: 'Created interactive browser screens.',
    text: 'Created interactive browser screens.',
  };
  const references = [
    { specialty: 'frontend', negative: false, vector: [1, 0] },
    { specialty: '*', negative: true, vector: [0, 1] },
  ];

  it('requires both an absolute similarity and a margin over negative samples', () => {
    expect(
      acceptsSemanticMatch({ positive: 0.7, negative: 0.2, margin: 0.5 }),
    ).toBe(true);
    expect(
      acceptsSemanticMatch({ positive: 0.8, negative: 0.75, margin: 0.05 }),
    ).toBe(false);
    expect(
      acceptsSemanticMatch({ positive: 0.3, negative: 0.1, margin: 0.2 }),
    ).toBe(false);
  });

  it('embeds once, filters irrelevant specialties, and groups near-identical statements', async () => {
    const encode = jest.fn(() =>
      Promise.resolve([
        [1, 0],
        [1, 0],
      ]),
    );
    const load = jest.fn(() => Promise.resolve({ encode, references }));
    const matcher = new SemanticMatcher(load);
    const second = {
      source: 'Built interactive browser screens.',
      text: 'Built interactive browser screens.',
    };
    const result = await matcher.match(
      [statement, second],
      ['frontend', 'unknown'],
    );
    expect(result.evidence?.matches.get('frontend')).toEqual(
      new Set([statement.source, second.source]),
    );
    expect(result.evidence?.representatives.get(second.source)).toBe(
      statement.source,
    );
    expect(load).toHaveBeenCalledTimes(1);
    expect(encode).toHaveBeenCalledTimes(1);
  });

  it('uses a supporting summary to clarify a borderline work statement without counting the summary or overriding negative work', async () => {
    const summary =
      'Built interactive web interfaces and responsive customer screens.';
    const borderline = {
      source: 'Implemented a multistep wizard.',
      text: 'Implemented a multistep wizard.',
    };
    const conflicting = {
      source: 'Reviewed a course about interfaces.',
      text: 'Reviewed a course about interfaces.',
    };
    const encode = jest.fn(() =>
      Promise.resolve([
        [0.4, Math.sqrt(0.84), 0],
        [0.4, 0, Math.sqrt(0.84)],
        [0.8, 0.6, 0],
      ]),
    );
    const matcher = new SemanticMatcher(() =>
      Promise.resolve({
        encode,
        references: [
          { specialty: 'frontend', negative: false, vector: [1, 0, 0] },
          { specialty: '*', negative: true, vector: [0, 0, 1] },
        ],
      }),
    );
    const result = await matcher.match(
      [borderline, conflicting],
      ['frontend'],
      summary,
    );
    expect(result.evidence?.matches.get('frontend')).toEqual(
      new Set([borderline.source]),
    );
    expect(result.summaryStatements).toBe(1);
    expect(encode).toHaveBeenCalledTimes(1);
    expect((await matcher.match([], ['frontend'], summary)).status).toBe(
      'skipped',
    );
  });

  it('returns a timeout and starts the next inference only after the CPU work stops', async () => {
    let complete!: (vectors: number[][]) => void;
    const encode = jest.fn(
      () =>
        new Promise<number[][]>((resolve) => {
          complete = resolve;
        }),
    );
    const matcher = new SemanticMatcher(
      () => Promise.resolve({ encode, references }),
      10,
    );
    expect(await matcher.match([statement], ['frontend'])).toEqual({
      status: 'timeout',
    });
    // A second request waits for its turn instead of being skipped.
    const second = matcher.match([statement], ['frontend']);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(encode).toHaveBeenCalledTimes(1);
    complete([[1, 0]]);
    await new Promise((resolve) => setImmediate(resolve));
    expect(encode).toHaveBeenCalledTimes(2);
    complete([[1, 0]]);
    expect((await second).status).toBe('used');
  });

  it('serves parallel requests in turn instead of skipping them', async () => {
    const encode = jest.fn((texts: string[]) =>
      Promise.resolve(texts.map(() => [1, 0])),
    );
    const matcher = new SemanticMatcher(
      () => Promise.resolve({ encode, references }),
      500,
    );
    const results = await Promise.all(
      [1, 2, 3].map(() => matcher.match([statement], ['frontend'])),
    );
    expect(results.map(({ status }) => status)).toEqual([
      'used',
      'used',
      'used',
    ]);
  });

  it('does not count loading the model against the inference deadline', async () => {
    const encode = jest.fn((texts: string[]) =>
      Promise.resolve(texts.map(() => [1, 0])),
    );
    const matcher = new SemanticMatcher(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ encode, references }), 40),
        ),
      10,
    );
    expect((await matcher.match([statement], ['frontend'])).status).toBe(
      'used',
    );
  });

  it('waits a minute before loading again after a failed load', async () => {
    let now = 0;
    const load = jest.fn(() => Promise.reject(new Error('missing model')));
    const matcher = new SemanticMatcher(load, 500, undefined, () => now);
    expect((await matcher.match([statement], ['frontend'])).status).toBe(
      'unavailable',
    );
    now = 30_000;
    await matcher.match([statement], ['frontend']);
    expect(load).toHaveBeenCalledTimes(1);
    now = 61_000;
    await matcher.match([statement], ['frontend']);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
