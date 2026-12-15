import { ResumeGenerationService } from './resume-generation.service';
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

describe('extension application confirmation', () => {
  function setup(resume: { jobId?: string; status: string } | null) {
    const findOne = jest.fn(() => ({ lean: () => exec(resume) }));
    const confirmFromResume = jest.fn<Promise<boolean>, []>();
    const emitApplicationUpdated = jest.fn();
    const svc = new ResumeGenerationService(
      { findOne } as never,
      {} as never,
      {} as never,
      { emitApplicationUpdated } as never,
      {} as never,
      {} as never,
      { confirmFromResume } as never,
    );
    return { svc, findOne, confirmFromResume, emitApplicationUpdated };
  }

  it.each([
    [null, 'Resume not found'],
    [{ status: 'completed' }, 'Resume belongs to a different posting'],
    [{ jobId: 'other', status: 'completed' }, 'Resume belongs to a different posting'],
    [{ jobId: 'job1', status: 'in_progress' }, 'Resume is not complete'],
  ])('rejects an invalid or unfinished resume (%j)', async (resume, message) => {
    const { svc, findOne, confirmFromResume } = setup(resume);
    await expect(svc.confirmApplication('r1', 'owner', 'job1')).rejects.toThrow(message);
    expect(findOne).toHaveBeenCalledWith({ _id: 'r1', userId: 'owner' }, { jobId: 1, status: 1 });
    expect(confirmFromResume).not.toHaveBeenCalled();
  });

  it('surfaces a failed save and refreshes only when a retry persists the link', async () => {
    const { svc, confirmFromResume, emitApplicationUpdated } = setup({ jobId: 'job1', status: 'completed' });
    confirmFromResume.mockRejectedValueOnce(new Error('database unavailable'))
      .mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    await expect(svc.confirmApplication('r1', 'owner', 'job1')).rejects.toThrow('database unavailable');
    expect(emitApplicationUpdated).not.toHaveBeenCalled();

    await svc.confirmApplication('r1', 'owner', 'job1');
    await svc.confirmApplication('r1', 'owner', 'job1');
    expect(confirmFromResume).toHaveBeenCalledWith('owner', 'job1', 'r1');
    expect(emitApplicationUpdated).toHaveBeenCalledTimes(1);
    expect(emitApplicationUpdated).toHaveBeenCalledWith('owner', 'job1');
  });
});
