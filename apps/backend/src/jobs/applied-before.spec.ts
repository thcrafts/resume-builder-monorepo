import { Types } from 'mongoose';

import { JobApplicationsService } from './job-applications.service';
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

  it('unlinks only the automatic, not-failed application of a failed resume', async () => {
    const deleteOne = jest.fn(() => ({ exec: () => Promise.resolve({}) }));
    const svc = new JobApplicationsService(
      { deleteOne } as never,
      {} as never,
      {} as never,
    );
    const userId = new Types.ObjectId().toString();
    const resumeId = new Types.ObjectId().toString();
    await svc.removeAutoForResume(userId, resumeId);
    const [filter] = deleteOne.mock.calls[0] as unknown as [
      Record<string, unknown>,
    ];
    expect(String(filter.userId)).toBe(userId);
    expect(String(filter.resumeId)).toBe(resumeId);
    expect(filter).toMatchObject({ source: 'auto', failedAt: null });
  });
});
