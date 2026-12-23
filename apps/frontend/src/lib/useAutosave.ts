import * as React from "react";

interface AutosaveOptions {
  /** False while the saved data is loading: nothing is saved then. */
  enabled: boolean;
  delay?: number;
  onError?: (error: unknown) => void;
}

/**
 * Saves `value` a moment after it stops changing.
 *
 * - The value present when `enabled` turns on is the baseline (what was
 *   loaded), so loading never triggers a save; only real edits do.
 * - A pending edit is saved when the component unmounts (leaving the page
 *   within the delay used to drop it).
 * - Saves run one after another, never overlapping.
 */
export function useAutosave<T>(
  value: T,
  save: (value: T) => Promise<unknown>,
  { enabled, delay = 800, onError }: AutosaveOptions,
): void {
  const serialized = JSON.stringify(value);
  const saveRef = React.useRef(save);
  const onErrorRef = React.useRef(onError);
  React.useEffect(() => {
    saveRef.current = save;
    onErrorRef.current = onError;
  });

  /** Last saved (or loaded) value; null until enabled. */
  const savedRef = React.useRef<string | null>(null);
  const pendingRef = React.useRef<{ value: T; serialized: string } | null>(null);
  const timerRef = React.useRef<number | undefined>(undefined);
  const chainRef = React.useRef<Promise<void>>(Promise.resolve());

  const flush = React.useCallback(() => {
    window.clearTimeout(timerRef.current);
    const pending = pendingRef.current;
    if (!pending) return;
    pendingRef.current = null;
    chainRef.current = chainRef.current.then(() =>
      saveRef.current(pending.value).then(
        () => {
          savedRef.current = pending.serialized;
        },
        (error: unknown) => onErrorRef.current?.(error),
      ),
    );
  }, []);

  React.useEffect(() => {
    if (!enabled) {
      savedRef.current = null;
      return;
    }
    if (savedRef.current === null) {
      savedRef.current = serialized;
      return;
    }
    window.clearTimeout(timerRef.current);
    if (serialized === savedRef.current) {
      pendingRef.current = null;
      return;
    }
    pendingRef.current = { value: JSON.parse(serialized) as T, serialized };
    timerRef.current = window.setTimeout(flush, delay);
  }, [serialized, enabled, delay, flush]);

  React.useEffect(() => flush, [flush]);
}
