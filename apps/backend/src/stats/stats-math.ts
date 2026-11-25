/** Pure date helpers for per-day stats (kept separate for unit tests). */

export interface DayCounts {
  date: string;
  total: number;
  completed: number;
  failed: number;
  inProgress: number;
  ai: number;
  manual: number;
  applied: number;
  rejected: number;
}

export const emptyDay = (date: string): DayCounts => ({
  date,
  total: 0,
  completed: 0,
  failed: 0,
  inProgress: 0,
  ai: 0,
  manual: 0,
  applied: 0,
  rejected: 0,
});

/** Calendar date (YYYY-MM-DD) of `instant` in `timeZone`. */
export function dateInZone(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Inclusive list of dates from..to. */
export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/**
 * UTC bounds that safely cover [from, to] in any timezone (±14h). Results are
 * then grouped by local date and trimmed to the requested days.
 */
export function utcCoverage(
  from: string,
  to: string,
): { start: Date; end: Date } {
  return {
    start: new Date(`${addDays(from, -1)}T00:00:00Z`),
    end: new Date(`${addDays(to, 2)}T00:00:00Z`),
  };
}

/** Consecutive days with at least one resume, ending today (or yesterday if today is empty). */
export function currentStreak(activeDates: Set<string>, today: string): number {
  let day = activeDates.has(today) ? today : addDays(today, -1);
  let streak = 0;
  while (activeDates.has(day)) {
    streak++;
    day = addDays(day, -1);
  }
  return streak;
}
