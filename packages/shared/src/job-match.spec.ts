import {
  matchesJob,
  relatedCompany,
  normalizeCompany,
  sameCompany,
  titleOverlap,
} from './job-match';

describe('job matching', () => {
  it('ignores case, punctuation and legal suffixes', () => {
    expect(normalizeCompany('Stripe, Inc.')).toBe('stripe');
    expect(sameCompany('Acme Corp', 'ACME')).toBe(true);
  });

  it('treats run-together company names as the same', () => {
    expect(sameCompany('Motorolasolutions', 'Motorola Solutions, Inc.')).toBe(
      true,
    );
    expect(sameCompany('Motorola', 'Motorola Solutions')).toBe(false);
    expect(sameCompany('', 'Acme')).toBe(false);
  });

  it('matches a job only with the same company and title', () => {
    const job = { company: 'Anrok', title: 'Software Engineer' };
    expect(
      matchesJob({ company: 'anrok inc', title: 'software engineer' }, job),
    ).toBe(true);
    expect(
      matchesJob({ company: 'Anrok', title: 'Senior Software Engineer' }, job),
    ).toBe(false);
    expect(
      matchesJob({ company: 'Other', title: 'Software Engineer' }, job),
    ).toBe(false);
    expect(matchesJob({ company: 'Anrok', title: '' }, job)).toBe(false);
  });

  it('measures how much of the shorter title the other contains', () => {
    expect(
      titleOverlap(
        'Senior Mobile Software Engineer',
        'Senior Mobile Software Engineer (Android), Identity & Security',
      ),
    ).toBe(1);
    expect(titleOverlap('Backend Engineer', 'Designer')).toBe(0);
    expect(titleOverlap('', 'x')).toBe(0);
  });

  it('keeps a prefilled job when the company is only spelled out differently', () => {
    expect(relatedCompany('Zillow', 'ZINC Zillow, Inc.')).toBe(true);
    expect(relatedCompany('Motorola Solutions', 'Motorolasolutions')).toBe(
      true,
    );
    expect(relatedCompany('Anrok', 'Filevine')).toBe(false);
    expect(relatedCompany('', 'Filevine')).toBe(false);
  });
});
