import * as React from "react";
import { RefreshCw } from "lucide-react";
import { resolveModelSelectionInCatalog } from "../../constants/aiModels";
import { useAiModels } from "../common/AiModelsContext";
import { getProfile, type GenerationMode } from "../../services/userService";
import type { RegenerateOptions, ResumeResponse } from "../../services/resumeService";
import AiModelSelector from "./AiModelSelector";
import GenerationModeToggle from "./GenerationModeToggle";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Label } from "../ui/label";
import { Checkbox } from "../ui/misc";

interface Props {
  /** The resume to regenerate; null closes the dialog. */
  resume: ResumeResponse | null;
  onClose: () => void;
  onConfirm: (resume: ResumeResponse, options: RegenerateOptions) => void;
}

/**
 * Regenerate choices for one run: Normal / Optimization (starts at the
 * profile's mode) and, optionally, one model for every step. Nothing here
 * changes the profile.
 */
export const RegenerateDialog: React.FC<Props> = ({ resume, onClose, onConfirm }) => {
  const { catalog } = useAiModels();
  const [mode, setMode] = React.useState<GenerationMode>("normal");
  const [useModel, setUseModel] = React.useState(false);
  const [aiModel, setAiModel] = React.useState("");
  const [aiVersion, setAiVersion] = React.useState("");

  React.useEffect(() => {
    if (!resume) return;
    let cancelled = false;
    setUseModel(false);
    const model = resolveModelSelectionInCatalog(resume.aiModel, resume.aiVersion, catalog);
    setAiModel(model.aiModel);
    setAiVersion(model.aiVersion);
    setMode("normal");
    getProfile()
      .then((profile) => !cancelled && setMode(profile.generationMode ?? "normal"))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // Reset only when another resume is opened, not on catalog refreshes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resume]);

  return (
    <Dialog
      open={Boolean(resume)}
      onOpenChange={(open) => !open && onClose()}
      title="Regenerate resume"
      description="Builds this resume again for the same job. These choices apply to this run only."
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={useModel && !aiVersion}
            onClick={() => resume && onConfirm(resume, { mode, model: useModel ? aiVersion : undefined })}
          >
            <RefreshCw className="h-4 w-4" /> Regenerate
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <GenerationModeToggle value={mode} onChange={setMode} disabled={useModel} compact={useModel} />
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Checkbox id="regenerate-use-model" checked={useModel} onCheckedChange={setUseModel} />
            <Label htmlFor="regenerate-use-model">Use a specific model for every step (optional)</Label>
          </div>
          {useModel ? (
            <AiModelSelector
              aiModel={aiModel}
              aiVersion={aiVersion}
              onChange={(model, version) => {
                setAiModel(model);
                setAiVersion(version);
              }}
            />
          ) : null}
        </div>
      </div>
    </Dialog>
  );
};

export default RegenerateDialog;
