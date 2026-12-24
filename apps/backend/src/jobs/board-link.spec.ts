import { ServiceUnavailableException } from '@nestjs/common';
import { Types } from 'mongoose';

import { BoardJobFinder } from './board-job-finder.service';
import {
  BOARD_LINK_WINDOW_MS,
  BoardLinkService,
  offBoardChange,
} from './board-link.service';

const day = 24 * 3600 * 1000;

function boardDoc(id: string, company: string, title: string, daysAgo = 1) {
  return {
    id,
    company,
    title,
    url: `https://jobs.example/${id}`,
    postedAt: Math.floor((Date.now() - daysAgo * day) / 1000),
    closed: false,
  };
}

function finderWith(
  docs: ReturnType<typeof boardDoc>[],
  fail = false,
  missing: string[] = [],
) {
  const multiSearch = jest.fn(() =>
    fail
      ? Promise.reject(new ServiceUnavailableException('down'))
      : Promise.resolve([
          { found: docs.length, hits: docs.map((document) => ({ document })) },
          { found: 0, hits: [] },
        ]),
  );
  // The database has every job the search returns, except ids listed in `missing`.
  const jobModel = {
    find: (filter: { _id: { $in: string[] } }) => ({
      lean: () => ({
        exec: () =>
          Promise.resolve(
            filter._id.$in
              .filter((id) => !missing.includes(id))
              .map((_id) => ({ _id })),
          ),
      }),
    }),
  };
  return {
    finder: new BoardJobFinder({ multiSearch } as never, jobModel as never),
    multiSearch,
  };
}

describe('BoardJobFinder', () => {
  it('finds the same company + title, spelled differently', async () => {
    const { finder } = finderWith([
      boardDoc(
        'a'.repeat(32),
        'Motorola Solutions, Inc.',
        'Sr Software Engineer',
      ),
      boardDoc(
        'b'.repeat(32),
        'Motorola Solutions',
        'Sr Software Engineer, Voice AI',
      ),
      boardDoc('c'.repeat(32), 'Other Co', 'Sr Software Engineer'),
    ]);
    const { exact, similar } = await finder.find(
      'Motorolasolutions',
      'sr. software engineer',
    );
    expect(exact.map((j) => j.id)).toEqual(['a'.repeat(32)]);
    expect(similar.map((j) => j.id)).toEqual(['b'.repeat(32)]);
  });

  it('returns several exact matches newest first, so none is guessed', async () => {
    const { finder } = finderWith([
      boardDoc('a'.repeat(32), 'Anrok', 'Software Engineer', 9),
      boardDoc('b'.repeat(32), 'Anrok', 'Software Engineer', 2),
    ]);
    const { exact } = await finder.find('Anrok', 'Software Engineer');
    expect(exact.map((j) => j.id)).toEqual(['b'.repeat(32), 'a'.repeat(32)]);
  });

  it('only offers jobs the database has (the search index may be ahead or shared)', async () => {
    const { finder } = finderWith(
      [boardDoc('a'.repeat(32), 'Anrok', 'Software Engineer')],
      false,
      ['a'.repeat(32)],
    );
    await expect(finder.find('Anrok', 'Software Engineer')).resolves.toEqual({
      exact: [],
      similar: [],
    });
  });

  it('is empty without search or without a company and title', async () => {
    const { finder, multiSearch } = finderWith([], true);
    await expect(finder.find('Acme', 'Engineer')).resolves.toEqual({
      exact: [],
      similar: [],
    });
    await finder.find('', 'Engineer');
    expect(multiSearch).toHaveBeenCalledTimes(1);
  });
});

/** Just enough of a Mongoose model for BoardLinkService. */
type Row = Record<string, unknown> & { _id: Types.ObjectId };
function memoryResumes(rows: Row[]) {
  const matches = (row: Row, filter: Record<string, unknown>) =>
    Object.entries(filter).every(([key, cond]) => {
      const value = row[key];
      if (
        cond &&
        typeof cond === 'object' &&
        !(cond instanceof Types.ObjectId)
      ) {
        const c = cond as Record<string, unknown>;
        if ('$in' in c) return (c.$in as unknown[]).includes(value ?? null);
        if ('$lte' in c)
          return value instanceof Date && value <= (c.$lte as Date);
        if ('$gt' in c) return value instanceof Date && value > (c.$gt as Date);
      }
      return String(value) === String(cond);
    });
  const apply = (row: Row, update: Record<string, Record<string, unknown>>) => {
    Object.assign(row, update.$set ?? {});
    for (const key of Object.keys(update.$unset ?? {})) delete row[key];
  };
  const query = <T>(value: T) => ({
    lean: () => ({ exec: () => Promise.resolve(value) }),
    limit: () => ({ lean: () => ({ exec: () => Promise.resolve(value) }) }),
  });
  return {
    rows,
    findOne: (filter: Record<string, unknown>) =>
      query(rows.find((r) => matches(r, filter)) ?? null),
    find: (filter: Record<string, unknown>) =>
      query(rows.filter((r) => matches(r, filter))),
    updateOne: (filter: Record<string, unknown>, update: never) => ({
      exec: () => {
        const row = rows.find((r) => matches(r, filter));
        if (row) apply(row, update);
        return Promise.resolve();
      },
    }),
    updateMany: (filter: Record<string, unknown>, update: never) => ({
      exec: () => {
        rows.filter((r) => matches(r, filter)).forEach((r) => apply(r, update));
        return Promise.resolve();
      },
    }),
  };
}

describe('BoardLinkService', () => {
  const userId = new Types.ObjectId();
  const jobId = 'f'.repeat(32);

  function setup(
    resume: Partial<Row>,
    board: ReturnType<typeof boardDoc>[] = [],
    /** The job's company in the database; null = not in the database. */
    jobCompany: string | null = 'Anrok',
  ) {
    const row: Row = {
      _id: new Types.ObjectId(),
      userId,
      companyName: 'Anrok',
      roleType: 'Software Engineer',
      status: 'completed',
      createdAt: new Date(),
      ...resume,
    };
    const resumes = memoryResumes([row]);
    const applications = {
      markFromResume: jest.fn().mockResolvedValue(undefined),
      setApplied: jest
        .fn()
        .mockResolvedValue({ appliedAt: new Date(), failedAt: null }),
      setFailed: jest.fn().mockResolvedValue(null),
    };
    const jobs = {
      findById: () => ({
        lean: () => ({
          exec: () =>
            Promise.resolve(
              jobCompany === null ? null : { company: jobCompany },
            ),
        }),
      }),
      exists: () => ({
        exec: () =>
          Promise.resolve(jobCompany === null ? null : { _id: jobId }),
      }),
    };
    const service = new BoardLinkService(
      resumes as never,
      jobs as never,
      applications as never,
      finderWith(board).finder,
    );
    return {
      service,
      row,
      applications,
      id: String(row._id),
      uid: String(userId),
    };
  }

  it('marks the board job of a resume made from the board', async () => {
    const f = setup({ jobId });
    await f.service.linkFinishedResume(f.uid, f.id);
    expect(f.applications.markFromResume).toHaveBeenCalledWith(
      f.uid,
      jobId,
      f.id,
    );
  });

  it('links a resume typed by hand to the one board job with its company + title', async () => {
    const f = setup({}, [boardDoc(jobId, 'Anrok, Inc.', 'Software Engineer')]);
    await f.service.linkFinishedResume(f.uid, f.id);
    expect(f.row.jobId).toBe(jobId);
    expect(f.applications.markFromResume).toHaveBeenCalledWith(
      f.uid,
      jobId,
      f.id,
      expect.objectContaining({
        appliedAt: expect.any(Date) as Date,
        failedAt: null,
      }),
    );
    expect(f.row.appliedAt).toBeUndefined();
  });

  it('keeps a resume Applied "not on board" when no board job (or several) match', async () => {
    for (const board of [
      [],
      [
        boardDoc('a'.repeat(32), 'Anrok', 'Software Engineer'),
        boardDoc('b'.repeat(32), 'Anrok', 'Software Engineer', 5),
      ],
    ]) {
      const f = setup({}, board);
      await f.service.linkFinishedResume(f.uid, f.id);
      expect(f.row.jobId).toBeUndefined();
      expect(f.row.appliedAt).toBeInstanceOf(Date);
      expect(f.row.failedAt).toBeNull();
      expect(
        (f.row.boardLinkPendingUntil as Date).getTime() -
          (f.row.createdAt as Date).getTime(),
      ).toBe(BOARD_LINK_WINDOW_MS);
      expect(f.applications.markFromResume).not.toHaveBeenCalled();
    }
  });

  it('reads the job attached while the resume was generating', async () => {
    const f = setup({ status: 'in_progress' });
    await f.service.linkToJob(f.uid, f.id, jobId); // the extension reused it
    expect(f.applications.markFromResume).not.toHaveBeenCalled();
    f.row.status = 'completed';
    await f.service.linkFinishedResume(f.uid, f.id);
    expect(f.applications.markFromResume).toHaveBeenCalledWith(
      f.uid,
      jobId,
      f.id,
    );
  });

  it('links a finished resume the extension reused, keeping its state', async () => {
    const rejected = new Date('2026-12-01');
    const f = setup({ appliedAt: rejected, failedAt: rejected });
    await f.service.linkToJob(f.uid, f.id, jobId);
    expect(f.row.jobId).toBe(jobId);
    expect(f.applications.markFromResume).toHaveBeenCalledWith(
      f.uid,
      jobId,
      f.id,
      {
        appliedAt: rejected,
        failedAt: rejected,
      },
    );
  });

  it('links later, when the job shows up on the board within 30 days', async () => {
    const now = new Date();
    const f = setup(
      {
        appliedAt: new Date(now.getTime() - day),
        failedAt: null,
        boardLinkPendingUntil: new Date(now.getTime() + day),
      },
      [boardDoc(jobId, 'Anrok', 'Software Engineer')],
    );
    await expect(f.service.linkPending(now)).resolves.toBe(1);
    expect(f.row.jobId).toBe(jobId);
    expect(f.row.boardLinkPendingUntil).toBeUndefined();
    expect(f.applications.markFromResume).toHaveBeenCalledTimes(1);
  });

  it('links later without marking a resume set to Not applied, and stops after 30 days', async () => {
    const now = new Date();
    const notApplied = setup(
      { appliedAt: null, boardLinkPendingUntil: new Date(now.getTime() + day) },
      [boardDoc(jobId, 'Anrok', 'Software Engineer')],
    );
    await notApplied.service.linkPending(now);
    expect(notApplied.row.jobId).toBe(jobId);
    expect(notApplied.applications.markFromResume).not.toHaveBeenCalled();

    const expired = setup(
      { appliedAt: now, boardLinkPendingUntil: new Date(now.getTime() - 1) },
      [boardDoc(jobId, 'Anrok', 'Software Engineer')],
    );
    await expect(expired.service.linkPending(now)).resolves.toBe(0);
    expect(expired.row.jobId).toBeUndefined();
    expect(expired.row.boardLinkPendingUntil).toBeUndefined();
  });

  it("doesn't keep a job that isn't in the database", async () => {
    const f = setup({ jobId }, [], null);
    await expect(
      f.service.jobIdForCompany(jobId, 'Anrok'),
    ).resolves.toBeUndefined();
    await f.service.linkFinishedResume(f.uid, f.id);
    expect(f.row.jobId).toBeUndefined();
    expect(f.row.appliedAt).toBeInstanceOf(Date); // Applied, not on board
    expect(f.applications.markFromResume).not.toHaveBeenCalled();
  });

  it("doesn't link a prefilled job whose company was rewritten", async () => {
    const f = setup({}, [], 'Filevine');
    await expect(
      f.service.jobIdForCompany(jobId, 'Anrok'),
    ).resolves.toBeUndefined();
    await expect(
      f.service.jobIdForCompany(jobId, 'Filevine Inc'),
    ).resolves.toBe(jobId);
    const zillow = setup({}, [], 'ZINC Zillow, Inc.');
    await expect(zillow.service.jobIdForCompany(jobId, 'Zillow')).resolves.toBe(
      jobId,
    );
  });

  it('sets Applied / Rejected / Not applied on and off the board', async () => {
    const off = setup({ appliedAt: null, failedAt: null });
    const rejected = await off.service.setApplication(off.uid, off.id, {
      failed: true,
    });
    expect(rejected.appliedAt).toBeInstanceOf(Date);
    expect(rejected.failedAt).toBeInstanceOf(Date);
    expect(off.row.failedAt).toBeInstanceOf(Date);
    await off.service.setApplication(off.uid, off.id, { applied: false });
    expect(off.row.appliedAt).toBeNull();
    expect(off.row.failedAt).toBeNull();

    const on = setup({ jobId });
    await on.service.setApplication(on.uid, on.id, { applied: true });
    expect(on.applications.setApplied).toHaveBeenCalledWith(
      on.uid,
      jobId,
      true,
    );
    await on.service.setApplication(on.uid, on.id, { failed: false });
    expect(on.applications.setFailed).toHaveBeenCalledWith(
      on.uid,
      jobId,
      false,
    );
  });

  it('offBoardChange keeps the first applied date', () => {
    const first = new Date('2026-11-01');
    expect(
      offBoardChange({ appliedAt: first }, { applied: true }).appliedAt,
    ).toBe(first);
    expect(offBoardChange({ appliedAt: first }, { failed: false })).toEqual({
      appliedAt: first,
      failedAt: null,
    });
  });
});
