import { DEFAULT_EXPERIENCE_MODEL, DEFAULT_SKILLS_MODEL, DEFAULT_SUMMARY_MODEL } from "@resume-builder/shared";
import * as React from "react";
import { Gem, PiggyBank } from "lucide-react";
import { Button } from "../ui/button";
import { useAiModels } from "../common/AiModelsContext";
import type { AiModelCatalog } from "../../services/aiModelsService";
import type { GenerationMode } from "../../services/userService";
import { cn } from "@/lib/utils";

/** The tuned per-step models used in normal mode (mirrors the backend defaults). */
const NORMAL_MODE_MODELS = [
  { step: "Summary", model: DEFAULT_SUMMARY_MODEL },
  { step: "Experience", model: DEFAULT_EXPERIENCE_MODEL },
  { step: "Skills & JD analysis", model: DEFAULT_SKILLS_MODEL },
];

function findModel(catalog: AiModelCatalog, id: string) {
  for (const provider of catalog.providers) {
    const model = provider.models.find((m) => m.id === id);
    if (model) return model;
  }
  return null;
}

function modelName(catalog: AiModelCatalog, id: string) {
  return findModel(catalog, id)?.label ?? id;
}

function priceText(catalog: AiModelCatalog, id: string) {
  const m = findModel(catalog, id);
  if (m?.promptPrice == null || m.completionPrice == null) return null;
  return `$${m.promptPrice} in / $${m.completionPrice} out per 1M tokens`;
}

interface Props {
  value: GenerationMode;
  onChange: (mode: GenerationMode) => void;
  disabled?: boolean;
  /** Hide the per-mode model list (for tight spaces). */
  compact?: boolean;
}

/** Normal (best quality) vs Optimization (cheapest vetted model) for AI resumes. */
const GenerationModeToggle: React.FC<Props> = ({ value, onChange, disabled, compact }) => {
  const { catalog } = useAiModels();
  const economy = catalog.economyModel;
  return (
    <div className="space-y-2">
      <div role="radiogroup" aria-label="Resume generation mode" className="grid grid-cols-2 gap-2">
        <Button
          type="button"
          role="radio"
          aria-checked={value === "normal"}
          variant={value === "normal" ? "default" : "outline"}
          disabled={disabled}
          onClick={() => onChange("normal")}
        >
          <Gem className="h-4 w-4" /> Normal
        </Button>
        <Button
          type="button"
          role="radio"
          aria-checked={value === "optimized"}
          variant={value === "optimized" ? "default" : "outline"}
          disabled={disabled}
          onClick={() => onChange("optimized")}
        >
          <PiggyBank className="h-4 w-4" /> Optimization
        </Button>
      </div>
      <div
        className={cn(
          "rounded-md border px-3 py-2 text-xs text-muted-foreground",
          value === "optimized" && "border-emerald-500/40 bg-emerald-500/5",
        )}
      >
        {value === "normal" ? (
          <>
            <span className="font-medium text-foreground">Normal</span> — best quality, each step on its tuned model
            {compact ? "." : ":"}
            {!compact ? (
              <ul className="mt-1 space-y-0.5">
                {NORMAL_MODE_MODELS.map((s) => (
                  <li key={s.step}>
                    {s.step}: {modelName(catalog, s.model)}
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        ) : (
          <>
            <span className="font-medium text-foreground">Optimization</span> — every step on the lowest-cost
            model: <span className="font-medium text-foreground">{economy ? modelName(catalog, economy) : "cheapest available"}</span>
            {economy && !compact && priceText(catalog, economy) ? (
              <div className="mt-1">{priceText(catalog, economy)}</div>
            ) : null}
            {!compact ? <div className="mt-1">Much cheaper; bullets and summary may be less polished.</div> : null}
          </>
        )}
      </div>
    </div>
  );
};

export default GenerationModeToggle;
