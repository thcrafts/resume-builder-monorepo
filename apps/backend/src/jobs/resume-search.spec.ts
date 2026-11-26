import { Types } from 'mongoose';

import { ResumeSearchService } from './resume-search.service';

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
