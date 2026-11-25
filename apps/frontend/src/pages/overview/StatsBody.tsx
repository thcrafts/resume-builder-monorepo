import { CalendarCheck, Flame, Gauge, Layers, Send, Trophy, XCircle } from "lucide-react";
import type { UserStats } from "../../services/statsService";
import { DailyStackedBars } from "../../components/charts/DailyStackedBars";
import { StatTile } from "../../components/charts/StatTile";
import { dayLabel } from "@/lib/time";
import { BUILD_SERIES, buildSeries, JOB_SERIES } from "./statsHelpers";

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
