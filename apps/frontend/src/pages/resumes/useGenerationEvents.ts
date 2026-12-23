import * as React from "react";
import { toast } from "react-toastify";
import type { ResumeResponse } from "../../services/resumeService";
import { socket } from "./socket";
import type { GenerateProgress, GenerateProgressStep } from "./resumeListHelpers";

/**
 * Live generation events for the signed-in user's resumes (socket rooms are
 * per user). Updates rows in place and tracks per-resume progress labels.
 * `reload` should be debounced by the caller (it also reloads on job-board
 * changes, which fire for the same completion).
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

    const scheduleRefresh = () => reloadRef.current();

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
      // A late progress event must not bring back a finished resume's bar.
      const known = resumesRef.current.find((resume) => resume._id === String(id));
      if (known && known.status !== "in_progress") return;
      setGenerateProgressById((prev) => ({
        ...prev,
        [String(id)]: { step, index, total },
      }));
    }

    socket.on("generate:done", onGenerateDone);
    socket.on("generate:failed", onGenerateFailed);
    socket.on("generate:progress", onGenerateProgress);

    // Reconnection retries every few seconds while the backend is down: say
    // so once per outage, not on every attempt.
    let warned = false;
    const onConnectError = (error: Error) => {
      if (warned) return;
      warned = true;
      // "unauthorized" comes from the server; transport errors are generic.
      toast.error(/unauthorized/i.test(error.message)
        ? "Live updates are unavailable: please sign in again."
        : "Lost the connection to the server. Reconnecting…");
    };
    const onConnect = () => {
      warned = false;
    };
    socket.on("connect_error", onConnectError);
    socket.on("connect", onConnect);

    return () => {
      socket.off("generate:done", onGenerateDone);
      socket.off("generate:failed", onGenerateFailed);
      socket.off("generate:progress", onGenerateProgress);
      socket.off("connect_error", onConnectError);
      socket.off("connect", onConnect);
    };
  }, [clearProgress, setResumes]);

  return { generateProgressById, clearProgress };
}
