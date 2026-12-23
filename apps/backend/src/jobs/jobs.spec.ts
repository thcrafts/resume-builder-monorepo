import { ForbiddenException } from '@nestjs/common';

import { SuperAdminGuard } from '../auth/super-admin.guard';
import { listJobsSchema } from './dto/jobs.dto';
import {
  buildBaseFilter,
  buildChipFilter,
  JobsService,
  mentionsNonRemote,
  selectAppliedIds,
  selectGeneratingIds,
} from './jobs.service';
import {
  extractJsonLdJobPosting,
  htmlToText,
  isPrivateAddress,
  pageText,
} from './job-page';
import { tsValue } from './typesense.service';

const app = (failed: boolean) => ({
  appliedAt: new Date(),
  failedAt: failed ? new Date() : null,
  source: 'manual' as const,
  resumeId: null,
});

describe('jobs list helpers', () => {
  it('parses list query with defaults and csv chips', () => {
    const dto = listJobsSchema.parse({
      from: '2026-11-25T08:00:00.000Z',
      to: '2026-11-26T08:00:00.000Z',
      regions: 'Worldwide, US',
    });
    expect(dto.regions).toEqual(['Worldwide', 'US']);
    expect(dto.platforms).toEqual([]);
    expect(dto.outcome).toBe('all');
    expect(dto.hideClosed).toBe(false);
    expect(dto.perPage).toBe(100);
  });

  it('rejects inverted and oversized ranges', () => {
    expect(() =>
      listJobsSchema.parse({
        from: '2026-11-26T00:00:00Z',
        to: '2026-11-25T00:00:00Z',
      }),
    ).toThrow();
    expect(() =>
      listJobsSchema.parse({
        from: '2026-01-01T00:00:00Z',
        to: '2026-03-01T00:00:00Z',
      }),
    ).toThrow();
  });

  it('builds an exclusive-end epoch window', () => {
    const from = new Date('2026-11-25T08:00:00Z');
    const to = new Date('2026-11-26T08:00:00Z');
    expect(buildBaseFilter({ from, to, hideClosed: true })).toEqual([
      `postedAt:[${from.getTime() / 1000}..${to.getTime() / 1000 - 1}]`,
      'closed:=false',
    ]);
  });

  it('escapes chip values', () => {
    expect(
      buildChipFilter({ regions: ['US'], platforms: ['Breezy HR', 'a`b'] }),
    ).toEqual(['regions:=[`US`]', 'platform:=[`Breezy HR`,`ab`]']);
    expect(tsValue('x`y')).toBe('`xy`');
  });

  it('splits applied ids by outcome but always excludes all applied from not-applied', () => {
    const apps = new Map([
      ['a', app(false)],
      ['b', app(true)],
    ]);
    expect(selectAppliedIds(apps, 'all')).toEqual({
      all: ['a', 'b'],
      shown: ['a', 'b'],
    });
    expect(selectAppliedIds(apps, 'pending')).toEqual({
      all: ['a', 'b'],
      shown: ['a'],
    });
    expect(selectAppliedIds(apps, 'failed')).toEqual({
      all: ['a', 'b'],
      shown: ['b'],
    });
  });

  it('lists generating jobs that are not applied yet; applied wins', () => {
    const apps = new Map([['applied', app(false)]]);
    const generations = new Map([
      ['gen', { status: 'generating' as const, resumeId: 'r1' }],
      ['applied', { status: 'generating' as const, resumeId: 'r2' }],
      ['broken', { status: 'failed' as const, resumeId: 'r3' }],
    ]);
    expect(selectGeneratingIds(apps, generations)).toEqual(['gen']);
  });
});

describe('mentionsNonRemote', () => {
  it('detects hybrid/on-site location lines only', () => {
    expect(
      mentionsNonRemote(
        ['Senior Engineer', 'Location: Halifax / hybrid', 'About'].join('\n'),
      ),
    ).toBe(true);
    expect(mentionsNonRemote('Workplace type: On-site')).toBe(true);
    expect(
      mentionsNonRemote('We are not a hybrid company. Fully remote.'),
    ).toBe(false);
  });
});

describe('job page parsing', () => {
  it('blocks private and loopback addresses', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '192.168.0.5',
      '172.20.0.1',
      '169.254.169.254',
      '::1',
      '::ffff:10.0.0.1',
      'fd00::1',
    ]) {
      expect(isPrivateAddress(ip)).toBe(true);
    }
    for (const ip of ['8.8.8.8', '104.16.1.1', '2606:4700::1111']) {
      expect(isPrivateAddress(ip)).toBe(false);
    }
  });

  it('converts html to readable text', () => {
    expect(
      htmlToText(
        '<h2>Role</h2><p>Build &amp; ship</p><ul><li>Go</li><li>SQL</li></ul><script>x()</script>',
      ),
    ).toBe('Role\nBuild & ship\n\n- Go\n- SQL');
  });

  it('extracts JobPosting JSON-LD, including @graph and entity-escaped html', () => {
    const description =
      '&lt;p&gt;' +
      'We are hiring a backend engineer. '.repeat(6) +
      '&lt;/p&gt;';
    const html = `<html><head><script type="application/ld+json">${JSON.stringify(
      {
        '@graph': [
          { '@type': 'Organization' },
          {
            '@type': 'JobPosting',
            title: 'Backend Engineer',
            description,
            hiringOrganization: { name: 'Acme' },
          },
        ],
      },
    )}</script></head><body></body></html>`;
    const result = extractJsonLdJobPosting(html);
    expect(result?.title).toBe('Backend Engineer');
    expect(result?.company).toBe('Acme');
    expect(result?.description.startsWith('We are hiring')).toBe(true);
  });

  it('ignores malformed JSON-LD and falls back to page text', () => {
    const html =
      '<title>Job &amp; Co</title><script type="application/ld+json">{bad</script><body><p>Hello</p></body>';
    expect(extractJsonLdJobPosting(html)).toBeNull();
    expect(pageText(html)).toEqual({ title: 'Job & Co', text: 'Hello' });
  });
});

describe('SuperAdminGuard', () => {
  const ctx = (user: unknown) =>
    ({ switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as never;

  it('allows only flagged users', () => {
    const guard = new SuperAdminGuard();
    expect(guard.canActivate(ctx({ isSuperAdmin: true }))).toBe(true);
    expect(() => guard.canActivate(ctx({ role: 'admin' }))).toThrow(
      ForbiddenException,
    );
    expect(() => guard.canActivate(ctx({ isSuperAdmin: 'true' }))).toThrow(
      ForbiddenException,
    );
    expect(() => guard.canActivate(ctx(undefined))).toThrow(ForbiddenException);
  });
});

describe('Typesense job list request shapes', () => {
  const params = listJobsSchema.parse({
    from: '2026-11-25T08:00:00.000Z',
    to: '2026-11-26T08:00:00.000Z',
  });
  const setup = () => {
    const multiSearch = jest.fn((searches: Array<{ facet_by?: string }>) =>
      Promise.resolve(
        searches.map((search) =>
          search.facet_by
            ? { found: 42, hits: [], facet_counts: [] }
            : { found: 1, hits: [{ document: { id: 'job', postedAt: 1 } }] },
        ),
      ),
    );
    const service = new JobsService(
      {} as never,
      { multiSearch } as never,
      {
        forRange: () => Promise.resolve(new Map()),
        generationStates: () => Promise.resolve(new Map()),
      } as never,
      {} as never,
      {} as never,
      { get: () => '' } as never,
      {} as never,
    );
    return { multiSearch, service };
  };

  it('polls one ID-only search and skips polling completely for rejected jobs', async () => {
    const { multiSearch, service } = setup();
    expect(await service.list('user', { ...params, view: 'preview' })).toEqual({
      ids: ['job'],
      total: 1,
    });
    expect(multiSearch.mock.calls[0][0]).toEqual([
      expect.objectContaining({ include_fields: 'id' }),
    ]);
    expect(
      await service.list('user', {
        ...params,
        view: 'preview',
        outcome: 'failed',
      }),
    ).toEqual({ ids: [], total: 0 });
    expect(multiSearch).toHaveBeenCalledTimes(1);
  });

  it('reuses public facets for the same window and omits facets from pagination', async () => {
    const { multiSearch, service } = setup();
    const full = await service.list('user-one', params);
    const second = await service.list('user-two', {
      ...params,
      regions: ['US'],
    });
    expect(full).toMatchObject({ totalInWindow: 42 });
    expect(second).toMatchObject({ totalInWindow: 42 });
    expect(multiSearch.mock.calls[0][0]).toHaveLength(2);
    expect(multiSearch.mock.calls[1][0]).toHaveLength(1);
    await service.list('user-one', {
      ...params,
      view: 'notApplied',
      notAppliedPage: 2,
    });
    expect(multiSearch.mock.calls[2][0]).toEqual([
      expect.objectContaining({ page: 2 }),
    ]);
  });
});

describe('matching a Workable posting by URL', () => {
  const overview = 'https://apply.workable.com/activtrak/j/DDCB72D626/';
  const canonicalUrl = overview.toLowerCase().slice(0, -1);
  const posting = {
    _id: 'activtrak-job',
    title: 'Senior Software Engineer',
    company: 'ActivTrak',
    url: overview,
    duplicateOf: null as string | null,
  };
  const duplicate = { ...posting, _id: 'duplicate', duplicateOf: posting._id };

  function setup({
    exact = [] as (typeof posting)[],
    fallback = [] as (typeof posting)[],
    original = null as typeof posting | null,
  } = {}) {
    function query<T>(value: T) {
      const result = {
        limit: () => result,
        lean: () => result,
        exec: () => Promise.resolve(value),
      };
      return result;
    }
    const find = jest
      .fn((_filter: Record<string, unknown>, _projection?: unknown) =>
        query(fallback),
      )
      .mockReturnValueOnce(query(exact));
    const findById = jest.fn().mockReturnValue(query(original));
    const forJob = jest.fn(() => Promise.resolve(null));
    const appliedBefore = jest.fn(() =>
      Promise.resolve([{ resumeId: 'same-title-resume' }]),
    );
    const service = new JobsService(
      { find, findById } as never,
      {} as never,
      { forJob, appliedBefore } as never,
      {} as never,
      {} as never,
      { get: () => '' } as never,
      {} as never,
    );
    return { service, find, findById, forJob };
  }

  it.each([overview, overview + 'apply/'])(
    'matches both stored URL forms from %s',
    async (url) => {
      const { service, find, forJob } = setup({ exact: [posting] });
      await expect(service.match('user', { url })).resolves.toMatchObject({
        job: {
          id: posting._id,
          title: posting.title,
          company: posting.company,
        },
      });
      const query = find.mock.calls[0][0] as {
        $or: Array<{ canonicalUrl: { $in?: string[]; $regex?: string } }>;
      };
      expect(query.$or[0]).toEqual({
        canonicalUrl: {
          $in: expect.arrayContaining([
            canonicalUrl,
            canonicalUrl + '/apply',
          ]) as unknown,
        },
      });
      // A stored #fragment is accepted after the same URL.
      expect(query.$or.slice(1).map((q) => q.canonicalUrl.$regex)).toContain(
        `^${canonicalUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}#`,
      );
      expect(find).toHaveBeenCalledTimes(1);
      expect(forJob).toHaveBeenCalledWith('user', posting._id);
    },
  );

  it('uses the exact board and shortcode only when the canonical lookup misses', async () => {
    const { service, find } = setup({ fallback: [posting] });
    await expect(
      service.match('user', { url: overview + 'apply/' }),
    ).resolves.toMatchObject({ job: { id: posting._id } });
    expect(find.mock.calls[1][0]).toEqual({
      platformKey: 'workable',
      boardSlug: 'activtrak',
      externalId: { $in: ['DDCB72D626', 'ddcb72d626'] },
    });
  });

  it('resolves a duplicate alias to its original posting', async () => {
    const { service, findById } = setup({
      exact: [duplicate],
      original: posting,
    });
    await expect(
      service.match('user', { url: overview }),
    ).resolves.toMatchObject({
      job: { id: posting._id },
    });
    expect(findById).toHaveBeenCalledWith(posting._id, expect.any(Object));
  });

  it.each([
    { exact: [posting, { ...posting, _id: 'another-job' }] },
    { fallback: [posting, { ...posting, _id: 'another-job' }] },
    { exact: [duplicate] },
    {},
  ])(
    'returns no job when the posting cannot be identified uniquely (%j)',
    async (hits) => {
      const { service, forJob } = setup(hits);
      await expect(
        service.match('user', {
          url: overview,
          company: posting.company,
          title: posting.title,
        }),
      ).resolves.toEqual({
        job: null,
        appliedBefore: [{ resumeId: 'same-title-resume' }],
      });
      expect(forJob).not.toHaveBeenCalled();
    },
  );

  it('never uses the Workable fallback for a different host', async () => {
    const { service, find } = setup({ fallback: [posting] });
    await expect(
      service.match('user', {
        url: overview.replace('workable.com', 'example.test'),
      }),
    ).resolves.toMatchObject({ job: null });
    expect(find).toHaveBeenCalledTimes(1);
  });
});
