import type { HeadlineMode } from '@resume-builder/shared';
import type { Response } from 'express';
import type { AuthedRequest } from '../auth/authed-request';
import { UsersService } from '../users/users.service';
import { generateResumeSchema } from './dto/generate-resume.dto';
import { regenerateResumeSchema } from './dto/regenerate-resume.dto';
import { ResumesController } from './resumes.controller';
import { ResumesService } from './resumes.service';

const postingTitle = 'Senior Java Backend Engineer, Payments';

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
