import * as React from "react";
import { CalendarDays, CircleDollarSign, Gem, PiggyBank, Receipt, Wallet } from "lucide-react";
import type { FinanceReport as Finance } from "../../services/statsService";
import type { OpenRouterKeyUsage } from "../../services/userService";
import { DailyStackedBars } from "../../components/charts/DailyStackedBars";
import { StatTile } from "../../components/charts/StatTile";
import { usd } from "@/lib/money";

const COST_SERIES = [
  { key: "normal", label: "Resumes · Normal", color: "var(--viz-1)" },
  { key: "optimized", label: "Resumes · Optimization", color: "var(--viz-2)" },
  { key: "other", label: "Cover letters, answers, job pages", color: "var(--viz-3)" },
];

const PURPOSE_LABEL: Record<string, string> = {
  resume: "Resumes",
  "cover-letter": "Cover letters",
  questions: "Answers",
  "job-extract": "Job pages",
  other: "Other",
};

const tokens = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n);

function ShareTable({
  title,
  rows,
  total,
}: {
  title: string;
  rows: Array<{ key: string; label: string; title?: string; calls: number; cost: number }>;
  total: number;
}) {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <div className="mb-2 text-sm font-semibold">{title}</div>
      {rows.length === 0 ? (
        <div className="py-6 text-center text-xs text-muted-foreground">No AI calls in this range</div>
      ) : (
        <table className="w-full table-fixed text-xs">
          <thead className="text-muted-foreground">
            <tr>
              <th className="py-1 text-left font-medium">Name</th>
              <th className="w-10 py-1 text-right font-medium">Calls</th>
              <th className="w-16 py-1 text-right font-medium">Cost</th>
              <th className="w-20 py-1 pl-2 text-left font-medium">Share</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {rows.map((r) => {
              const share = total ? r.cost / total : 0;
              return (
                <tr key={r.key} className="border-t border-border">
                  <td className="truncate py-1.5 pr-2" title={r.title ?? r.label}>
                    {r.label}
                  </td>
                  <td className="py-1.5 text-right">{r.calls.toLocaleString()}</td>
                  <td className="py-1.5 text-right font-semibold">{usd(r.cost)}</td>
                  <td className="py-1.5 pl-2">
                    <div className="flex items-center gap-1.5">
                      <div className="h-1.5 flex-1 rounded-full bg-viz-grid">
                        <div className="h-1.5 rounded-full bg-viz-1" style={{ width: `${Math.max(2, share * 100)}%` }} />
                      </div>
                      <span className="w-7 text-right text-muted-foreground">{Math.round(share * 100)}%</span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

function ModeComparison({ byMode }: { byMode: Finance["byMode"] }) {
  const normal = byMode.find((m) => m.mode === "normal");
  const optimized = byMode.find((m) => m.mode === "optimized");
  const savings =
    normal?.avgPerResume && optimized?.avgPerResume
      ? Math.round((1 - optimized.avgPerResume / normal.avgPerResume) * 100)
      : null;
  const Row = ({ icon: Icon, label, m }: { icon: React.ElementType; label: string; m?: Finance["byMode"][number] }) => (
    <div className="flex items-center gap-3 rounded-md border border-border px-3 py-2">
      <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <div className="text-xs font-medium">{label}</div>
        <div className="text-[11px] text-muted-foreground">
          {m?.resumes ? `${m.resumes} resume${m.resumes === 1 ? "" : "s"} · ${usd(m.cost)} total` : "no resumes in range"}
        </div>
      </div>
      <div className="text-right">
        <div className="text-lg font-bold tabular-nums leading-none">{m?.resumes ? usd(m.avgPerResume) : "—"}</div>
        <div className="text-[10px] text-muted-foreground">per resume</div>
      </div>
    </div>
  );
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <div className="mb-2 text-sm font-semibold">Cost per resume by mode</div>
      <div className="space-y-2">
        <Row icon={Gem} label="Normal" m={normal} />
        <Row icon={PiggyBank} label="Optimization" m={optimized} />
      </div>
      <div className="mt-2 text-xs text-muted-foreground">
        {savings !== null
          ? `Optimization costs ${savings > 0 ? `${savings}% less` : `${-savings}% more`} per resume in this range.`
          : "Switch modes in Profile → Settings or on the Generate panel."}
      </div>
    </div>
  );
}

/**
 * Money spent on OpenRouter. The ledger is the app's own record (one row per
 * billed call, with OpenRouter's reported cost); the key card is OpenRouter's
 * own total for the key, which also counts use outside this app.
 */
export function FinanceReport({
  finance,
  keyUsage,
  showKey = true,
}: {
  finance: Finance;
  keyUsage?: OpenRouterKeyUsage | null;
  /** Hide the per-key balance (admin view of everyone). */
  showKey?: boolean;
}) {
  const { totals, kpis } = finance;
  const resumes = finance.byMode.reduce((n, m) => n + m.resumes, 0);
  const resumeCost = finance.byMode.reduce((n, m) => n + m.cost, 0);
  const remaining = keyUsage?.credits
    ? keyUsage.credits.totalCredits - keyUsage.credits.totalUsage
    : keyUsage?.limitRemaining ?? null;

  return (
    <section className="space-y-4" aria-labelledby="finance-title">
      <div>
        <h2 id="finance-title" className="text-xl font-bold">
          Financial report
        </h2>
        <p className="text-sm text-muted-foreground">
          OpenRouter spend on AI calls made by this app, as billed per call.
          {totals.estimatedShare > 0
            ? ` ${Math.round(totals.estimatedShare * 100)}% of it is estimated from model prices.`
            : ""}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatTile
          accent
          label="Spent in range"
          icon={CircleDollarSign}
          value={usd(totals.cost)}
          hint={`${totals.calls.toLocaleString()} calls · ${tokens(totals.promptTokens + totals.completionTokens)} tokens`}
        />
        <StatTile label="Today" icon={CalendarDays} value={usd(kpis.today)} hint={`${usd(kpis.last7Days)} last 7 days`} />
        <StatTile label="Last 30 days" icon={Receipt} value={usd(kpis.last30Days)} hint={`${usd(kpis.allTime)} all time`} />
        <StatTile
          label="Avg per resume"
          icon={Gem}
          value={resumes ? usd(resumeCost / resumes) : "—"}
          hint={resumes ? `${resumes} AI resume${resumes === 1 ? "" : "s"} in range` : "no AI resumes in range"}
        />
        {showKey ? (
          <StatTile
            label="OpenRouter balance"
            icon={Wallet}
            value={remaining !== null ? usd(remaining) : keyUsage ? "No limit" : "—"}
            hint={
              keyUsage
                ? `Key: ${usd(keyUsage.usageMonthly)} this month · ${usd(keyUsage.usage)} total`
                : "Add an OpenRouter key in Profile"
            }
          />
        ) : null}
      </div>

      <DailyStackedBars
        title="AI spend per day"
        subtitle={`${usd(totals.cost)} in range`}
        data={finance.daily.map((d) => ({
          date: d.date,
          values: { normal: d.normal, optimized: d.optimized, other: d.other },
        }))}
        series={COST_SERIES}
        format={usd}
        height={180}
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <ModeComparison byMode={finance.byMode} />
        <ShareTable
          title="By model"
          total={totals.cost}
          rows={finance.byModel.map((m) => ({
            key: m.model,
            label: m.model.slice(m.model.indexOf("/") + 1),
            title: m.model,
            calls: m.calls,
            cost: m.cost,
          }))}
        />
        <ShareTable
          title="By use"
          total={totals.cost}
          rows={finance.byPurpose.map((p) => ({
            key: p.purpose,
            label: PURPOSE_LABEL[p.purpose] ?? p.purpose,
            calls: p.calls,
            cost: p.cost,
          }))}
        />
      </div>
    </section>
  );
}
