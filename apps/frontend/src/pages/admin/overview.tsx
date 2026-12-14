import * as React from "react";
import { Navigate, useLocation, useOutletContext } from "react-router";
import { Activity, ArrowDownUp, Database, Search, Server, ShieldCheck, Users, X } from "lucide-react";
import { PageHeader } from "../../components/layout/PageHeader";
import { cn } from "@/lib/utils";
import { relativeTime } from "@/lib/time";
import type { ProtectedLayoutContext } from "../../components/common/ProtectedLayout";
import {
  getAdminOverview,
  getAdminUserStats,
  type AdminOverview,
  type AdminUserRow,
  type UserStats,
} from "../../services/statsService";
import { DailyStackedBars, Sparkline } from "../../components/charts/DailyStackedBars";
import { RangePicker, StatTile } from "../../components/charts/StatTile";
import { Alert, Spinner } from "../../components/ui/misc";
import { StatsBody } from "../overview/StatsBody";
import { FinanceReport } from "../overview/FinanceReport";
import { usd } from "@/lib/money";
import { BUILD_SERIES, buildSeries, useStatsRange } from "../overview/statsHelpers";

type SortKey = "today" | "total" | "lastBuildAt" | "failureRate" | "applied" | "cost";

const STATUS_LABEL: Record<string, string> = {
  running: "Running",
  completed: "Finished",
  stopped: "Stopped",
  interrupted: "Interrupted",
  crashed: "Crashed",
};

function CollectorCard({ c }: { c: AdminOverview["collector"] }) {
  const run = c.lastRun;
  const cov = run?.coverage;
  const badge = !c.typesenseUp
    ? { text: "Search offline", tone: "warn" }
    : c.running
      ? { text: run?.network?.status === "recovering" ? "Catching up" : run?.network?.status === "paused" ? "Network paused" : "Running", tone: "ok" }
      : c.stale
        ? { text: "Not running", tone: "warn" }
        : { text: "Idle", tone: "muted" };
  const session = run?.startedAt
    ? `${STATUS_LABEL[run.status ?? ""] ?? run.status} · started ${relativeTime(run.startedAt)}${
        run.finishedAt && !c.running ? `, ended ${relativeTime(run.finishedAt)}` : ""
      }`
    : "never";
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
        <Server className="h-4 w-4" />
        Job collector
        <span
          className={cn(
            "ml-auto inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold",
            badge.tone === "ok" && "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
            badge.tone === "warn" && "bg-amber-500/15 text-amber-700 dark:text-amber-300",
            badge.tone === "muted" && "bg-muted text-muted-foreground",
          )}
        >
          <Activity className="h-3 w-3" />
          {badge.text}
        </span>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
        <dt className="text-muted-foreground">Jobs posted today</dt>
        <dd className="text-right font-semibold tabular-nums">{c.jobsToday}</dd>
        <dt className="text-muted-foreground">Jobs stored</dt>
        <dd className="text-right font-semibold tabular-nums">{c.totalJobs.toLocaleString()}</dd>
        <dt className="text-muted-foreground">Last session</dt>
        <dd className="text-right">{session}</dd>
        <dt className="text-muted-foreground">Boards scanned (session)</dt>
        <dd className="text-right tabular-nums">{(run?.boardsChecked ?? 0).toLocaleString()}</dd>
        <dt className="text-muted-foreground">Detail calls skipped</dt>
        <dd className="text-right tabular-nums" title="Jobs already stored are not fetched again">
          {(run?.detailsSkipped ?? 0).toLocaleString()}
        </dd>
        <dt className="text-muted-foreground">Coverage</dt>
        <dd className="text-right tabular-nums" title="Boards scanned at least once / all boards">
          {cov ? `${(cov.boardsScannedEver ?? 0).toLocaleString()} / ${(cov.boardsTotal ?? 0).toLocaleString()}` : "—"}
        </dd>
        <dt className="text-muted-foreground">Due now · hot boards</dt>
        <dd className="text-right tabular-nums">
          {cov ? `${(cov.boardsDue ?? 0).toLocaleString()} · ${(cov.hotBoards ?? 0).toLocaleString()}` : "—"}
        </dd>
        <dt className="text-muted-foreground">Oldest checkpoint</dt>
        <dd className="text-right">{cov?.oldestCheckpoint ? relativeTime(cov.oldestCheckpoint) : "—"}</dd>
        <dt className="text-muted-foreground">Errors (session)</dt>
        <dd className="text-right tabular-nums">{run?.errors ?? 0}</dd>
      </dl>
    </div>
  );
}

function MonthlyReviewCard({ report }: { report: NonNullable<AdminOverview["collector"]["monthlyReview"]> }) {
  const rows: [string, number | string][] = [
    ["Sources checked", report.sourcesChecked],
    ["Candidate boards checked", report.boardsChecked],
    ["Boards verified and added", report.boardsAdded],
    ["New unique matching jobs", report.matchingJobs],
    ["Jobs recovered this month", report.network.recoveredJobs ?? 0],
    ["Incomplete candidate boards", report.incompleteBoards],
    ["Recovery scans pending", report.pendingRecoveryBoards ?? 0],
    ["Recovery gaps", report.recoveryGaps ?? 0],
    ["Network requests", report.network.requests ?? 0],
    ["Unchanged responses", report.network.notModified ?? 0],
    ["Data downloaded", `${((report.network.bytes ?? 0) / 1_000_000).toLocaleString(undefined, { maximumFractionDigits: 2 })} MB`],
  ];
  return (
    <section id="monthly-collector-review" className="scroll-mt-4 rounded-lg border border-border bg-card p-4">
      <h2 className="text-sm font-semibold">Monthly job board review · {report.month}</h2>
      <p className="mb-2 text-xs text-muted-foreground">
        {report.status === "gaps" ? "Completed with gaps" : "Complete"} · {new Date(report.completedAt).toLocaleString()}
      </p>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
        {rows.map(([label, value]) => (
          <React.Fragment key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right tabular-nums">{value.toLocaleString()}</dd>
          </React.Fragment>
        ))}
      </dl>
      {report.sourceFailures.length > 0 ? (
        <ul className="mt-2 list-disc pl-4 text-xs">
          {report.sourceFailures.map((failure) => <li key={failure}>{failure}</li>)}
        </ul>
      ) : null}
      {report.himalayasCoverageGap ? (
        <p className="mt-2 text-xs">Himalayas reached its page limit. Some older listings may be missing.</p>
      ) : null}
    </section>
  );
}

function UserDrawer({
  user,
  from,
  to,
  onClose,
}: {
  user: AdminUserRow;
  from: string;
  to: string;
  onClose: () => void;
}) {
  const [stats, setStats] = React.useState<UserStats | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    getAdminUserStats(user._id, from, to)
      .then((s) => !cancelled && setStats(s))
      .catch(() => !cancelled && setError("Could not load this user's stats."));
    return () => {
      cancelled = true;
    };
  }, [user._id, from, to]);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button type="button" aria-label="Close" className="absolute inset-0 bg-black/40" onClick={onClose} />
      <aside className="relative h-full w-full max-w-3xl overflow-y-auto border-l border-border bg-background p-5 shadow-2xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold">{user.name}</h2>
            <p className="text-sm text-muted-foreground">{user.email}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1.5 hover:bg-accent">
            <X className="h-5 w-5" />
          </button>
        </div>
        {error ? <Alert variant="destructive">{error}</Alert> : stats ? (
          <div className="space-y-6">
            <StatsBody stats={stats} />
            <FinanceReport finance={stats.finance} showKey={false} />
          </div>
        ) : <Spinner className="mx-auto mt-20 h-8 w-8" />}
      </aside>
    </div>
  );
}

const AdminOverviewPage: React.FC = () => {
  const { user } = useOutletContext<ProtectedLayoutContext>();
  const { range, setRange, from, to } = useStatsRange("adminOverview.range");
  const [data, setData] = React.useState<AdminOverview | null>(null);
  const { hash } = useLocation();
  React.useEffect(() => {
    if (data?.collector.monthlyReview && hash === "#monthly-collector-review") {
      document.getElementById("monthly-collector-review")?.scrollIntoView();
    }
  }, [data, hash]);
  const [error, setError] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState("");
  const [sort, setSort] = React.useState<{ key: SortKey; desc: boolean }>({ key: "total", desc: true });
  const [selected, setSelected] = React.useState<AdminUserRow | null>(null);

  React.useEffect(() => {
    if (!user.isSuperAdmin) return;
    let cancelled = false;
    setError(null);
    getAdminOverview(from, to)
      .then((d) => !cancelled && setData(d))
      .catch(() => !cancelled && setError("Could not load the overview."));
    return () => {
      cancelled = true;
    };
  }, [from, to, user.isSuperAdmin]);

  const rows = React.useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    const value = (u: AdminUserRow): number => {
      switch (sort.key) {
        case "today":
          return u.today;
        case "lastBuildAt":
          return u.lastBuildAt ? new Date(u.lastBuildAt).getTime() : 0;
        case "failureRate":
          return u.summary.failureRate;
        case "applied":
          return u.summary.applied;
        case "cost":
          return u.cost;
        default:
          return u.summary.total;
      }
    };
    return data.users
      .filter((u) => !q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q))
      .sort((a, b) => (sort.desc ? value(b) - value(a) : value(a) - value(b)));
  }, [data, query, sort]);

  if (!user.isSuperAdmin) return <Navigate to="/overview" replace />;

  const SortHeader = ({ k, label, className }: { k: SortKey; label: string; className?: string }) => (
    <th className={cn("px-3 py-2 font-medium", className)}>
      <button
        type="button"
        onClick={() => setSort((s) => ({ key: k, desc: s.key === k ? !s.desc : true }))}
        className={cn("inline-flex items-center gap-1 hover:text-foreground", sort.key === k && "text-foreground")}
      >
        {label}
        <ArrowDownUp className="h-3 w-3" />
      </button>
    </th>
  );

  return (
    <div className="mx-auto max-w-[1300px] space-y-4">
      <PageHeader
        icon={ShieldCheck}
        title="All users"
        subtitle="Resume build activity and AI spend across every account."
        actions={<RangePicker value={range} onChange={setRange} />}
      />
      {error ? <Alert variant="destructive">{error}</Alert> : null}
      {!data ? (
        !error ? (
          <div className="flex min-h-[40vh] items-center justify-center">
            <Spinner className="h-8 w-8" />
          </div>
        ) : null
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-[1fr_1fr_1fr_1.4fr]">
            <StatTile accent label="Resumes in range" icon={Database} value={data.summary.total} hint={`${data.summary.avgPerActiveDay} per active day`} />
            <StatTile label="Active users" icon={Users} value={`${data.summary.activeUsers} / ${data.summary.users}`} hint="built at least one resume" />
            <StatTile
              label="Jobs applied · AI spend"
              value={data.summary.applied}
              hint={`${data.summary.rejected} marked failed · ${usd(data.finance.totals.cost)} OpenRouter in range`}
            />
            <CollectorCard c={data.collector} />
            {data.collector.monthlyReview ? <MonthlyReviewCard report={data.collector.monthlyReview} /> : null}
          </div>

          <DailyStackedBars title="Resumes built per day — all users" data={buildSeries(data.daily).builds} series={BUILD_SERIES} />

          <div className="overflow-hidden rounded-lg border border-border bg-card">
            <div className="flex items-center gap-2 border-b border-border px-3 py-2">
              <Search className="h-4 w-4 text-muted-foreground" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter users by name or email"
                aria-label="Filter users"
                className="h-8 flex-1 bg-transparent text-sm focus-visible:outline-none"
              />
              <span className="text-xs text-muted-foreground">{rows.length} users</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[840px] text-sm">
                <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">User</th>
                    <SortHeader k="today" label="Today" className="text-right" />
                    <SortHeader k="total" label="In range" className="text-right" />
                    <th className="px-3 py-2 font-medium">Daily trend</th>
                    <SortHeader k="failureRate" label="Failed %" className="text-right" />
                    <SortHeader k="applied" label="Applied" className="text-right" />
                    <SortHeader k="cost" label="AI cost" className="text-right" />
                    <SortHeader k="lastBuildAt" label="Last build" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((u) => (
                    <tr key={u._id} className="cursor-pointer hover:bg-accent/60" onClick={() => setSelected(u)}>
                      <td className="px-3 py-2">
                        <div className="font-medium">
                          {u.name}
                          {u.role === "admin" ? <span className="ml-1.5 rounded bg-muted px-1 text-[10px] text-muted-foreground">admin</span> : null}
                        </div>
                        <div className="text-xs text-muted-foreground">{u.email}</div>
                      </td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">{u.today}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{u.summary.total}</td>
                      <td className="w-[180px] px-3 py-2">
                        <Sparkline values={u.daily} />
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{u.summary.total ? `${u.summary.failureRate}%` : "—"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{u.summary.applied}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{u.cost ? usd(u.cost) : "—"}</td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">
                        {u.lastBuildAt ? relativeTime(u.lastBuildAt) : "never"}
                        <span className="ml-1 text-[10px]">({u.allTime} total)</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <FinanceReport finance={data.finance} showKey={false} />
        </>
      )}
      {selected ? <UserDrawer user={selected} from={from} to={to} onClose={() => setSelected(null)} /> : null}
    </div>
  );
};

export default AdminOverviewPage;
