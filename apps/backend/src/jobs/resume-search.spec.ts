import { Types } from 'mongoose';

import { ResumeSearchService } from './resume-search.service';
import type { TypesenseSearch } from './typesense.service';

describe('ResumeSearchService.toDoc', () => {
  it('indexes list fields plus normalized company/title for exact lookups', () => {
    const _id = new Types.ObjectId();
    const userId = new Types.ObjectId();
    const doc = ResumeSearchService.toDoc({
      _id,
      userId,
      companyName: 'Stripe, Inc.',
      roleType: 'Sr. Backend Engineer',
      status: 'completed',
      jobId: 'job1',
      createdAt: new Date('2026-11-26T10:00:00Z'),
    } as never);
    expect(doc).toEqual({
      id: String(_id),
      userId: String(userId),
      companyName: 'Stripe, Inc.',
      roleType: 'Sr. Backend Engineer',
      companyNorm: 'stripe',
      titleNorm: 'sr backend engineer',
      status: 'completed',
      jobId: 'job1',
      createdAt: Math.floor(Date.parse('2026-11-26T10:00:00Z') / 1000),
    });
  });

  it('omits optional fields that are missing', () => {
    const doc = ResumeSearchService.toDoc({
      _id: new Types.ObjectId(),
      userId: new Types.ObjectId(),
      companyName: 'Acme',
      roleType: 'Engineer',
      createdAt: new Date(),
    } as never);
    expect(doc).not.toHaveProperty('status');
    expect(doc).not.toHaveProperty('jobId');
  });
});

describe('ResumeSearchService.searchText', () => {
  const userId = new Types.ObjectId().toString();
  const build = (multiSearch: jest.Mock) => {
    const svc = new ResumeSearchService({} as never, { multiSearch } as never);
    jest.spyOn(svc, 'syncUser').mockResolvedValue(true);
    return svc;
  };

  it('searches company and role together, scoped to the user', async () => {
    const multiSearch = jest.fn().mockResolvedValue([
      {
        found: 2,
        hits: [{ document: { id: 'a' } }, { document: { id: 'b' } }],
      },
    ]);
    const ids = await build(multiSearch).searchText(
      userId,
      '  gitlab platform ',
    );
    expect(ids).toEqual(['a', 'b']);
    const [[searches]] = multiSearch.mock.calls as [
      [Array<Record<string, unknown>>],
    ];
    expect(searches[0]).toMatchObject({
      q: 'gitlab platform',
      query_by: 'companyName,roleType',
      filter_by: `userId:=\`${userId}\``,
      drop_tokens_threshold: 0,
    });
  });

  it('returns [] for an empty query and null when Typesense fails', async () => {
    const multiSearch = jest.fn().mockRejectedValue(new Error('down'));
    const svc = build(multiSearch);
    expect(await svc.searchText(userId, '   ')).toEqual([]);
    expect(await svc.searchText(userId, 'stripe')).toBeNull();
  });
});

describe('ResumeSearchService incremental sync', () => {
  it('skips import for an identical overlap and retries changed documents after failure', async () => {
    const userId = new Types.ObjectId();
    const resume = {
      _id: new Types.ObjectId(),
      userId,
      companyName: 'Initial',
      roleType: 'Engineer',
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const exec = jest.fn(() => Promise.resolve([resume]));
    const find = jest.fn().mockReturnValue({ lean: () => ({ exec }) });
    const importDocuments = jest.fn().mockResolvedValue(0);
    const service = new ResumeSearchService(
      { find } as never,
      {
        ensureCollection: jest.fn().mockResolvedValue(true),
        importDocuments,
      } as never,
    );

    expect(await service.syncUser(userId.toString())).toBe(true);
    expect(await service.syncUser(userId.toString())).toBe(true);
    expect(importDocuments).toHaveBeenCalledTimes(1);

    resume.companyName = 'Updated';
    importDocuments.mockResolvedValueOnce(1);
    expect(await service.syncUser(userId.toString())).toBe(false);
    expect(await service.syncUser(userId.toString())).toBe(true);
    expect(importDocuments).toHaveBeenCalledTimes(3);
  });

  it('batches independent company and role searches and preserves their intersection', async () => {
    const hits = (...ids: string[]) => ids.map((id) => ({ document: { id } }));
    const multiSearch = jest.fn((_searches: TypesenseSearch[]) =>
      Promise.resolve([
        { found: 3, hits: hits('a', 'b', 'c') },
        { found: 2, hits: hits('c', 'a') },
      ]),
    );
    const service = new ResumeSearchService(
      {} as never,
      { multiSearch } as never,
    );
    jest.spyOn(service, 'syncUser').mockResolvedValue(true);
    const ids = await service.search(new Types.ObjectId().toString(), {
      companyName: 'Example',
      roleType: 'Engineer',
    });
    expect(ids).toEqual(['a', 'c']);
    expect(multiSearch).toHaveBeenCalledTimes(1);
    expect(multiSearch.mock.calls[0][0]).toEqual([
      expect.objectContaining({
        query_by: 'companyName',
        include_fields: 'id',
      }),
      expect.objectContaining({ query_by: 'roleType', include_fields: 'id' }),
    ]);
  });
});
