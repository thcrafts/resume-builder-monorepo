import { ChunkedResumeBuilder } from './chunked-resume.builder';
import { regenerateResumeSchema } from './dto/regenerate-resume.dto';

function builder(economy = 'openai/gpt-4o-mini') {
  const modelsService = {
    getEconomyModel: jest.fn(() => Promise.resolve(economy)),
    getCatalog: jest.fn(() => Promise.reject(new Error('offline'))),
  };
  return new ChunkedResumeBuilder(
    {} as never,
    modelsService as never,
    {} as never,
  );
}

describe('regenerate model choice', () => {
  it('runs every step on a chosen model, whatever the mode', async () => {
    const models = await builder().resolveStepModels(
      'optimized',
      'x-ai/grok-4',
    );
    expect(new Set(Object.values(models))).toEqual(new Set(['x-ai/grok-4']));
  });

  it('uses the economy model in optimization mode without a choice', async () => {
    const models = await builder('google/gemini-flash').resolveStepModels(
      'optimized',
    );
    expect(new Set(Object.values(models))).toEqual(
      new Set(['google/gemini-flash']),
    );
  });

  it('accepts an empty body and rejects a bad model id', () => {
    expect(regenerateResumeSchema.parse(undefined)).toEqual({});
    expect(
      regenerateResumeSchema.parse({ mode: 'normal', model: 'openai/gpt-4o' }),
    ).toEqual({ mode: 'normal', model: 'openai/gpt-4o' });
    expect(() =>
      regenerateResumeSchema.parse({ model: 'not a model' }),
    ).toThrow();
    expect(() => regenerateResumeSchema.parse({ mode: 'cheap' })).toThrow();
  });
});
