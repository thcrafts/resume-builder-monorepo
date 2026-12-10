import { toast } from "react-toastify";
import { ActionToast } from "../components/common/ActionToast";
import {
  checkResumeFolder,
  downloadCoverLetter,
  downloadResume,
  getResumeFolder,
  saveResumeToFolder,
  type FolderFileKind,
  type ResumeFolderStatus,
} from "../services/resumeService";
import {
  downloadPdfWithOverwrite,
  fallbackAnchorDownload,
  getFilenameFromContentDisposition,
  idbGet,
  idbPut,
  supportsSaveFilePicker,
  tryOverwriteStoredHandle,
} from "./downloadPdfWithOverwrite";

/*
 * Where resume PDFs go:
 * 1. Browser on the computer running the app → the backend writes them into
 *    the resume folder from Settings (works on http and https).
 * 2. Another computer with a folder chosen in this browser (Chrome/Edge on
 *    https or localhost) → written into that folder.
 * 3. Otherwise → a normal download with the full file name.
 */

// ---- resume folder status (cached briefly) ---------------------------------

let folderCache: { at: number; status: ResumeFolderStatus } | null = null;

export async function resumeFolderStatus(force = false): Promise<ResumeFolderStatus> {
  if (!force && folderCache && Date.now() - folderCache.at < 30_000) return folderCache.status;
  const status = await getResumeFolder();
  folderCache = { at: Date.now(), status };
  return status;
}

export function forgetResumeFolderStatus(): void {
  folderCache = null;
}

// ---- a folder chosen in this browser (other computers) ---------------------

const BROWSER_FOLDER_KEY = "resume-folder";

type PermissionMode = { mode: "readwrite" };
export type BrowserFolder = FileSystemDirectoryHandle & {
  queryPermission?: (d: PermissionMode) => Promise<PermissionState>;
  requestPermission?: (d: PermissionMode) => Promise<PermissionState>;
};

type DirectoryPicker = (options: {
  id?: string;
  mode?: "read" | "readwrite";
  startIn?: "documents" | "downloads" | "desktop";
}) => Promise<FileSystemDirectoryHandle>;

/** Folder picking needs Chrome/Edge on an https or localhost page. */
export function canPickBrowserFolder(): boolean {
  return typeof window !== "undefined" && "showDirectoryPicker" in window;
}

export async function getBrowserFolder(): Promise<BrowserFolder | null> {
  if (!canPickBrowserFolder()) return null;
  return idbGet<BrowserFolder>(BROWSER_FOLDER_KEY).catch(() => null);
}

/** Ask for a folder (opens in Documents); null when cancelled. */
export async function chooseBrowserFolder(): Promise<BrowserFolder | null> {
  if (!canPickBrowserFolder()) return null;
  try {
    const picker = (window as unknown as { showDirectoryPicker: DirectoryPicker }).showDirectoryPicker;
    const handle = await picker({ id: "resumes", mode: "readwrite", startIn: "documents" });
    await idbPut(BROWSER_FOLDER_KEY, handle);
    return handle as BrowserFolder;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return null;
    throw error;
  }
}

async function hasWriteAccess(folder: BrowserFolder, mayAsk: boolean): Promise<boolean> {
  const opts: PermissionMode = { mode: "readwrite" };
  if ((await folder.queryPermission?.(opts)) === "granted") return true;
  // Asking needs a click: auto-saves can't ask.
  if (!mayAsk || !folder.requestPermission) return !folder.queryPermission;
  return (await folder.requestPermission(opts)) === "granted";
}

function errorData(error: unknown): { code?: string; message?: string; folder?: string } {
  const data = (error as { response?: { data?: unknown } })?.response?.data;
  if (data && typeof data === "object") {
    const d = data as { code?: string; message?: string | string[]; folder?: string };
    return { ...d, message: Array.isArray(d.message) ? d.message.join(", ") : d.message };
  }
  return { message: error instanceof Error ? error.message : undefined };
}

// ---- saving ------------------------------------------------------------------

export interface SaveResult {
  mode: "folder" | "browser-folder" | "download" | "overwrite" | "failed";
  fileName?: string;
  path?: string;
}

interface SaveOptions {
  /** Started by the app (generation finished), not by a click. */
  auto?: boolean;
}

async function saveThroughApp(id: string, kind: FolderFileKind, options: SaveOptions): Promise<SaveResult> {
  try {
    const saved = await saveResumeToFolder(id, kind);
    toast.success(`Saved ${saved.fileName} to ${saved.folder}`);
    return { mode: "folder", fileName: saved.fileName, path: saved.path };
  } catch (error) {
    const data = errorData(error);
    if (data.code === "FOLDER_MISSING") {
      forgetResumeFolderStatus();
      const toastId = toast.warning(
        <ActionToast
          text={`The resume folder ${data.folder ?? ""} doesn't exist.`}
          action="Create folder"
          onAction={() => {
            toast.dismiss(toastId);
            void checkResumeFolder(data.folder, true)
              .then(() => saveThroughApp(id, kind, options))
              .catch((e: unknown) => toast.error(errorData(e).message || "Could not create the folder"));
          }}
        />,
        { autoClose: false },
      );
      return { mode: "failed" };
    }
    toast.error(data.message || "Could not save the resume to its folder");
    return { mode: "failed" };
  }
}

async function fetchPdf(id: string, kind: FolderFileKind): Promise<{ blob: Blob; fileName: string }> {
  const response = kind === "cover-letter" ? await downloadCoverLetter(id, "pdf") : await downloadResume(id);
  return {
    blob: response.data,
    fileName: getFilenameFromContentDisposition(
      response.headers["content-disposition"],
      kind === "cover-letter" ? "Cover Letter.pdf" : "Resume.pdf",
    ),
  };
}

async function saveInBrowser(id: string, kind: FolderFileKind, options: SaveOptions): Promise<SaveResult> {
  const { blob, fileName } = await fetchPdf(id, kind);
  const folder = await getBrowserFolder();
  if (folder) {
    try {
      if (await hasWriteAccess(folder, !options.auto)) {
        const file = await folder.getFileHandle(fileName, { create: true });
        const writable = await file.createWritable();
        await writable.write(blob);
        await writable.close();
        toast.success(`Saved ${fileName} to ${folder.name}`);
        return { mode: "browser-folder", fileName };
      }
      const toastId = toast.info(
        <ActionToast
          text={`Allow saving resumes into "${folder.name}"?`}
          action="Allow and save"
          onAction={() => {
            toast.dismiss(toastId);
            void saveInBrowser(id, kind, { auto: false });
          }}
        />,
        { autoClose: false },
      );
      return { mode: "failed", fileName };
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") {
        const toastId = toast.warning(
          <ActionToast
            text={`The folder "${folder.name}" no longer exists. The file was downloaded instead.`}
            action="Choose folder"
            onAction={() => {
              toast.dismiss(toastId);
              void chooseBrowserFolder();
            }}
          />,
          { autoClose: false },
        );
      }
      fallbackAnchorDownload(blob, fileName);
      return { mode: "download", fileName };
    }
  }
  if (options.auto) {
    // A plain download can't replace a file (the browser adds " (1)").
    if (!supportsSaveFilePicker()) {
      fallbackAnchorDownload(blob, fileName);
      toast.success(`Downloaded ${fileName}`);
      return { mode: "download", fileName };
    }
    if (await tryOverwriteStoredHandle(fileName, blob, { mayAsk: false }).catch(() => false)) {
      toast.success(`Replaced ${fileName}`);
      return { mode: "overwrite", fileName };
    }
    // Asking for access or a place to save needs a click.
    const toastId = toast.info(
      <ActionToast
        text={`Resume ready: ${fileName}`}
        action="Save (replace)"
        onAction={() => {
          toast.dismiss(toastId);
          void saveInBrowser(id, kind, { auto: false }).catch((error: unknown) => {
            if (!(error instanceof DOMException && error.name === "AbortError")) {
              toast.error("Could not save the resume");
            }
          });
        }}
      />,
      { autoClose: false },
    );
    return { mode: "failed", fileName };
  }
  const result = await downloadPdfWithOverwrite(blob, {
    contentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    fallbackFilename: fileName,
  });
  toast.success(result.mode === "overwrite" ? `Replaced ${fileName}` : `Downloaded ${fileName}`);
  return { mode: result.mode === "overwrite" ? "overwrite" : "download", fileName };
}

/** Save a resume (or its cover letter) PDF wherever this app keeps resumes. */
export async function saveResumeFile(
  id: string,
  kind: FolderFileKind = "resume",
  options: SaveOptions = {},
): Promise<SaveResult> {
  let status: ResumeFolderStatus | null = null;
  try {
    status = await resumeFolderStatus();
  } catch {
    status = null; // treat as another computer
  }
  return status?.local ? saveThroughApp(id, kind, options) : saveInBrowser(id, kind, options);
}

// ---- auto-save of resumes this browser started -------------------------------

const AUTO_SAVE_KEY = "autoSaveResumeIds";

function readAutoSave(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(AUTO_SAVE_KEY) ?? "[]") as unknown;
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Save this resume's PDF automatically when its generation finishes. */
export function markForAutoSave(id: string): void {
  const list = readAutoSave().filter((x) => x !== id);
  list.push(id);
  localStorage.setItem(AUTO_SAVE_KEY, JSON.stringify(list.slice(-50)));
}

/**
 * True for exactly one app tab when a marked resume finishes: that tab saves
 * it (several open tabs all hear the same socket event).
 */
export async function takeAutoSave(id: string): Promise<boolean> {
  const take = () => {
    const list = readAutoSave();
    if (!list.includes(id)) return false;
    localStorage.setItem(AUTO_SAVE_KEY, JSON.stringify(list.filter((x) => x !== id)));
    return true;
  };
  const locks = (navigator as Navigator & {
    locks?: { request: <T>(name: string, cb: () => T) => Promise<T> };
  }).locks;
  return locks ? locks.request(`auto-save-${id}`, take) : take();
}
