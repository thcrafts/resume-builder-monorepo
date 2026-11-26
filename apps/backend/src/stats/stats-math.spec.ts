import { collectorLiveness } from './stats.service';
import { safeTimeZone, statsQuerySchema } from './stats.dto';
import {
  addDays,
  currentStreak,
  dateInZone,
  dateRange,
  utcCoverage,
} from './stats-math';

describe('stats date math', () => {
  it('maps an instant to the local calendar day', () => {
    const instant = new Date('2026-11-25T03:30:00Z');
    expect(dateInZone(instant, 'UTC')).toBe('2026-11-25');
    expect(dateInZone(instant, 'America/Los_Angeles')).toBe('2026-11-24');
    expect(dateInZone(instant, 'Asia/Tokyo')).toBe('2026-11-25');
  });

  it('builds inclusive ranges across month ends', () => {
    expect(dateRange('2026-11-29', '2026-12-02')).toEqual([
      '2026-11-29',
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
    ]);
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('covers every timezone with the UTC query window', () => {
    const { start, end } = utcCoverage('2026-11-25', '2026-11-25');
    // Kiritimati (UTC+14) midnight and Baker Island (UTC-12) end of day are inside.
    expect(start <= new Date('2026-11-24T10:00:00Z')).toBe(true);
    expect(end >= new Date('2026-11-26T12:00:00Z')).toBe(true);
  });

  it('computes the current streak, tolerating an empty today', () => {
    const active = new Set(['2026-11-22', '2026-11-23', '2026-11-24']);
    expect(currentStreak(active, '2026-11-25')).toBe(3);
    expect(
      currentStreak(new Set([...active, '2026-11-25']), '2026-11-25'),
    ).toBe(4);
    expect(currentStreak(new Set(['2026-11-20']), '2026-11-25')).toBe(0);
  });
});

describe('stats query', () => {
  it('falls back to UTC for invalid timezones', () => {
    expect(safeTimeZone('Not/AZone')).toBe('UTC');
    expect(safeTimeZone(undefined)).toBe('UTC');
    expect(safeTimeZone('Europe/Berlin')).toBe('Europe/Berlin');
  });

  it('validates the range', () => {
    expect(
      statsQuerySchema.parse({
        from: '2026-11-01',
        to: '2026-11-25',
        tz: 'UTC',
      }).tz,
    ).toBe('UTC');
    expect(() =>
      statsQuerySchema.parse({ from: '2026-11-26', to: '2026-11-25' }),
    ).toThrow();
    expect(() =>
      statsQuerySchema.parse({ from: '2024-01-01', to: '2026-01-01' }),
    ).toThrow();
  });
});

describe('collectorLiveness', () => {
  const now = Date.parse('2026-11-25T12:00:00Z');
  const ago = (ms: number) => new Date(now - ms);

  it('is running while progress heartbeats are fresh', () => {
    const r = collectorLiveness(
      {
        status: 'running',
        startedAt: ago(3_600_000),
        lastProgressAt: ago(30_000),
      },
      now,
    );
    expect(r).toMatchObject({ running: true, stale: false });
  });

  it('treats a silent "running" session as not running (killed process)', () => {
    const r = collectorLiveness(
      {
        status: 'running',
        startedAt: ago(9e6),
        lastProgressAt: ago(4 * 3600_000),
      },
      now,
    );
    expect(r).toMatchObject({ running: false, stale: true });
  });

  it('a recently stopped service is not stale; an old one is', () => {
    expect(
      collectorLiveness({ status: 'stopped', finishedAt: ago(3600_000) }, now)
        .stale,
    ).toBe(false);
    expect(
      collectorLiveness(
        { status: 'interrupted', finishedAt: ago(5 * 3600_000) },
        now,
      ).stale,
    ).toBe(true);
    expect(collectorLiveness(null, now).stale).toBe(true);
  });
});
