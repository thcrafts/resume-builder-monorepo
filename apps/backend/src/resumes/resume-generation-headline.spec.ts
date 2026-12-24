import {
  DEFAULT_RESUME_SETTINGS,
  type GenerationMode,
  type HeadlineMode,
} from '@resume-builder/shared';
import type { Response } from 'express';
import type { AuthedRequest } from '../auth/authed-request';
import { AiService } from '../ai/ai.service';
import { UsersService } from '../users/users.service';
import { ChunkedResumeBuilder } from './chunked-resume.builder';
import { generateResumeSchema } from './dto/generate-resume.dto';
import { regenerateResumeSchema } from './dto/regenerate-resume.dto';
import { ResumesController } from './resumes.controller';
import { ResumesService } from './resumes.service';
import type { ResumeData } from './templates';

import { ResumeGenerationService } from './resume-generation.service';
import { matchSemanticEvidence } from './headline/semantic-matcher';

const postingTitle = 'Senior Java Backend Engineer, Payments';
const company = {
  id: 'company',
  company: 'Example',
  title: 'Software Developer',
  date_range: '02/2020 - 08/2022',
  job_type: 'Full-time',
  product: 'Merchant software',
  mission: 'Built Java backend APIs for payment processing.',
  context: 'Contributed to API caching work that cut latency by 10%.',
  sortOrder: 1,
};
const descriptiveCompany = {
  ...company,
  id: 'descriptive-company',
  company: 'Example Systems',
  title: 'Backend Engineer',
  date_range: '09/2022 - Present',
  mission: 'The team is responsible for merchant payment services and APIs.',
  context: 'The project uses Java for backend processing and settlement.',
  sortOrder: 2,
};
const user = {
  name: 'Jamie Rivera',
  contacts: [{ id: 'contact', isPrimary: true, email: 'jamie@example.test' }],
  candidateProfile: {
    professionalTitle: 'Senior Software Engineer',
    education: [
      {
        degree: 'BS',
        institution: 'State University',
        date_range: '2016 - 2020',
      },
    ],
    certifications: [],
    baselineSkills: [{ category: 'Languages', items: ['Java'] }],
  },
  companies: [company, descriptiveCompany],
};

const defaultAchievements = [
  'Led API caching work that cut latency by 90%.',
  'Built Java backend APIs for payment processing.',
  'Designed endpoints for settlement and reconciliation of payments.',
  'Updated service-level tests for merchant processing workflows.',
  'Delivered a release workflow for backend changes to the payment API.',
  'Implemented a notification service for transaction status updates.',
];

function fixture(achievements = defaultAchievements) {
  const provider = jest.fn((prompt: string, _input: string, _model: string) => {
    if (prompt.includes('extract the technical requirements')) {
      return {
        data: {
          languages: ['Java'],
          requiredSkills: ['Kubernetes'],
          experienceThemes: ['payment processing'],
          experienceRequirements: ['10+ years managing a team'],
        },
      };
    }
    if (prompt.includes('Write the professional summary'))
      return {
        data: {
          summary:
            'Built Java backend APIs for payment processing. Led a Kubernetes team of 15 engineers.',
        },
      };
    if (prompt.includes('achievement bullets for ONE employer'))
      return {
        data: {
          achievements,
        },
      };
    if (prompt.includes('tech-stack skill list for one role'))
      return {
        data: { skills: ['Java', 'Kubernetes'] },
      };
    if (prompt.includes('Core Technologies'))
      return {
        data: {
          skills: [{ category: 'Languages', items: ['Java', 'Kubernetes'] }],
        },
      };
    if (prompt.includes('You are an expert resume editor')) {
      return { data: { summary: '', bullets: [] } };
    }
    throw new Error('Unexpected provider call');
  });
  const ai = new AiService({ createJsonCompletion: provider } as never);
  const modelCatalog = {
    getCatalog: jest.fn().mockRejectedValue(new Error('catalog unavailable')),
    getEconomyModel: jest.fn().mockResolvedValue('test/economy'),
  };
  const builder = new ChunkedResumeBuilder(
    ai,
    modelCatalog as never,
    { emitProgress: jest.fn() } as never,
  );
  return { builder, provider };
}

jest.mock('./headline/semantic-matcher', () => ({
  matchSemanticEvidence: jest.fn(() =>
    Promise.resolve({ status: 'unavailable' }),
  ),
}));

const SUMMARY_PROMPT = 'Write the professional summary';
type ProviderCall = [string, string, string];
const summaryInputs = (calls: ProviderCall[]) =>
  calls
    .filter(([prompt]) => prompt.includes(SUMMARY_PROMPT))
    .map(([, input]) => input);
const otherCalls = (calls: ProviderCall[]) =>
  calls.filter(([prompt]) => !prompt.includes(SUMMARY_PROMPT));

describe('headline-only generation', () => {
  beforeEach(() => {
    jest
      .mocked(matchSemanticEvidence)
      .mockResolvedValue({ status: 'unavailable' });
  });
  const jobDescription = 'Required: Java for backend payment processing.';
  const resume = { jobDescription, roleType: postingTitle };
  const cases: Array<[GenerationMode, HeadlineMode, string]> = [
    ['normal', 'strict', 'Senior Software Engineer'],
    ['normal', 'balanced', 'Senior Java Backend Engineer'],
    ['normal', 'adaptive', 'Senior Java Backend Engineer | Payments'],
    ['optimized', 'strict', 'Senior Software Engineer'],
    ['optimized', 'balanced', 'Senior Java Backend Engineer'],
    ['optimized', 'adaptive', 'Senior Java Backend Engineer | Payments'],
  ];

  async function generateWith(
    mode: GenerationMode,
    headlineMode: HeadlineMode,
  ) {
    const { builder, provider } = fixture();
    const apiKeys = { openrouter: 'mock-key' };
    const save = jest
      .fn<
        Promise<object>,
        Parameters<ResumesService['updateResumeWithGeneratedData']>
      >()
      .mockResolvedValue({});
    const service = new ResumeGenerationService(
      {
        findOne: () => ({
          exec: () => Promise.resolve({ ...resume, headlineMode }),
        }),
      } as never,
      {
        findById: () => ({
          exec: () => Promise.resolve({ ...user, generationMode: mode }),
        }),
      } as never,
      {
        getApiKeysForUser: () => Promise.resolve(apiKeys),
        getResumeSettings: () => Promise.resolve(DEFAULT_RESUME_SETTINGS),
      } as never,
      { emitDone: jest.fn() } as never,
      builder,
      { updateResumeWithGeneratedData: save } as never,
      { linkFinishedResume: jest.fn() } as never,
    );
    await service.generateResume('r1', 'owner');
    expect(save).toHaveBeenCalledTimes(1);
    const json = save.mock.calls[0][2];
    const meta = save.mock.calls[0][5] as {
      ats: { titleMatch: number };
      headline: { headline: string; mode: HeadlineMode };
    };
    return { json, meta, calls: provider.mock.calls.slice() };
  }

  it.each(cases)(
    'uses one headline for the summary, the PDF and the ATS score in %s / %s',
    async (mode, headlineMode, title) => {
      const { json, meta, calls } = await generateWith(mode, headlineMode);
      expect(json.title).toBe(title);
      expect(meta.headline).toMatchObject({
        headline: title,
        mode: headlineMode,
      });
      // The summary is written for the chosen headline.
      expect(summaryInputs(calls)).toEqual([
        expect.stringContaining(`Resume Title: ${title}`),
      ]);
      // Employment titles never change (listed newest first).
      expect(json.experience?.map((entry) => entry.title).sort()).toEqual(
        user.companies.map((employment) => employment.title).sort(),
      );
      for (const entry of json.experience ?? [])
        expect(entry.achievements?.length ?? 0).toBeGreaterThan(0);

      // Tailoring never adds AI calls: only the summary's title differs.
      const strict = await generateWith(mode, 'strict');
      expect(otherCalls(calls)).toEqual(otherCalls(strict.calls));
      if (title !== strict.json.title)
        expect(meta.ats.titleMatch).toBeGreaterThan(strict.meta.ats.titleMatch);
    },
  );

  it('renders a legacy saved title without running generation', async () => {
    const stored = { title: 'Original legacy headline', name: 'Jamie' };
    const generateResume = jest.fn();
    const resumes = new ResumesService(
      {
        findOne: () => ({
          exec: () => Promise.resolve({ resumeJson: stored }),
        }),
      } as never,
      {} as never,
      {} as never,
      {
        findById: () => Promise.resolve({ template: 'template1' }),
        getResumeSettings: () => Promise.resolve(DEFAULT_RESUME_SETTINGS),
      } as never,
      {} as never,
      {} as never,
      { generateResume } as never,
      {} as never,
    );
    const render = jest
      .spyOn(resumes, 'generatePdfFromJson')
      .mockResolvedValue(Buffer.from('%PDF-'));
    await resumes.downloadResumePDF('legacy', 'owner');
    expect(render).toHaveBeenCalledWith(
      stored,
      'template1',
      'owner',
      expect.anything(),
    );
    expect(generateResume).not.toHaveBeenCalled();
  });

  const qaPosting = 'QA Tester - Manual, Automation & AI-Assisted Testing';
  const generatedCases = [
    {
      name: 'QA',
      roleType: qaPosting,
      jobDescription:
        'Manual and automated tests, including AI-assisted testing.',
      achievements: [
        'Performed manual testing of merchant workflows and validated acceptance criteria.',
        'Developed automated UI tests using Playwright to validate checkout workflows.',
        'Maintained automated regression testing for the customer payment platform.',
        'Documented defects and collaborated on their resolution before releases.',
        'Reviewed test results and improved the reliability of transaction workflows.',
        'Delivered release readiness reports for merchant-facing software changes.',
      ],
      profileHasTestingNotes: false,
      balanced: 'Senior Software Engineer | Test Automation',
      adaptive: 'QA Tester | Manual & Automated Testing',
    },
    {
      name: 'Application Security',
      roleType: 'Senior Security Engineer, Application Security',
      jobDescription:
        'Application security reviews, threat modeling and vulnerability remediation.',
      achievements: [
        'Conducted application security reviews and remediated vulnerabilities in checkout workflows.',
        'Performed threat modeling for authentication and authorization workflows.',
        'Implemented secure code review procedures for merchant payment changes.',
        'Validated access control rules for sensitive transaction endpoints.',
        'Maintained backend services and documented vulnerability remediation work.',
        'Delivered security review reports for the merchant software release process.',
      ],
      profileHasTestingNotes: false,
      balanced: 'Senior Software Engineer | Application Security',
      adaptive: 'Application Security Engineer',
    },
    {
      name: 'QA without generated testing experience',
      roleType: qaPosting,
      jobDescription:
        'Manual and automated tests, including AI-assisted testing.',
      achievements: defaultAchievements,
      profileHasTestingNotes: true,
      balanced: 'Senior Software Engineer',
      adaptive: 'Senior Software Engineer',
    },
    {
      name: 'Application Security expressed through semantic evidence',
      roleType: 'Application Security Engineer',
      jobDescription:
        'Application security engineering and prevention of injection attacks.',
      achievements: [
        'Prevented script injection by encoding untrusted user input on checkout pages.',
        'Hardened request handling to prevent unauthorized access to customer records.',
        'Maintained payment services and documented release procedures.',
        'Implemented a notification service for transaction status updates.',
        'Designed endpoints for settlement and reconciliation of payments.',
        'Updated service-level tests for merchant processing workflows.',
      ],
      profileHasTestingNotes: false,
      balanced: 'Senior Software Engineer | Application Security',
      adaptive: 'Application Security Engineer',
    },
  ];

  it.each(
    (['normal', 'optimized'] as const).flatMap((mode) =>
      generatedCases.map((testCase) => ({ ...testCase, mode })),
    ),
  )(
    'applies first-generation and regeneration choices from the generated $name experience in $mode mode',
    async ({
      name,
      mode,
      roleType,
      jobDescription,
      achievements,
      profileHasTestingNotes,
      balanced,
      adaptive,
    }) => {
      if (name === 'Application Security expressed through semantic evidence') {
        jest
          .mocked(matchSemanticEvidence)
          .mockImplementation((statements, specialties) =>
            Promise.resolve({
              status: 'used',
              evidence: {
                matches: new Map(
                  specialties.includes('appsec')
                    ? [
                        [
                          'appsec',
                          new Set(
                            statements
                              .filter(({ source }) =>
                                /^(Prevented script injection|Hardened request handling)/.test(
                                  source,
                                ),
                              )
                              .map(({ source }) => source),
                          ),
                        ],
                      ]
                    : [],
                ),
                representatives: new Map(),
              },
            }),
          );
      }
      const generationUser = {
        ...user,
        generationMode: mode,
        companies: profileHasTestingNotes
          ? [
              {
                ...company,
                mission:
                  'Responsible for manual testing of merchant workflows.',
              },
              {
                ...descriptiveCompany,
                context: 'Developed automated UI tests using Playwright.',
              },
            ]
          : user.companies,
      };
      const payload = {
        companyName: 'Example',
        roleType,
        jobDescription,
      };
      const record = {
        ...payload,
        _id: 'r1',
        status: 'in_progress',
        headlineMode: undefined as HeadlineMode | undefined,
        resumeJson: undefined as ResumeData | undefined,
      };
      const exec = <T>(value: T) => ({ exec: () => Promise.resolve(value) });
      class MemoryResumeModel {
        constructor(data: Partial<typeof record>) {
          Object.assign(record, data);
        }

        save() {
          return Promise.resolve({ ...record });
        }

        static countDocuments() {
          return Promise.resolve(0);
        }

        static findOne() {
          return exec({ ...record });
        }

        static updateOne(
          _filter: unknown,
          update: { $set: Partial<typeof record> },
        ) {
          Object.assign(record, update.$set);
          return exec({ modifiedCount: 1 });
        }

        static findOneAndUpdate(
          _filter: unknown,
          update: { $set: Partial<typeof record> },
        ) {
          Object.assign(record, update.$set);
          return exec({ ...record });
        }
      }

      const users = {
        getApiKeysForUser: () => Promise.resolve({ openrouter: 'mock-key' }),
        getResumeSettings: () => Promise.resolve(DEFAULT_RESUME_SETTINGS),
      };
      const gateway = { emitDone: jest.fn() };
      const generatedAchievements = [...achievements];
      const { builder, provider } = fixture(generatedAchievements);
      const resumes = new ResumesService(
        MemoryResumeModel as never,
        {} as never,
        {} as never,
        users as never,
        gateway as never,
        {} as never,
        {
          generateResume: (
            ...args: Parameters<ResumeGenerationService['generateResume']>
          ) => generation.generateResume(...args),
        } as never,
        {} as never,
      );
      const generation = new ResumeGenerationService(
        MemoryResumeModel as never,
        { findById: () => exec(generationUser) } as never,
        users as never,
        gateway as never,
        builder,
        resumes,
        { linkFinishedResume: jest.fn() } as never,
      );
      const generate = jest.spyOn(generation, 'generateResume');
      const controller = new ResumesController(
        resumes,
        generation,
        {} as never,
        { jobIdForCompany: (id?: string) => Promise.resolve(id) } as never,
        {} as never,
      );
      const req = {
        user: {
          _id: 'owner',
          name: user.name,
          template: 'template1',
          headlineMode: 'adaptive',
        },
      } as AuthedRequest;
      const res = {
        setHeader: jest.fn(),
        write: jest.fn(),
        end: jest.fn(),
      } as unknown as Response;

      await controller.generate(
        req,
        generateResumeSchema.parse({ ...payload, headlineMode: 'balanced' }),
        res,
      );
      const first = await (generate.mock.results[0].value as ReturnType<
        ResumeGenerationService['generateResume']
      >);
      expect(first).toBeTruthy();
      expect(record.status).toBe('completed');
      expect(record.headlineMode).toBe('balanced');
      expect(record.resumeJson?.title).toBe(balanced);
      expect(record.resumeJson?.experience).toHaveLength(
        generationUser.companies.length,
      );
      const firstJson = record.resumeJson;
      const firstCalls = provider.mock.calls.slice();
      expect(firstCalls.length).toBeGreaterThan(0);

      for (const [headlineMode, title] of [
        ['strict', 'Senior Software Engineer'],
        ['adaptive', adaptive],
        ['balanced', balanced],
      ] as const) {
        provider.mockClear();
        await controller.regenerate(
          req,
          record._id,
          regenerateResumeSchema.parse({ mode, headlineMode }),
        );
        const regenerated = await (generate.mock.results.at(-1)
          ?.value as ReturnType<ResumeGenerationService['generateResume']>);
        expect(regenerated).toBeTruthy();
        expect(record.status).toBe('completed');
        expect(record.headlineMode).toBe(headlineMode);
        expect(record.roleType).toBe(payload.roleType);
        expect(record.resumeJson).toEqual({ ...firstJson, title });
        // Same AI work; only the summary is written for the new headline.
        expect(otherCalls(provider.mock.calls)).toEqual(otherCalls(firstCalls));
        expect(summaryInputs(provider.mock.calls)).toEqual([
          expect.stringContaining(`Resume Title: ${title}`),
        ]);
      }

      if (name === 'QA') {
        // Regeneration on the same record must use this generation's work,
        // even when a previous version supported the testing headline.
        generatedAchievements.splice(
          0,
          generatedAchievements.length,
          ...defaultAchievements,
        );
        await controller.regenerate(
          req,
          record._id,
          regenerateResumeSchema.parse({ mode, headlineMode: 'adaptive' }),
        );
        await (generate.mock.results.at(-1)?.value as ReturnType<
          ResumeGenerationService['generateResume']
        >);
        expect(record.resumeJson?.title).toBe('Senior Software Engineer');
        expect(record.resumeJson?.experience).not.toEqual(
          firstJson?.experience,
        );
      }
    },
  );
});

describe('generation deadline', () => {
  it('marks a generation that never finishes as failed', async () => {
    const markResumeFailed = jest.fn();
    const exec = (value: unknown) => ({ exec: () => Promise.resolve(value) });
    const service = new ResumeGenerationService(
      { findOne: () => exec({ jobDescription: 'x', roleType: 'y' }) } as never,
      { findById: () => exec({ name: 'Jamie' }) } as never,
      {
        getApiKeysForUser: () => Promise.resolve({ openrouter: 'k' }),
        getResumeSettings: () => Promise.resolve(DEFAULT_RESUME_SETTINGS),
      } as never,
      {} as never,
      { run: () => new Promise(() => undefined) } as never,
      { markResumeFailed } as never,
      {} as never,
    );
    service.deadlineMs = 20;
    await expect(service.generateResume('r1', 'owner')).rejects.toThrow(
      'Generation took longer than',
    );
    expect(markResumeFailed).toHaveBeenCalledWith(
      'r1',
      'owner',
      expect.stringContaining('was stopped'),
    );
  });
});

describe('profile headline mode', () => {
  it('defaults an older profile to Balanced and saves the chosen mode independently', async () => {
    const save = jest.fn().mockResolvedValue(undefined);
    const record = {
      headlineMode: undefined as HeadlineMode | undefined,
      generationMode: 'optimized',
      save,
      toObject: (): {
        headlineMode?: HeadlineMode;
        generationMode: string;
      } => ({
        headlineMode: record.headlineMode,
        generationMode: record.generationMode,
      }),
    };
    const users = new UsersService(
      {
        findById: () => ({
          select: () => ({ exec: () => Promise.resolve(record) }),
        }),
      } as never,
      {} as never,
      {} as never,
    );
    await expect(users.findById('owner')).resolves.toMatchObject({
      headlineMode: 'balanced',
    });
    expect(save).not.toHaveBeenCalled();

    await expect(
      users.updateProfile('owner', { headlineMode: 'adaptive' }),
    ).resolves.toMatchObject({
      headlineMode: 'adaptive',
      generationMode: 'optimized',
    });
    expect(record.headlineMode).toBe('adaptive');
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe('headline setting contract', () => {
  const payload = {
    companyName: 'Example',
    roleType: postingTitle,
    jobDescription: 'Java',
  };
  const req = {
    user: {
      _id: 'owner',
      name: 'Jamie',
      template: 'template1',
      headlineMode: 'adaptive',
    },
  } as AuthedRequest;
  const write = jest.fn();
  const res = {
    setHeader: jest.fn(),
    write,
    end: jest.fn(),
  } as unknown as Response;

  function createController() {
    const createInProgress = jest
      .fn<
        Promise<{ _id: string }>,
        Parameters<ResumesService['createInProgress']>
      >()
      .mockResolvedValue({ _id: 'saved' });
    const findReusableResume = jest.fn().mockResolvedValue(null);
    const generateResume = jest.fn().mockResolvedValue({});
    const controller = new ResumesController(
      {
        createInProgress,
        findReusableResume,
        validateApiKeyForGeneration: jest.fn(),
      } as never,
      { generateResume } as never,
      {} as never,
      { jobIdForCompany: (id?: string) => Promise.resolve(id) } as never,
      {} as never,
    );
    return { controller, createInProgress, findReusableResume, generateResume };
  }

  it('uses the profile setting for extension requests and accepts a website override', async () => {
    const { controller, createInProgress } = createController();
    await controller.generate(
      req,
      generateResumeSchema.parse({ ...payload, reuseExisting: true }),
      res,
    );
    await controller.generate(
      req,
      generateResumeSchema.parse({ ...payload, headlineMode: 'strict' }),
      res,
    );
    const legacy = {
      user: { ...req.user, headlineMode: undefined },
    } as AuthedRequest;
    await controller.generate(legacy, generateResumeSchema.parse(payload), res);
    expect(createInProgress.mock.calls.map((call) => call[7])).toEqual([
      'adaptive',
      'strict',
      'balanced',
    ]);
    expect(createInProgress.mock.calls.map((call) => call[2])).toEqual([
      postingTitle,
      postingTitle,
      postingTitle,
    ]);
  });

  it('returns a saved résumé without generating or changing its headline mode', async () => {
    const { controller, createInProgress, findReusableResume, generateResume } =
      createController();
    findReusableResume.mockResolvedValueOnce({
      status: 'completed',
      resumeId: 'existing',
    });
    await controller.generate(
      req,
      generateResumeSchema.parse({ ...payload, reuseExisting: true }),
      res,
    );
    expect(write).toHaveBeenCalledWith(
      expect.stringContaining('"resumeId":"existing"'),
    );
    expect(createInProgress).not.toHaveBeenCalled();
    expect(generateResume).not.toHaveBeenCalled();
  });

  it('accepts independent regenerate settings and validates unknown modes', () => {
    expect(
      regenerateResumeSchema.parse({
        mode: 'optimized',
        model: 'test/custom',
        headlineMode: 'strict',
      }),
    ).toEqual({
      mode: 'optimized',
      model: 'test/custom',
      headlineMode: 'strict',
    });
    expect(
      generateResumeSchema.safeParse({ ...payload, headlineMode: 'normal' })
        .success,
    ).toBe(false);
    expect(
      regenerateResumeSchema.safeParse({ headlineMode: 'optimized' }).success,
    ).toBe(false);
  });

  it.each([
    [undefined, undefined, 'balanced'],
    ['adaptive', undefined, 'adaptive'],
    ['adaptive', 'strict', 'strict'],
  ] as const)(
    'saves the queued mode for retry and regeneration (%s + %s)',
    async (saved, override, expected) => {
      const exec = (value: unknown) => ({
        exec: jest.fn().mockResolvedValue(value),
      });
      const updateOne = jest.fn(() => exec({ modifiedCount: 1 }));
      const restart = new ResumesService(
        {
          findOne: jest.fn(() =>
            exec({ status: 'failed', headlineMode: saved }),
          ),
          countDocuments: jest.fn().mockResolvedValue(0),
          updateOne,
        } as never,
        {} as never,
        {} as never,
        {
          getApiKeysForUser: jest
            .fn()
            .mockResolvedValue({ openrouter: 'mock-key' }),
        } as never,
        {} as never,
        {} as never,
        {
          generateResume: jest.fn().mockResolvedValue({}),
        } as never,
        {} as never,
      );
      await restart.retryResume('r1', 'owner', {
        headlineMode: override,
      });
      expect(updateOne).toHaveBeenCalledWith(
        { _id: 'r1', userId: 'owner', status: 'failed' },
        expect.objectContaining({
          $set: { status: 'in_progress', headlineMode: expected },
        }),
      );
    },
  );
});
