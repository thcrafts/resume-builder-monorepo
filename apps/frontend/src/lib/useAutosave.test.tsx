import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAutosave } from "./useAutosave";

describe("useAutosave", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const setup = (save: (value: string) => Promise<unknown>) =>
    renderHook(
      ({ value, enabled }: { value: string; enabled: boolean }) =>
        useAutosave(value, save, { enabled, delay: 800 }),
      { initialProps: { value: "", enabled: false } },
    );

  it("never saves what was loaded", async () => {
    const save = vi.fn(() => Promise.resolve());
    const { rerender } = setup(save);
    rerender({ value: "Loaded name", enabled: true });
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(save).not.toHaveBeenCalled();
  });

  it("saves the latest edit once typing pauses", async () => {
    const save = vi.fn(() => Promise.resolve());
    const { rerender } = setup(save);
    rerender({ value: "Eric", enabled: true });
    rerender({ value: "Eric W", enabled: true });
    await act(() => vi.advanceTimersByTimeAsync(400));
    rerender({ value: "Eric Wang", enabled: true });
    await act(() => vi.advanceTimersByTimeAsync(799));
    expect(save).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith("Eric Wang");
  });

  it("saves a pending edit when the page is left", async () => {
    const save = vi.fn(() => Promise.resolve());
    const { rerender, unmount } = setup(save);
    rerender({ value: "Eric", enabled: true });
    rerender({ value: "Eric Wang", enabled: true });
    unmount();
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(save).toHaveBeenCalledWith("Eric Wang");
  });

  it("runs saves one after another", async () => {
    let finishFirst!: () => void;
    const save = vi
      .fn<(value: string) => Promise<unknown>>()
      .mockImplementationOnce(() => new Promise<void>((resolve) => (finishFirst = resolve)))
      .mockImplementation(() => Promise.resolve());
    const { rerender } = setup(save);
    rerender({ value: "", enabled: true });
    rerender({ value: "first", enabled: true });
    await act(() => vi.advanceTimersByTimeAsync(800));
    rerender({ value: "second", enabled: true });
    await act(() => vi.advanceTimersByTimeAsync(800));
    // The second save waits for the first to finish.
    expect(save).toHaveBeenCalledTimes(1);
    await act(async () => finishFirst());
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith("second");
  });

  it("does not save a value that is back to what was saved", async () => {
    const save = vi.fn(() => Promise.resolve());
    const { rerender } = setup(save);
    rerender({ value: "Eric", enabled: true });
    rerender({ value: "Eric W", enabled: true });
    rerender({ value: "Eric", enabled: true });
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(save).not.toHaveBeenCalled();
  });
});
