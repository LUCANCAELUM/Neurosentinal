// Canvas visualization primitives inspired by BrainMed+, BioSync, Full Analysis HUD & Wearable Telemetry Suite

function setupCanvas(canvas, cssWidth, cssHeight) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(120, Math.round(cssWidth || canvas.clientWidth || 280));
  const h = Math.max(60, Math.round(cssHeight || canvas.clientHeight || 120));
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  canvas.style.height = `${h}px`;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  return { ctx, w, h };
}

export function drawSegmentedRiskGauge(canvas, pct = 0, label = 'Baseline', sub = '24h Estimate') {
  const { ctx, w, h } = setupCanvas(canvas, canvas.clientWidth || 300, 156);
  ctx.clearRect(0, 0, w, h);

  const cx = w / 2;
  const cy = h - 22;
  const rOuter = Math.min(w * 0.42, h - 28);
  const rInner = rOuter - 20;
  const segments = 34;
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  const activeCount = Math.round((clamped / 100) * segments);

  for (let i = 0; i < segments; i++) {
    const t = i / (segments - 1);
    const angle = Math.PI + t * Math.PI;
    const active = i < activeCount || (clamped > 0 && i === 0);

    let col = '#1e293b';
    if (active) {
      if (t < 0.45) col = '#10b981';
      else if (t < 0.72) col = '#f59e0b';
      else col = '#f43f5e';
    } else {
      col = document.documentElement.classList.contains('dark') ? 'rgba(148, 163, 184, 0.16)' : 'rgba(15, 23, 42, 0.10)';
    }

    ctx.strokeStyle = col;
    ctx.lineWidth = i === activeCount - 1 && active ? 4 : 2.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * rInner, cy + Math.sin(angle) * rInner);
    ctx.lineTo(cx + Math.cos(angle) * rOuter, cy + Math.sin(angle) * rOuter);
    ctx.stroke();
  }

  const isDark = document.documentElement.classList.contains('dark');
  ctx.textAlign = 'center';
  ctx.fillStyle = isDark ? '#f8fafc' : '#0f172a';
  ctx.font = '700 28px "JetBrains Mono", monospace';
  ctx.fillText(`${Math.round(clamped)}%`, cx, cy - 26);

  ctx.fillStyle = clamped >= 55 ? '#f43f5e' : clamped >= 30 ? '#f59e0b' : '#10b981';
  ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(label, cx, cy - 6);

  ctx.fillStyle = isDark ? '#94a3b8' : '#64748b';
  ctx.font = '500 10px "JetBrains Mono", monospace';
  ctx.fillText(sub, cx, cy + 12);
}

export function drawBandWaveSparkline(canvas, color = '#22d3ee', freqHz = 10, power = 0.3, phase = 0) {
  const { ctx, w, h } = setupCanvas(canvas, canvas.clientWidth || 180, 48);
  ctx.clearRect(0, 0, w, h);

  const mid = h * 0.52;
  const amp = Math.max(4, Math.min(h * 0.38, 6 + power * 36));
  const points = 64;

  ctx.beginPath();
  for (let i = 0; i <= points; i++) {
    const u = i / points;
    const x = u * w;
    const env = Math.sin(u * Math.PI);
    const wave =
      Math.sin(u * Math.PI * (freqHz * 0.65) + phase) * 0.65 +
      Math.sin(u * Math.PI * (freqHz * 1.35) - phase * 0.7) * 0.35;
    const y = mid + wave * amp * (0.35 + 0.65 * env);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }

  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Subtle glow fill under curve
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, `${color}38`);
  grad.addColorStop(1, `${color}00`);
  ctx.fillStyle = grad;
  ctx.fill();
}

export function drawVitalWaveform(canvas, color = '#f43f5e', mode = 'ecg', seed = 0) {
  const { ctx, w, h } = setupCanvas(canvas, canvas.clientWidth || 180, 44);
  ctx.clearRect(0, 0, w, h);

  const mid = h * 0.56;
  const pts = 72;
  ctx.beginPath();
  for (let i = 0; i <= pts; i++) {
    const u = i / pts;
    const x = u * w;
    let y = mid;
    if (mode === 'ecg') {
      const cycle = ((u * 2.6 + seed) % 1);
      if (cycle > 0.18 && cycle < 0.28) y -= Math.sin(((cycle - 0.18) / 0.1) * Math.PI) * 5;
      else if (cycle >= 0.36 && cycle < 0.40) y += 5;
      else if (cycle >= 0.40 && cycle < 0.46) y -= (1 - Math.abs(cycle - 0.43) / 0.03) * (h * 0.46);
      else if (cycle >= 0.46 && cycle < 0.51) y += 7;
      else if (cycle > 0.60 && cycle < 0.76) y -= Math.sin(((cycle - 0.60) / 0.16) * Math.PI) * 7;
    } else if (mode === 'spo2') {
      const cycle = ((u * 2.4 + seed) % 1);
      y -= Math.sin(cycle * Math.PI) * (h * 0.32) + Math.sin(cycle * Math.PI * 2) * 3;
    } else {
      y -= Math.sin(u * Math.PI * 6 + seed) * (h * 0.25) * Math.cos(u * Math.PI * 2.3);
    }
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();
}

export function drawSymmetryBars(canvas, asymmetryPct = 4) {
  const { ctx, w, h } = setupCanvas(canvas, canvas.clientWidth || 320, 68);
  ctx.clearRect(0, 0, w, h);

  const bars = 28;
  const gap = 3;
  const bw = Math.max(3, (w - (bars - 1) * gap) / bars);
  const asym = Math.max(0, Math.min(100, Number(asymmetryPct) || 0)) / 100;
  const isDark = document.documentElement.classList.contains('dark');

  for (let i = 0; i < bars; i++) {
    const isLeft = i < bars / 2;
    const distFromCenter = Math.abs(i - (bars - 1) / 2) / (bars / 2);
    const baseHeight = 0.42 + 0.48 * Math.cos(distFromCenter * 1.15);
    const shift = isLeft ? 1 - asym * 0.35 : 1 + asym * 0.25;
    const bh = Math.max(8, Math.min(h - 18, baseHeight * shift * (h - 22)));
    const x = i * (bw + gap);
    const y = h - 16 - bh;

    ctx.fillStyle = isLeft ? '#22d3ee' : asym > 0.2 ? '#f59e0b' : '#10b981';
    ctx.beginPath();
    ctx.roundRect(x, y, bw, bh, 2);
    ctx.fill();
  }

  ctx.fillStyle = isDark ? '#94a3b8' : '#64748b';
  ctx.font = '500 10px "JetBrains Mono", monospace';
  ctx.textAlign = 'left';
  ctx.fillText('Left Hemisphere', 2, h - 3);
  ctx.textAlign = 'right';
  ctx.fillText('Right Hemisphere', w - 2, h - 3);
}

export function drawRadarChart(canvas, axes = []) {
  const { ctx, w, h } = setupCanvas(canvas, canvas.clientWidth || 300, 230);
  ctx.clearRect(0, 0, w, h);
  if (!axes.length) return;

  const cx = w / 2;
  const cy = h / 2 + 2;
  const r = Math.min(w, h) * 0.34;
  const n = axes.length;
  const isDark = document.documentElement.classList.contains('dark');

  // Concentric rings
  ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(15, 23, 42, 0.12)';
  ctx.lineWidth = 1;
  for (let ring = 1; ring <= 4; ring++) {
    const rr = (r * ring) / 4;
    ctx.beginPath();
    for (let i = 0; i <= n; i++) {
      const a = -Math.PI / 2 + ((i % n) / n) * Math.PI * 2;
      const px = cx + Math.cos(a) * rr;
      const py = cy + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }

  // Axis spokes & labels
  ctx.font = '500 10px "JetBrains Mono", monospace';
  ctx.fillStyle = isDark ? '#cbd5e1' : '#334155';
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(px, py);
    ctx.stroke();

    const lx = cx + Math.cos(a) * (r + 14);
    const ly = cy + Math.sin(a) * (r + 14);
    ctx.textAlign = Math.cos(a) > 0.2 ? 'left' : Math.cos(a) < -0.2 ? 'right' : 'center';
    ctx.textBaseline = Math.sin(a) > 0.2 ? 'top' : Math.sin(a) < -0.2 ? 'bottom' : 'middle';
    ctx.fillText(axes[i].label, lx, ly);
  }

  // Data polygon
  ctx.beginPath();
  for (let i = 0; i <= n; i++) {
    const item = axes[i % n];
    const val = Math.max(0.08, Math.min(1, Number(item.value) || 0));
    const a = -Math.PI / 2 + ((i % n) / n) * Math.PI * 2;
    const px = cx + Math.cos(a) * r * val;
    const py = cy + Math.sin(a) * r * val;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.fillStyle = 'rgba(34, 211, 238, 0.22)';
  ctx.fill();
  ctx.strokeStyle = '#22d3ee';
  ctx.lineWidth = 2;
  ctx.stroke();
}

export function drawSensingRing(canvas, active, mainText, subText, accent = '#3b82f6') {
  const { ctx, w, h } = setupCanvas(canvas, 176, 176);
  ctx.clearRect(0, 0, w, h);

  const cx = w / 2;
  const cy = h / 2;
  const r = 68;
  const isDark = document.documentElement.classList.contains('dark');

  // Dotted inner dial
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    ctx.fillStyle = isDark ? 'rgba(148, 163, 184, 0.25)' : 'rgba(15, 23, 42, 0.2)';
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * (r - 10), cy + Math.sin(a) * (r - 10), 1.3, 0, Math.PI * 2);
    ctx.fill();
  }

  // Outer track
  ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(15, 23, 42, 0.12)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();

  // Active arc
  ctx.strokeStyle = accent;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy, r, -Math.PI * 0.85, active ? Math.PI * 0.45 : -Math.PI * 0.2);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = isDark ? '#f8fafc' : '#0f172a';
  ctx.font = '700 24px "JetBrains Mono", monospace';
  ctx.fillText(mainText, cx, cy + 4);

  ctx.fillStyle = isDark ? '#94a3b8' : '#64748b';
  ctx.font = '500 11px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(subText, cx, cy + 24);
}

export function drawTopomapMini(canvas, label, range, intensity = 0.5) {
  const { ctx, w, h } = setupCanvas(canvas, 110, 128);
  ctx.clearRect(0, 0, w, h);

  const cx = w / 2;
  const cy = 48;
  const r = 34;

  // Nose & ears head silhouette
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - 5, cy - r + 2);
  ctx.lineTo(cx, cy - r - 6);
  ctx.lineTo(cx + 5, cy - r + 2);
  ctx.stroke();

  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Heat gradient inside head
  const grad = ctx.createRadialGradient(cx - 8, cy - 4, 2, cx, cy, r);
  const clamped = Math.max(0, Math.min(1, intensity));
  if (clamped > 0.45) {
    grad.addColorStop(0, 'rgba(244, 63, 94, 0.88)');
    grad.addColorStop(0.55, 'rgba(245, 158, 11, 0.52)');
    grad.addColorStop(1, 'rgba(16, 185, 129, 0.15)');
  } else {
    grad.addColorStop(0, 'rgba(16, 185, 129, 0.78)');
    grad.addColorStop(0.6, 'rgba(6, 182, 212, 0.35)');
    grad.addColorStop(1, 'rgba(15, 23, 42, 0.05)');
  }
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, r - 2, 0, Math.PI * 2);
  ctx.fill();

  const isDark = document.documentElement.classList.contains('dark');
  ctx.textAlign = 'center';
  ctx.fillStyle = isDark ? '#e2e8f0' : '#0f172a';
  ctx.font = '600 11px "JetBrains Mono", monospace';
  ctx.fillText(label, cx, h - 18);
  ctx.fillStyle = isDark ? '#94a3b8' : '#64748b';
  ctx.font = '400 10px "JetBrains Mono", monospace';
  ctx.fillText(range, cx, h - 5);
}
