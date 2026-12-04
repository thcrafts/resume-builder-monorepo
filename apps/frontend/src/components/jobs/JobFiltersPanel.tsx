import { cn } from "@/lib/utils";
import type { FacetCount, JobOutcome } from "../../services/jobService";
import type { JobFilters } from "./useJobList";

const REGION_ORDER = ["Worldwide", "US", "UK", "EMEA", "Europe", "Americas", "LATAM", "APAC", "Unspecified"];

function Chip({
  active,
  onClick,
  label,
  count,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  count?: number;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-card text-foreground hover:bg-accent",
      )}
    >
      {label}
      {count !== undefined ? (
        <span className={cn("tabular-nums", active ? "opacity-80" : "text-muted-foreground")}>{count}</span>
      ) : null}
    </button>
  );
}

function toggle(list: string[], value: string) {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

export function JobFiltersPanel({
  filters,
  onChange,
  regionFacets,
  platformFacets,
}: {
  filters: JobFilters;
  onChange: (next: JobFilters) => void;
  regionFacets: FacetCount[];
  platformFacets: FacetCount[];
}) {
  const regionCounts = new Map(regionFacets.map((f) => [f.value, f.count]));
  const regions = [
    ...REGION_ORDER.filter((r) => regionCounts.has(r) || filters.regions.includes(r)),
    ...regionFacets.map((f) => f.value).filter((r) => !REGION_ORDER.includes(r)),
  ];
  const platforms = [...new Set([...platformFacets.map((f) => f.value), ...filters.platforms])];
  const platformCounts = new Map(platformFacets.map((f) => [f.value, f.count]));
  const outcomes: Array<{ value: JobOutcome; label: string }> = [
    { value: "all", label: "All" },
    { value: "pending", label: "Pending" },
    { value: "failed", label: "Rejected" },
  ];
  const activeCount =
    filters.regions.length + filters.platforms.length + (filters.outcome !== "all" ? 1 : 0) + (filters.hideClosed ? 1 : 0);

  return (
    <div className="space-y-3 border-b border-border bg-muted/40 px-3 py-3">
      <section>
        <div className="mb-1.5 flex items-center justify-between">
          <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Region</h3>
          {filters.regions.length ? (
            <button type="button" className="text-[11px] text-muted-foreground hover:text-foreground" onClick={() => onChange({ ...filters, regions: [] })}>
              Any region
            </button>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {regions.length ? (
            regions.map((r) => (
              <Chip
                key={r}
                label={r}
                count={regionCounts.get(r) ?? 0}
                active={filters.regions.includes(r)}
                onClick={() => onChange({ ...filters, regions: toggle(filters.regions, r) })}
              />
            ))
          ) : (
            <span className="text-xs text-muted-foreground">No jobs this day</span>
          )}
        </div>
      </section>

      {platforms.length ? (
        <section>
          <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Source</h3>
          <div className="flex flex-wrap gap-1.5">
            {platforms.map((p) => (
              <Chip
                key={p}
                label={p}
                count={platformCounts.get(p) ?? 0}
                active={filters.platforms.includes(p)}
                onClick={() => onChange({ ...filters, platforms: toggle(filters.platforms, p) })}
              />
            ))}
          </div>
        </section>
      ) : null}

      <section className="flex flex-wrap items-center justify-between gap-2">
        <div role="radiogroup" aria-label="Applied outcome" className="inline-flex rounded-md border border-border bg-card p-0.5">
          {outcomes.map((o) => (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={filters.outcome === o.value}
              onClick={() => onChange({ ...filters, outcome: o.value })}
              className={cn(
                "rounded px-2.5 py-1 text-xs font-medium",
                filters.outcome === o.value ? "bg-secondary text-secondary-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {o.label}
            </button>
          ))}
        </div>
        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
          <input
            type="checkbox"
            className="h-3.5 w-3.5 accent-[var(--primary)]"
            checked={filters.hideClosed}
            onChange={(e) => onChange({ ...filters, hideClosed: e.target.checked })}
          />
          Hide closed
        </label>
      </section>

      {activeCount ? (
        <button
          type="button"
          className="text-xs font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          onClick={() => onChange({ ...filters, regions: [], platforms: [], outcome: "all", hideClosed: false })}
        >
          Reset filters ({activeCount})
        </button>
      ) : null}
    </div>
  );
}
