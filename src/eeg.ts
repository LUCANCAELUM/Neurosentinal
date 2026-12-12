const BANDS: Record<string, [number, number]> = {
  delta: [0.5, 4],
  theta: [4, 8],
  alpha: [8, 13],
  beta: [13, 30],
  gamma: [30, 45],
};

const MAX_SAMPLES = 500_000;
const MAX_CHANNELS = 32;

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((cell) => cell !== '') || row.length > 1) {
        rows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }

  if (field !== '' || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell !== '') || row.length > 1) {
      rows.push(row);
    }
  }

  return rows;
}

export function parseCsv(rawText: string): { names: string[]; data: number[][] } {
  const text = rawText.replace(/^\uFEFF/, '');
  const rows = parseCsvRows(text);
  if (rows.length < 2) {
    throw new Error('Need a header row of channel names and at least one data row.');
  }

  const names = rows[0].map((n) => n.trim().slice(0, 20));
  if (names.length < 1 || names.length > MAX_CHANNELS) {
    throw new Error(`Expected 1 to ${MAX_CHANNELS} channels.`);
  }
  if (rows.length - 1 > MAX_SAMPLES) {
    throw new Error('Recording is too long.');
  }

  const numChannels = names.length;
  const numSamples = rows.length - 1;
  const data: number[][] = Array.from({ length: numChannels }, () => new Array<number>(numSamples));

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (row.length !== numChannels) {
      throw new Error('Every data cell must be a number and rows must be the same length.');
    }
    for (let c = 0; c < numChannels; c++) {
      const s = row[c].trim();
      if (s === '') {
        throw new Error('Every data cell must be a number and rows must be the same length.');
      }
      const val = Number(s);
      if (!Number.isFinite(val)) {
        throw new Error('Rows must match the header and contain finite numbers.');
      }
      data[c][r - 1] = val;
    }
  }

  return { names, data };
}

/** In-place radix-2 Cooley-Tukey FFT on complex arrays (length must be power of 2). */
function fftRadix2(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      const half = len >> 1;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextWRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextWRe;
      }
    }
  }

  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i] /= n;
      im[i] /= n;
    }
  }
}

/** Bluestein's O(N log N) FFT for arbitrary segment lengths matching scipy.signal.welch. */
function fftArbitraryReal(signal: Float64Array): { re: Float64Array; im: Float64Array } {
  const n = signal.length;
  if ((n & (n - 1)) === 0) {
    const re = new Float64Array(signal);
    const im = new Float64Array(n);
    fftRadix2(re, im, false);
    return { re, im };
  }

  let m = 1;
  while (m < 2 * n - 1) m <<= 1;

  const cosTable = new Float64Array(n);
  const sinTable = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const angle = (Math.PI * ((k * k) % (2 * n))) / n;
    cosTable[k] = Math.cos(angle);
    sinTable[k] = Math.sin(angle);
  }

  const aRe = new Float64Array(m);
  const aIm = new Float64Array(m);
  const bRe = new Float64Array(m);
  const bIm = new Float64Array(m);

  for (let k = 0; k < n; k++) {
    aRe[k] = signal[k] * cosTable[k];
    aIm[k] = -signal[k] * sinTable[k];
  }

  bRe[0] = cosTable[0];
  bIm[0] = sinTable[0];
  for (let k = 1; k < n; k++) {
    bRe[k] = cosTable[k];
    bIm[k] = sinTable[k];
    bRe[m - k] = cosTable[k];
    bIm[m - k] = sinTable[k];
  }

  fftRadix2(aRe, aIm, false);
  fftRadix2(bRe, bIm, false);

  const cRe = new Float64Array(m);
  const cIm = new Float64Array(m);
  for (let i = 0; i < m; i++) {
    cRe[i] = aRe[i] * bRe[i] - aIm[i] * bIm[i];
    cIm[i] = aRe[i] * bIm[i] + aIm[i] * bRe[i];
  }

  fftRadix2(cRe, cIm, true);

  const outRe = new Float64Array(n);
  const outIm = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    outRe[k] = cRe[k] * cosTable[k] + cIm[k] * sinTable[k];
    outIm[k] = cIm[k] * cosTable[k] - cRe[k] * sinTable[k];
  }

  return { re: outRe, im: outIm };
}

function welchPsd(x: number[], fs: number, nperseg: number): { freqs: number[]; psd: Float64Array } {
  const n = x.length;
  const segLen = Math.min(nperseg, n);
  const step = Math.max(1, segLen - Math.floor(segLen / 2));

  const win = new Float64Array(segLen);
  let winSqSum = 0;
  for (let i = 0; i < segLen; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / segLen));
    win[i] = w;
    winSqSum += w * w;
  }

  const nFreqs = Math.floor(segLen / 2) + 1;
  const psd = new Float64Array(nFreqs);
  const seg = new Float64Array(segLen);

  let numSegments = 0;
  for (let start = 0; start + segLen <= n; start += step) {
    let mean = 0;
    for (let i = 0; i < segLen; i++) {
      mean += x[start + i];
    }
    mean /= segLen;

    for (let i = 0; i < segLen; i++) {
      seg[i] = (x[start + i] - mean) * win[i];
    }

    const { re, im } = fftArbitraryReal(seg);
    for (let k = 0; k < nFreqs; k++) {
      const magSq = re[k] * re[k] + im[k] * im[k];
      let scale = 2.0 / (fs * winSqSum);
      if (k === 0 || (segLen % 2 === 0 && k === nFreqs - 1)) {
        scale = 1.0 / (fs * winSqSum);
      }
      psd[k] += magSq * scale;
    }
    numSegments++;
  }

  if (numSegments > 0) {
    for (let k = 0; k < nFreqs; k++) {
      psd[k] /= numSegments;
    }
  }

  const freqs = new Array<number>(nFreqs);
  for (let k = 0; k < nFreqs; k++) {
    freqs[k] = (k * fs) / segLen;
  }

  return { freqs, psd };
}

/** Robust MAD-based high-amplitude transient / spike candidate count (for clinician review, not a diagnosis). */
function detectTransients(x: number[], rate: number): { count: number; perMinute: number } {
  const n = x.length;
  // Subsample if very large for median estimation while scanning all samples for peaks
  const stride = Math.max(1, Math.floor(n / 10000));
  const sample: number[] = [];
  for (let i = 0; i < n; i += stride) sample.push(x[i]);
  sample.sort((a, b) => a - b);
  const med = sample[Math.floor(sample.length / 2)] ?? 0;

  const absDev = sample.map((v) => Math.abs(v - med)).sort((a, b) => a - b);
  const mad = absDev[Math.floor(absDev.length / 2)] ?? 0;
  const robustStd = mad * 1.4826;
  if (robustStd < 1e-6) return { count: 0, perMinute: 0 };

  const threshold = 3.5 * robustStd;
  const refractory = Math.max(1, Math.floor(rate * 0.07)); // 70ms refractory window
  let count = 0;
  let lastIdx = -refractory - 1;
  for (let i = 1; i < n - 1; i++) {
    const dev = Math.abs(x[i] - med);
    if (
      dev > threshold &&
      dev >= Math.abs(x[i - 1] - med) &&
      dev >= Math.abs(x[i + 1] - med) &&
      i - lastIdx >= refractory
    ) {
      count++;
      lastIdx = i;
    }
  }
  const minutes = n / rate / 60;
  return {
    count,
    perMinute: minutes > 0 ? Math.round((count / minutes) * 10) / 10 : 0,
  };
}

const BAND_WIDTHS: Record<string, number> = {
  delta: 3.5,
  theta: 4.0,
  alpha: 5.0,
  beta: 17.0,
  gamma: 15.0,
};

export function summariseEeg(names: string[], data: number[][], rate: number) {
  if (!Number.isFinite(rate) || rate < 100 || rate > 2000) {
    throw new Error('Sampling rate must be between 100 and 2000 Hz.');
  }
  const numSamples = data[0]?.length ?? 0;
  if (numSamples < rate * 4) {
    throw new Error('Need at least 4 seconds of signal.');
  }

  const totalPowers: number[] = [];
  let psdFreqs: number[] = [];
  let psdAccum: Float64Array | null = null;
  let psdChannelCount = 0;

  const channels = names.map((name, idx) => {
    const x = data[idx];
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    for (let i = 0; i < x.length; i++) {
      const v = x[i];
      if (v < min) min = v;
      if (v > max) max = v;
      sum += v;
    }
    const mean = sum / x.length;
    let sqDiff = 0;
    let clipped = 0;
    for (let i = 0; i < x.length; i++) {
      const v = x[i];
      const d = v - mean;
      sqDiff += d * d;
      if (v === max || v === min) clipped++;
    }
    const ptp = max - min;
    const std = Math.sqrt(sqDiff / x.length);

    const problems: string[] = [];
    if (ptp === 0 || std < 0.5) {
      problems.push('flat signal (possible disconnected electrode)');
    } else if (clipped / x.length > 0.01) {
      problems.push('clipping');
    }
    if (ptp > 500) {
      problems.push('very large amplitude (likely artifact)');
    }

    let bands: Record<string, number> | null = null;
    let bandDensity: Record<string, number> | null = null;
    let slowingRatio: number | null = null;
    let transients = { count: 0, perMinute: 0 };
    const screeningFlags: string[] = [];

    if (!problems.some((p) => p.startsWith('flat'))) {
      const { freqs, psd } = welchPsd(x, rate, Math.floor(rate * 2));
      const df = freqs.length > 1 ? freqs[1] - freqs[0] : 0.5;
      if (!psdAccum) {
        psdFreqs = freqs;
        psdAccum = new Float64Array(psd.length);
      }
      if (psd.length === psdAccum.length) {
        for (let k = 0; k < psd.length; k++) {
          psdAccum[k] += psd[k];
        }
        psdChannelCount++;
      }

      const power: Record<string, number> = {};
      const density: Record<string, number> = {};
      let total = 0;
      for (const [band, [lo, hi]] of Object.entries(BANDS)) {
        let bandSum = 0;
        let binCount = 0;
        for (let k = 0; k < freqs.length; k++) {
          if (freqs[k] >= lo && freqs[k] < hi) {
            bandSum += psd[k];
            binCount++;
          }
        }
        // Integrated band power (µV²) = sum(PSD * df), mean PSD (µV²/Hz) = bandSum / binCount
        const integrated = bandSum * df;
        power[band] = integrated;
        density[band] = binCount > 0 ? Math.round((bandSum / binCount) * 1000) / 1000 : Math.round((integrated / (BAND_WIDTHS[band] || 1)) * 1000) / 1000;
        total += integrated;
      }
      if (total > 0) {
        totalPowers.push(total);
        bands = {};
        bandDensity = density;
        for (const [band, val] of Object.entries(power)) {
          bands[band] = Math.round((100 * val * 10) / total) / 10;
        }
        const slow = (bands.delta ?? 0) + (bands.theta ?? 0);
        const fast = (bands.alpha ?? 0) + (bands.beta ?? 0);
        slowingRatio = Math.round((slow / Math.max(fast, 0.1)) * 100) / 100;
        if (slowingRatio >= 2.0) {
          screeningFlags.push(`elevated slow-wave ratio (${slowingRatio})`);
        }
      }

      transients = detectTransients(x, rate);
      if (transients.perMinute >= 6) {
        screeningFlags.push(`${transients.count} sharp transient candidates (${transients.perMinute}/min)`);
      }
    }

    return {
      name,
      quality_problems: problems,
      relative_band_power: bands,
      band_density_uv2_hz: bandDensity,
      slowing_ratio: slowingRatio,
      transient_candidates: transients.count,
      transients_per_min: transients.perMinute,
      screening_flags: screeningFlags,
    };
  });

  let asymmetryPct: number | null = null;
  if (totalPowers.length >= 2) {
    const minP = Math.min(...totalPowers);
    const maxP = Math.max(...totalPowers);
    if (maxP + minP > 0) {
      asymmetryPct = Math.round(((maxP - minP) / (maxP + minP)) * 1000) / 10;
    }
  }

  const psdSpectrum: Array<{ hz: number; psd: number }> = [];
  if (psdAccum && psdChannelCount > 0) {
    for (let k = 0; k < psdFreqs.length; k++) {
      const f = psdFreqs[k];
      if (f >= 0.5 && f <= 32) {
        psdSpectrum.push({
          hz: Math.round(f * 100) / 100,
          psd: Math.round((psdAccum[k] / psdChannelCount) * 1000) / 1000,
        });
      }
    }
  }

  return {
    rate_hz: rate,
    seconds: Math.round((numSamples / rate) * 10) / 10,
    asymmetry_pct: asymmetryPct,
    psd_spectrum: psdSpectrum,
    channels,
  };
}

export function previewEeg(data: number[][], rate: number, seconds = 10, points = 1000) {
  const numSamples = data[0]?.length ?? 0;
  const segLen = Math.min(numSamples, Math.floor(rate * seconds));
  const step = Math.max(1, Math.floor(segLen / Math.floor(points / 2)));
  const n = Math.floor(segLen / step) * step;

  const channels = data.map((x) => {
    const out: number[] = [];
    if (step === 1) {
      for (let i = 0; i < n; i++) {
        out.push(Math.round(x[i] * 100) / 100);
      }
    } else {
      for (let i = 0; i < n; i += step) {
        let mn = Infinity;
        let mx = -Infinity;
        for (let j = 0; j < step; j++) {
          const v = x[i + j];
          if (v < mn) mn = v;
          if (v > mx) mx = v;
        }
        out.push(Math.round(mn * 100) / 100, Math.round(mx * 100) / 100);
      }
    }
    return out;
  });

  return {
    seconds: Math.round((segLen / rate) * 100) / 100,
    channels,
  };
}
