import { greenhousePostingId, urlMatchCandidates } from './url-match';

describe('urlMatchCandidates', () => {
  it('matches the posting itself (stored lower-case, no trailing slash)', () => {
    expect(
      urlMatchCandidates(
        'https://crowdstrike.wd5.myworkdayjobs.com/crowdstrikecareers/job/USA---Remote-CA/DevOps-Engineer--Remote-_R30874/',
      ),
    ).toContain(
      'https://crowdstrike.wd5.myworkdayjobs.com/crowdstrikecareers/job/usa---remote-ca/devops-engineer--remote-_r30874',
    );
  });

  it('maps an application form back to its posting', () => {
    const lever =
      'https://jobs.lever.co/jobgether/2898578c-02e3-4102-889c-00407d387b93';
    expect(urlMatchCandidates(`${lever}/apply`)).toContain(lever);
    const ashby =
      'https://jobs.ashbyhq.com/truelogic/f4974555-e433-43fc-8d92-8c4fbe053c78';
    expect(urlMatchCandidates(`${ashby}/application?utm_source=x`)).toContain(
      ashby,
    );
    const gh = 'https://job-boards.greenhouse.io/manscaped/jobs/5494131008';
    expect(urlMatchCandidates(`${gh}#app`)).toContain(gh);
  });

  it('keeps identifying params (company-hosted Greenhouse) and drops tracking', () => {
    const c = urlMatchCandidates(
      'https://www.acme.com/careers/?gh_jid=8959715002&utm_source=linkedin&t=1732612345',
    );
    expect(c).toContain('https://www.acme.com/careers?gh_jid=8959715002');
    expect(
      c.some((k) => k.includes('utm_source') && !k.includes('t=1732612345')),
    ).toBe(false);
  });

  it('accepts both Greenhouse hosts and excludes a generic employer careers page', () => {
    const oldUrl = 'https://boards.greenhouse.io/acme/jobs/123';
    const newUrl = 'https://job-boards.greenhouse.io/acme/jobs/123';
    expect(urlMatchCandidates(`${oldUrl}/apply?utm_source=email`)).toContain(newUrl);
    expect(urlMatchCandidates(`${newUrl}#app`)).toContain(oldUrl);

    const employerUrl = 'https://acme.com/careers';
    expect(urlMatchCandidates(`${employerUrl}?gh_jid=123`)).toEqual([
      `${employerUrl}?gh_jid=123`,
    ]);
    expect(greenhousePostingId(`${employerUrl}?gh_jid=123`)).toBe('123');
    expect(greenhousePostingId(`${employerUrl}?id=123`)).toBeUndefined();
  });

  it('rejects conflicting Greenhouse posting IDs', () => {
    const url = 'https://job-boards.greenhouse.io/acme/jobs/123?gh_jid=456';
    expect(urlMatchCandidates(url)).toEqual([]);
    expect(greenhousePostingId(url)).toBeUndefined();
    expect(greenhousePostingId('https://acme.com/careers?gh_jid=123&gh_jid=456'))
      .toBeUndefined();
  });

  it('ignores non-web URLs', () => {
    expect(urlMatchCandidates('chrome://extensions')).toEqual([]);
    expect(urlMatchCandidates('not a url')).toEqual([]);
  });
});
