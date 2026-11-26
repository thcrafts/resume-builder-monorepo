import { Types } from 'mongoose';

import { OpenRouterModelsService } from '../ai/openrouter-models.service';
import { ChunkedResumeBuilder } from '../resumes/chunked-resume.builder';
import { AiUsageService } from './ai-usage.service';
import { OpenRouterService } from './openrouter.service';
import { currentAiUsage, withAiUsage } from './usage-context';

const userId = new Types.ObjectId().toString();
const resumeId = new Types.ObjectId().toString();

/** A stored ledger row, as passed to the model's `create`. */
type UsageRow = Record<string, unknown> & {
  userId: Types.ObjectId;
  resumeId: Types.ObjectId | null;
};

function ledger() {
  const create = jest.fn<Promise<unknown>, [UsageRow]>().mockResolvedValue({});
  return { service: new AiUsageService({ create } as never), create };
}

function catalogFetch(
  models: Array<{ id: string; prompt: string; completion: string }>,
) {
  return jest.fn().mockResolvedValue({
    ok: true,
    json: () =>
      Promise.resolve({
        data: models.map((m) => ({
          id: m.id,
          name: m.id,
          pricing: { prompt: m.prompt, completion: m.completion },
        })),
      }),
  });
}

afterEach(() => jest.restoreAllMocks());

describe('usage context', () => {
  it('nests: inner calls inherit and extend the outer context', async () => {
    await withAiUsage(
      { userId, resumeId, purpose: 'resume', mode: 'optimized' },
      () =>
        withAiUsage({ step: 'summary' }, async () => {
          await Promise.resolve();
          expect(currentAiUsage()).toEqual({
            userId,
            resumeId,
            purpose: 'resume',
            mode: 'optimized',
            step: 'summary',
          });
        }),
    );
    expect(currentAiUsage()).toBeUndefined();
  });
});

describe('AiUsageService.record', () => {
  it('stores the cost OpenRouter reports, with its attribution', async () => {
    const { service, create } = ledger();
    await withAiUsage(
      { userId, resumeId, purpose: 'resume', step: 'skills', mode: 'normal' },
      () =>
        service.record(
          'openai/gpt-4o-mini',
          { prompt_tokens: 1000, completion_tokens: 200, cost: 0.00027 },
          'gen-1',
        ),
    );
    const row = create.mock.calls[0][0];
    expect(row.userId.toString()).toBe(userId);
    expect(row.resumeId?.toString()).toBe(resumeId);
    expect(row).toMatchObject({
      purpose: 'resume',
      step: 'skills',
      mode: 'normal',
      model: 'openai/gpt-4o-mini',
      promptTokens: 1000,
      completionTokens: 200,
      cost: 0.00027,
      costSource: 'openrouter',
      generationId: 'gen-1',
    });
  });

  it('estimates from catalog prices when OpenRouter sends no cost', async () => {
    const { service, create } = ledger();
    service.setPriceLookup(() => ({ prompt: 1e-7, completion: 4e-7 }));
    await withAiUsage({ userId }, () =>
      service.record('google/gemini-2.5-flash-lite', {
        prompt_tokens: 1000,
        completion_tokens: 500,
      }),
    );
    expect(create.mock.calls[0][0]).toMatchObject({
      cost: 1000 * 1e-7 + 500 * 4e-7,
      costSource: 'estimated',
      purpose: 'other',
      resumeId: null,
    });
  });

  it('skips calls with no user and never throws', async () => {
    const { service, create } = ledger();
    await service.record('m', { cost: 1 });
    expect(create).not.toHaveBeenCalled();
    create.mockRejectedValueOnce(new Error('db down'));
    await expect(
      withAiUsage({ userId }, () => service.record('m', { cost: 1 })),
    ).resolves.toBeUndefined();
  });
});

describe('OpenRouterService', () => {
  it('asks for usage accounting and records each successful completion', async () => {
    const record = jest.fn().mockResolvedValue(undefined);
    const fetchMock = jest
      .fn<Promise<unknown>, [string, RequestInit]>()
      .mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            id: 'gen-9',
            choices: [{ message: { content: '{"ok":true}' } }],
            usage: { prompt_tokens: 10, completion_tokens: 2, cost: 0.001 },
          }),
      });
    jest
      .spyOn(global, 'fetch')
      .mockImplementation(fetchMock as unknown as typeof fetch);
    const svc = new OpenRouterService({ record } as never);
    const { data } = await svc.createJsonCompletion(
      'sys',
      'user',
      'openai/gpt-4o-mini',
      100,
      {
        openrouter: 'sk-test',
      },
    );
    expect(data).toEqual({ ok: true });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string) as {
      usage?: unknown;
    };
    expect(body.usage).toEqual({ include: true });
    expect(record).toHaveBeenCalledWith(
      'openai/gpt-4o-mini',
      { prompt_tokens: 10, completion_tokens: 2, cost: 0.001 },
      'gen-9',
    );
  });
});

describe('economy model (optimization mode)', () => {
  it('picks the cheapest listed candidate, input-weighted', async () => {
    jest.spyOn(global, 'fetch').mockImplementation(
      catalogFetch([
        {
          id: 'google/gemini-2.5-flash-lite',
          prompt: '0.0000001',
          completion: '0.0000004',
        },
        {
          id: 'openai/gpt-4.1-nano',
          prompt: '0.00000008',
          completion: '0.0000003',
        },
        {
          id: 'openai/gpt-4o-mini',
          prompt: '0.00000015',
          completion: '0.0000006',
        },
        // Cheaper, but not a vetted candidate: never picked.
        { id: 'tiny/model-1b', prompt: '0.00000001', completion: '0.00000001' },
      ]),
    );
    const svc = new OpenRouterModelsService();
    expect(await svc.getEconomyModel()).toBe('openai/gpt-4.1-nano');
  });

  it('keeps candidate order on a price tie and falls back when the catalog is down', async () => {
    jest.spyOn(global, 'fetch').mockImplementation(
      catalogFetch([
        {
          id: 'openai/gpt-4.1-nano',
          prompt: '0.0000001',
          completion: '0.0000004',
        },
        {
          id: 'google/gemini-2.5-flash-lite',
          prompt: '0.0000001',
          completion: '0.0000004',
        },
      ]),
    );
    expect(await new OpenRouterModelsService().getEconomyModel()).toBe(
      'google/gemini-2.5-flash-lite',
    );

    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));
    expect(await new OpenRouterModelsService().getEconomyModel()).toBe(
      'openai/gpt-4o-mini',
    );
  });

  it('registers catalog prices with the ledger for estimates', async () => {
    jest.spyOn(global, 'fetch').mockImplementation(
      catalogFetch([
        {
          id: 'openai/gpt-4o-mini',
          prompt: '0.00000015',
          completion: '0.0000006',
        },
      ]),
    );
    const { service } = ledger();
    const spy = jest.spyOn(service, 'setPriceLookup');
    const models = new OpenRouterModelsService(service);
    await models.getCatalog();
    const lookup = spy.mock.calls[0][0];
    expect(lookup('openai/gpt-4o-mini')).toEqual({
      prompt: 1.5e-7,
      completion: 6e-7,
    });
    expect(lookup('unknown/model')).toBeNull();
  });

  it('routes every resume step to the economy model only in optimized mode', async () => {
    const modelsService = {
      getEconomyModel: jest
        .fn()
        .mockResolvedValue('google/gemini-2.5-flash-lite'),
      getCatalog: jest.fn().mockRejectedValue(new Error('offline')),
    };
    const builder = new ChunkedResumeBuilder(
      {} as never,
      modelsService as never,
      {} as never,
      {} as never,
    );

    const optimized = await builder.resolveStepModels('optimized');
    expect(new Set(Object.values(optimized))).toEqual(
      new Set(['google/gemini-2.5-flash-lite']),
    );

    const normal = await builder.resolveStepModels('normal');
    expect(normal).toEqual({
      jdExtraction: 'openai/gpt-4o-mini',
      summary: 'anthropic/claude-sonnet-4.6',
      experience: 'openai/gpt-5.4-mini',
      skills: 'openai/gpt-4o-mini',
      experienceSkills: 'openai/gpt-4o-mini',
    });
  });
});
