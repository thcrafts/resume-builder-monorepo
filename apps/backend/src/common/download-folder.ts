import { spawnSync } from 'child_process';
import { readFileSync } from 'fs';
import { homedir } from 'os';
import { isAbsolute, join } from 'path';

/*
 * The backend may run inside WSL while the person uses Windows: folders are
 * then shown and typed as Windows paths (C:\Users\you\Documents\Resumes) and
 * written through /mnt/c/... so the files land where Windows apps see them.
 */

let wsl: boolean | null = null;

/** True when this backend runs inside WSL (Linux on Windows). */
export function isWsl(): boolean {
  if (wsl === null) {
    try {
      wsl =
        process.platform === 'linux' &&
        (!!process.env.WSL_DISTRO_NAME ||
          /microsoft/i.test(readFileSync('/proc/version', 'utf8')));
    } catch {
      wsl = false;
    }
  }
  return wsl;
}

let windowsHome: string | null | undefined;

/** The Windows user's profile folder (C:\Users\you) when running in WSL. */
function windowsUserProfile(): string | null {
  if (windowsHome !== undefined) return windowsHome;
  windowsHome = null;
  if (!isWsl()) return null;
  try {
    // cwd on a Windows drive: cmd.exe warns about (and ignores) UNC cwds.
    const result = spawnSync('cmd.exe', ['/c', 'echo %USERPROFILE%'], {
      cwd: '/mnt/c',
      encoding: 'utf8',
      timeout: 5000,
    });
    const profile = (result.stdout ?? '').trim();
    if (/^[A-Za-z]:\\/.test(profile)) windowsHome = profile;
  } catch {
    // no Windows interop: fall back to the Linux home folder
  }
  return windowsHome;
}

const WINDOWS_PATH = /^([A-Za-z]):[\\/](.*)$/;

/**
 * The path to use for file system calls: in WSL a Windows path becomes
 * /mnt/<drive>/...; anything else is returned unchanged.
 */
export function toFsPath(folder: string): string {
  const match = isWsl() ? WINDOWS_PATH.exec(folder.trim()) : null;
  if (!match) return folder;
  const rest = match[2].replace(/\\/g, '/').replace(/\/+$/, '');
  return `/mnt/${match[1].toLowerCase()}${rest ? `/${rest}` : ''}`;
}

/** A full path on this computer (Windows paths count in WSL too). */
export function isAbsoluteFolder(folder: string): boolean {
  return isAbsolute(toFsPath(folder));
}

/**
 * Documents\Resumes in the home folder of the person using this computer:
 * the Windows profile when the backend runs in WSL, else the account running
 * the backend.
 */
export function defaultDownloadFolder(): string {
  const profile = windowsUserProfile();
  if (profile) return `${profile}\\Documents\\Resumes`;
  return join(homedir(), 'Documents', 'Resumes');
}

/** The user's folder, or the default when none is set. */
export function resolveDownloadFolder(folder?: string | null): string {
  return folder?.trim() || defaultDownloadFolder();
}

/** Test hook: forget what was detected. */
export function resetDownloadFolderDetection(
  values: { wsl?: boolean | null; windowsHome?: string | null } = {},
): void {
  wsl = values.wsl ?? null;
  windowsHome = 'windowsHome' in values ? values.windowsHome : undefined;
}
