import * as React from "react";
import { Link } from "react-router";
import { CalendarCheck, Flame, Gauge, Layers, Plus, Send, Trophy, XCircle } from "lucide-react";
import { localDayString, shiftDay } from "../../services/jobService";
import { getMyStats, type UserStats } from "../../services/statsService";
import { DailyStackedBars } from "../../components/charts/DailyStackedBars";
import { RangePicker, StatTile, type RangePreset } from "../../components/charts/StatTile";
import { readStored, writeStored } from "@/lib/storage";
import { dayLabel } from "@/lib/time";
import { Button } from "../../components/ui/button";
import { Alert, Spinner } from "../../components/ui/misc";

const RANGE_KEY = "overview.range";

export function useStatsRange(key: string) {
  const [range, setRange] = React.useState<RangePreset>(() => readStored<RangePreset>(key, 30));
  React.useEffect(() => writeStored(key, range), [key, range]);
  const to = localDayString();
  const from = shiftDay(to, -(range - 1));
  return { range, setRange, from, to };
}

export function buildSeries(daily: UserStats["daily"]) {
  return {
    builds: daily.map((d) => ({
      date: d.date,
      values: { built: d.completed + d.inProgress, failed: d.failed },
    })),
    jobs: daily.map((d) => ({ date: d.date, values: { applied: d.applied, rejected: d.rejected } })),
  };
}

export const BUILD_SERIES = [
  { key: "built", label: "Built", color: "var(--viz-1)" },
  { key: "failed", label: "Generation failed", color: "var(--viz-fail)" },
];
export const JOB_SERIES = [
  { key: "applied", label: "Applied", color: "var(--viz-1)" },
  { key: "rejected", label: "Marked failed", color: "var(--viz-fail)" },
];

export function StatsBody({ stats }: { stats: UserStats }) {
  const { kpis, summary } = stats;
  const series = buildSeries(stats.daily);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatTile accent label="Today" icon={CalendarCheck} value={kpis.today} hint={`${kpis.appliedToday} job${kpis.appliedToday === 1 ? "" : "s"} applied`} />
        <StatTile label="Last 7 days" icon={Layers} value={kpis.last7Days} />
        <StatTile label="Last 30 days" icon={Layers} value={kpis.last30Days} />
        <StatTile label="Streak" icon={Flame} value={kpis.streak} hint={kpis.streak === 1 ? "day" : "days in a row"} />
        <StatTile label="All time" icon={Trophy} value={kpis.allTime} />
        <StatTile
          label="Failure rate"
          icon={Gauge}
          value={`${summary.failureRate}%`}
          hint={`${summary.failed} of ${summary.total} in range`}
        />
      </div>

      <DailyStackedBars
        title="Resumes built per day"
        subtitle={`${summary.total} in range · ${summary.avgPerActiveDay} per active day${
          summary.bestDay ? ` · best ${dayLabel(summary.bestDay.date)} (${summary.bestDay.total})` : ""
        }`}
        data={series.builds}
        series={BUILD_SERIES}
      />

      <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        <DailyStackedBars
          title="Job applications per day"
          subtitle="From the job board: applied (by date applied) and marked failed (by date marked)"
          data={series.jobs}
          series={JOB_SERIES}
          height={160}
        />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-1">
          <StatTile label="Applied in range" icon={Send} value={summary.applied} />
          <StatTile
            label="Marked failed"
            icon={XCircle}
            value={summary.rejected}
            hint={summary.applied ? `${Math.round((summary.rejected / summary.applied) * 100)}% of applied` : undefined}
          />
        </div>
      </div>
    </div>
  );
}

const Overview: React.FC = () => {
  const { range, setRange, from, to } = useStatsRange(RANGE_KEY);
  const [stats, setStats] = React.useState<UserStats | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    setError(null);
    getMyStats(from, to)
      .then((s) => !cancelled && setStats(s))
      .catch(() => !cancelled && setError("Could not load your stats."));
    return () => {
      cancelled = true;
    };
  }, [from, to]);

  return (
    <div className="mx-auto max-w-[1200px] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold">Overview</h1>
          <p className="text-sm text-muted-foreground">How many resumes you build each day.</p>
        </div>
        <div className="flex items-center gap-2">
          <RangePicker value={range} onChange={setRange} />
          <Link to="/resumes/new">
            <Button type="button" size="sm">
              <Plus className="h-4 w-4" />
              Generate
            </Button>
          </Link>
        </div>
      </div>
      {error ? <Alert variant="destructive">{error}</Alert> : null}
      {stats ? (
        <StatsBody stats={stats} />
      ) : !error ? (
        <div className="flex min-h-[40vh] items-center justify-center">
          <Spinner className="h-8 w-8" />
        </div>
      ) : null}
    </div>
  );
};

export default Overview;
