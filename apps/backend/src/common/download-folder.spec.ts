import {
  defaultDownloadFolder,
  isAbsoluteFolder,
  resetDownloadFolderDetection,
  toFsPath,
} from './download-folder';

describe('resume folder paths', () => {
  afterEach(() => resetDownloadFolderDetection());

  it('in WSL, writes Windows paths through /mnt/<drive>', () => {
    resetDownloadFolderDetection({ wsl: true, windowsHome: 'C:\\Users\\Eric' });
    expect(toFsPath('C:\\Users\\Eric\\Documents\\Resumes')).toBe(
      '/mnt/c/Users/Eric/Documents/Resumes',
    );
    expect(toFsPath('D:/Jobs/')).toBe('/mnt/d/Jobs');
    expect(toFsPath('/home/eric/Resumes')).toBe('/home/eric/Resumes');
    expect(isAbsoluteFolder('C:\\Resumes')).toBe(true);
    expect(isAbsoluteFolder('Resumes')).toBe(false);
  });

  it('in WSL, defaults to the Windows Documents\\Resumes', () => {
    resetDownloadFolderDetection({ wsl: true, windowsHome: 'C:\\Users\\Eric' });
    expect(defaultDownloadFolder()).toBe('C:\\Users\\Eric\\Documents\\Resumes');
  });

  it('outside WSL, leaves paths alone', () => {
    resetDownloadFolderDetection({ wsl: false, windowsHome: null });
    expect(toFsPath('C:\\Users\\Eric')).toBe('C:\\Users\\Eric');
    expect(defaultDownloadFolder()).toMatch(/Documents.Resumes$/);
  });
});
