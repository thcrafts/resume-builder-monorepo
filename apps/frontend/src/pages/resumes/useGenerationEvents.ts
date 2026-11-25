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
  setResumes: React.Dispatch<React.SetStateAction<ResumeResponse[]>>,
  reload: () => void,
) {
  const [generateProgressById, setGenerateProgressById] = React.useState<
    Record<string, GenerateProgress>
  >({});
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

    function onGenerateDone({ id }: GenerateDonePayload) {
      clearProgress(String(id));
      let matchedCompany = "";
      let matched = false;
      setResumes((prev) => {
        matched = prev.some((resume) => String(resume._id) === String(id));
        if (!matched) {
          return prev;
        }

        return prev.map((resume) => {
          if (String(resume._id) !== String(id)) {
            return resume;
          }
          matchedCompany = resume.companyName;
          return { ...resume, status: "completed", failureMessage: undefined };
        });
      });

      if (!matched) {
        reloadRef.current();
      }

      toast.success(
        matchedCompany
          ? `Resume ready: ${matchedCompany}`
          : "Resume generated successfully",
      );
    }

    function onGenerateFailed({ id, message }: GenerateDonePayload) {
      clearProgress(String(id));
      let matchedCompany = "";
      let matched = false;
      setResumes((prev) => {
        matched = prev.some((resume) => String(resume._id) === String(id));
        if (!matched) {
          return prev;
        }

        return prev.map((resume) => {
          if (String(resume._id) !== String(id)) {
            return resume;
          }
          matchedCompany = resume.companyName;
          return { ...resume, status: "failed", failureMessage: message };
        });
      });

      if (!matched) {
        reloadRef.current();
      }

      toast.error(
        message
          ? matchedCompany
            ? `${matchedCompany}: ${message}`
            : message
          : matchedCompany
            ? `Resume failed: ${matchedCompany}`
            : "Resume generation failed",
      );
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

    socket.on("connect_error", (e) => {
      toast.error(e?.message ?? "Socket connection error");
    });

    return () => {
      socket.off("generate:done", onGenerateDone);
      socket.off("generate:failed", onGenerateFailed);
      socket.off("generate:progress", onGenerateProgress);
      socket.off("connect_error");
    };
  }, [clearProgress, setResumes]);

  return { generateProgressById, clearProgress };
}
