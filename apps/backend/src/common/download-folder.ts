import { homedir } from 'os';
import { join } from 'path';

/** Documents\Resumes in the home folder of the account running the backend. */
export function defaultDownloadFolder(): string {
  return join(homedir(), 'Documents', 'Resumes');
}

/** The user's folder, or the default when none is set. */
export function resolveDownloadFolder(folder?: string | null): string {
  return folder?.trim() || defaultDownloadFolder();
}
