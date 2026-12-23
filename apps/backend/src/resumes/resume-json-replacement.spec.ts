import { Types } from 'mongoose';
import type { Response } from 'express';
import type { AuthedRequest } from '../auth/authed-request';
import { ResumesController } from './resumes.controller';
import { ResumesService } from './resumes.service';
import { fromJsonSchema } from './dto/from-json.dto';

const userId = String(new Types.ObjectId());
const jobId = 'a'.repeat(32);
const json = { title: 'Edited professional title', skills: [] };
const payload = {
  companyName: 'Renamed Company',
  roleType: 'Updated Role',
  jobDescription: 'Software development and testing.',
  aiModel: 'openai',
  aiVersion: 'example-model',
  jsonContent: JSON.stringify(json),
};

function fixture() {
  const existing = {
    _id: new Types.ObjectId(),
    userId,
    jobId,
    status: 'completed',
    companyName: 'Previous Company',
    roleType: 'Previous Role',
    resumeJson: { title: 'Previous title', skills: [] },
    coverLetter: 'Existing cover letter',
    answers: [{ question: 'Q', answer: 'A' }],
    createdAt: new Date(2026, 0, 1),
    updatedAt: new Date(2026, 0, 2),
  };
  const findOne = jest.fn(({ _id, userId: owner }) => ({
    exec: () =>
      Promise.resolve(
        _id === String(existing._id) && owner === userId ? existing : null,
      ),
  }));
  const find = jest.fn(() => ({
    limit: () => ({ exec: () => Promise.resolve([existing]) }),
  }));
  const update = jest.fn(
    (
      _filter: Record<string, unknown>,
      {
        $set,
        $unset = {},
      }: { $set: Record<string, unknown>; $unset?: Record<string, unknown> },
    ) => ({
      exec: () => {
        Object.assign(existing, $set);
        for (const key of Object.keys($unset))
          delete (existing as Record<string, unknown>)[key];
        return Promise.resolve(existing);
      },
    }),
  );
  const resumes = new ResumesService(
    { findOne, find, findOneAndUpdate: update } as never,
    {
      findById: () => ({ lean: () => ({ exec: () => Promise.resolve({}) }) }),
    } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const render = jest
    .spyOn(resumes, 'generatePdfFromJson')
    .mockResolvedValue(Buffer.from('%PDF-'));
  const create = jest
    .spyOn(resumes, 'create')
    .mockRejectedValue(new Error('unexpected insert'));
  const linkFinishedResume = jest.fn();
  const jobIdForCompany = jest.fn((id?: string) => Promise.resolve(id));
  const forJob = jest.fn(() =>
    Promise.resolve({ resumeId: String(existing._id) }),
  );
  const linksForResumes = jest.fn(() =>
    Promise.resolve(new Map([[String(existing._id), { id: jobId }]])),
  );
  const controller = new ResumesController(
    resumes,
    {} as never,
    { forJob, linksForResumes } as never,
    { linkFinishedResume, jobIdForCompany } as never,
    {} as never,
  );
  const req = {
    user: { _id: userId, name: 'Candidate', template: 'template1' },
  } as AuthedRequest;
  const setHeader = jest.fn();
  const res = { setHeader, send: jest.fn() } as unknown as Response;
  return {
    existing,
    controller,
    req,
    res,
    setHeader,
    render,
    update,
    create,
    linkFinishedResume,
    jobIdForCompany,
    find,
    forJob,
  };
}

describe('JSON resume replacement', () => {
  it('replaces the selected record and returns the same ID without changing its application', async () => {
    const f = fixture();
    const originalId = String(f.existing._id);
    await f.controller.generateFromJson(
      f.req,
      fromJsonSchema.parse({
        ...payload,
        resumeId: originalId,
        resumeUpdatedAt: f.existing.updatedAt.toISOString(),
      }),
      f.res,
    );
    expect(f.existing).toMatchObject({
      _id: f.existing._id,
      jobId,
      resumeJson: json,
      companyName: payload.companyName,
      roleType: payload.roleType,
      answers: [{ question: 'Q', answer: 'A' }],
      generationSource: 'manual',
    });
    // The old cover letter described the replaced content.
    expect(f.existing).not.toHaveProperty('coverLetter');
    expect(f.update.mock.calls[0][0]).toMatchObject({
      _id: f.existing._id,
      userId,
      updatedAt: f.existing.updatedAt,
    });
    expect(f.setHeader).toHaveBeenCalledWith('X-Resume-Id', originalId);
    expect(f.create).not.toHaveBeenCalled();
    expect(f.linkFinishedResume).not.toHaveBeenCalled();
  });

  it('prioritizes the application-linked resume for generation from a job', async () => {
    const f = fixture();
    await f.controller.generateFromJson(
      f.req,
      fromJsonSchema.parse({ ...payload, jobId }),
      f.res,
    );
    expect(f.forJob).toHaveBeenCalledWith(userId, jobId);
    expect(f.find).not.toHaveBeenCalled();
    expect(f.create).not.toHaveBeenCalled();
    expect(f.setHeader).toHaveBeenCalledWith(
      'X-Resume-Id',
      String(f.existing._id),
    );
    expect(f.linkFinishedResume).not.toHaveBeenCalled();
  });

  it('recovers an application pointer to a deleted resume using the existing job ID', async () => {
    const f = fixture();
    f.forJob.mockResolvedValueOnce({ resumeId: String(new Types.ObjectId()) });
    await f.controller.generateFromJson(
      f.req,
      fromJsonSchema.parse({ ...payload, jobId }),
      f.res,
    );
    expect(f.find).toHaveBeenCalledWith({ userId, jobId, status: 'completed' });
    expect(f.create).not.toHaveBeenCalled();
    expect(f.linkFinishedResume).toHaveBeenCalledWith(
      userId,
      String(f.existing._id),
    );
    expect(f.setHeader).toHaveBeenCalledWith(
      'X-Resume-Id',
      String(f.existing._id),
    );
  });

  it('creates a new resume for an unlinked job only when no existing record matches', async () => {
    const f = fixture();
    f.forJob.mockResolvedValueOnce({ resumeId: String(new Types.ObjectId()) });
    f.find.mockReturnValueOnce({
      limit: () => ({ exec: () => Promise.resolve([]) }),
    });
    const createdId = String(new Types.ObjectId());
    f.create.mockResolvedValueOnce({
      resume: {} as never,
      resumeId: createdId,
      pdfBuffer: Buffer.from('%PDF-'),
      userName: 'Candidate',
    });
    await f.controller.generateFromJson(
      f.req,
      fromJsonSchema.parse({ ...payload, jobId }),
      f.res,
    );
    expect(f.create).toHaveBeenCalledTimes(1);
    expect(f.linkFinishedResume).toHaveBeenCalledWith(userId, createdId);
    expect(f.setHeader).toHaveBeenCalledWith('X-Resume-Id', createdId);
  });

  it('requires the original row when several unlinked records match a job', async () => {
    const f = fixture();
    f.forJob.mockResolvedValueOnce({ resumeId: String(new Types.ObjectId()) });
    f.find.mockReturnValueOnce({
      limit: () => ({
        exec: () =>
          Promise.resolve([
            f.existing,
            { ...f.existing, _id: new Types.ObjectId() },
          ]),
      }),
    });
    await expect(
      f.controller.generateFromJson(
        f.req,
        fromJsonSchema.parse({ ...payload, jobId }),
        f.res,
      ),
    ).rejects.toThrow('Multiple resumes');
    expect(f.update).not.toHaveBeenCalled();
    expect(f.create).not.toHaveBeenCalled();
  });

  it('ignores failed and generating resumes of the job when looking for the one to replace', async () => {
    const f = fixture();
    f.forJob.mockResolvedValueOnce({ resumeId: String(new Types.ObjectId()) });
    // Only completed resumes are candidates; none here, so a new one is made.
    f.find.mockReturnValueOnce({
      limit: () => ({ exec: () => Promise.resolve([]) }),
    });
    f.create.mockResolvedValueOnce({
      resume: {} as never,
      resumeId: String(new Types.ObjectId()),
      pdfBuffer: Buffer.from('%PDF-'),
      userName: 'Candidate',
    });
    await f.controller.generateFromJson(
      f.req,
      fromJsonSchema.parse({ ...payload, jobId }),
      f.res,
    );
    expect(f.find).toHaveBeenCalledWith({ userId, jobId, status: 'completed' });
    expect(f.create).toHaveBeenCalledTimes(1);
  });

  it('restores missing job identity from the existing application', async () => {
    const f = fixture();
    f.existing.jobId = '';
    await f.controller.generateFromJson(
      f.req,
      fromJsonSchema.parse({ ...payload, resumeId: String(f.existing._id) }),
      f.res,
    );
    expect(f.existing.jobId).toBe(jobId);
  });

  it.each(['wrong-job', 'stale', 'render-failure', 'unknown-resume'])(
    'leaves the original record intact on %s',
    async (reason) => {
      const f = fixture();
      const data = { ...payload, resumeId: String(f.existing._id) };
      if (reason === 'wrong-job')
        Object.assign(data, { jobId: 'b'.repeat(32) });
      if (reason === 'stale')
        Object.assign(data, {
          resumeUpdatedAt: new Date(2025, 0, 1).toISOString(),
        });
      if (reason === 'render-failure')
        f.render.mockRejectedValueOnce(new Error('PDF failed'));
      if (reason === 'unknown-resume')
        data.resumeId = String(new Types.ObjectId());
      await expect(
        f.controller.generateFromJson(f.req, fromJsonSchema.parse(data), f.res),
      ).rejects.toThrow();
      expect(f.update).not.toHaveBeenCalled();
      expect(f.create).not.toHaveBeenCalled();
      expect(f.linkFinishedResume).not.toHaveBeenCalled();
    },
  );
});
