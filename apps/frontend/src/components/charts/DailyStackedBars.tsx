import * as React from "react";
import { Table2, BarChart3 } from "lucide-react";
import { cn } from "@/lib/utils";

export interface BarSeries {
  key: string;
  label: string;
  /** CSS color, e.g. "var(--viz-1)". */
  color: string;
}

export interface BarDatum {
  date: string; // YYYY-MM-DD
  values: Record<string, number>;
}

function niceMax(max: number, integral: boolean): number {
  if (max <= 0) return 1;
  if (integral && max <= 4) return Math.max(1, max);
  const pow = 10 ** Math.floor(Math.log10(max));
  for (const step of [1, 2, 2.5, 5, 10]) {
    const nice = Math.ceil(max / (pow * step)) * pow * step;
    if (nice >= max) return nice;
  }
  return max;
}

const fmtDay = (d: string, opts: Intl.DateTimeFormatOptions) => {
  const [y, m, day] = d.split("-").map(Number);
  return new Date(y, m - 1, day).toLocaleDateString(undefined, opts);
};

/**
 * Stacked daily columns: thin marks, 2px gaps between segments, 4px rounded
 * data-end on the top segment, recessive grid, per-column hover tooltip,
 * legend for ≥2 series, and a table view for accessibility.
 */
export function DailyStackedBars({
  title,
  subtitle,
  data,
  series,
  height = 200,
  format = String,
}: {
  title: string;
  subtitle?: string;
  data: BarDatum[];
  series: BarSeries[];
  height?: number;
  /** Formats values in ticks, tooltip and table (e.g. money). */
  format?: (value: number) => string;
}) {
  const [hover, setHover] = React.useState<number | null>(null);
  const [asTable, setAsTable] = React.useState(false);
  const totals = data.map((d) => series.reduce((s, ser) => s + (d.values[ser.key] ?? 0), 0));
  const integral = totals.every(Number.isInteger);
  const max = niceMax(Math.max(0, ...totals), integral);
  const ticks =
    integral && max <= 4
      ? Array.from({ length: max + 1 }, (_, i) => i)
      : [0, max / 4, max / 2, (3 * max) / 4, max];
  const labelEvery = Math.max(1, Math.ceil(data.length / 8));
  const empty = totals.every((t) => t === 0);

  return (
    <figure className="rounded-lg border border-border bg-card p-4">
      <figcaption className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-sm font-semibold">{title}</div>
          {subtitle ? <div className="text-xs text-muted-foreground">{subtitle}</div> : null}
        </div>
        <div className="flex items-center gap-3">
          {series.length > 1 ? (
            <ul className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground" aria-label="Legend">
              {series.map((s) => (
                <li key={s.key} className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
                  {s.label}
                </li>
              ))}
            </ul>
          ) : null}
          <button
            type="button"
            onClick={() => setAsTable((v) => !v)}
            className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            aria-label={asTable ? "Show chart" : "Show table"}
            title={asTable ? "Show chart" : "Show table"}
          >
            {asTable ? <BarChart3 className="h-4 w-4" /> : <Table2 className="h-4 w-4" />}
          </button>
        </div>
      </figcaption>

      {asTable ? (
        <div className="max-h-[320px] overflow-auto">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-card text-muted-foreground">
              <tr>
                <th className="py-1 text-left font-medium">Date</th>
                {series.map((s) => (
                  <th key={s.key} className="py-1 text-right font-medium">{s.label}</th>
                ))}
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {data.map((d) => (
                <tr key={d.date} className="border-t border-border">
                  <td className="py-1">{fmtDay(d.date, { month: "short", day: "numeric", weekday: "short" })}</td>
                  {series.map((s) => (
                    <td key={s.key} className="py-1 text-right">{format(d.values[s.key] ?? 0)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex gap-2">
          {/* Y axis */}
          <div className={cn("relative shrink-0 text-right text-[10px] tabular-nums text-muted-foreground", format === String ? "w-7" : "w-12")} style={{ height }}>
            {ticks.map((t) => (
              <span key={t} className="absolute right-0 -translate-y-1/2" style={{ top: `${(1 - t / max) * 100}%` }}>
                {format === String ? (Number.isInteger(t) ? t : t.toFixed(1)) : format(t)}
              </span>
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <div className="relative" style={{ height }} onMouseLeave={() => setHover(null)}>
              {ticks.map((t) => (
                <div
                  key={t}
                  className={cn("pointer-events-none absolute inset-x-0 border-t", t === 0 ? "border-viz-axis" : "border-viz-grid")}
                  style={{ top: `${(1 - t / max) * 100}%` }}
                />
              ))}
              {empty ? (
                <div className="absolute inset-0 flex items-center justify-center text-xs text-muted-foreground">
                  No activity in this range
                </div>
              ) : null}
              <div className="absolute inset-0 flex items-end gap-[2px]">
                {data.map((d, i) => {
                  const total = totals[i];
                  const visible = series.filter((s) => (d.values[s.key] ?? 0) > 0);
                  return (
                    <div
                      key={d.date}
                      className="relative flex h-full min-w-0 flex-1 flex-col justify-end"
                      onMouseEnter={() => setHover(i)}
                      onFocus={() => setHover(i)}
                      tabIndex={0}
                      aria-label={`${fmtDay(d.date, { month: "short", day: "numeric" })}: ${series.map((s) => `${s.label} ${format(d.values[s.key] ?? 0)}`).join(", ")}`}
                    >
                      {hover === i ? <div className="pointer-events-none absolute inset-0 rounded-sm bg-foreground/5" /> : null}
                      <div className="mx-auto flex w-full max-w-[28px] flex-col-reverse gap-[2px]" style={{ height: `${(total / max) * 100}%` }}>
                        {visible.map((s, k) => (
                          <div
                            key={s.key}
                            className={cn(k === visible.length - 1 && "rounded-t-[4px]")}
                            style={{ background: s.color, flexGrow: (d.values[s.key] ?? 0) / total, flexBasis: 0, minHeight: 2 }}
                          />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
              {hover !== null ? (
                <div
                  className={cn(
                    "pointer-events-none absolute z-10 rounded-md border border-border bg-popover px-2.5 py-1.5 text-xs shadow-lg",
                    // Keep the tooltip inside the plot near either edge.
                    hover < data.length * 0.2 ? "" : hover > data.length * 0.8 ? "-translate-x-full" : "-translate-x-1/2",
                  )}
                  style={{
                    left: `${((hover + 0.5) / data.length) * 100}%`,
                    top: 0,
                  }}
                >
                  <div className="mb-0.5 font-semibold">{fmtDay(data[hover].date, { weekday: "short", month: "short", day: "numeric" })}</div>
                  {series.map((s) => (
                    <div key={s.key} className="flex items-center justify-between gap-3 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                        <span className="h-2 w-2 rounded-sm" style={{ background: s.color }} />
                        {s.label}
                      </span>
                      <span className="font-semibold tabular-nums">{format(data[hover].values[s.key] ?? 0)}</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
            {/* X axis */}
            <div className="mt-1 flex h-4 gap-[2px] text-[10px] text-muted-foreground">
              {data.map((d, i) => (
                <div key={d.date} className="relative min-w-0 flex-1">
                  {i % labelEvery === 0 ? (
                    <span className="absolute left-1/2 top-0 -translate-x-1/2 whitespace-nowrap">
                      {fmtDay(d.date, data.length > 14 ? { month: "short", day: "numeric" } : { weekday: "short", day: "numeric" })}
                    </span>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </figure>
  );
}

/** Tiny inline trend for table rows (one series, no axes). */
export function Sparkline({ values, className }: { values: number[]; className?: string }) {
  const max = Math.max(1, ...values);
  return (
    <div className={cn("flex h-6 items-end gap-px", className)} aria-hidden>
      {values.map((v, i) => (
        <div
          key={i}
          className="min-w-[2px] flex-1 rounded-t-[1px]"
          style={{ height: `${Math.max(v ? 12 : 4, (v / max) * 100)}%`, background: v ? "var(--viz-1)" : "var(--viz-grid)" }}
        />
      ))}
    </div>
  );
}
