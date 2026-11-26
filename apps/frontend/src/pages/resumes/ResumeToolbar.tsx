import * as React from "react";
import { ArrowDownUp, Check, Code, Search, X } from "lucide-react";
import ModelProviderIcon from "../../components/common/ModelProviderIcon";
import { useAiModels } from "../../components/common/AiModelsContext";
import { getProviderLabel, getRepresentativeModelIdForProvider } from "../../constants/aiModels";
import { GeneratingSpinner, Spinner } from "../../components/ui/misc";
import { cn } from "@/lib/utils";
import { SORT_OPTIONS, type ChipFilter, type SortKey, type StatusTab } from "./resumeListHelpers";

export interface TabCounts {
  all: number;
  completed: number;
  in_progress: number;
  failed: number;
  rejected: number;
  manual: number;
  providers: Map<string, number>;
}

const TABS: Array<{ key: StatusTab; label: string; dot?: string }> = [
  { key: "all", label: "All" },
  { key: "completed", label: "Ready", dot: "bg-success" },
  { key: "in_progress", label: "Generating", dot: "bg-primary" },
  { key: "failed", label: "Failed", dot: "bg-destructive" },
  { key: "rejected", label: "Rejected", dot: "bg-rose-500" },
];

interface Props {
  query: string;
  onQueryChange: (q: string) => void;
  searching: boolean;
  /** Search is offline: results come from a local match. */
  searchOffline: boolean;
  filter: ChipFilter;
  onFilterChange: (f: ChipFilter) => void;
  counts: TabCounts;
  providers: string[];
  sort: SortKey;
  onSortChange: (s: SortKey) => void;
}

function SortMenu({ sort, onChange }: { sort: SortKey; onChange: (s: SortKey) => void }) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);
  const current = SORT_OPTIONS.find((o) => o.key === sort) ?? SORT_OPTIONS[0];
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium transition-colors hover:bg-accent"
      >
        <ArrowDownUp className="h-4 w-4 text-muted-foreground" />
        <span className="hidden sm:inline">{current.label}</span>
      </button>
      {open ? (
        <ul
          role="listbox"
          aria-label="Sort resumes"
          className="absolute right-0 z-30 mt-1.5 w-48 overflow-hidden rounded-lg border border-border bg-popover p-1 shadow-xl"
        >
          {SORT_OPTIONS.map((o) => (
            <li key={o.key}>
              <button
                type="button"
                role="option"
                aria-selected={o.key === sort}
                onClick={() => {
                  onChange(o.key);
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-accent",
                  o.key === sort && "font-semibold",
                )}
              >
                {o.label}
                {o.key === sort ? <Check className="h-4 w-4 text-primary" /> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function ResumeToolbar({
  query,
  onQueryChange,
  searching,
  searchOffline,
  filter,
  onFilterChange,
  counts,
  providers,
  sort,
  onSortChange,
}: Props) {
  const { catalog } = useAiModels();
  const inputRef = React.useRef<HTMLInputElement>(null);

  // "/" jumps to search, like most modern lists.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== "/" || e.metaKey || e.ctrlKey) return;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      e.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <label className="group relative flex h-10 flex-1 items-center rounded-lg border border-border bg-card shadow-sm transition-shadow focus-within:border-primary/60 focus-within:ring-4 focus-within:ring-primary/15">
          <Search className="ml-3 h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && onQueryChange("")}
            placeholder="Search company or role…"
            aria-label="Search resumes by company or role"
            className="h-full min-w-0 flex-1 bg-transparent px-2.5 text-sm placeholder:text-muted-foreground focus-visible:outline-none"
          />
          {searching ? <Spinner className="mr-2 h-4 w-4" /> : null}
          {searchOffline && query ? (
            <span className="mr-2 hidden text-[11px] text-muted-foreground sm:inline" title="Typesense is offline">
              local match
            </span>
          ) : null}
          {query ? (
            <button
              type="button"
              onClick={() => onQueryChange("")}
              className="mr-1.5 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              aria-label="Clear search"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            <kbd className="mr-2.5 hidden rounded border border-border bg-muted px-1.5 font-mono text-[10px] text-muted-foreground sm:inline">
              /
            </kbd>
          )}
        </label>
        <SortMenu sort={sort} onChange={onSortChange} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Filter by status" className="inline-flex flex-wrap rounded-lg bg-muted/70 p-1">
          {TABS.filter((t) => t.key === "all" || t.key === "completed" || counts[t.key] > 0).map((t) => {
            const active = filter === t.key;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onFilterChange(active && t.key !== "all" ? "all" : t.key)}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-semibold transition-all",
                  active ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t.key === "in_progress" && counts.in_progress > 0 ? (
                  <GeneratingSpinner className="h-3.5 w-3.5" />
                ) : t.dot ? (
                  <span className={cn("h-1.5 w-1.5 rounded-full", t.dot)} />
                ) : null}
                {t.label}
                <span
                  className={cn(
                    "rounded-full px-1.5 text-[10px] tabular-nums",
                    active ? "bg-primary/15 text-foreground" : "bg-background/60",
                  )}
                >
                  {counts[t.key]}
                </span>
              </button>
            );
          })}
        </div>

        {providers.length + (counts.manual > 0 ? 1 : 0) > 1 ? (
          <div className="flex flex-wrap items-center gap-1.5" aria-label="Filter by model">
            {providers.map((providerId) => {
              const key = `provider:${providerId}` as const;
              const active = filter === key;
              return (
                <button
                  key={providerId}
                  type="button"
                  aria-pressed={active}
                  title={`Only ${getProviderLabel(catalog, providerId)} resumes`}
                  onClick={() => onFilterChange(active ? "all" : key)}
                  className={cn(
                    "inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold tabular-nums transition-colors",
                    active ? "border-primary bg-primary/15" : "border-border bg-card hover:bg-accent",
                  )}
                >
                  <ModelProviderIcon modelId={getRepresentativeModelIdForProvider(catalog, providerId)} />
                  {counts.providers.get(providerId) ?? 0}
                </button>
              );
            })}
            {counts.manual > 0 ? (
              <button
                type="button"
                aria-pressed={filter === "manual"}
                title="Only resumes built from JSON"
                onClick={() => onFilterChange(filter === "manual" ? "all" : "manual")}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold tabular-nums transition-colors",
                  filter === "manual" ? "border-primary bg-primary/15" : "border-border bg-card hover:bg-accent",
                )}
              >
                <Code className="h-3.5 w-3.5" />
                {counts.manual}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
