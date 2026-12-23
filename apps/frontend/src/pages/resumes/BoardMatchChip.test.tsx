import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardJobCandidate } from "../../services/jobService";

const lookupBoardJobs = vi.fn<(company: string, title: string) => Promise<BoardJobCandidate[]>>();
vi.mock("../../services/jobService", () => ({ lookupBoardJobs: (c: string, t: string) => lookupBoardJobs(c, t) }));

const { BoardMatchChip } = await import("./BoardMatchChip");

const candidate = (over: Partial<BoardJobCandidate>): BoardJobCandidate => ({
  id: "a".repeat(32),
  title: "Software Engineer",
  company: "Anrok",
  url: "https://jobs.example/a",
  postedAt: "2026-12-20T00:00:00.000Z",
  closed: false,
  exact: true,
  application: null,
  ...over,
});

describe("BoardMatchChip", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    lookupBoardJobs.mockReset();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  const typed = async (company: string, title: string, onLink = vi.fn()) => {
    const view = render(<BoardMatchChip company={company} title={title} onLink={onLink} />);
    await act(() => vi.advanceTimersByTimeAsync(600));
    return { ...view, onLink };
  };

  it("asks the board once typing pauses, and offers the one exact match", async () => {
    lookupBoardJobs.mockResolvedValue([candidate({})]);
    const { onLink } = await typed("Anrok", "Software Engineer");
    expect(lookupBoardJobs).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Matches board job/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    expect(onLink).toHaveBeenCalledWith(expect.objectContaining({ id: "a".repeat(32) }));
  });

  it("lets you pick when several postings match", async () => {
    lookupBoardJobs.mockResolvedValue([candidate({}), candidate({ id: "b".repeat(32) })]);
    await typed("Anrok", "Software Engineer");
    expect(screen.getByText(/2 board jobs match/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Link" })).toHaveLength(2);
  });

  it("says Not on board only after the board answered with nothing", async () => {
    let answer: (jobs: BoardJobCandidate[]) => void = () => undefined;
    lookupBoardJobs.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await typed("AAA-Fake", "Senior Mobile Software Engineer");
    expect(screen.queryByText(/Not on the job board/)).toBeNull();
    await act(async () => answer([]));
    expect(screen.getByText(/Not on the job board/)).toBeTruthy();
  });

  it("doesn't ask for one-letter fields", async () => {
    await typed("A", "Software Engineer");
    expect(lookupBoardJobs).not.toHaveBeenCalled();
  });
});
