const MIN_EVENTS = 5;
const MIN_NIGHTS = 5;
const SHORT_SLEEP = 6.0;
const BLOCKS = ['00-06', '06-12', '12-18', '18-24'];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export interface PatternRecord {
  occurred_at: string;
  label?: string | null;
  body: Record<string, unknown>;
}

/**
 * Extract local wall-clock hour and Monday-based weekday (0=Mon .. 6=Sun)
 * directly from an ISO-8601 timestamp string so timezone offsets are respected.
 */
function parseLocalWallClock(iso: string): { ms: number; hour: number; weekday: number } {
  const ms = Date.parse(iso);
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2})/);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]) - 1;
    const day = Number(m[3]);
    const hour = Number(m[4]);
    const jsDay = new Date(Date.UTC(year, month, day)).getUTCDay(); // 0=Sun..6=Sat
    const weekday = (jsDay + 6) % 7; // 0=Mon..6=Sun
    return { ms, hour, weekday };
  }
  const d = new Date(ms);
  return { ms, hour: d.getUTCHours(), weekday: (d.getUTCDay() + 6) % 7 };
}

export function analysePatterns(seizures: PatternRecord[], sleeps: PatternRecord[]) {
  const events = seizures
    .filter((r) => r.label !== 'not_seizure')
    .map((r) => parseLocalWallClock(r.occurred_at))
    .sort((a, b) => a.ms - b.ms);

  const out: Record<string, unknown> = {
    event_count: events.length,
    enough_events: events.length >= MIN_EVENTS,
    minimum_events: MIN_EVENTS,
  };

  if (events.length >= MIN_EVENTS) {
    const byBlock = [0, 0, 0, 0];
    const byDay = [0, 0, 0, 0, 0, 0, 0];
    for (const ev of events) {
      byBlock[Math.floor(ev.hour / 6)] += 1;
      byDay[ev.weekday] += 1;
    }

    const gaps: number[] = [];
    let clustersWithin24h = 0;
    const dayMs = 86400 * 1000;
    const h24Ms = 24 * 3600 * 1000;
    for (let i = 1; i < events.length; i++) {
      const diffMs = events[i].ms - events[i - 1].ms;
      gaps.push(diffMs / dayMs);
      if (diffMs <= h24Ms) {
        clustersWithin24h += 1;
      }
    }
    gaps.sort((a, b) => a - b);
    const mid = Math.floor(gaps.length / 2);
    const medianGap = gaps.length % 2 === 1 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;

    out.time_of_day = BLOCKS.map((label, i) => ({ label, count: byBlock[i] }));
    out.day_of_week = DAYS.map((label, i) => ({ label, count: byDay[i] }));
    out.median_gap_days = Math.round(medianGap * 10) / 10;
    out.clusters_within_24h = clustersWithin24h;
  }

  const nights = new Map<number, number>();
  for (const r of sleeps) {
    const ms = Date.parse(r.occurred_at);
    const hours = Number(r.body?.hours ?? 0);
    nights.set(ms, hours);
  }

  const groups = {
    short: { with_event: 0, nights: 0 },
    other: { with_event: 0, nights: 0 },
  };

  const h24Ms = 24 * 3600 * 1000;
  for (const [wokeMs, hours] of nights.entries()) {
    const grp = hours < SHORT_SLEEP ? groups.short : groups.other;
    grp.nights += 1;
    if (events.some((ev) => ev.ms >= wokeMs && ev.ms < wokeMs + h24Ms)) {
      grp.with_event += 1;
    }
  }

  out.sleep = {
    threshold_hours: SHORT_SLEEP,
    minimum_nights: MIN_NIGHTS,
    enough_data: groups.short.nights >= MIN_NIGHTS && groups.other.nights >= MIN_NIGHTS,
    short: groups.short,
    other: groups.other,
  };

  return out;
}
