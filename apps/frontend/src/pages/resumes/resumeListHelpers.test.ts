import { describe, expect, it } from "vitest";
import type { ResumeResponse } from "../../services/resumeService";
import {
  countResumeTabs,
  formatProgressLabel,
  headlineTooltip,
  matchesChipFilter,
  progressFraction,
  resumeOutcome,
} from "./resumeListHelpers";

const resume = (over: Partial<ResumeResponse>): ResumeResponse =>
  ({ _id: Math.random().toString(16).slice(2), companyName: "Acme", roleType: "Engineer", ...over }) as ResumeResponse;

describe("resume tabs", () => {
  const list = [
    resume({ status: "completed" }),
    resume({ status: "completed", job: { failedAt: "2026-12-01" } as ResumeResponse["job"] }),
    resume({ status: "in_progress" }),
    resume({ status: "failed" }),
    resume({}), // older rows without a status are finished
  ];

  it("puts each resume in exactly one status tab", () => {
    const counts = countResumeTabs(list);
    expect(counts).toMatchObject({ all: 5, completed: 2, rejected: 1, in_progress: 1, failed: 1 });
    expect(counts.completed + counts.rejected + counts.in_progress + counts.failed).toBe(counts.all);
  });

  it("filters the same way the tabs count", () => {
    const counts = countResumeTabs(list);
    for (const tab of ["completed", "rejected", "in_progress", "failed"] as const)
      expect(list.filter((r) => matchesChipFilter(r, tab))).toHaveLength(counts[tab]);
  });

  it("counts providers from the model id, including legacy names", () => {
    const providers = countResumeTabs([
      resume({ aiModel: "claude", aiVersion: "claude-3-opus" }),
      resume({ aiVersion: "openai/gpt-4o" }),
      resume({ aiModel: "google", aiVersion: "google/gemini-2.0" }),
    ]).providers;
    expect(Object.fromEntries(providers)).toEqual({ anthropic: 1, openai: 1, google: 1 });
  });
});

describe("generation progress", () => {
  it("moves forward in the order the steps run", () => {
    const steps = [
      { step: "jd-requirements" },
      { step: "experience", index: 1, total: 3 },
      { step: "experience", index: 3, total: 3 },
      { step: "title" },
      { step: "summary" },
      { step: "skills" },
      { step: "ats" },
    ] as const;
    const fractions = steps.map((s) => progressFraction(s));
    for (let i = 1; i < fractions.length; i++) expect(fractions[i]).toBeGreaterThan(fractions[i - 1]);
  });

  it("labels the headline step and experience counts", () => {
    expect(formatProgressLabel({ step: "title" })).toBe("Headline");
    expect(formatProgressLabel({ step: "experience", index: 2, total: 5 })).toBe("Experience 2/5");
    expect(formatProgressLabel({ step: "ats" })).toBe("ATS check");
  });
});

describe("headline tooltip", () => {
  it("explains the stored decision in words", () => {
    expect(
      headlineTooltip({
        roleType: "Senior Security Engineer",
        headline: {
          headline: "Senior Software Engineer",
          mode: "balanced",
          reason: "insufficient-generated-evidence",
          semanticStatus: "unavailable",
        },
      }),
    ).toBe(
      "Job: Senior Security Engineer\nHeadline: Senior Software Engineer (balanced)\n" +
        "The experience doesn't show the job's specialty, so your title was kept (local model unavailable: rules only)",
    );
    expect(headlineTooltip({ roleType: "Engineer", headline: null })).toBe("Engineer");
  });
});

describe("application outcome", () => {
  it("uses the board job's application, else the resume's own (not on board)", () => {
    const onBoard = resume({ job: { appliedAt: "2026-12-01", failedAt: null } as ResumeResponse["job"] });
    expect(resumeOutcome(onBoard)).toEqual({ appliedAt: "2026-12-01", failedAt: null, offBoard: false });
    const offBoard = resume({ job: null, offBoard: { appliedAt: "2026-12-02", failedAt: "2026-12-03" } });
    expect(resumeOutcome(offBoard)).toEqual({ appliedAt: "2026-12-02", failedAt: "2026-12-03", offBoard: true });
    expect(resumeOutcome(resume({}))).toBeNull();
  });

  it("counts a rejected resume that isn't on the board in the Rejected tab", () => {
    const counts = countResumeTabs([
      resume({ status: "completed", job: null, offBoard: { appliedAt: "2026-12-02", failedAt: "2026-12-03" } }),
      resume({ status: "completed", job: null, offBoard: { appliedAt: "2026-12-02", failedAt: null } }),
    ]);
    expect(counts).toMatchObject({ completed: 1, rejected: 1 });
  });
});
