import * as React from "react";
import { toast } from "react-toastify";
import { CheckCircle2, FolderOpen, TriangleAlert } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { ActionToast } from "../../components/common/ActionToast";
import { checkResumeFolder } from "../../services/resumeService";
import {
  canPickBrowserFolder,
  chooseBrowserFolder,
  forgetResumeFolderStatus,
  getBrowserFolder,
  resumeFolderStatus,
} from "../../utils/saveResumeFile";

function errorMessage(error: unknown, fallback: string): string {
  const data = (error as { response?: { data?: { message?: string | string[] } } })?.response?.data;
  const message = Array.isArray(data?.message) ? data?.message.join(", ") : data?.message;
  return message || fallback;
}

/**
 * Settings → Resume settings: the folder this app saves resume PDFs into
 * ("Your Name.pdf"; the extension's copies are "Name_Role_Company.pdf"). Required.
 * - Browser on the computer running the app: a full path, saved by the app.
 * - Another computer: a folder chosen in this browser when it allows it,
 *   otherwise the browser's Downloads folder.
 */
export function ResumeFolderField({
  value,
  onSave,
}: {
  /** Saved folder (the server fills in the default, Documents\Resumes). */
  value: string | undefined;
  onSave: (folder: string) => Promise<unknown>;
}) {
  const [local, setLocal] = React.useState<boolean | null>(null);
  const [draft, setDraft] = React.useState(value ?? "");
  const [exists, setExists] = React.useState<boolean | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [browserFolder, setBrowserFolder] = React.useState<string | null>(null);

  React.useEffect(() => setDraft(value ?? ""), [value]);

  React.useEffect(() => {
    let cancelled = false;
    void resumeFolderStatus(true)
      .then((status) => {
        if (cancelled) return;
        setLocal(status.local);
        setExists(status.local ? status.exists : null);
      })
      .catch(() => !cancelled && setLocal(false));
    void getBrowserFolder().then((h) => !cancelled && setBrowserFolder(h?.name ?? null));
    return () => {
      cancelled = true;
    };
  }, []);

  const trimmed = draft.trim();
  const changed = trimmed !== (value ?? "").trim();
  const missingValue = !trimmed;

  const createFolder = async (path: string) => {
    setBusy(true);
    try {
      await checkResumeFolder(path, true);
      forgetResumeFolderStatus();
      setExists(true);
      toast.success(`Created ${path}`);
    } catch (error) {
      toast.error(errorMessage(error, "Could not create the folder"));
    } finally {
      setBusy(false);
    }
  };

  const warnMissing = (path: string) => {
    const id = toast.warning(
      <ActionToast
        text={`The folder ${path} doesn't exist.`}
        action="Create folder"
        onAction={() => {
          toast.dismiss(id);
          void createFolder(path);
        }}
      />,
      { autoClose: false },
    );
  };

  const save = async () => {
    if (missingValue) return;
    setBusy(true);
    try {
      await onSave(trimmed);
      forgetResumeFolderStatus();
      const check = await checkResumeFolder(trimmed, false);
      setExists(check.exists);
      if (check.exists) toast.success("Resume folder saved");
      else warnMissing(trimmed);
    } catch (error) {
      toast.error(errorMessage(error, "Could not save the resume folder"));
    } finally {
      setBusy(false);
    }
  };

  if (local === null) {
    return <p className="text-xs text-muted-foreground">Checking the resume folder…</p>;
  }

  if (!local) {
    return (
      <div className="space-y-2">
        <Label>Resume folder</Label>
        {canPickBrowserFolder() ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={async () => {
                const handle = await chooseBrowserFolder().catch(() => null);
                if (handle) {
                  setBrowserFolder(handle.name);
                  toast.success(`Resumes will be saved to "${handle.name}"`);
                }
              }}
            >
              <FolderOpen className="mr-1.5 h-4 w-4" />
              {browserFolder ? "Change folder" : "Choose folder"}
            </Button>
            <span className="text-sm">
              {browserFolder ? (
                <>Saving to <strong>{browserFolder}</strong></>
              ) : (
                <span className="text-destructive">Required: choose where resumes are saved on this computer.</span>
              )}
            </span>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            On this computer resumes download to the browser's Downloads folder. Saving into a chosen folder needs the
            app opened on the computer running it, or over https in Chrome or Edge.
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <Label htmlFor="resume-folder">
        Resume folder <span className="text-destructive">*</span>
      </Label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id="resume-folder"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && changed) void save();
          }}
          placeholder="C:\Users\you\Documents\Resumes"
          className="min-w-[18rem] flex-1 font-mono text-sm"
          aria-invalid={missingValue}
        />
        <Button type="button" size="sm" disabled={busy || !changed || missingValue} onClick={() => void save()}>
          Save
        </Button>
      </div>
      {missingValue ? (
        <p className="text-xs text-destructive">A resume folder is required.</p>
      ) : !changed && exists === false ? (
        <p className="flex items-center gap-2 text-xs text-amber-700 dark:text-amber-300">
          <TriangleAlert className="h-3.5 w-3.5" />
          This folder doesn't exist yet.
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void createFolder(trimmed)}>
            Create folder
          </Button>
        </p>
      ) : !changed && exists ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
          Resumes are saved here as "Your Name.pdf" (each save replaces it); resumes the extension tailors are
          kept as "Name_Role_Company.pdf". Other websites keep using your Downloads folder.
        </p>
      ) : null}
    </div>
  );
}
