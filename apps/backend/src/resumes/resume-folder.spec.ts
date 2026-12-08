import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { ResumeFolderService } from './resume-folder.service';

function service(downloadFolder: string) {
  const userModel = {
    findById: () => ({
      lean: () => ({ exec: () => Promise.resolve({ downloadFolder }) }),
    }),
  };
  const resumes = {
    fileLabels: jest.fn(() =>
      Promise.resolve({ roleType: 'Software Engineer', companyName: 'Acme' }),
    ),
    downloadResumePDF: jest.fn(() => Promise.resolve(Buffer.from('%PDF-1'))),
    ensureCoverLetterText: jest.fn(() => Promise.resolve({})),
    downloadCoverLetterPDF: jest.fn(() =>
      Promise.resolve(Buffer.from('%PDF-cl')),
    ),
  };
  return {
    svc: new ResumeFolderService(userModel as never, resumes as never),
    resumes,
  };
}

describe('ResumeFolderService', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'resume-folder-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('saves web downloads under the account name only', async () => {
    const { svc } = service(root);
    const saved = await svc.save('u1', 'Eric Wang', 'r1', 'resume');
    expect(saved.fileName).toBe('Eric Wang.pdf');
    expect(readFileSync(join(root, saved.fileName), 'utf8')).toBe('%PDF-1');
  });

  it("adds role and company for the extension's copies", async () => {
    const { svc } = service(root);
    const saved = await svc.save('u1', 'Eric Wang', 'r1', 'resume', true);
    expect(saved.fileName).toBe('Eric Wang_Software Engineer_Acme.pdf');
  });

  it('saves the cover letter next to it', async () => {
    const { svc, resumes } = service(root);
    const saved = await svc.save('u1', 'Eric Wang', 'r1', 'cover-letter');
    expect(saved.fileName).toBe('Eric Wang Cover Letter.pdf');
    const full = await svc.save('u1', 'Eric Wang', 'r1', 'cover-letter', true);
    expect(full.fileName).toBe(
      'Eric Wang Cover Letter_Software Engineer_Acme.pdf',
    );
    expect(resumes.ensureCoverLetterText).toHaveBeenCalled();
  });

  it('reports a missing folder and creates it on request', async () => {
    const missing = join(root, 'Documents', 'Resumes');
    const { svc, resumes } = service(missing);
    await expect(
      svc.save('u1', 'Eric Wang', 'r1', 'resume'),
    ).rejects.toMatchObject({
      response: { code: 'FOLDER_MISSING', folder: missing },
    });
    expect(resumes.downloadResumePDF).not.toHaveBeenCalled();

    expect(await svc.check('u1', undefined, false)).toEqual({
      folder: missing,
      exists: false,
      created: false,
    });
    expect(await svc.check('u1', undefined, true)).toEqual({
      folder: missing,
      exists: true,
      created: true,
    });
    await expect(
      svc.save('u1', 'Eric Wang', 'r1', 'resume'),
    ).resolves.toMatchObject({
      folder: missing,
    });
  });

  it('rejects a relative path', async () => {
    const { svc } = service(root);
    await expect(
      svc.check('u1', 'Documents/Resumes', true),
    ).rejects.toMatchObject({
      response: { code: 'FOLDER_INVALID' },
    });
  });
});
