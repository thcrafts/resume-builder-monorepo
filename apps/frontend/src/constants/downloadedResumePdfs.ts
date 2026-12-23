import { readStored, writeStored } from "../lib/storage";

const DOWNLOADED_RESUME_PDFS_KEY = "downloadedResumePdfs";

function readIds(): Set<string> {
  const parsed = readStored<unknown>(DOWNLOADED_RESUME_PDFS_KEY, [], "session");
  return new Set(
    Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [],
  );
}

function writeIds(ids: Set<string>): void {
  writeStored(DOWNLOADED_RESUME_PDFS_KEY, [...ids], "session");
}

export function loadDownloadedResumePdfIds(): Set<string> {
  return readIds();
}

export function markResumePdfDownloaded(id: string): void {
  const ids = readIds();
  ids.add(id);
  writeIds(ids);
}
