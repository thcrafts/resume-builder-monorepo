import { OpenRouterService } from './openrouter.service';

afterEach(() => jest.restoreAllMocks());

describe('OpenRouter request timeout', () => {
  it('reports a clear timeout and retries it like other transient errors', async () => {
    // Every request's timeout has already fired.
    jest
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation(() =>
        AbortSignal.abort(new DOMException('timed out', 'TimeoutError')),
      );
    const fetch = jest
      .spyOn(global, 'fetch')
      .mockImplementation((_url, init) =>
        Promise.reject((init?.signal as AbortSignal).reason as Error),
      );
    const service = new OpenRouterService();
    jest
      .spyOn(service as unknown as { sleep: () => Promise<void> }, 'sleep')
      .mockResolvedValue();
    await expect(
      service.createJsonCompletion('system', 'user', 'test/model', 100, {
        openrouter: 'key',
      }),
    ).rejects.toThrow('OpenRouter did not answer within 120 s (test/model)');
    expect(fetch).toHaveBeenCalledTimes(4);
  });
});
