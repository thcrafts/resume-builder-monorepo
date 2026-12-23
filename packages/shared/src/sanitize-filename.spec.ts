import {
  cleanNamePart,
  coverLetterFileName,
  coverLetterUploadName,
  resumeFileName,
  uploadFileName,
} from './sanitize-filename';

describe('resume file names', () => {
  it('names the saved file after the person, role and company', () => {
    expect(resumeFileName('Eric Wang', 'Software Engineer', 'Acme')).toBe(
      'Eric Wang_Software Engineer_Acme.pdf',
    );
    expect(
      resumeFileName('Eric Wang', 'Sr. Engineer (Remote)', 'Acme, Inc.'),
    ).toBe('Eric Wang_Sr. Engineer (Remote)_Acme, Inc.pdf');
  });

  it('uploads with just the person', () => {
    expect(uploadFileName('Eric Wang')).toBe('Eric Wang.pdf');
    expect(coverLetterUploadName('Eric Wang')).toBe(
      'Eric Wang Cover Letter.pdf',
    );
    expect(coverLetterFileName('Eric Wang', 'Engineer', 'Acme', 'txt')).toBe(
      'Eric Wang Cover Letter_Engineer_Acme.txt',
    );
  });

  it('keeps accents and non-Latin letters', () => {
    expect(uploadFileName('José Núñez')).toBe('José Núñez.pdf');
    expect(resumeFileName('王伟', '工程师', 'Acme')).toBe(
      '王伟_工程师_Acme.pdf',
    );
  });

  it('drops characters Windows forbids and the part separator', () => {
    expect(cleanNamePart('Back/End: "Lead" <AI>|ML?*')).toBe(
      'Back End Lead AI ML',
    );
    expect(cleanNamePart('snake_case_role')).toBe('snake case role');
    expect(cleanNamePart('  trailing dots... ')).toBe('trailing dots');
  });

  it('leaves out empty parts and never returns an empty name', () => {
    expect(resumeFileName('Eric Wang', '', 'Acme')).toBe('Eric Wang_Acme.pdf');
    expect(resumeFileName('Eric Wang', null, undefined)).toBe('Eric Wang.pdf');
    expect(resumeFileName('', '', '')).toBe('Resume.pdf');
    expect(uploadFileName('///')).toBe('Resume.pdf');
  });
});
