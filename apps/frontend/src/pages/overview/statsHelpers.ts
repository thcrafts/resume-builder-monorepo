import * as React from "react";
import { localDayString, shiftDay } from "../../services/jobService";
import type { UserStats } from "../../services/statsService";
import type { RangePreset } from "../../components/charts/StatTile";
import { readStored, writeStored } from "@/lib/storage";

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
