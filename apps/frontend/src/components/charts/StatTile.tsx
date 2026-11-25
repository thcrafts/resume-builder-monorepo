import * as React from "react";
import { cn } from "@/lib/utils";

export function StatTile({
  label,
  value,
  hint,
  icon: Icon,
  accent,
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  icon?: React.ElementType;
  accent?: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-lg border border-border bg-card p-4",
        accent && "border-primary/50 bg-gradient-to-br from-primary/20 to-card",
      )}
    >
      <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        {Icon ? <Icon className="h-3.5 w-3.5" /> : null}
        {label}
      </div>
      <div className="mt-1 text-3xl font-bold leading-none">{value}</div>
      {hint ? <div className="mt-1.5 text-xs text-muted-foreground">{hint}</div> : null}
    </div>
  );
}

export type RangePreset = 7 | 30 | 90;

export function RangePicker({ value, onChange }: { value: RangePreset; onChange: (v: RangePreset) => void }) {
  const options: RangePreset[] = [7, 30, 90];
  return (
    <div role="radiogroup" aria-label="Date range" className="inline-flex rounded-md border border-border bg-card p-0.5">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          role="radio"
          aria-checked={value === o}
          onClick={() => onChange(o)}
          className={cn(
            "rounded px-3 py-1 text-xs font-semibold",
            value === o ? "bg-secondary text-secondary-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          Last {o} days
        </button>
      ))}
    </div>
  );
}
