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

import { ResumeGenerationService } from './resume-generation.service';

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

function fixture() {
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
          achievements: [
            'Led API caching work that cut latency by 90%.',
            'Built Java backend APIs for payment processing.',
            'Designed endpoints for settlement and reconciliation of payments.',
            'Updated service-level tests for merchant processing workflows.',
            'Delivered a release workflow for backend changes to the payment API.',
            'Implemented a notification service for transaction status updates.',
          ],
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

describe('headline-only generation', () => {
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

  it.each(cases)(
    'changes only the saved headline in %s / %s',
    async (mode, headlineMode, title) => {
      const { builder, provider } = fixture();
      const apiKeys = { openrouter: 'mock-key' };
      const baseline = await builder.run({
        ...resume,
        resumeId: 'r1',
        mode,
        apiKeys,
        user,
        resumeSettings: DEFAULT_RESUME_SETTINGS,
      });
      expect(baseline.resumeJson.title).toBe(postingTitle);
      expect(baseline.resumeJson.experience).toHaveLength(
        user.companies.length,
      );
      for (const employment of user.companies) {
        const experience = baseline.resumeJson.experience?.find(
          (entry) => entry.company === employment.company,
        );
        expect(experience?.title).toBe(employment.title);
        expect(experience?.achievements?.length ?? 0).toBeGreaterThan(0);
      }
      const baselineCalls = provider.mock.calls.slice();
      expect(baselineCalls.length).toBeGreaterThan(0);
      provider.mockClear();

      const save = jest
        .fn<
          Promise<{ resume: object; pdfBuffer: Buffer; userName: string }>,
          Parameters<ResumesService['updateResumeWithGeneratedData']>
        >()
        .mockResolvedValue({
          resume: {},
          pdfBuffer: Buffer.from('%PDF-'),
          userName: user.name,
        });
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
        { markFromResume: jest.fn() } as never,
      );
      await service.generateResume('r1', 'owner', user.name);

      expect(save).toHaveBeenCalledTimes(1);
      expect(save.mock.calls[0][3]).toEqual({ ...baseline.resumeJson, title });
      expect(save.mock.calls[0][8]).toEqual(baseline.generationMeta);
      expect(provider.mock.calls).toEqual(baselineCalls);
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
      { findById: () => Promise.resolve({ template: 'template1' }) } as never,
      {} as never,
      {} as never,
      { generateResume } as never,
      {} as never,
    );
    const render = jest
      .spyOn(resumes, 'generatePdfFromJson')
      .mockResolvedValue(Buffer.from('%PDF-'));
    await resumes.downloadResumePDF('legacy', 'owner');
    expect(render).toHaveBeenCalledWith(stored, 'template1', 'owner');
    expect(generateResume).not.toHaveBeenCalled();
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
      await restart.retryResume('r1', 'owner', 'Jamie', undefined, {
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
