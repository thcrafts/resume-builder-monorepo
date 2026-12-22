import { Types } from 'mongoose';

import {
  JobApplicationsService,
  generationByJob,
} from './job-applications.service';
import { normalizeCompany, normalizeTitle, sameCompanyAndTitle } from './match';

/** Minimal chainable stand-in for a Mongoose query. */
const query = <T>(rows: T[]) => {
  const q = {
    sort: () => q,
    limit: () => q,
    lean: () => q,
    exec: () => Promise.resolve(rows),
  };
  return q;
};

describe('company + title matching', () => {
  it('ignores case, punctuation and legal suffixes', () => {
    expect(normalizeCompany('Stripe, Inc.')).toBe('stripe');
    expect(normalizeCompany('ACME LLC')).toBe('acme');
    expect(normalizeCompany('3Y Health')).toBe('3y health');
    expect(normalizeCompany('Company')).toBe('company'); // never strips to empty
    expect(normalizeTitle('Sr. Backend Engineer  (Remote)')).toBe(
      'sr backend engineer remote',
    );
    expect(
      sameCompanyAndTitle(
        { company: 'Stripe, Inc.', title: 'Backend Engineer' },
        { company: 'stripe', title: 'backend engineer' },
      ),
    ).toBe(true);
    expect(
      sameCompanyAndTitle(
        { company: 'Stripe', title: 'Backend Engineer' },
        { company: 'Stripe', title: 'Frontend Engineer' },
      ),
    ).toBe(false);
    expect(
      sameCompanyAndTitle(
        { company: '', title: 'x' },
        { company: '', title: 'x' },
      ),
    ).toBe(false);
  });
});

describe('JobApplicationsService.appliedBefore', () => {
  const userId = new Types.ObjectId().toString();
  const resumeLinked = new Types.ObjectId();
  const resumeManual = new Types.ObjectId();

  const build = () => {
    const applicationModel = {
      find: () =>
        query([
          {
            company: 'Stripe',
            title: 'Backend Engineer',
            appliedAt: new Date('2026-11-20'),
            failedAt: new Date('2026-11-22'),
            jobId: 'job1',
            resumeId: resumeLinked,
          },
          {
            company: 'Other Co',
            title: 'Backend Engineer',
            appliedAt: new Date('2026-11-21'),
            failedAt: null,
            jobId: 'job2',
            resumeId: null,
          },
        ]),
    };
    const resumeModel = {
      find: () =>
        query([
          {
            _id: resumeLinked,
            companyName: 'Stripe',
            roleType: 'Backend Engineer',
            createdAt: new Date('2026-11-20'),
            status: 'completed',
            jobId: 'job1',
          },
          {
            _id: resumeManual,
            companyName: 'stripe, inc.',
            roleType: 'backend engineer',
            createdAt: new Date('2026-10-01'),
            status: 'completed',
          },
          {
            // A failed generation is not an application: never listed.
            _id: new Types.ObjectId(),
            companyName: 'Stripe',
            roleType: 'Backend Engineer',
            createdAt: new Date('2026-11-24'),
            status: 'failed',
          },
          {
            _id: new Types.ObjectId(),
            companyName: 'Stripe',
            roleType: 'Frontend Engineer',
            createdAt: new Date('2026-11-25'),
            status: 'completed',
          },
        ]),
    };
    const jobModel = {
      find: () => query([{ _id: 'job1', url: 'https://stripe.com/jobs/1' }]),
    };
    return new JobApplicationsService(
      applicationModel as never,
      jobModel as never,
      resumeModel as never,
    );
  };

  it('combines marked applications and resumes typed manually, newest first', async () => {
    const result = await build().appliedBefore(
      userId,
      'Stripe, Inc.',
      'Backend Engineer',
    );
    expect(result.map((r) => r.kind)).toEqual(['application', 'resume']);
    expect(result[0]).toMatchObject({
      failed: true,
      failedAt: new Date('2026-11-22'),
      url: 'https://stripe.com/jobs/1',
      // The resume sent with that application, for reuse.
      resumeId: String(resumeLinked),
    });
    expect(result[1]).toMatchObject({
      resumeId: String(resumeManual),
      status: 'completed',
    });
    expect(result).toHaveLength(2); // the failed generation is skipped
  });

  it('does not list the resume a marked application already represents', async () => {
    const result = await build().appliedBefore(
      userId,
      'Stripe',
      'Backend Engineer',
    );
    expect(
      result.filter(
        (r) => r.kind === 'resume' && r.resumeId === String(resumeLinked),
      ),
    ).toHaveLength(0);
  });

  it('returns nothing for a different title', async () => {
    expect(
      await build().appliedBefore(userId, 'Stripe', 'Data Engineer'),
    ).toEqual([]);
  });
});

describe('JobApplicationsService.markFromResume (Generate button)', () => {
  it('upserts an auto application linked to the resume without overwriting appliedAt', async () => {
    const calls: unknown[][] = [];
    const applicationModel = {
      updateOne: (...args: unknown[]) => {
        calls.push(args);
        return { exec: () => Promise.resolve({}) };
      },
    };
    const jobModel = {
      findById: () =>
        query({
          _id: 'job1',
          company: 'Stripe',
          title: 'Backend Engineer',
          postedAt: new Date(),
        } as never),
    };
    const svc = new JobApplicationsService(
      applicationModel as never,
      jobModel as never,
      {} as never,
    );
    const userId = new Types.ObjectId().toString();
    const resumeId = new Types.ObjectId().toString();

    await svc.markFromResume(userId, 'job1', resumeId);

    expect(calls).toHaveLength(1);
    const [filter, update, options] = calls[0] as [
      Record<string, unknown>,
      Record<string, Record<string, unknown>>,
      Record<string, unknown>,
    ];
    expect(filter.jobId).toBe('job1');
    expect(String(update.$set.resumeId)).toBe(resumeId);
    expect(update.$setOnInsert).toMatchObject({
      source: 'auto',
      failedAt: null,
      company: 'Stripe',
      title: 'Backend Engineer',
    });
    expect(options).toEqual({ upsert: true });
  });

  it('does nothing without a job and never throws when the job is gone', async () => {
    const applicationModel = { updateOne: jest.fn() };
    const jobModel = { findById: () => query(null as never) };
    const svc = new JobApplicationsService(
      applicationModel as never,
      jobModel as never,
      {} as never,
    );
    await svc.markFromResume(new Types.ObjectId().toString(), undefined, 'r1');
    await expect(
      svc.markFromResume(
        new Types.ObjectId().toString(),
        'missing',
        new Types.ObjectId().toString(),
      ),
    ).resolves.toBeUndefined();
    expect(applicationModel.updateOne).not.toHaveBeenCalled();
  });
});

describe('generation state per job', () => {
  const since = new Date('2026-12-01T00:00:00Z');
  const at = (iso: string) => new Date(iso);
  const r = (id: string, jobId: string, status: string, iso: string) => ({
    _id: id,
    jobId,
    status,
    updatedAt: at(iso),
  });

  it('is generating while any resume for the job is in progress', () => {
    const states = generationByJob(
      [
        r('old', 'j1', 'failed', '2026-12-03T10:00:00Z'),
        r('new', 'j1', 'in_progress', '2026-12-03T09:00:00Z'),
      ],
      since,
    );
    expect(states.get('j1')).toEqual({ status: 'generating', resumeId: 'new' });
  });

  it('flags a failed last generation; a newer completed resume clears it', () => {
    const states = generationByJob(
      [
        r('a', 'j1', 'failed', '2026-12-03T10:00:00Z'),
        r('b', 'j2', 'failed', '2026-12-03T10:00:00Z'),
        r('c', 'j2', 'completed', '2026-12-03T11:00:00Z'),
      ],
      since,
    );
    expect(states.get('j1')).toEqual({ status: 'failed', resumeId: 'a' });
    expect(states.has('j2')).toBe(false);
  });

  it('ignores resumes without a job and ones older than the lookback', () => {
    const states = generationByJob(
      [
        {
          _id: 'x',
          jobId: null,
          status: 'in_progress',
          updatedAt: at('2026-12-03T10:00:00Z'),
        },
        r('y', 'j3', 'failed', '2026-11-20T10:00:00Z'),
      ],
      since,
    );
    expect(states.size).toBe(0);
  });

  it('queries only this user’s job resumes inside the lookback', async () => {
    const find = jest.fn(() => query([]));
    const svc = new JobApplicationsService(
      {} as never,
      {} as never,
      { find } as never,
    );
    const userId = new Types.ObjectId().toString();
    await svc.generationStates(userId);
    const [filter] = find.mock.calls[0] as unknown as [
      { userId: unknown; jobId: unknown; updatedAt: { $gte: unknown } },
    ];
    expect(String(filter.userId)).toBe(userId);
    expect(filter.jobId).toEqual({ $nin: [null, ''] });
    expect(filter.updatedAt.$gte).toBeInstanceOf(Date);
  });
});

describe('résumé application links', () => {
  it('keeps an applied job ID when its posting is unavailable and picks the latest legacy link', async () => {
    const userId = new Types.ObjectId();
    const renamedResumeId = new Types.ObjectId();
    const legacyResumeId = new Types.ObjectId();
    const unlinkedResumeId = new Types.ObjectId();
    const otherResumeId = new Types.ObjectId();
    const appliedAt = new Date('2026-12-01');
    const failedAt = new Date('2026-12-02');
    const findApps = jest.fn().mockReturnValue(
      query([
        {
          jobId: 'original',
          resumeId: renamedResumeId,
          company: 'Original',
          appliedAt,
          failedAt,
        },
        {
          jobId: 'another',
          resumeId: otherResumeId,
          company: 'Renamed',
          appliedAt,
          failedAt: null,
        },
        { jobId: 'newer', resumeId: legacyResumeId, appliedAt, failedAt: null },
        {
          jobId: 'older',
          resumeId: legacyResumeId,
          appliedAt: new Date('2026-11-20'),
        },
      ]),
    );
    const findJobs = jest
      .fn()
      .mockReturnValueOnce(
        query([{ _id: 'another', url: 'https://example.org/another' }]),
      )
      .mockReturnValueOnce(
        query([{ _id: 'newer', url: 'https://example.org/newer' }]),
      );
    const service = new JobApplicationsService(
      { find: findApps } as never,
      { find: findJobs } as never,
      {} as never,
    );

    const links = await service.linksForResumes(String(userId), [
      { _id: renamedResumeId, jobId: 'original' },
      { _id: legacyResumeId },
      { _id: otherResumeId, jobId: 'another' },
      { _id: unlinkedResumeId },
    ]);

    expect(links.get(String(renamedResumeId))).toMatchObject({
      id: 'original',
      url: '',
      company: 'Original',
      appliedAt,
      failedAt,
    });
    expect(links.get(String(legacyResumeId))).toMatchObject({
      id: 'newer',
      appliedAt,
      url: 'https://example.org/newer',
    });
    expect(links.get(String(otherResumeId))).toMatchObject({
      id: 'another',
      failedAt: null,
    });
    expect(links.has(String(unlinkedResumeId))).toBe(false);
    expect(findApps).toHaveBeenCalledTimes(1);
    expect(findApps).toHaveBeenCalledWith(
      {
        userId,
        $or: [
          { jobId: { $in: ['original', 'another'] } },
          { resumeId: { $in: [legacyResumeId, unlinkedResumeId] } },
        ],
      },
      expect.any(Object),
    );
    expect(findJobs).toHaveBeenCalledTimes(2);
  });

  it('updates Rejected on an existing application without looking up the posting', async () => {
    const userId = new Types.ObjectId();
    const appliedAt = new Date('2026-12-01');
    const findOneAndUpdate = jest.fn().mockReturnValue({
      lean: () => ({
        exec: () =>
          Promise.resolve({
            appliedAt,
            failedAt: new Date(),
            source: 'manual',
          }),
      }),
    });
    const findById = jest.fn();
    const service = new JobApplicationsService(
      { findOneAndUpdate } as never,
      { findById } as never,
      {} as never,
    );
    await expect(
      service.setFailed(String(userId), 'missing-posting', true),
    ).resolves.toMatchObject({
      appliedAt,
      failedAt: expect.any(Date) as unknown,
    });
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      { userId, jobId: 'missing-posting' },
      { $set: { failedAt: expect.any(Date) as unknown } },
      { new: true },
    );
    expect(findById).not.toHaveBeenCalled();
  });
});
