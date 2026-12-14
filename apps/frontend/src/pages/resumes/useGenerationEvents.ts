import * as React from "react";
import { toast } from "react-toastify";
import type { ResumeResponse } from "../../services/resumeService";
import { socket } from "./socket";
import type { GenerateProgress, GenerateProgressStep } from "./resumeListHelpers";

/**
 * Live generation events for the signed-in user's resumes (socket rooms are
 * per user). Updates rows in place and tracks per-resume progress labels.
 */
export function useGenerationEvents(
  resumes: ResumeResponse[],
  setResumes: React.Dispatch<React.SetStateAction<ResumeResponse[]>>,
  reload: () => void,
) {
  const [generateProgressById, setGenerateProgressById] = React.useState<
    Record<string, GenerateProgress>
  >({});
  const resumesRef = React.useRef(resumes);
  React.useLayoutEffect(() => {
    resumesRef.current = resumes;
  }, [resumes]);
  const reloadRef = React.useRef(reload);
  React.useEffect(() => {
    reloadRef.current = reload;
  }, [reload]);

  const clearProgress = React.useCallback((id: string) => {
    setGenerateProgressById((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  React.useEffect(() => {
    type GenerateDonePayload = {
      id: string;
      message?: string;
    };

    type GenerateProgressPayload = {
      id: string;
      step: GenerateProgressStep;
      index?: number;
      total?: number;
    };

    let refreshTimer: number | undefined;
    const scheduleRefresh = () => {
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => reloadRef.current(), 150);
    };

    function onGenerateDone({ id }: GenerateDonePayload) {
      clearProgress(String(id));
      setResumes((prev) => prev.map((resume) =>
        resume._id === String(id) ? { ...resume, status: "completed", failureMessage: undefined } : resume,
      ));
      scheduleRefresh();
      const company = resumesRef.current.find((resume) => resume._id === String(id))?.companyName;
      toast.success(company ? `Resume ready: ${company}` : "Resume generated successfully");
    }

    function onGenerateFailed({ id, message }: GenerateDonePayload) {
      clearProgress(String(id));
      setResumes((prev) => prev.map((resume) =>
        resume._id === String(id) ? { ...resume, status: "failed", failureMessage: message } : resume,
      ));
      scheduleRefresh();
      const company = resumesRef.current.find((resume) => resume._id === String(id))?.companyName;
      toast.error([company, message || "Resume generation failed"].filter(Boolean).join(": "));
    }

    function onGenerateProgress({
      id,
      step,
      index,
      total,
    }: GenerateProgressPayload) {
      setGenerateProgressById((prev) => ({
        ...prev,
        [String(id)]: { step, index, total },
      }));
    }

    socket.on("generate:done", onGenerateDone);
    socket.on("generate:failed", onGenerateFailed);
    socket.on("generate:progress", onGenerateProgress);

    const onConnectError = (error: Error) => toast.error(error.message || "Socket connection error");
    socket.on("connect_error", onConnectError);

    return () => {
      socket.off("generate:done", onGenerateDone);
      socket.off("generate:failed", onGenerateFailed);
      socket.off("generate:progress", onGenerateProgress);
      socket.off("connect_error", onConnectError);
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
    };
  }, [clearProgress, setResumes]);

  return { generateProgressById, clearProgress };
}
