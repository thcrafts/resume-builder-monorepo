import { ResumesService } from './resumes.service';

type Row = {
  _id: string;
  status: string;
  companyName: string;
  roleType: string;
  updatedAt: Date;
  jobId?: string;
};

/** In-memory stand-in for the Resume model's find(...).sort().limit().lean().exec(). */
function model(rows: Row[]) {
  return {
    find: jest.fn((filter: Record<string, unknown>) => {
      const statuses = (filter.status as { $in: string[] }).$in;
      const ids = (filter._id as { $in?: string[] } | undefined)?.$in;
      const result = rows.filter(
        (r) =>
          statuses.includes(r.status) &&
          (filter.jobId === null ? !r.jobId : r.jobId === filter.jobId) &&
          (!ids || ids.includes(r._id)),
      );
      const q = {
        sort: () => q,
        limit: () => q,
        lean: () => q,
        exec: () => Promise.resolve(result),
      };
      return q;
    }),
  };
}

function service(rows: Row[], searchIds: string[] | null = null) {
  const search = {
    sameCompanyAndTitle: jest.fn(() => Promise.resolve(searchIds)),
  };
  return new ResumesService(
    model(rows) as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    search as never,
  );
}

const at = (day: number) => new Date(Date.UTC(2026, 11, day));

describe('findReusableResume', () => {
  it('finds the resume built for the same board job', async () => {
    const svc = service([
      {
        _id: 'r1',
        jobId: 'j1',
        status: 'completed',
        companyName: 'X',
        roleType: 'Y',
        updatedAt: at(1),
      },
    ]);
    await expect(
      svc.findReusableResume('u1', 'j1', 'Acme', 'Engineer'),
    ).resolves.toEqual({
      resumeId: 'r1',
      status: 'completed',
    });
  });

  it('does not reuse a different posting even if the labels match', async () => {
    const svc = service([{
      _id: 'older',
      jobId: 'other-job',
      status: 'completed',
      companyName: 'Acme',
      roleType: 'Engineer',
      updatedAt: at(1),
    }]);
    await expect(
      svc.findReusableResume('u1', 'new-job', 'Acme', 'Engineer'),
    ).resolves.toBeNull();
    await expect(
      svc.findReusableResume('u1', undefined, 'Acme', 'Engineer'),
    ).resolves.toBeNull();
  });

  it('matches company and title however they are written', async () => {
    const svc = service([
      {
        _id: 'r1',
        status: 'completed',
        companyName: 'Acme, Inc.',
        roleType: 'Backend Engineer',
        updatedAt: at(1),
      },
      {
        _id: 'r2',
        status: 'completed',
        companyName: 'Acme',
        roleType: 'Frontend Engineer',
        updatedAt: at(2),
      },
    ]);
    await expect(
      svc.findReusableResume('u1', undefined, 'acme', 'backend engineer'),
    ).resolves.toEqual({
      resumeId: 'r1',
      status: 'completed',
    });
  });

  it('prefers a finished resume, then one generating, then a failed one', async () => {
    const rows: Row[] = [
      {
        _id: 'failed',
        status: 'failed',
        companyName: 'Acme',
        roleType: 'Engineer',
        updatedAt: at(3),
      },
      {
        _id: 'running',
        status: 'in_progress',
        companyName: 'Acme',
        roleType: 'Engineer',
        updatedAt: at(2),
      },
      {
        _id: 'done',
        status: 'completed',
        companyName: 'Acme',
        roleType: 'Engineer',
        updatedAt: at(1),
      },
    ];
    await expect(
      service(rows).findReusableResume('u1', undefined, 'Acme', 'Engineer'),
    ).resolves.toMatchObject({
      resumeId: 'done',
    });
    await expect(
      service(rows.slice(0, 2)).findReusableResume(
        'u1',
        undefined,
        'Acme',
        'Engineer',
      ),
    ).resolves.toMatchObject({
      resumeId: 'running',
    });
    await expect(
      service(rows.slice(0, 1)).findReusableResume(
        'u1',
        undefined,
        'Acme',
        'Engineer',
      ),
    ).resolves.toEqual({
      resumeId: 'failed',
      status: 'failed',
    });
  });

  it('uses the search index when it answers, and returns null when nothing matches', async () => {
    const rows: Row[] = [
      {
        _id: 'r1',
        status: 'completed',
        companyName: 'Acme',
        roleType: 'Engineer',
        updatedAt: at(1),
      },
    ];
    await expect(
      service(rows, []).findReusableResume('u1', undefined, 'Acme', 'Engineer'),
    ).resolves.toBeNull();
    await expect(
      service(rows, ['r1']).findReusableResume(
        'u1',
        undefined,
        'Acme',
        'Engineer',
      ),
    ).resolves.toMatchObject({
      resumeId: 'r1',
    });
    await expect(
      service(rows).findReusableResume('u1', undefined, 'Globex', 'Engineer'),
    ).resolves.toBeNull();
  });
});
