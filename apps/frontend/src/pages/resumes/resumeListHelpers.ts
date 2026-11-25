import type { ResumeResponse } from "../../services/resumeService";

export const getLocalDateString = (date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

export type GenerateProgressStep = "title" | "jd-requirements" | "summary" | "skills" | "experience";

export type GenerateProgress = {
  step: GenerateProgressStep;
  index?: number;
  total?: number;
};

export type StatusChipFilter = "completed" | "in_progress" | "failed";
export type ChipFilter = StatusChipFilter | "manual" | `provider:${string}`;

export function normalizeResumeProvider(aiModel?: string, aiVersion?: string): string {
  if (!aiModel) {
    if (aiVersion?.startsWith("anthropic/")) {
      return "anthropic";
    } else if (aiVersion?.startsWith("openai/")) {
      return "openai";
    }
    return "other";
  }
  if (aiModel === "claude") {
    return "anthropic";
  }
  if (aiModel === "openai") {
    return "openai";
  }

  return aiModel.split("/")[0] || aiModel;
}

export const matchesChipFilter = (resume: ResumeResponse, filter: ChipFilter) => {
  switch (filter) {
    case "completed":
      return resume.status === "completed";
    case "in_progress":
      return resume.status === "in_progress";
    case "failed":
      return resume.status === "failed";
    case "manual":
      return resume.generationSource === "manual";
    default:
      if (filter.startsWith("provider:")) {
        const providerId = filter.slice("provider:".length);
        return (
          resume.generationSource !== "manual" &&
          normalizeResumeProvider(resume.aiModel, resume.aiVersion) ===
            providerId
        );
      }
      return true;
  }
};

export function formatProgressLabel(progress?: GenerateProgress): string | null {
  if (!progress) return null;
  const stepLabel =
    progress.step === "jd-requirements"
      ? "JD requirements"
      : progress.step === "experience"
        ? "Experience"
        : progress.step.charAt(0).toUpperCase() + progress.step.slice(1);
  if (progress.step === "experience" && progress.index != null && progress.total != null) {
    return `${stepLabel} ${progress.index}/${progress.total}`;
  }
  return stepLabel;
}
