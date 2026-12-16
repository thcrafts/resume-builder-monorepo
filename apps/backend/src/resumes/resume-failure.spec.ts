import {
  INTERRUPTED_BY_RESTART_MESSAGE,
  ResumesService,
} from './resumes.service';

const exec = (value: unknown) => ({ exec: () => Promise.resolve(value) });

function service(resumeModel: Record<string, jest.Mock>) {
  const gateway = { emitFailed: jest.fn() };
  const svc = new ResumesService(
    resumeModel as never,
    {} as never,
    {} as never,
    {} as never,
    gateway as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { svc, gateway };
}

describe('resume failure handling', () => {
  it('marks a resume failed and tells the client, nothing else', async () => {
    const updateOne = jest.fn(() => exec({}));
    const { svc, gateway } = service({ updateOne });
    await svc.markResumeFailed('r1', 'u1', '  model timed out ');
    expect(updateOne).toHaveBeenCalledWith(
      { _id: 'r1', userId: 'u1' },
      { status: 'failed', failureMessage: 'model timed out' },
    );
    expect(gateway.emitFailed).toHaveBeenCalledTimes(1);
    expect(gateway.emitFailed).toHaveBeenCalledWith('r1', 'model timed out');
  });

  describe('startup sweep', () => {
    const env = process.env.NODE_ENV;
    afterEach(() => {
      process.env.NODE_ENV = env;
    });

    it('fails resumes left in progress by a restart', async () => {
      process.env.NODE_ENV = 'development';
      const updateMany = jest.fn(() => exec({ modifiedCount: 2 }));
      const { svc } = service({ updateMany });
      await svc.onApplicationBootstrap();
      expect(updateMany).toHaveBeenCalledWith(
        { status: 'in_progress' },
        { status: 'failed', failureMessage: INTERRUPTED_BY_RESTART_MESSAGE },
      );
    });

    it('does nothing under tests', async () => {
      process.env.NODE_ENV = 'test';
      const updateMany = jest.fn(() => exec({ modifiedCount: 0 }));
      const { svc } = service({ updateMany });
      await svc.onApplicationBootstrap();
      expect(updateMany).not.toHaveBeenCalled();
    });
  });
});
