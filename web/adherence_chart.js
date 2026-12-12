// Detailed Medication Adherence Analytics Engine & Interactive Trends Visualizer
// Computes weekly/monthly intake trends, missed dose patterns, time-of-day vulnerabilities, and clinical adherence KPIs

const DAY_MS = 86400 * 1000;
const WEEK_MS = 7 * DAY_MS;

/**
 * Generates realistic synthetic 60-day adherence dataset for interactive preview
 */
export function buildSampleAdherenceData() {
  const now = Date.now();
  const records = [];
  const meds = [
    { id: 'demo_med_keppra', name: 'Levetiracetam (Keppra)', dose: '500 mg BID', times: ['08:00', '20:00'] },
    { id: 'demo_med_lamictal', name: 'Lamotrigine (Lamictal)', dose: '100 mg Daily', times: ['08:00'] },
  ];

  for (let d = 59; d >= 0; d--) {
    const dayStart = now - d * DAY_MS;
    const dateObj = new Date(dayStart);
    const dayOfWeek = (dateObj.getDay() + 6) % 7; // 0=Mon..6=Sun
    const isWeekend = dayOfWeek >= 5;

    // Morning Keppra (8:00) - highly consistent (~94% taken)
    const morningMissed = d % 18 === 0;
    records.push({
      id: `adh_demo_${d}_k_m`,
      kind: 'dose',
      occurred_at: new Date(dayStart + 8 * 3600 * 1000).toISOString(),
      body: {
        medication_id: 'demo_med_keppra',
        medication_name: 'Levetiracetam',
        status: morningMissed ? 'missed' : 'taken',
        slot: 'morning',
        time_slot: '08:00',
      },
    });

    // Evening Keppra (20:00) - more vulnerable to social/weekend interruptions (~78% taken)
    const eveningMissed = isWeekend ? d % 4 === 0 : d % 9 === 0;
    records.push({
      id: `adh_demo_${d}_k_e`,
      kind: 'dose',
      occurred_at: new Date(dayStart + 20 * 3600 * 1000).toISOString(),
      body: {
        medication_id: 'demo_med_keppra',
        medication_name: 'Levetiracetam',
        status: eveningMissed ? 'missed' : 'taken',
        slot: 'evening',
        time_slot: '20:00',
      },
    });

    // Morning Lamictal (8:00) (~90% taken)
    const lamictalMissed = d % 12 === 0;
    records.push({
      id: `adh_demo_${d}_l_m`,
      kind: 'dose',
      occurred_at: new Date(dayStart + 8 * 3600 * 1000 + 15 * 60 * 1000).toISOString(),
      body: {
        medication_id: 'demo_med_lamictal',
        medication_name: 'Lamotrigine',
        status: lamictalMissed ? 'missed' : 'taken',
        slot: 'morning',
        time_slot: '08:00',
      },
    });
  }

  return { records, meds };
}

/**
 * Computes weekly and monthly intake analytics and missed dose patterns
 */
export function analyseAdherence(records = [], medications = []) {
  const doses = records
    .filter((r) => r.kind === 'dose' && r.body?.status)
    .map((r) => {
      const ms = Date.parse(r.occurred_at);
      const d = new Date(ms);
      const hour = d.getHours();
      const jsDay = d.getDay(); // 0=Sun..6=Sat
      const weekday = (jsDay + 6) % 7; // 0=Mon..6=Sun
      let slot = 'night';
      if (hour >= 6 && hour < 12) slot = 'morning';
      else if (hour >= 12 && hour < 17) slot = 'afternoon';
      else if (hour >= 17 && hour < 22) slot = 'evening';

      return {
        id: r.id,
        occurred_at: r.occurred_at,
        ms,
        status: r.body.status, // 'taken' | 'missed' | 'skipped'
        medication_id: String(r.body.medication_id || ''),
        medication_name: r.body.medication_name || '',
        slot,
        hour,
        weekday,
      };
    })
    .sort((a, b) => a.ms - b.ms);

  const now = Date.now();
  const past30d = doses.filter((d) => now - d.ms <= 30 * DAY_MS);
  const past7d = doses.filter((d) => now - d.ms <= 7 * DAY_MS);

  const calcPct = (arr) => {
    if (!arr.length) return null;
    const taken = arr.filter((d) => d.status === 'taken').length;
    return Math.round((taken / arr.length) * 100);
  };

  const adherence30d = calcPct(past30d);
  const adherence7d = calcPct(past7d);

  // Compute consecutive adherence streak
  let currentStreak = 0;
  for (let i = doses.length - 1; i >= 0; i--) {
    if (doses[i].status === 'taken') currentStreak++;
    else break;
  }

  // Group into 8 Weekly buckets
  const weeklyTrends = [];
  for (let w = 7; w >= 0; w--) {
    const wStart = now - (w + 1) * WEEK_MS;
    const wEnd = now - w * WEEK_MS;
    const inWeek = doses.filter((d) => d.ms >= wStart && d.ms < wEnd);
    const taken = inWeek.filter((d) => d.status === 'taken').length;
    const missed = inWeek.filter((d) => d.status === 'missed' || d.status === 'skipped').length;
    const total = inWeek.length;
    const pct = total > 0 ? Math.round((taken / total) * 100) : null;
    const labelDate = new Date(wStart + 3.5 * DAY_MS);
    const label = `${labelDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;

    weeklyTrends.push({
      weekIndex: 8 - w,
      label,
      startMs: wStart,
      endMs: wEnd,
      taken,
      missed,
      total,
      adherencePct: pct,
    });
  }

  // Group into 6 Monthly buckets
  const monthlyTrends = [];
  for (let m = 5; m >= 0; m--) {
    const dTarget = new Date(now);
    dTarget.setMonth(dTarget.getMonth() - m);
    const y = dTarget.getFullYear();
    const mo = dTarget.getMonth();
    const mStart = new Date(y, mo, 1).getTime();
    const mEnd = new Date(y, mo + 1, 1).getTime();

    const inMonth = doses.filter((d) => d.ms >= mStart && d.ms < mEnd);
    const taken = inMonth.filter((d) => d.status === 'taken').length;
    const missed = inMonth.filter((d) => d.status === 'missed' || d.status === 'skipped').length;
    const total = inMonth.length;
    const pct = total > 0 ? Math.round((taken / total) * 100) : null;
    const label = new Date(y, mo, 1).toLocaleDateString(undefined, { month: 'short' });

    monthlyTrends.push({
      monthIndex: 6 - m,
      label,
      startMs: mStart,
      endMs: mEnd,
      taken,
      missed,
      total,
      adherencePct: pct,
    });
  }

  // Missed Dose Analysis
  const missedDoses = doses.filter((d) => d.status === 'missed' || d.status === 'skipped');
  const totalMissed = missedDoses.length;

  // Time of Day distribution
  const timeSlots = [
    { key: 'morning', label: 'Morning (06:00–12:00)', range: '06–12h', count: 0 },
    { key: 'afternoon', label: 'Afternoon (12:00–17:00)', range: '12–17h', count: 0 },
    { key: 'evening', label: 'Evening (17:00–22:00)', range: '17–22h', count: 0 },
    { key: 'night', label: 'Bedtime / Night (22:00–06:00)', range: '22–06h', count: 0 },
  ];
  missedDoses.forEach((d) => {
    const slot = timeSlots.find((s) => s.key === d.slot);
    if (slot) slot.count++;
  });
  timeSlots.forEach((s) => {
    s.pct = totalMissed > 0 ? Math.round((s.count / totalMissed) * 100) : 0;
  });

  // Day of Week distribution
  const daysOfWeek = [
    { key: 0, label: 'Mon', count: 0 },
    { key: 1, label: 'Tue', count: 0 },
    { key: 2, label: 'Wed', count: 0 },
    { key: 3, label: 'Thu', count: 0 },
    { key: 4, label: 'Fri', count: 0 },
    { key: 5, label: 'Sat', count: 0 },
    { key: 6, label: 'Sun', count: 0 },
  ];
  missedDoses.forEach((d) => {
    const day = daysOfWeek.find((s) => s.key === d.weekday);
    if (day) day.count++;
  });
  daysOfWeek.forEach((d) => {
    d.pct = totalMissed > 0 ? Math.round((d.count / totalMissed) * 100) : 0;
  });

  // Per-medication adherence
  const medStats = new Map();
  doses.forEach((d) => {
    const mId = d.medication_id || 'unknown';
    if (!medStats.has(mId)) {
      medStats.set(mId, {
        id: mId,
        name: d.medication_name || medications.find((m) => String(m.id) === mId)?.body?.name || 'Prescribed Med',
        taken: 0,
        missed: 0,
        total: 0,
      });
    }
    const stat = medStats.get(mId);
    stat.total++;
    if (d.status === 'taken') stat.taken++;
    else stat.missed++;
  });
  const perMedication = Array.from(medStats.values()).map((s) => ({
    ...s,
    adherencePct: s.total > 0 ? Math.round((s.taken / s.total) * 100) : null,
  }));

  // Identify highest risk missed window
  const worstTime = [...timeSlots].sort((a, b) => b.count - a.count)[0];
  const weekendMisses = daysOfWeek[5].count + daysOfWeek[6].count;
  const weekdayMisses = daysOfWeek.slice(0, 5).reduce((acc, d) => acc + d.count, 0);
  const weekendRatio = totalMissed > 0 ? Math.round((weekendMisses / totalMissed) * 100) : 0;

  return {
    totalLoggedDoses: doses.length,
    takenCount: doses.filter((d) => d.status === 'taken').length,
    missedCount: totalMissed,
    adherence30d,
    adherence7d,
    currentStreak,
    weeklyTrends,
    monthlyTrends,
    timeSlots,
    daysOfWeek,
    perMedication,
    worstTime,
    weekendRatio,
    weekendMisses,
    weekdayMisses,
  };
}

/**
 * Renders an interactive D3 / SVG Chart showing Weekly or Monthly Intake Trends
 */
export function renderTrendsChart(containerEl, dataSeries, mode = 'weekly') {
  containerEl.replaceChildren();

  const width = Math.max(300, containerEl.clientWidth || 540);
  const height = 220;
  const padL = 42;
  const padR = 48;
  const padT = 24;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', '220');
  svg.style.overflow = 'visible';

  // Background subtle grid lines for 0%, 50%, 80% (target), 100%
  const gridPcts = [0, 50, 80, 100];
  gridPcts.forEach((pct) => {
    const y = padT + plotH * (1 - pct / 100);
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', String(padL));
    line.setAttribute('x2', String(width - padR));
    line.setAttribute('y1', String(y));
    line.setAttribute('y2', String(y));
    line.setAttribute(
      'stroke',
      pct === 80 ? 'rgba(245, 158, 11, 0.45)' : 'rgba(148, 184, 214, 0.12)',
    );
    line.setAttribute('stroke-width', pct === 80 ? '1.5' : '1');
    if (pct === 80) line.setAttribute('stroke-dasharray', '4, 4');
    svg.appendChild(line);

    const txt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    txt.setAttribute('x', String(padL - 6));
    txt.setAttribute('y', String(y + 3));
    txt.setAttribute('text-anchor', 'end');
    txt.setAttribute('font-family', '"JetBrains Mono", monospace');
    txt.setAttribute('font-size', '10');
    txt.setAttribute('fill', pct === 80 ? '#f59e0b' : '#64748b');
    txt.textContent = pct === 80 ? '80% Target' : `${pct}%`;
    svg.appendChild(txt);
  });

  const n = dataSeries.length;
  if (!n) {
    const emptyTxt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    emptyTxt.setAttribute('x', String(width / 2));
    emptyTxt.setAttribute('y', String(height / 2));
    emptyTxt.setAttribute('text-anchor', 'middle');
    emptyTxt.setAttribute('fill', '#94a3b8');
    emptyTxt.textContent = 'No dose entries logged in this period';
    svg.appendChild(emptyTxt);
    containerEl.appendChild(svg);
    return;
  }

  const slotW = plotW / n;
  const barW = Math.min(28, slotW * 0.55);

  // Maximum total doses in any bucket for secondary axis scale
  const maxDoses = Math.max(1, ...dataSeries.map((d) => d.total));

  // Render Bar elements (Doses Taken emerald, Missed rose)
  dataSeries.forEach((d, idx) => {
    const cx = padL + idx * slotW + slotW / 2;
    const barX = cx - barW / 2;

    const totalH = (d.total / maxDoses) * plotH;
    const takenRatio = d.total > 0 ? d.taken / d.total : 0;
    const takenH = totalH * takenRatio;
    const missedH = totalH - takenH;

    const baseY = padT + plotH;

    // Missed segment (top of bar)
    if (missedH > 0) {
      const rectM = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rectM.setAttribute('x', String(barX));
      rectM.setAttribute('y', String(baseY - totalH));
      rectM.setAttribute('width', String(barW));
      rectM.setAttribute('height', String(missedH));
      rectM.setAttribute('rx', '3');
      rectM.setAttribute('fill', '#f43f5e');
      rectM.setAttribute('opacity', '0.85');
      const titleEl = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      titleEl.textContent = `${d.label}: ${d.missed} missed doses`;
      rectM.appendChild(titleEl);
      svg.appendChild(rectM);
    }

    // Taken segment (bottom of bar)
    if (takenH > 0) {
      const rectT = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rectT.setAttribute('x', String(barX));
      rectT.setAttribute('y', String(baseY - takenH));
      rectT.setAttribute('width', String(barW));
      rectT.setAttribute('height', String(takenH));
      rectT.setAttribute('rx', '3');
      rectT.setAttribute('fill', '#10b981');
      rectT.setAttribute('opacity', '0.90');
      const titleEl = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      titleEl.textContent = `${d.label}: ${d.taken} taken doses`;
      rectT.appendChild(titleEl);
      svg.appendChild(rectT);
    }

    // X-axis label
    const xLabel = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    xLabel.setAttribute('x', String(cx));
    xLabel.setAttribute('y', String(height - 10));
    xLabel.setAttribute('text-anchor', 'middle');
    xLabel.setAttribute('font-family', '"JetBrains Mono", monospace');
    xLabel.setAttribute('font-size', '10');
    xLabel.setAttribute('fill', '#94a3b8');
    xLabel.textContent = d.label;
    svg.appendChild(xLabel);
  });

  // Render Adherence % Line overlay (Cyan glow)
  const linePoints = [];
  dataSeries.forEach((d, idx) => {
    if (d.adherencePct != null) {
      const cx = padL + idx * slotW + slotW / 2;
      const cy = padT + plotH * (1 - d.adherencePct / 100);
      linePoints.push([cx, cy, d]);
    }
  });

  if (linePoints.length > 1) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    let dStr = `M ${linePoints[0][0]} ${linePoints[0][1]}`;
    for (let i = 1; i < linePoints.length; i++) {
      dStr += ` L ${linePoints[i][0]} ${linePoints[i][1]}`;
    }
    path.setAttribute('d', dStr);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', '#38bdf8');
    path.setAttribute('stroke-width', '2.5');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);
  }

  // Data point markers with tooltips
  linePoints.forEach(([cx, cy, d]) => {
    const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    circle.setAttribute('cx', String(cx));
    circle.setAttribute('cy', String(cy));
    circle.setAttribute('r', '4');
    circle.setAttribute(
      'fill',
      d.adherencePct >= 80 ? '#10b981' : d.adherencePct >= 65 ? '#f59e0b' : '#f43f5e',
    );
    circle.setAttribute('stroke', '#070c14');
    circle.setAttribute('stroke-width', '2');

    const titleEl = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    titleEl.textContent = `${d.label}\nAdherence: ${d.adherencePct}%\nTaken: ${d.taken} · Missed: ${d.missed} (Total ${d.total})`;
    circle.appendChild(titleEl);
    svg.appendChild(circle);

    // Percentage value text over marker
    const pctTxt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    pctTxt.setAttribute('x', String(cx));
    pctTxt.setAttribute('y', String(cy - 7));
    pctTxt.setAttribute('text-anchor', 'middle');
    pctTxt.setAttribute('font-family', '"JetBrains Mono", monospace');
    pctTxt.setAttribute('font-size', '9');
    pctTxt.setAttribute('font-weight', '600');
    pctTxt.setAttribute(
      'fill',
      d.adherencePct >= 80 ? '#34d399' : d.adherencePct >= 65 ? '#fbbf24' : '#f87171',
    );
    pctTxt.textContent = `${d.adherencePct}%`;
    svg.appendChild(pctTxt);
  });

  containerEl.appendChild(svg);
}

/**
 * Builds the complete Detailed Adherence Analytics View Card
 */
export function buildAdherenceAnalyticsCard({
  records = [],
  medications = [],
  h,
  card,
  toast,
  saveRecord,
}) {
  let activeMode = 'weekly'; // 'weekly' | 'monthly' | 'patterns'
  let useSynthetic = false;

  const getActiveDataset = () => {
    if (useSynthetic || records.filter((r) => r.kind === 'dose').length < 4) {
      return buildSampleAdherenceData();
    }
    return { records, meds: medications };
  };

  const chartHost = h('div', {
    class: 'adherence-chart-container',
    style: 'position:relative;width:100%;min-height:220px;margin-top:10px',
  });

  const patternsHost = h('div', {
    class: 'adherence-patterns-container',
    style: 'display:none;margin-top:12px',
  });

  const kpiRow = h('div', { class: 'vitals-grid', style: 'margin-bottom:8px' });
  const insightBox = h('div', { class: 'adherence-insight-box', style: 'margin-top:8px' });

  const renderCurrentState = () => {
    const ds = getActiveDataset();
    const stats = analyseAdherence(ds.records, ds.meds);

    // Update KPIs
    kpiRow.replaceChildren(
      h(
        'div',
        { class: 'vital-tile' },
        h('span', { class: 'meta-line' }, '30d Adherence'),
        h(
          'div',
          {
            class: 'vital-num',
            style:
              stats.adherence30d != null
                ? stats.adherence30d >= 80
                  ? 'color:#34d399'
                  : stats.adherence30d >= 65
                    ? 'color:#fbbf24'
                    : 'color:#f87171'
                : '',
          },
          stats.adherence30d != null ? `${stats.adherence30d}%` : '–',
        ),
        h(
          'span',
          { class: 'meta-line' },
          stats.adherence30d >= 80 ? 'Optimal (≥80%)' : 'Below Target (<80%)',
        ),
      ),
      h(
        'div',
        { class: 'vital-tile' },
        h('span', { class: 'meta-line' }, '7d Intake Trend'),
        h(
          'div',
          { class: 'vital-num' },
          stats.adherence7d != null ? `${stats.adherence7d}%` : '–',
        ),
        h(
          'span',
          { class: 'meta-line' },
          stats.adherence7d != null && stats.adherence30d != null
            ? stats.adherence7d >= stats.adherence30d
              ? `▲ +${stats.adherence7d - stats.adherence30d}% vs 30d`
              : `▼ ${stats.adherence7d - stats.adherence30d}% vs 30d`
            : 'Recent 7 days',
        ),
      ),
      h(
        'div',
        { class: 'vital-tile' },
        h('span', { class: 'meta-line' }, 'Doses Logged'),
        h(
          'div',
          { class: 'vital-num' },
          `${stats.takenCount}/${stats.totalLoggedDoses}`,
        ),
        h(
          'span',
          { class: 'meta-line' },
          `${stats.missedCount} missed doses`,
        ),
      ),
      h(
        'div',
        { class: 'vital-tile' },
        h('span', { class: 'meta-line' }, 'Adherence Streak'),
        h(
          'div',
          { class: 'vital-num', style: 'color:#38bdf8' },
          `${stats.currentStreak} in a row`,
        ),
        h(
          'span',
          { class: 'meta-line' },
          stats.currentStreak >= 7 ? '🌟 Excellent routine' : 'Keep logging',
        ),
      ),
    );

    // Render appropriate chart or pattern breakdown
    if (activeMode === 'weekly') {
      chartHost.style.display = 'block';
      patternsHost.style.display = 'none';
      renderTrendsChart(chartHost, stats.weeklyTrends, 'weekly');
    } else if (activeMode === 'monthly') {
      chartHost.style.display = 'block';
      patternsHost.style.display = 'none';
      renderTrendsChart(chartHost, stats.monthlyTrends, 'monthly');
    } else {
      chartHost.style.display = 'none';
      patternsHost.style.display = 'block';

      // Build Missed Dose Pattern HUD
      patternsHost.replaceChildren(
        h(
          'div',
          { class: 'row', style: 'gap:12px;align-items:flex-start' },
          // Time-of-Day Missed Dose Vulnerability Bar Breakdown
          h(
            'div',
            { class: 'card span-6', style: 'background:rgba(15,23,42,0.6);margin:0' },
            h('h3', { style: 'font-size:0.95rem;margin-bottom:8px' }, '⏰ Missed Doses by Time of Day'),
            h(
              'div',
              { class: 'bars' },
              stats.timeSlots.map((s) => [
                h('span', {}, s.label),
                h('progress', { max: Math.max(1, stats.missedCount), value: s.count, 'aria-label': s.label }),
                h('span', { class: 'mono' }, `${s.count} (${s.pct}%)`),
              ]),
            ),
            h(
              'p',
              { class: 'muted', style: 'margin-top:6px;font-size:0.8rem' },
              `Highest missed dose vulnerability occurs during `,
              h('strong', { style: 'color:#fbbf24' }, stats.worstTime.label),
              ` (${stats.worstTime.pct}% of all missed doses).`,
            ),
          ),
          // Day-of-Week Missed Dose Pattern Breakdown
          h(
            'div',
            { class: 'card span-6', style: 'background:rgba(15,23,42,0.6);margin:0' },
            h('h3', { style: 'font-size:0.95rem;margin-bottom:8px' }, '📅 Missed Doses by Day of Week'),
            h(
              'div',
              { class: 'bars' },
              stats.daysOfWeek.map((d) => [
                h('span', {}, d.label),
                h('progress', { max: Math.max(1, stats.missedCount), value: d.count, 'aria-label': d.label }),
                h('span', { class: 'mono' }, `${d.count} (${d.pct}%)`),
              ]),
            ),
            h(
              'p',
              { class: 'muted', style: 'margin-top:6px;font-size:0.8rem' },
              stats.weekendRatio >= 45
                ? `⚠️ Weekend drop: ${stats.weekendRatio}% of missed doses occur on Saturday & Sunday.`
                : `Weekday distribution is balanced across work and weekend routines.`,
            ),
          ),
        ),
        // Per-Medication Adherence Comparison Table
        stats.perMedication.length > 0 &&
          h(
            'div',
            { style: 'margin-top:10px' },
            h('h4', { style: 'font-size:0.88rem;margin-bottom:6px' }, '💊 Per-Medication Adherence Breakdown'),
            h(
              'div',
              { class: 'kv' },
              stats.perMedication.map((m) =>
                h(
                  'div',
                  {},
                  h('strong', {}, m.name),
                  h(
                    'div',
                    {
                      class: 'mono',
                      style:
                        m.adherencePct != null
                          ? m.adherencePct >= 80
                            ? 'color:#34d399'
                            : 'color:#fbbf24'
                          : '',
                    },
                    m.adherencePct != null
                      ? `${m.adherencePct}% (${m.taken}/${m.total} taken)`
                      : 'No doses logged',
                  ),
                ),
              ),
            ),
          ),
      );
    }

    // Dynamic Clinical Takeaway
    insightBox.replaceChildren(
      h(
        'div',
        { class: 'step-row', style: 'align-items:flex-start;gap:8px' },
        h(
          'span',
          { class: 'badge', style: stats.adherence30d >= 80 ? 'background:#065f46;color:#a7f3d0' : 'background:#854d0e;color:#fef08a' },
          stats.adherence30d >= 80 ? 'Adherence Target Met' : 'Clinical Adherence Flag',
        ),
        h(
          'div',
          { style: 'font-size:0.85rem' },
          stats.adherence30d >= 80
            ? `Excellent anti-seizure medication (ASM) adherence (${stats.adherence30d}%). Consistent therapeutic serum concentration reduces breakthrough seizure risk by up to 50%.`
            : `30-day adherence (${stats.adherence30d ?? 0}%) is below the recommended 80% therapeutic threshold. Peak missed window: ${stats.worstTime.label}. Consider scheduled alarms or pairing doses with daily meals.`,
        ),
      ),
    );
  };

  // Header controls & range selector
  const btnWeekly = h(
    'button',
    {
      type: 'button',
      class: 'primary',
      onclick: () => {
        activeMode = 'weekly';
        updateModeBtns();
        renderCurrentState();
      },
    },
    'Weekly Trends (8 Wks)',
  );

  const btnMonthly = h(
    'button',
    {
      type: 'button',
      onclick: () => {
        activeMode = 'monthly';
        updateModeBtns();
        renderCurrentState();
      },
    },
    'Monthly Trends (6 Mos)',
  );

  const btnPatterns = h(
    'button',
    {
      type: 'button',
      onclick: () => {
        activeMode = 'patterns';
        updateModeBtns();
        renderCurrentState();
      },
    },
    'Missed Dose Patterns',
  );

  const updateModeBtns = () => {
    btnWeekly.className = activeMode === 'weekly' ? 'primary' : '';
    btnMonthly.className = activeMode === 'monthly' ? 'primary' : '';
    btnPatterns.className = activeMode === 'patterns' ? 'primary' : '';
  };

  const btnSynthetic = h(
    'button',
    {
      type: 'button',
      class: 'icon-btn',
      onclick: () => {
        useSynthetic = !useSynthetic;
        btnSynthetic.textContent = useSynthetic ? 'Viewing Synthetic 60d' : 'Synthetic 60d Sample';
        btnSynthetic.classList.toggle('active', useSynthetic);
        toast(useSynthetic ? 'Loaded 60-day adherence demonstration sample.' : 'Switched back to your logged diary doses.');
        renderCurrentState();
      },
    },
    'Synthetic 60d Sample',
  );

  const exportBtn = h(
    'button',
    {
      type: 'button',
      class: 'icon-btn',
      title: 'Export adherence data as CSV',
      onclick: () => {
        const ds = getActiveDataset();
        const rows = [
          ['Date', 'Medication', 'Status', 'Hour', 'Slot'].join(','),
          ...ds.records
            .filter((r) => r.kind === 'dose')
            .map((r) => [
              r.occurred_at,
              `"${r.body.medication_name || 'Med'}"`,
              r.body.status,
              new Date(r.occurred_at).getHours(),
              r.body.slot || '',
            ].join(',')),
        ].join('\n');

        const blob = new Blob([rows], { type: 'text/csv' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `medication-adherence-${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        toast('Exported adherence CSV report.');
      },
    },
    'Export CSV',
  );

  const hasFewRealDoses = records.filter((r) => r.kind === 'dose').length < 4;
  if (hasFewRealDoses) {
    useSynthetic = true;
    btnSynthetic.textContent = 'Viewing Synthetic 60d';
    btnSynthetic.classList.add('active');
  }

  requestAnimationFrame(() => {
    renderCurrentState();
  });

  return card(
    h(
      'div',
      { class: 'spread', style: 'width:100%' },
      h('div', {},
        h('h2', {}, 'Medication Adherence Analytics & Intake Trends'),
        h('span', { class: 'meta-line mono' }, 'Weekly & Monthly intake compliance · Missed dose vulnerability patterns'),
      ),
      h(
        'div',
        { class: 'row', style: 'gap:6px' },
        btnWeekly,
        btnMonthly,
        btnPatterns,
        btnSynthetic,
        exportBtn,
      ),
    ),
    'span-12 obsidian',
    kpiRow,
    chartHost,
    patternsHost,
    insightBox,
    h(
      'div',
      { class: 'spread meta-line', style: 'margin-top:10px;padding-top:6px;border-top:1px solid rgba(148,184,214,0.1)' },
      h('span', {}, '🟩 Taken Doses   🟥 Missed / Skipped Doses   🟦 Adherence % Curve   🟧 80% Therapeutic Target'),
      h('span', {}, 'Synchronized with live diary logs and on-time reminder chimes'),
    ),
  );
}
