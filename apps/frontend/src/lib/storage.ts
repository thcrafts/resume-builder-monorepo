/*
 * Browser storage that never throws: private mode, blocked site data or a
 * full quota make localStorage/sessionStorage throw, and a throw during
 * render would blank the whole app.
 */
type Area = "local" | "session";

function area(which: Area): Storage {
  return which === "session" ? window.sessionStorage : window.localStorage;
}

/** The raw string, or null when missing or unreadable. */
export function readRaw(key: string, which: Area = "local"): string | null {
  try {
    return area(which).getItem(key);
  } catch {
    return null;
  }
}

/** Store a raw string; null removes the key. */
export function writeRaw(key: string, value: string | null, which: Area = "local"): void {
  try {
    if (value === null) area(which).removeItem(key);
    else area(which).setItem(key, value);
  } catch {
    // ignore: the value simply won't persist
  }
}

/** A JSON value, or the fallback when missing, unreadable or invalid. */
export function readStored<T>(key: string, fallback: T, which: Area = "local"): T {
  const raw = readRaw(key, which);
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeStored(key: string, value: unknown, which: Area = "local"): void {
  writeRaw(key, JSON.stringify(value), which);
}
