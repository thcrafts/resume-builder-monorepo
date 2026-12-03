import {
  contactParts,
  graduationLabel,
  resumePdfInfo,
} from './pdf-doc-internals';

describe('graduationLabel', () => {
  it('reads the end of an education date range', () => {
    expect(graduationLabel('08/2012 - 05/2016')).toBe('May 2016');
    expect(graduationLabel('2012 - 2016')).toBe('2016');
    expect(graduationLabel('Sep 2012 – June 2016')).toBe('Jun 2016');
    expect(graduationLabel('2016')).toBe('2016');
    expect(graduationLabel('')).toBe('');
  });
});

describe('contactParts', () => {
  it('keeps only filled fields, in order, with a short LinkedIn', () => {
    expect(
      contactParts({
        address: 'Austin, TX',
        phone: ' ',
        email: 'a@b.co',
        linkedin: 'https://www.linkedin.com/in/jamie/',
      }).map((p) => p.text),
    ).toEqual(['Austin, TX', 'a@b.co', 'linkedin.com/in/jamie']);
    expect(contactParts({ phone: 'N/A' })).toEqual([]);
  });
});

describe('resumePdfInfo', () => {
  it('sets title, author and keywords', () => {
    const { info, lang } = resumePdfInfo({
      name: 'Jamie Rivera',
      title: 'Senior Backend Engineer',
      skills: [{ items: ['Go', 'PostgreSQL'] }],
    });
    expect(info?.Title).toBe('Jamie Rivera – Senior Backend Engineer');
    expect(info?.Author).toBe('Jamie Rivera');
    expect(info?.Keywords).toBe('Go, PostgreSQL');
    expect(lang).toBe('en-US');
  });
});
