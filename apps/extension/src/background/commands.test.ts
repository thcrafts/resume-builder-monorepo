import { beforeEach, describe, expect, it, vi } from 'vitest';

const matchJob = vi.fn();
vi.mock('./api', () => ({ matchJob }));
vi.mock('./runtime', () => ({}));
vi.mock('./storage', () => ({}));
vi.mock('./tab-overlay', () => ({}));

const { safeMatch } = await import('./commands');

const page = {
  pageText: 'text',
  pageTitle: 'Job',
  pageUrl: 'https://boards.greenhouse.io/embed/job_app?for=acme&token=1',
  companyGuess: 'Acme',
  roleGuess: 'Engineer',
};
const job = { id: 'a'.repeat(32), title: 'Engineer', company: 'Acme' };

describe('safeMatch', () => {
  beforeEach(() => matchJob.mockReset());

  it('matches on the tab URL first, like the popup', async () => {
    matchJob.mockResolvedValueOnce({ job, appliedBefore: [] });
    const match = await safeMatch(page as never, 'https://acme.com/careers?gh_jid=1');
    expect(match?.job?.id).toBe(job.id);
    expect(matchJob).toHaveBeenCalledTimes(1);
    expect(matchJob.mock.calls[0][0].url).toBe('https://acme.com/careers?gh_jid=1');
  });

  it('falls back to the frame the posting was read from', async () => {
    matchJob
      .mockResolvedValueOnce({ job: null, appliedBefore: [{ resumeId: 'r1' }] })
      .mockResolvedValueOnce({ job, appliedBefore: [] });
    const match = await safeMatch(page as never, 'https://acme.com/careers');
    expect(match?.job?.id).toBe(job.id);
    expect(matchJob.mock.calls[1][0].url).toBe(page.pageUrl);
  });

  it('keeps the first answer (applied before) when no URL is on the board, and survives errors', async () => {
    matchJob
      .mockResolvedValueOnce({ job: null, appliedBefore: [{ resumeId: 'r1' }] })
      .mockRejectedValueOnce(new Error('offline'));
    const match = await safeMatch(page as never, 'https://acme.com/careers');
    expect(match).toEqual({ job: null, appliedBefore: [{ resumeId: 'r1' }] });
  });
});
