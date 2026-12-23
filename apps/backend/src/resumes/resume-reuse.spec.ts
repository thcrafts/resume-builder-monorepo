import { ResumesController } from './resumes.controller';
import { ResumesService } from './resumes.service';
import { ResumeSearchService } from '../jobs/resume-search.service';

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
          (!filter.jobId || r.jobId === filter.jobId) &&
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
  const resumeModel = model(rows);
  // The real lookup, with only the index call stubbed.
  const search = new ResumeSearchService(resumeModel as never, {} as never);
  jest.spyOn(search, 'sameCompanyAndTitle').mockResolvedValue(searchIds);
  return new ResumesService(
    resumeModel as never,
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

describe('extension reuse of an existing resume', () => {
  const jobId = 'a'.repeat(32);
  const req = {
    user: { _id: 'owner', name: 'Jamie', template: 'template1' },
  } as never;
  const res = { setHeader: jest.fn(), write: jest.fn(), end: jest.fn() };

  function controller(found: { resumeId: string; status: string }) {
    const resumes = {
      findReusableResume: jest.fn().mockResolvedValue(found),
      attachJobIfMissing: jest.fn().mockResolvedValue(undefined),
      retryResume: jest.fn().mockResolvedValue(undefined),
    };
    const applications = { markFromResume: jest.fn() };

    const ctrl = new ResumesController(
      resumes as never,
      {} as never,
      applications as never,
      {} as never,
    );
    return { ctrl, resumes, applications };
  }
  const dto = {
    companyName: 'ActivTrak',
    roleType: 'Senior Software Engineer',
    jobDescription: 'Build things.',
    reuseExisting: true,
    jobId,
  };

  it('links a completed resume to the board job and marks it applied', async () => {
    const { ctrl, resumes, applications } = controller({
      resumeId: 'r1',
      status: 'completed',
    });
    await ctrl.generate(req, dto as never, res as never);
    expect(resumes.attachJobIfMissing).toHaveBeenCalledWith(
      'owner',
      'r1',
      jobId,
    );
    expect(applications.markFromResume).toHaveBeenCalledWith(
      'owner',
      jobId,
      'r1',
    );
  });

  it('links a failed resume before retrying it, so its completion marks the job', async () => {
    const { ctrl, resumes, applications } = controller({
      resumeId: 'r2',
      status: 'failed',
    });
    await ctrl.generate(req, dto as never, res as never);
    expect(resumes.attachJobIfMissing).toHaveBeenCalledWith(
      'owner',
      'r2',
      jobId,
    );
    expect(resumes.retryResume).toHaveBeenCalled();
    expect(applications.markFromResume).not.toHaveBeenCalled();
  });
});
