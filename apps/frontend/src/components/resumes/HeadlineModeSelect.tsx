import { HEADLINE_MODES, isHeadlineMode, type HeadlineMode } from "@resume-builder/shared";
import { Label } from "../ui/label";
import { Select } from "../ui/misc";

const labels = { strict: "Strict", balanced: "Balanced", adaptive: "Adaptive" };
const descriptions = {
  strict: "Use your saved professional title.",
  balanced: "Keep your profession and tailor supported specialties. The title may stay the same.",
  adaptive: "Consider related occupations and industries when your work history supports them. The title may stay the same.",
};

export function HeadlineModeSelect({ id, mode, onChange, disabled }: {
  id: string;
  mode: HeadlineMode;
  onChange: (mode: HeadlineMode) => void;
  disabled?: boolean;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Headline tailoring</Label>
      <Select
        id={id}
        value={mode}
        disabled={disabled}
        aria-describedby={id + "-description"}
        onChange={(event) => {
          if (isHeadlineMode(event.target.value)) onChange(event.target.value);
        }}
      >
        {HEADLINE_MODES.map((option) => (
          <option key={option} value={option}>{labels[option]}</option>
        ))}
      </Select>
      <p id={id + "-description"} className="text-xs text-muted-foreground">
        {descriptions[mode]}
      </p>
    </div>
  );
}
