const DB_NAME = "resume-builder-pdf-handles";
const STORE_NAME = "file-handles";
const DB_VERSION = 1;

type WellKnownDirectory =
  | "desktop"
  | "documents"
  | "downloads"
  | "music"
  | "pictures"
  | "videos";

type ShowSaveFilePickerOptions = {
  suggestedName?: string;
  startIn?: WellKnownDirectory | FileSystemHandle;
  types?: Array<{
    description?: string;
    accept: Record<string, string[]>;
  }>;
  excludeAcceptAllOption?: boolean;
};

type FileSystemPermissionMode = "read" | "readwrite";

type FileSystemFileHandleWithPermission = FileSystemFileHandle & {
  queryPermission?: (descriptor?: {
    mode?: FileSystemPermissionMode;
  }) => Promise<PermissionState>;
  requestPermission?: (descriptor?: {
    mode?: FileSystemPermissionMode;
  }) => Promise<PermissionState>;
};

/**
 * File name from a Content-Disposition header. Prefers the UTF-8
 * `filename*=UTF-8''…` form (names with spaces, accents, non-Latin letters),
 * then the plain `filename="…"`.
 */
export function getFilenameFromContentDisposition(
  contentDisposition: string | undefined,
  fallback: string,
): string {
  if (!contentDisposition) {
    return fallback;
  }

  const extended = contentDisposition.match(/filename\*\s*=\s*([^']*)'[^']*'([^;]+)/i);
  if (extended?.[2]) {
    try {
      return decodeURIComponent(extended[2].trim());
    } catch {
      // fall through to the plain form
    }
  }

  const filenameMatch = contentDisposition.match(/filename\s*=\s*("([^"]*)"|[^;\n]*)/i);
  const plain = (filenameMatch?.[2] ?? filenameMatch?.[1] ?? "").trim();
  return plain || fallback;
}

export function supportsSaveFilePicker(): boolean {
  return typeof window !== "undefined" && "showSaveFilePicker" in window;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
  });
}

/** Read a value (file or folder handle) stored for this browser. */
export async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(key);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve((request.result as T | undefined) ?? null);
  });
}

/** Store a value (file or folder handle) for this browser; null deletes it. */
export async function idbPut(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const store = db.transaction(STORE_NAME, "readwrite").objectStore(STORE_NAME);
    const request = value === null ? store.delete(key) : store.put(value, key);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve();
  });
}

async function getStoredFileHandle(
  filename: string,
): Promise<FileSystemFileHandle | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);
    const request = store.get(filename);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      resolve((request.result as FileSystemFileHandle | undefined) ?? null);
    };
  });
}

async function storeFileHandle(
  filename: string,
  handle: FileSystemFileHandle,
): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const request = store.put(handle, filename);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve();
  });
}

async function writeToFileHandle(
  handle: FileSystemFileHandle,
  pdfBlob: Blob,
): Promise<void> {
  const writable = await handle.createWritable();
  await writable.write(pdfBlob);
  await writable.close();
}

async function pickAndSavePdf(
  filename: string,
  pdfBlob: Blob,
): Promise<FileSystemFileHandle> {
  const handle = await (
    window as Window & {
      showSaveFilePicker: (
        options?: ShowSaveFilePickerOptions,
      ) => Promise<FileSystemFileHandle>;
    }
  ).showSaveFilePicker({
    suggestedName: filename,
    startIn: "downloads",
    types: [
      {
        description: "PDF",
        accept: { "application/pdf": [".pdf"] },
      },
    ],
  });

  await writeToFileHandle(handle, pdfBlob);
  await storeFileHandle(filename, handle);
  return handle;
}

export function fallbackAnchorDownload(pdfBlob: Blob, filename: string): void {
  const url = window.URL.createObjectURL(pdfBlob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.URL.revokeObjectURL(url);
}

/**
 * Overwrite the file this browser saved under `filename` before. Without a
 * click (`mayAsk` false) only works when write access is already granted.
 * False when there is no such file or no access; a stale handle is dropped.
 */
export async function tryOverwriteStoredHandle(
  filename: string,
  pdfBlob: Blob,
  options: { mayAsk: boolean },
): Promise<boolean> {
  if (!supportsSaveFilePicker()) return false;
  const handle = (await getStoredFileHandle(filename).catch(() => null)) as
    | FileSystemFileHandleWithPermission
    | null;
  if (!handle) return false;

  const opts = { mode: "readwrite" as const };
  let state = await handle.queryPermission?.(opts);
  if (state !== "granted" && options.mayAsk) {
    state = await handle.requestPermission?.(opts);
  }
  if (state !== "granted") return false;

  try {
    await writeToFileHandle(handle, pdfBlob);
    return true;
  } catch (error) {
    // Moved or deleted since: forget it so the next save asks where to save.
    if (
      error instanceof DOMException &&
      (error.name === "NotFoundError" || error.name === "NotAllowedError")
    ) {
      await idbPut(filename, null).catch(() => undefined);
      return false;
    }
    throw error;
  }
}

export type PdfOverwriteDownloadResult = {
  mode: "overwrite" | "created" | "fallback";
  filename: string;
};

/**
 * Save PDF into Downloads (via save picker) and overwrite on later downloads.
 *
 * Chrome blocks directory access to Downloads, but allows saving/overwriting
 * individual files there with showSaveFilePicker + a remembered file handle.
 */
export async function downloadPdfWithOverwrite(
  pdfBlob: Blob,
  options: {
    contentDisposition?: string;
    fallbackFilename: string;
  },
): Promise<PdfOverwriteDownloadResult> {
  const filename = getFilenameFromContentDisposition(
    options.contentDisposition,
    options.fallbackFilename,
  );

  if (!supportsSaveFilePicker()) {
    fallbackAnchorDownload(pdfBlob, filename);
    return { mode: "fallback", filename };
  }

  try {
    if (await tryOverwriteStoredHandle(filename, pdfBlob, { mayAsk: true })) {
      return { mode: "overwrite", filename };
    }

    await pickAndSavePdf(filename, pdfBlob);
    return { mode: "created", filename };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    fallbackAnchorDownload(pdfBlob, filename);
    return { mode: "fallback", filename };
  }
}
