import { downloadFileName } from '@resume-builder/shared';
import { sanitizeResumeJson } from './resume-json';

describe('sanitizeResumeJson', () => {
  it('drops the cover letter and unwraps a Markdown mailto email', () => {
    const json = {
      name: 'Eric Wang',
      skills: [],
      cover_letter: 'Dear …',
      contact: {
        email: '[eric@example.com](mailto:eric@example.com)',
        phone: '1',
      },
    };
    expect(sanitizeResumeJson(json)).toEqual({
      name: 'Eric Wang',
      skills: [],
      contact: { email: 'eric@example.com', phone: '1' },
    });
    // The input is left as it was.
    expect(json.cover_letter).toBe('Dear …');
  });
});

describe('downloadFileName', () => {
  it('uses the role and company only for the extension copies', () => {
    const labels = { role: 'Software Engineer', company: 'Acme' };
    expect(downloadFileName('resume', 'Eric Wang')).toBe('Eric Wang.pdf');
    expect(downloadFileName('resume', 'Eric Wang', labels)).toBe(
      'Eric Wang_Software Engineer_Acme.pdf',
    );
    expect(downloadFileName('cover-letter', 'Eric Wang', null, 'txt')).toBe(
      'Eric Wang Cover Letter.txt',
    );
  });
});
