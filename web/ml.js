// Pure-JS L2-regularized Logistic Regression trained on patient's own diary windows.
// No synthetic predictions are emitted as real: insufficient data returns ready: false.

const DAY_MS = 86400 * 1000;

const FEATURE_META = [
  { key: 'short_sleep', label: 'Short sleep (< 6 h)' },
  { key: 'sleep_deficit', label: 'Sleep deficit (vs 8 h)' },
  { key: 'missed_dose_48h', label: 'Missed dose (48 h)' },
  { key: 'adherence_gap_7d', label: '7-day non-adherence' },
  { key: 'aura_24h', label: 'Recent aura (24 h)' },
  { key: 'seizure_prev_24h', label: 'Seizure in prior 24 h' },
  { key: 'seizure_rate_7d', label: '7-day seizure frequency' },
  { key: 'recency_decay', label: 'Event recency' },
];

const sigmoid = (z) => {
  if (z >= 0) {
    const ez = Math.exp(-z);
    return 1 / (1 + ez);
  }
  const ez = Math.exp(z);
  return ez / (1 + ez);
};

function startOfUtcDay(ms) {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function extractFeaturesAt(targetMs, seizures, sleeps, auras, doses) {
  const w24 = targetMs - DAY_MS;
  const w48 = targetMs - 2 * DAY_MS;
  const w7d = targetMs - 7 * DAY_MS;

  // Most recent sleep entry within the last 36 hours before targetMs
  let latestSleep = null;
  for (const s of sleeps) {
    if (s.ms <= targetMs && s.ms >= targetMs - 36 * 3600 * 1000) {
      if (!latestSleep || s.ms > latestSleep.ms) latestSleep = s;
    }
  }
  const shortSleep = latestSleep && latestSleep.hours < 6 ? 1 : 0;
  const sleepDeficit = latestSleep ? Math.max(0, 8 - latestSleep.hours) / 8 : 0;

  const missed48h = doses.some((d) => d.ms <= targetMs && d.ms >= w48 && d.status === 'missed') ? 1 : 0;
  const doses7d = doses.filter((d) => d.ms <= targetMs && d.ms >= w7d);
  const adherenceGap7d =
    doses7d.length > 0 ? doses7d.filter((d) => d.status === 'missed').length / doses7d.length : 0;

  const aura24h = auras.some((a) => a.ms <= targetMs && a.ms >= w24) ? 1 : 0;
  const seizurePrev24h = seizures.some((s) => s.ms < targetMs && s.ms >= w24) ? 1 : 0;
  const seizures7d = seizures.filter((s) => s.ms < targetMs && s.ms >= w7d).length;
  const seizureRate7d = Math.min(1, seizures7d / 5);

  let lastSeizureMs = -Infinity;
  for (const s of seizures) {
    if (s.ms < targetMs && s.ms > lastSeizureMs) lastSeizureMs = s.ms;
  }
  const daysSince = Number.isFinite(lastSeizureMs) ? (targetMs - lastSeizureMs) / DAY_MS : 60;
  const recencyDecay = Math.exp(-daysSince / 7);

  return {
    vec: [
      shortSleep,
      sleepDeficit,
      missed48h,
      adherenceGap7d,
      aura24h,
      seizurePrev24h,
      seizureRate7d,
      recencyDecay,
    ],
    raw: {
      sleepHours: latestSleep ? latestSleep.hours : null,
      missed48h: missed48h === 1,
      adherencePct7d: doses7d.length > 0 ? Math.round((1 - adherenceGap7d) * 100) : null,
      aura24h: aura24h === 1,
      seizures7d,
      daysSinceLast: Number.isFinite(lastSeizureMs) ? Math.round(daysSince * 10) / 10 : null,
    },
  };
}

export function buildTrainingWindows(records) {
  const seizures = records
    .filter((r) => r.kind === 'seizure' && r.label !== 'not_seizure')
    .map((r) => ({ ms: Date.parse(r.occurred_at) }))
    .filter((r) => Number.isFinite(r.ms))
    .sort((a, b) => a.ms - b.ms);

  const sleeps = records
    .filter((r) => r.kind === 'sleep')
    .map((r) => ({ ms: Date.parse(r.occurred_at), hours: Number(r.body?.hours ?? 0) }))
    .filter((r) => Number.isFinite(r.ms));

  const auras = records
    .filter((r) => r.kind === 'aura')
    .map((r) => ({ ms: Date.parse(r.occurred_at) }))
    .filter((r) => Number.isFinite(r.ms));

  const medIds = new Set(records.filter((r) => r.kind === 'medication').map((r) => String(r.id)));
  const doses = records
    .filter((r) => r.kind === 'dose' && medIds.has(String(r.body?.medication_id)))
    .map((r) => ({ ms: Date.parse(r.occurred_at), status: r.body?.status }))
    .filter((r) => Number.isFinite(r.ms));

  const allMs = [...seizures, ...sleeps, ...auras, ...doses].map((x) => x.ms);
  if (!allMs.length) {
    return { windows: [], current: extractFeaturesAt(Date.now(), seizures, sleeps, auras, doses) };
  }

  const firstDay = startOfUtcDay(Math.min(...allMs));
  const todayStart = startOfUtcDay(Date.now());
  // Cap lookback to 180 days so training remains fast and responsive
  const startDay = Math.max(firstDay, todayStart - 180 * DAY_MS);

  const windows = [];
  for (let dayMs = startDay; dayMs < todayStart; dayMs += DAY_MS) {
    // Only include days where at least some history exists by that date
    const { vec } = extractFeaturesAt(dayMs, seizures, sleeps, auras, doses);
    const y = seizures.some((s) => s.ms >= dayMs && s.ms < dayMs + DAY_MS) ? 1 : 0;
    windows.push({ dayMs, vec, y });
  }

  const current = extractFeaturesAt(Date.now(), seizures, sleeps, auras, doses);
  return { windows, current };
}

function fitLogisticRegression(trainWindows, lambda = 0.25, epochs = 350, lr = 0.18) {
  const n = trainWindows.length;
  const d = trainWindows[0].vec.length;

  const means = new Array(d).fill(0);
  const stds = new Array(d).fill(1);
  for (let j = 0; j < d; j++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += trainWindows[i].vec[j];
    means[j] = sum / n;
    let sq = 0;
    for (let i = 0; i < n; i++) {
      const diff = trainWindows[i].vec[j] - means[j];
      sq += diff * diff;
    }
    const sd = Math.sqrt(sq / n);
    stds[j] = sd > 1e-6 ? sd : 1;
  }

  const X = trainWindows.map((w) => w.vec.map((v, j) => (v - means[j]) / stds[j]));
  const y = trainWindows.map((w) => w.y);

  // Class weighting for imbalanced seizure days
  const posCount = y.filter((v) => v === 1).length;
  const negCount = n - posCount;
  const posWeight = posCount > 0 ? Math.min(4, negCount / posCount) : 1;

  const weights = new Array(d).fill(0);
  let bias = Math.log((posCount + 0.5) / (negCount + 0.5));

  for (let epoch = 0; epoch < epochs; epoch++) {
    const gradW = new Array(d).fill(0);
    let gradB = 0;

    for (let i = 0; i < n; i++) {
      let z = bias;
      for (let j = 0; j < d; j++) z += weights[j] * X[i][j];
      const p = sigmoid(z);
      const sampleWeight = y[i] === 1 ? posWeight : 1;
      const err = (p - y[i]) * sampleWeight;
      gradB += err;
      for (let j = 0; j < d; j++) gradW[j] += err * X[i][j];
    }

    bias -= (lr * gradB) / n;
    for (let j = 0; j < d; j++) {
      weights[j] -= lr * (gradW[j] / n + (lambda * weights[j]) / n);
    }
  }

  const predictRaw = (vec) => {
    const zVec = vec.map((v, j) => (v - means[j]) / stds[j]);
    let z = bias;
    for (let j = 0; j < d; j++) z += weights[j] * zVec[j];
    return { prob: sigmoid(z), z, zVec };
  };

  return { weights, bias, means, stds, predictRaw };
}

function computeAuc(pairs) {
  const pos = pairs.filter((p) => p.y === 1);
  const neg = pairs.filter((p) => p.y === 0);
  if (!pos.length || !neg.length) return null;
  let wins = 0;
  for (const p of pos) {
    for (const n of neg) {
      if (p.prob > n.prob) wins += 1;
      else if (p.prob === n.prob) wins += 0.5;
    }
  }
  return Math.round((wins / (pos.length * neg.length)) * 1000) / 1000;
}

export function trainAndPredictRisk(records) {
  const { windows, current } = buildTrainingWindows(records);
  const positives = windows.filter((w) => w.y === 1).length;
  const negatives = windows.length - positives;

  const requirements = {
    total_days: windows.length,
    min_days: 10,
    positive_days: positives,
    min_positive_days: 2,
    negative_days: negatives,
    min_negative_days: 2,
  };

  if (windows.length < 10 || positives < 2 || negatives < 2) {
    return {
      ready: false,
      requirements,
      current_raw: current.raw,
      disclaimer:
        'Experimental ML model requires at least 10 logged days, including 2+ event days and 2+ event-free days, before training.',
    };
  }

  // Fit full model on all available historical daily windows
  const model = fitLogisticRegression(windows);

  // Temporal walk-forward evaluation (train on earliest 65% containing >=1 positive, test on remaining)
  let evalPairs = [];
  const splitIdx = Math.max(6, Math.floor(windows.length * 0.65));
  const trainSplit = windows.slice(0, splitIdx);
  const testSplit = windows.slice(splitIdx);
  const trainPos = trainSplit.filter((w) => w.y === 1).length;
  const testPos = testSplit.filter((w) => w.y === 1).length;

  if (trainPos >= 1 && testPos >= 1 && testSplit.length >= 4) {
    const evalModel = fitLogisticRegression(trainSplit);
    evalPairs = testSplit.map((w) => ({ y: w.y, prob: evalModel.predictRaw(w.vec).prob }));
  } else {
    // Fallback to in-sample fit metrics when positives all fall in one half
    evalPairs = windows.map((w) => ({ y: w.y, prob: model.predictRaw(w.vec).prob }));
  }

  const brier =
    Math.round(
      (evalPairs.reduce((acc, p) => acc + (p.prob - p.y) ** 2, 0) / evalPairs.length) * 1000,
    ) / 1000;
  const auc = computeAuc(evalPairs);

  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  for (const p of evalPairs) {
    const pred = p.prob >= 0.5 ? 1 : 0;
    if (pred === 1 && p.y === 1) tp++;
    else if (pred === 1 && p.y === 0) fp++;
    else if (pred === 0 && p.y === 0) tn++;
    else fn++;
  }
  const sens = tp + fn > 0 ? tp / (tp + fn) : 0;
  const spec = tn + fp > 0 ? tn / (tn + fp) : 0;
  const balancedAcc = Math.round(((sens + spec) / 2) * 100);

  // Predict next 24h risk
  const pred = model.predictRaw(current.vec);
  const probabilityPct = Math.round(pred.prob * 100);

  let tier = 'Low';
  if (probabilityPct >= 60) tier = 'Elevated';
  else if (probabilityPct >= 35) tier = 'Moderate';

  const contributions = FEATURE_META.map((meta, idx) => {
    const contrib = model.weights[idx] * pred.zVec[idx];
    return {
      key: meta.key,
      label: meta.label,
      weight: Math.round(model.weights[idx] * 100) / 100,
      contribution: Math.round(contrib * 100) / 100,
      rawValue: current.vec[idx],
    };
  }).sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));

  const timeline = windows.slice(-21).map((w) => {
    const p = model.predictRaw(w.vec).prob;
    return {
      date: new Date(w.dayMs).toISOString().slice(0, 10),
      probability_pct: Math.round(p * 100),
      had_seizure: w.y === 1,
    };
  });

  return {
    ready: true,
    requirements,
    current_raw: current.raw,
    probability_pct: probabilityPct,
    tier,
    contributions,
    timeline,
    metrics: {
      evaluation_type: trainPos >= 1 && testPos >= 1 && testSplit.length >= 4 ? 'Temporal holdout (latest 35%)' : 'In-sample fit',
      roc_auc: auc,
      brier_score: brier,
      balanced_accuracy_pct: balancedAcc,
      sample_windows: windows.length,
      event_windows: positives,
    },
    model_info: 'L2-regularized Logistic Regression (class-weighted, standardized diary features)',
    disclaimer:
      'Experimental statistical model trained solely on your logged diary history. Not clinically validated and cannot predict seizures reliably. Always follow your clinician’s treatment and emergency plan.',
  };
}

/** Generates a realistic 30-day synthetic dataset solely for interactive ML preview (never saved to diary). */
export function buildSampleMlDataset() {
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString().replace('Z', '+00:00');
  const records = [
    { id: 'demo_med_1', kind: 'medication', occurred_at: iso(now - 31 * DAY_MS), body: { name: 'Levetiracetam', dose: '500 mg' } },
  ];

  for (let d = 30; d >= 1; d--) {
    const dayBase = now - d * DAY_MS;
    const isStressedDay = d % 6 === 0 || d === 2 || d === 1;
    const sleepHours = isStressedDay ? 4.8 : 7.4 + ((d % 3) - 1) * 0.4;
    records.push({
      id: `demo_sleep_${d}`,
      kind: 'sleep',
      occurred_at: iso(dayBase + 7 * 3600 * 1000),
      body: { hours: Math.round(sleepHours * 10) / 10 },
    });

    const missed = d % 7 === 0 || d === 2;
    records.push({
      id: `demo_dose_${d}`,
      kind: 'dose',
      occurred_at: iso(dayBase + 8 * 3600 * 1000),
      body: { medication_id: 'demo_med_1', status: missed ? 'missed' : 'taken' },
    });

    if (isStressedDay && d % 2 === 0) {
      records.push({
        id: `demo_aura_${d}`,
        kind: 'aura',
        occurred_at: iso(dayBase + 13 * 3600 * 1000),
        body: { symptom: 'Déjà vu' },
      });
    }

    // Seizure occurs frequently after short sleep + missed dose windows
    if (d === 24 || d === 18 || d === 12 || d === 6 || d === 2) {
      records.push({
        id: `demo_sz_${d}`,
        kind: 'seizure',
        occurred_at: iso(dayBase + 16 * 3600 * 1000),
        body: { duration_seconds: 85, awareness: 'impaired', description: 'Sample demo event' },
        label: 'confirmed',
      });
    }
  }

  return records;
}
