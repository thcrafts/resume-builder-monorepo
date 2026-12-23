import { ResumesGateway } from './resumes.gateway';

function gateway(findById: jest.Mock) {
  const config = { get: () => 'test-secret' };
  const instance = new ResumesGateway({ findById } as never, config as never);
  const emit = jest.fn();
  const to = jest.fn(() => ({ emit }));
  instance.server = { to } as never;
  return { instance, emit, to };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('ResumesGateway', () => {
  it('sends events only to the owner room', async () => {
    const findById = jest.fn(() => ({
      lean: () => ({ exec: () => Promise.resolve({ userId: 'u1' }) }),
    }));
    const { instance, emit, to } = gateway(findById);
    instance.emitProgress('r1', { step: 'summary' });
    await flush();
    expect(to).toHaveBeenCalledWith('user:u1');
    expect(emit).toHaveBeenCalledWith('generate:progress', {
      id: 'r1',
      step: 'summary',
    });
  });

  it('survives a failing owner lookup instead of rejecting', async () => {
    const findById = jest.fn(() => ({
      lean: () => ({
        exec: () => Promise.reject(new Error('connection reset')),
      }),
    }));
    const { instance, emit } = gateway(findById);
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    try {
      instance.emitProgress('r1', { step: 'summary' });
      instance.emitDone('r1');
      instance.emitFailed('r1', 'x');
      await flush();
      await flush();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
    expect(unhandled).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });
});
