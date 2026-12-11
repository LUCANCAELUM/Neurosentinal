const MIN_EVENTS = 5;
const MIN_NIGHTS = 5;
const SHORT_SLEEP = 6.0;
const BLOCKS = ['00-06', '06-12', '12-18', '18-24'];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function parseLocalWallClock(iso) {
  const ms = Date.parse(iso);
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2})/);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]) - 1;
    const day = Number(m[3]);
    const hour = Number(m[4]);
    const jsDay = new Date(Date.UTC(year, month, day)).getUTCDay();
    const weekday = (jsDay + 6) % 7;
    return { ms, hour, weekday };
  }
  const d = new Date(ms);
  return { ms, hour: d.getUTCHours(), weekday: (d.getUTCDay() + 6) % 7 };
}

export function computePatternsAndDecisionSupport(records) {
  const seizures = records.filter((r) => r.kind === 'seizure');
  const activeSeizures = seizures.filter((r) => r.label !== 'not_seizure');
  const sleeps = records.filter((r) => r.kind === 'sleep');
  const auras = records.filter((r) => r.kind === 'aura');
  const meds = new Set(records.filter((r) => r.kind === 'medication').map((r) => String(r.id)));
  const doses = records.filter((r) => r.kind === 'dose' && meds.has(String(r.body?.medication_id)));
  const eegs = records.filter((r) => r.kind === 'eeg');

  const events = activeSeizures
    .map((r) => ({ ...parseLocalWallClock(r.occurred_at), record: r }))
    .sort((a, b) => a.ms - b.ms);

  const out = {
    event_count: events.length,
    enough_events: events.length >= MIN_EVENTS,
    minimum_events: MIN_EVENTS,
  };

  let peakTimeBlock = null;
  let peakWeekday = null;

  if (events.length >= MIN_EVENTS) {
    const byBlock = [0, 0, 0, 0];
    const byDay = [0, 0, 0, 0, 0, 0, 0];
    for (const ev of events) {
      byBlock[Math.floor(ev.hour / 6)] += 1;
      byDay[ev.weekday] += 1;
    }

    const gaps = [];
    let clustersWithin24h = 0;
    const dayMs = 86400 * 1000;
    const h24Ms = 24 * 3600 * 1000;
    for (let i = 1; i < events.length; i++) {
      const diffMs = events[i].ms - events[i - 1].ms;
      gaps.push(diffMs / dayMs);
      if (diffMs <= h24Ms) clustersWithin24h += 1;
    }
    gaps.sort((a, b) => a - b);
    const mid = Math.floor(gaps.length / 2);
    const medianGap = gaps.length % 2 === 1 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;

    out.time_of_day = BLOCKS.map((label, i) => ({ label, count: byBlock[i] }));
    out.day_of_week = DAYS.map((label, i) => ({ label, count: byDay[i] }));
    out.median_gap_days = Math.round(medianGap * 10) / 10;
    out.clusters_within_24h = clustersWithin24h;

    const maxBlockIdx = byBlock.indexOf(Math.max(...byBlock));
    if (byBlock[maxBlockIdx] > 0) {
      peakTimeBlock = {
        label: BLOCKS[maxBlockIdx],
        pct: Math.round((byBlock[maxBlockIdx] / events.length) * 100),
      };
    }
    const maxDayIdx = byDay.indexOf(Math.max(...byDay));
    if (byDay[maxDayIdx] > 0) {
      peakWeekday = {
        label: DAYS[maxDayIdx],
        pct: Math.round((byDay[maxDayIdx] / events.length) * 100),
      };
    }
  }

  // Sleep comparison
  const nights = new Map();
  for (const r of sleeps) {
    nights.set(Date.parse(r.occurred_at), Number(r.body?.hours ?? 0));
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

  // Risk Factor & Pattern Forecasting Support (informational heuristic)
  const now = Date.now();
  const recent48h = now - 48 * 3600 * 1000;
  const recent24h = now - 24 * 3600 * 1000;
  const recent7d = now - 7 * 86400 * 1000;
  const recent30d = now - 30 * 86400 * 1000;

  const factors = [];
  let score = 0;

  const recentEvents7d = events.filter((e) => e.ms >= recent7d);
  let recentCluster = false;
  for (let i = 1; i < recentEvents7d.length; i++) {
    if (recentEvents7d[i].ms - recentEvents7d[i - 1].ms <= h24Ms) {
      recentCluster = true;
      break;
    }
  }
  if (recentCluster) {
    score += 2;
    factors.push('Cluster activity: 2+ events within 24 hours in the past 7 days');
  }

  const shortSleepRecent = sleeps.some(
    (s) => Date.parse(s.occurred_at) >= recent48h && Number(s.body?.hours ?? 24) < SHORT_SLEEP,
  );
  if (shortSleepRecent) {
    score += 1;
    factors.push(`Sleep deficit: under ${SHORT_SLEEP} h logged in the past 48 hours`);
  }

  const missedDoseRecent = doses.some(
    (d) => Date.parse(d.occurred_at) >= recent48h && d.body?.status === 'missed',
  );
  if (missedDoseRecent) {
    score += 2;
    factors.push('Medication gap: missed dose logged in the past 48 hours');
  }

  const recentAura = auras.some((a) => Date.parse(a.occurred_at) >= recent24h);
  if (recentAura) {
    score += 1;
    factors.push('Warning symptom: aura logged in the past 24 hours');
  }

  const events30d = events.filter((e) => e.ms >= recent30d).length;
  const weeklyAvg30d = events30d / 4.28;
  if (recentEvents7d.length >= 2 && recentEvents7d.length > weeklyAvg30d * 1.5) {
    score += 1;
    factors.push(`Frequency shift: ${recentEvents7d.length} events in 7 days vs ${weeklyAvg30d.toFixed(1)}/wk 30-day average`);
  }

  if (peakTimeBlock) {
    factors.push(`Historical peak window: ${peakTimeBlock.label} (${peakTimeBlock.pct}% of logged events)`);
  }
  if (peakWeekday) {
    factors.push(`Historical peak weekday: ${peakWeekday.label} (${peakWeekday.pct}% of logged events)`);
  }

  let level = 'baseline';
  let label = 'Baseline';
  if (records.length === 0) {
    level = 'none';
    label = 'No logged entries yet';
  } else if (score >= 3) {
    level = 'elevated';
    label = 'Elevated risk factors';
  } else if (score >= 1) {
    level = 'moderate';
    label = 'Moderate risk factors';
  } else {
    level = 'baseline';
    label = 'Low recent risk factors';
  }

  out.risk_summary = {
    level,
    label,
    score,
    factors,
    peak_time_block: peakTimeBlock,
    peak_weekday: peakWeekday,
    disclaimer:
      'Decision-support summary based on logged diary triggers and historical time windows. Informational only — not a medical diagnosis or deterministic seizure forecast.',
  };

  // Clinician Diagnostic Support Brief
  const awarenessCounts = { aware: 0, impaired: 0, unknown: 0 };
  const durations = [];
  const labelCounts = { confirmed: 0, suspected: 0, not_seizure: 0, insufficient: 0, unreviewed: 0 };
  let prolongedCount = 0;

  for (const r of seizures) {
    const lbl = r.label ?? 'unreviewed';
    labelCounts[lbl] = (labelCounts[lbl] ?? 0) + 1;
    if (r.label === 'not_seizure') continue;
    const aw = r.body?.awareness ?? 'unknown';
    awarenessCounts[aw] = (awarenessCounts[aw] ?? 0) + 1;
    if (typeof r.body?.duration_seconds === 'number' && Number.isFinite(r.body.duration_seconds)) {
      durations.push(r.body.duration_seconds);
      if (r.body.duration_seconds >= 300) prolongedCount++;
    }
  }
  durations.sort((a, b) => a - b);
  const medianDurationSec =
    durations.length > 0
      ? durations.length % 2 === 1
        ? durations[Math.floor(durations.length / 2)]
        : Math.round((durations[durations.length / 2 - 1] + durations[durations.length / 2]) / 2)
      : null;
  const maxDurationSec = durations.length > 0 ? durations[durations.length - 1] : null;

  const auraMap = new Map();
  for (const a of auras) {
    const sym = a.body?.symptom;
    if (sym) auraMap.set(sym, (auraMap.get(sym) ?? 0) + 1);
  }
  const topAuras = Array.from(auraMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([symptom, count]) => ({ symptom, count }));

  const doses30d = doses.filter((d) => Date.parse(d.occurred_at) >= recent30d);
  const taken30d = doses30d.filter((d) => d.body?.status === 'taken').length;
  const adherencePct = doses30d.length > 0 ? Math.round((taken30d / doses30d.length) * 100) : null;

  const eegHighlights = eegs.slice(0, 5).map((r) => {
    const flags = [];
    for (const ch of r.body?.channels ?? []) {
      if (ch.screening_flags?.length) {
        flags.push(`${ch.name}: ${ch.screening_flags.join('; ')}`);
      }
    }
    if (typeof r.body?.asymmetry_pct === 'number' && r.body.asymmetry_pct > 35) {
      flags.push(`Inter-channel power asymmetry ${r.body.asymmetry_pct}%`);
    }
    return {
      filename: r.body?.filename ?? 'EEG recording',
      occurred_at: r.occurred_at,
      seconds: r.body?.seconds,
      flags,
    };
  });

  // Semiology clues to aid clinician differential review
  const clinicalClues = [];
  if (awarenessCounts.aware > 0 && topAuras.length > 0) {
    clinicalClues.push('Preserved-awareness events with reported auras — review for focal-onset semiology.');
  }
  if (awarenessCounts.impaired > 0) {
    clinicalClues.push(`Impaired awareness reported in ${awarenessCounts.impaired} of ${activeSeizures.length} logged event(s).`);
  }
  if (prolongedCount > 0) {
    clinicalClues.push(`${prolongedCount} prolonged event(s) >= 5 minutes logged — review emergency action plan.`);
  }
  if (eegHighlights.some((e) => e.flags.length > 0)) {
    clinicalClues.push('Imported EEG recording(s) contain automated spectral slowing, sharp transient, or asymmetry screening flags for specialist interpretation.');
  }
  if (out.sleep.enough_data && groups.short.nights > 0 && groups.other.nights > 0) {
    const shortRate = groups.short.with_event / groups.short.nights;
    const otherRate = groups.other.with_event / groups.other.nights;
    if (shortRate > otherRate * 1.5) {
      clinicalClues.push('Higher event proportion following nights under 6 h sleep — sleep-deprivation sensitivity candidate.');
    }
  }

  out.diagnostic_brief = {
    total_seizures_logged: seizures.length,
    active_events: activeSeizures.length,
    labels: labelCounts,
    awareness: awarenessCounts,
    median_duration_sec: medianDurationSec,
    max_duration_sec: maxDurationSec,
    top_auras: topAuras,
    doses_30d_total: doses30d.length,
    doses_30d_taken: taken30d,
    adherence_pct: adherencePct,
    eeg_highlights: eegHighlights,
    clinical_clues: clinicalClues,
    note: 'Decision-support summary prepared to assist licensed clinicians in evaluation and diagnosis. Automated clues and EEG flags do not establish a medical diagnosis.',
  };

  return out;
}
