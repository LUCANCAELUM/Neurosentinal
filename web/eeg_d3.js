const d3 = globalThis.d3;

const CHANNEL_COLORS = ['#22d3ee', '#10b981', '#38bdf8', '#a855f7', '#f59e0b', '#60a5fa', '#34d399', '#c084fc'];
const BAND_META = [
  { key: 'delta', label: 'Delta (0.5–4 Hz)', short: 'Delta', color: '#f59e0b' },
  { key: 'theta', label: 'Theta (4–8 Hz)', short: 'Theta', color: '#22d3ee' },
  { key: 'alpha', label: 'Alpha (8–13 Hz)', short: 'Alpha', color: '#10b981' },
  { key: 'beta', label: 'Beta (13–30 Hz)', short: 'Beta', color: '#38bdf8' },
  { key: 'gamma', label: 'Gamma (30–45 Hz)', short: 'Gamma', color: '#a855f7' },
];

function computeChannelStats(samples, rateHz = 250) {
  const n = samples.length;
  if (!n) return { mean: 0, robustStd: 0, spikes: [] };
  let sum = 0;
  for (let i = 0; i < n; i++) sum += samples[i];
  const mean = sum / n;

  const sorted = [...samples].sort((a, b) => a - b);
  const med = sorted[Math.floor(n / 2)] ?? 0;
  const absDev = sorted.map((v) => Math.abs(v - med)).sort((a, b) => a - b);
  const mad = absDev[Math.floor(n / 2)] ?? 0;
  const robustStd = mad * 1.4826;

  const spikes = [];
  if (robustStd > 1e-4) {
    const threshold = Math.max(25, 3.5 * robustStd);
    const refractory = Math.max(2, Math.floor(rateHz * 0.04));
    let lastIdx = -refractory - 1;
    for (let i = 1; i < n - 1; i++) {
      const dev = Math.abs(samples[i] - med);
      if (
        dev > threshold &&
        dev >= Math.abs(samples[i - 1] - med) &&
        dev >= Math.abs(samples[i + 1] - med) &&
        i - lastIdx >= refractory
      ) {
        spikes.push(i);
        lastIdx = i;
      }
    }
  }
  return { mean, robustStd, spikes };
}

/**
 * Interactive D3 multi-channel EEG waveform viewer with zoom/pan, gain scaling,
 * channel isolation, transient spike markers, and bisector crosshair inspection.
 */
export function createInteractiveEegWaveform(containerEl, opts = {}) {
  let channels = opts.channels || [];
  let names = opts.names || [];
  let seconds = Number(opts.seconds) || 4;
  let rateHz = Number(opts.rateHz) || 250;
  const laneHeight = Number(opts.laneHeight) || 54;
  const clipId = `eeg-clip-${Math.random().toString(36).slice(2, 9)}`;

  let gain = 1;
  let currentTransform = d3.zoomIdentity;
  let visibleSet = new Set(names.map((_, i) => i));
  let hoveredIdx = null;
  let destroyed = false;
  let statsCache = [];

  const rebuildStatsCache = () => {
    statsCache = channels.map((arr) => {
      const n = arr?.length || 0;
      return n ? computeChannelStats(arr, Math.max(100, Math.round(n / Math.max(0.5, seconds)))) : { mean: 0, robustStd: 0, spikes: [] };
    });
  };
  rebuildStatsCache();

  containerEl.replaceChildren();
  containerEl.classList.add('eeg-d3-wrap');

  const toolbar = document.createElement('div');
  toolbar.className = 'eeg-d3-toolbar';

  const channelControls = document.createElement('div');
  channelControls.className = 'eeg-d3-chips';

  const toolButtons = document.createElement('div');
  toolButtons.className = 'eeg-d3-controls';

  const gainLabel = document.createElement('span');
  gainLabel.className = 'eeg-d3-readout mono';

  const readoutBadge = document.createElement('div');
  readoutBadge.className = 'eeg-d3-live-bar mono';
  readoutBadge.textContent = 'Hover or drag to zoom · Scroll X-axis · Click channel chips to isolate';

  const stage = document.createElement('div');
  stage.className = 'eeg-d3-stage';

  const tooltip = document.createElement('div');
  tooltip.className = 'eeg-d3-tooltip mono';
  tooltip.style.display = 'none';

  const gainDown = document.createElement('button');
  gainDown.type = 'button';
  gainDown.className = 'icon-btn';
  gainDown.textContent = 'Gain −';
  gainDown.addEventListener('click', () => {
    gain = Math.max(0.25, Math.round((gain / 1.5) * 100) / 100);
    renderChart();
  });

  const gainUp = document.createElement('button');
  gainUp.type = 'button';
  gainUp.className = 'icon-btn';
  gainUp.textContent = 'Gain +';
  gainUp.addEventListener('click', () => {
    gain = Math.min(8, Math.round(gain * 1.5 * 100) / 100);
    renderChart();
  });

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'icon-btn';
  resetBtn.textContent = 'Reset zoom';

  toolButtons.append(gainLabel, gainDown, gainUp, resetBtn);
  toolbar.append(channelControls, toolButtons);
  stage.append(tooltip);
  containerEl.append(toolbar, readoutBadge, stage);

  const svg = d3.select(stage).append('svg').attr('class', 'eeg-d3-svg');
  const defs = svg.append('defs');
  const clipRect = defs.append('clipPath').attr('id', clipId).append('rect');

  const rootG = svg.append('g');
  const gridG = rootG.append('g').attr('class', 'eeg-d3-grid');
  const plotG = rootG.append('g').attr('clip-path', `url(#${clipId})`);
  const xAxisG = rootG.append('g').attr('class', 'eeg-d3-axis');
  const labelsG = svg.append('g').attr('class', 'eeg-d3-labels');
  const crosshairG = rootG.append('g').attr('clip-path', `url(#${clipId})`).style('display', 'none');
  const crosshairLine = crosshairG
    .append('line')
    .attr('stroke', '#22d3ee')
    .attr('stroke-width', 1.2)
    .attr('stroke-dasharray', '3,3');

  const overlay = rootG
    .append('rect')
    .attr('fill', 'transparent')
    .style('cursor', 'crosshair');

  let baseX = d3.scaleLinear();
  let currentX = d3.scaleLinear();
  let lastInnerW = 600;
  let lastInnerH = 220;

  const margin = { top: 12, right: 16, bottom: 26, left: 68 };

  const zoomBehavior = d3
    .zoom()
    .scaleExtent([1, 20])
    .on('zoom', (event) => {
      currentTransform = event.transform;
      renderWaveformsOnly();
    });

  resetBtn.addEventListener('click', () => {
    currentTransform = d3.zoomIdentity;
    overlay.call(zoomBehavior.transform, d3.zoomIdentity);
    renderWaveformsOnly();
  });

  function syncChannelChips() {
    channelControls.replaceChildren();
    names.forEach((name, idx) => {
      const active = visibleSet.has(idx);
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'eeg-d3-chip' + (active ? ' active' : '');
      chip.style.setProperty('--chip-color', CHANNEL_COLORS[idx % CHANNEL_COLORS.length]);
      chip.textContent = name;
      chip.title = active ? `Hide ${name}` : `Show ${name}`;
      chip.addEventListener('click', () => {
        if (visibleSet.has(idx)) {
          if (visibleSet.size === 1) return;
          visibleSet.delete(idx);
        } else {
          visibleSet.add(idx);
        }
        syncChannelChips();
        renderChart();
      });
      channelControls.append(chip);
    });
  }

  function activeIndices() {
    const out = [];
    for (let i = 0; i < channels.length; i++) {
      if (visibleSet.has(i)) out.push(i);
    }
    return out.length ? out : channels.map((_, i) => i);
  }

  function computeGlobalScale(indices) {
    let maxDev = 25;
    for (const i of indices) {
      const arr = channels[i];
      if (!arr?.length) continue;
      let sum = 0;
      for (let j = 0; j < arr.length; j++) sum += arr[j];
      const mean = sum / arr.length;
      for (let j = 0; j < arr.length; j++) {
        const d = Math.abs(arr[j] - mean);
        if (d > maxDev) maxDev = d;
      }
    }
    return maxDev / gain;
  }

  function updateCrosshair(pointerX, pointerY) {
    const indices = activeIndices();
    if (!indices.length || !channels[indices[0]]?.length) {
      crosshairG.style('display', 'none');
      tooltip.style.display = 'none';
      return;
    }

    const tSec = Math.max(0, Math.min(seconds, currentX.invert(pointerX)));
    const firstLen = channels[indices[0]].length;
    const sampleIdx = Math.max(0, Math.min(firstLen - 1, Math.round((tSec / Math.max(1e-6, seconds)) * (firstLen - 1))));
    hoveredIdx = sampleIdx;

    const xPos = currentX((sampleIdx / Math.max(1, firstLen - 1)) * seconds);
    crosshairG.style('display', null);
    crosshairLine.attr('x1', xPos).attr('x2', xPos).attr('y1', 0).attr('y2', lastInnerH);

    const rows = indices.map((chIdx) => {
      const arr = channels[chIdx];
      const val = arr[Math.min(sampleIdx, arr.length - 1)] ?? 0;
      return `${names[chIdx] || `CH${chIdx + 1}`}: ${val.toFixed(1)} µV`;
    });

    const zoomPct = `${currentTransform.k.toFixed(1)}×`;
    readoutBadge.textContent = `t = ${tSec.toFixed(3)} s · Zoom ${zoomPct} · ${rows.slice(0, 4).join(' · ')}`;

    tooltip.replaceChildren();
    const header = document.createElement('div');
    header.style.fontWeight = '700';
    header.style.color = '#22d3ee';
    header.textContent = `t = ${tSec.toFixed(3)} s (sample #${sampleIdx})`;
    tooltip.append(header);
    indices.slice(0, 8).forEach((chIdx) => {
      const arr = channels[chIdx];
      const val = arr[Math.min(sampleIdx, arr.length - 1)] ?? 0;
      const line = document.createElement('div');
      line.style.color = CHANNEL_COLORS[chIdx % CHANNEL_COLORS.length];
      line.textContent = `${names[chIdx] || `CH${chIdx + 1}`}: ${val.toFixed(2)} µV`;
      tooltip.append(line);
    });

    tooltip.style.display = 'block';
    const boxW = stage.clientWidth || 600;
    const left = Math.max(8, Math.min(Math.max(8, boxW - 190), pointerX + margin.left + 14));
    const top = Math.max(8, Math.min(Math.max(8, lastInnerH - 60), (pointerY || 20) + margin.top));
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  }

  function renderWaveformsOnly() {
    if (destroyed) return;
    const indices = activeIndices();
    if (!indices.length) return;

    currentX = currentTransform.rescaleX(baseX);
    xAxisG.call(
      d3
        .axisBottom(currentX)
        .ticks(Math.max(4, Math.floor(lastInnerW / 95)))
        .tickFormat((d) => `${Number(d).toFixed(currentTransform.k > 3 ? 2 : 1)}s`),
    );

    const scaleUv = computeGlobalScale(indices);
    gainLabel.textContent = `Gain ${gain}× · ±${Math.round(scaleUv)} µV`;

    const pathsData = [];
    const spikePoints = [];

    indices.forEach((chIdx, rowPos) => {
      const arr = channels[chIdx] || [];
      const n = arr.length;
      if (!n) return;
      const stats = statsCache[chIdx] || computeChannelStats(arr, Math.max(100, Math.round(n / Math.max(0.5, seconds))));
      const midY = laneHeight * (rowPos + 0.5);
      const yFn = (v) => midY - ((v - stats.mean) / Math.max(1e-6, scaleUv)) * (laneHeight * 0.44);

      const lineGen = d3
        .line()
        .x((_, j) => currentX((j / Math.max(1, n - 1)) * seconds))
        .y((v) => yFn(v));

      pathsData.push({
        chIdx,
        color: CHANNEL_COLORS[chIdx % CHANNEL_COLORS.length],
        d: lineGen(arr),
      });

      for (const sIdx of stats.spikes) {
        const sx = currentX((sIdx / Math.max(1, n - 1)) * seconds);
        if (sx >= -10 && sx <= lastInnerW + 10) {
          spikePoints.push({
            x: sx,
            y: yFn(arr[sIdx]),
            chName: names[chIdx] || `CH${chIdx + 1}`,
            val: arr[sIdx],
          });
        }
      }
    });

    plotG
      .selectAll('path.eeg-trace')
      .data(pathsData, (d) => d.chIdx)
      .join('path')
      .attr('class', 'eeg-trace')
      .attr('fill', 'none')
      .attr('stroke', (d) => d.color)
      .attr('stroke-width', 1.45)
      .attr('d', (d) => d.d);

    plotG
      .selectAll('circle.eeg-spike')
      .data(spikePoints)
      .join('circle')
      .attr('class', 'eeg-spike')
      .attr('cx', (d) => d.x)
      .attr('cy', (d) => d.y)
      .attr('r', 3.4)
      .attr('fill', '#f43f5e')
      .attr('stroke', '#fff1f2')
      .attr('stroke-width', 1);

    if (hoveredIdx != null && crosshairG.style('display') !== 'none') {
      const firstLen = channels[indices[0]]?.length || 1;
      const xPos = currentX((hoveredIdx / Math.max(1, firstLen - 1)) * seconds);
      crosshairLine.attr('x1', xPos).attr('x2', xPos);
    }
  }

  function renderChart() {
    if (destroyed || !stage.isConnected) return;
    const indices = activeIndices();
    const totalW = Math.max(320, stage.clientWidth || containerEl.clientWidth || 640);
    lastInnerW = Math.max(160, totalW - margin.left - margin.right);
    lastInnerH = Math.max(laneHeight, indices.length * laneHeight);
    const totalH = lastInnerH + margin.top + margin.bottom;

    svg.attr('width', totalW).attr('height', totalH).attr('viewBox', `0 0 ${totalW} ${totalH}`);
    rootG.attr('transform', `translate(${margin.left},${margin.top})`);
    clipRect.attr('width', lastInnerW).attr('height', lastInnerH);
    xAxisG.attr('transform', `translate(0,${lastInnerH})`);

    baseX = d3.scaleLinear().domain([0, Math.max(0.1, seconds)]).range([0, lastInnerW]);
    overlay
      .attr('width', lastInnerW)
      .attr('height', lastInnerH)
      .call(zoomBehavior.extent([[0, 0], [lastInnerW, lastInnerH]]).translateExtent([[0, 0], [lastInnerW, lastInnerH]]));

    // Horizontal channel lane rules & baselines
    const laneData = indices.map((chIdx, rowPos) => ({
      chIdx,
      name: names[chIdx] || `CH${chIdx + 1}`,
      color: CHANNEL_COLORS[chIdx % CHANNEL_COLORS.length],
      midY: laneHeight * (rowPos + 0.5),
      bottomY: laneHeight * (rowPos + 1),
    }));

    gridG
      .selectAll('line.lane-mid')
      .data(laneData, (d) => d.chIdx)
      .join('line')
      .attr('class', 'lane-mid')
      .attr('x1', 0)
      .attr('x2', lastInnerW)
      .attr('y1', (d) => d.midY)
      .attr('y2', (d) => d.midY)
      .attr('stroke', 'rgba(148, 184, 214, 0.14)')
      .attr('stroke-dasharray', '2,4');

    gridG
      .selectAll('line.lane-sep')
      .data(laneData, (d) => d.chIdx)
      .join('line')
      .attr('class', 'lane-sep')
      .attr('x1', 0)
      .attr('x2', lastInnerW)
      .attr('y1', (d) => d.bottomY)
      .attr('y2', (d) => d.bottomY)
      .attr('stroke', 'rgba(148, 184, 214, 0.08)');

    labelsG
      .selectAll('text.ch-label')
      .data(laneData, (d) => d.chIdx)
      .join('text')
      .attr('class', 'ch-label mono')
      .attr('x', margin.left - 10)
      .attr('y', (d) => margin.top + d.midY + 4)
      .attr('text-anchor', 'end')
      .attr('fill', (d) => d.color)
      .attr('font-size', '11px')
      .attr('font-weight', '600')
      .text((d) => d.name);

    renderWaveformsOnly();
  }

  overlay
    .on('mousemove', (event) => {
      const [px, py] = d3.pointer(event);
      updateCrosshair(px, py);
    })
    .on('mouseleave', () => {
      hoveredIdx = null;
      crosshairG.style('display', 'none');
      tooltip.style.display = 'none';
      readoutBadge.textContent = `Gain ${gain}× · ${rateHz} Hz · Hover waveform for µV readout · Drag or scroll to zoom`;
    });

  let ro = null;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => {
      if (!destroyed && stage.isConnected) renderChart();
    });
    ro.observe(stage);
  }

  syncChannelChips();
  requestAnimationFrame(() => renderChart());

  return {
    update(newChannels, newNames, newSeconds, newRateHz) {
      if (destroyed) return;
      const namesChanged =
        newNames &&
        (newNames.length !== names.length || newNames.some((n, idx) => n !== names[idx]));
      channels = newChannels || [];
      if (newNames) names = newNames;
      if (newSeconds != null) seconds = Number(newSeconds) || seconds;
      if (newRateHz != null) rateHz = Number(newRateHz) || rateHz;
      rebuildStatsCache();
      if (namesChanged) {
        visibleSet = new Set(names.map((_, i) => i));
        syncChannelChips();
        renderChart();
      } else {
        baseX.domain([0, Math.max(0.1, seconds)]);
        renderWaveformsOnly();
      }
    },
    destroy() {
      destroyed = true;
      if (ro) ro.disconnect();
    },
  };
}

function normalizeBandValues(rbp) {
  if (!rbp) return { delta: 0, theta: 0, alpha: 0, beta: 0, gamma: 0 };
  const raw = BAND_META.map((b) => Number(rbp[b.key]) || 0);
  const sum = raw.reduce((a, b) => a + b, 0);
  const scale = sum > 0 && sum <= 1.5 ? 100 : 1;
  const out = {};
  BAND_META.forEach((b, idx) => {
    out[b.key] = Math.round(raw[idx] * scale * 10) / 10;
  });
  return out;
}

/**
 * Interactive D3 CSV Summary Chart: visualizes per-channel spectral band distribution
 * (stacked or grouped) and slowing ratio / transient rate with hover & legend filtering.
 */
export function createEegSummaryD3Chart(containerEl, channelMetrics = []) {
  let mode = 'stacked'; // 'stacked' | 'grouped' | 'clinical'
  let highlightBand = null;
  let destroyed = false;

  containerEl.replaceChildren();
  containerEl.classList.add('eeg-d3-wrap');

  const valid = (channelMetrics || []).filter((c) => c && c.relative_band_power);
  if (!valid.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'No valid spectral band data in this recording (channels may be flat or disconnected).';
    containerEl.append(empty);
    return { destroy() {} };
  }

  const rows = valid.map((c) => ({
    name: c.name,
    ...normalizeBandValues(c.relative_band_power),
    slowing_ratio: Number(c.slowing_ratio) || 0,
    transients_per_min: Number(c.transients_per_min) || 0,
    flags: [...(c.quality_problems || []), ...(c.screening_flags || [])],
  }));

  const toolbar = document.createElement('div');
  toolbar.className = 'eeg-d3-toolbar';

  const modeGroup = document.createElement('div');
  modeGroup.className = 'eeg-d3-chips';

  const legend = document.createElement('div');
  legend.className = 'eeg-d3-chips';

  const stage = document.createElement('div');
  stage.className = 'eeg-d3-stage';

  const tooltip = document.createElement('div');
  tooltip.className = 'eeg-d3-tooltip mono';
  tooltip.style.display = 'none';

  const modeDefs = [
    ['stacked', 'Stacked Band Power (%)'],
    ['grouped', 'Grouped Bands (%)'],
    ['clinical', 'Slowing Ratio & Transients/m'],
  ];

  const renderModes = () => {
    modeGroup.replaceChildren();
    modeDefs.forEach(([id, lbl]) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'eeg-d3-chip' + (mode === id ? ' active' : '');
      btn.style.setProperty('--chip-color', '#22d3ee');
      btn.textContent = lbl;
      btn.addEventListener('click', () => {
        mode = id;
        highlightBand = null;
        renderModes();
        renderLegend();
        draw();
      });
      modeGroup.append(btn);
    });
  };

  const renderLegend = () => {
    legend.replaceChildren();
    if (mode === 'clinical') {
      [
        ['Slowing Ratio (δ+θ)/(α+β)', '#f59e0b'],
        ['Transients / min', '#f43f5e'],
      ].forEach(([lbl, color]) => {
        const chip = document.createElement('span');
        chip.className = 'eeg-d3-chip active';
        chip.style.setProperty('--chip-color', color);
        chip.textContent = lbl;
        legend.append(chip);
      });
      return;
    }

    BAND_META.forEach((b) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'eeg-d3-chip' + (!highlightBand || highlightBand === b.key ? ' active' : '');
      btn.style.setProperty('--chip-color', b.color);
      btn.textContent = b.short;
      btn.title = b.label;
      btn.addEventListener('click', () => {
        highlightBand = highlightBand === b.key ? null : b.key;
        renderLegend();
        draw();
      });
      legend.append(btn);
    });
  };

  toolbar.append(modeGroup, legend);
  stage.append(tooltip);
  containerEl.append(toolbar, stage);

  const svg = d3.select(stage).append('svg').attr('class', 'eeg-d3-svg');

  function showTip(event, htmlLines) {
    tooltip.replaceChildren();
    htmlLines.forEach((txt, idx) => {
      const d = document.createElement('div');
      if (idx === 0) {
        d.style.fontWeight = '700';
        d.style.color = '#22d3ee';
      }
      d.textContent = txt;
      tooltip.append(d);
    });
    tooltip.style.display = 'block';
    const rect = stage.getBoundingClientRect();
    const x = event.clientX - rect.left + 12;
    const y = Math.max(8, event.clientY - rect.top - 10);
    tooltip.style.left = `${Math.min(Math.max(8, rect.width - 220), x)}px`;
    tooltip.style.top = `${y}px`;
  }

  function hideTip() {
    tooltip.style.display = 'none';
  }

  function draw() {
    if (destroyed || !stage.isConnected) return;
    svg.selectAll('*').remove();

    const width = Math.max(320, stage.clientWidth || containerEl.clientWidth || 640);
    const height = 240;
    const margin = { top: 16, right: 48, bottom: 34, left: 48 };
    const innerW = Math.max(160, width - margin.left - margin.right);
    const innerH = height - margin.top - margin.bottom;

    svg.attr('width', width).attr('height', height).attr('viewBox', `0 0 ${width} ${height}`);
    const g = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    const x0 = d3
      .scaleBand()
      .domain(rows.map((r) => r.name))
      .range([0, innerW])
      .padding(0.24);

    g.append('g')
      .attr('class', 'eeg-d3-axis')
      .attr('transform', `translate(0,${innerH})`)
      .call(d3.axisBottom(x0));

    if (mode === 'stacked') {
      const y = d3.scaleLinear().domain([0, 100]).range([innerH, 0]);
      g.append('g').attr('class', 'eeg-d3-axis').call(d3.axisLeft(y).ticks(5).tickFormat((d) => `${d}%`));

      const stacked = d3.stack().keys(BAND_META.map((b) => b.key))(rows);
      g.selectAll('g.band-layer')
        .data(stacked)
        .join('g')
        .attr('class', 'band-layer')
        .attr('fill', (d) => BAND_META.find((b) => b.key === d.key)?.color || '#22d3ee')
        .attr('fill-opacity', (d) => (!highlightBand || highlightBand === d.key ? 0.92 : 0.22))
        .selectAll('rect')
        .data((d) => d.map((seg) => ({ key: d.key, seg })))
        .join('rect')
        .attr('x', (d) => x0(d.seg.data.name))
        .attr('y', (d) => y(Math.min(100, d.seg[1])))
        .attr('width', x0.bandwidth())
        .attr('height', (d) => Math.max(0, y(d.seg[0]) - y(Math.min(100, d.seg[1]))))
        .attr('rx', 2)
        .style('cursor', 'pointer')
        .on('mousemove', (event, d) => {
          const row = d.seg.data;
          const meta = BAND_META.find((b) => b.key === d.key);
          showTip(event, [
            `${row.name} · ${meta?.label || d.key}`,
            `Band Power: ${row[d.key]}%`,
            `Slowing Ratio: ${row.slowing_ratio}`,
            `Transients: ${row.transients_per_min}/min`,
            row.flags.length ? `Flags: ${row.flags.join(', ')}` : 'Flags: Nominal',
          ]);
        })
        .on('mouseleave', hideTip);
    } else if (mode === 'grouped') {
      const yMax = Math.max(40, d3.max(rows, (r) => Math.max(...BAND_META.map((b) => r[b.key]))) || 100);
      const y = d3.scaleLinear().domain([0, Math.min(100, Math.ceil(yMax / 10) * 10)]).range([innerH, 0]);
      g.append('g').attr('class', 'eeg-d3-axis').call(d3.axisLeft(y).ticks(5).tickFormat((d) => `${d}%`));

      const x1 = d3
        .scaleBand()
        .domain(BAND_META.map((b) => b.key))
        .range([0, x0.bandwidth()])
        .padding(0.1);

      const groups = g
        .selectAll('g.ch-grp')
        .data(rows)
        .join('g')
        .attr('transform', (r) => `translate(${x0(r.name)},0)`);

      groups
        .selectAll('rect')
        .data((r) => BAND_META.map((b) => ({ row: r, band: b, val: r[b.key] })))
        .join('rect')
        .attr('x', (d) => x1(d.band.key))
        .attr('y', (d) => y(d.val))
        .attr('width', x1.bandwidth())
        .attr('height', (d) => Math.max(0, innerH - y(d.val)))
        .attr('fill', (d) => d.band.color)
        .attr('fill-opacity', (d) => (!highlightBand || highlightBand === d.band.key ? 0.92 : 0.22))
        .attr('rx', 2)
        .style('cursor', 'pointer')
        .on('mousemove', (event, d) => {
          showTip(event, [
            `${d.row.name} · ${d.band.label}`,
            `Band Power: ${d.val}%`,
            `Slowing Ratio: ${d.row.slowing_ratio}`,
            `Transients: ${d.row.transients_per_min}/min`,
          ]);
        })
        .on('mouseleave', hideTip);
    } else {
      const maxSlow = Math.max(2.5, d3.max(rows, (r) => r.slowing_ratio) || 2.5);
      const maxTr = Math.max(8, d3.max(rows, (r) => r.transients_per_min) || 8);
      const ySlow = d3.scaleLinear().domain([0, Math.ceil(maxSlow * 1.15 * 10) / 10]).range([innerH, 0]);
      const yTr = d3.scaleLinear().domain([0, Math.ceil(maxTr * 1.15)]).range([innerH, 0]);

      g.append('g').attr('class', 'eeg-d3-axis').call(d3.axisLeft(ySlow).ticks(5));
      g.append('g')
        .attr('class', 'eeg-d3-axis')
        .attr('transform', `translate(${innerW},0)`)
        .call(d3.axisRight(yTr).ticks(5));

      // Threshold reference at slowing ratio = 2.0
      if (ySlow(2.0) >= 0 && ySlow(2.0) <= innerH) {
        g.append('line')
          .attr('x1', 0)
          .attr('x2', innerW)
          .attr('y1', ySlow(2.0))
          .attr('y2', ySlow(2.0))
          .attr('stroke', 'rgba(245, 158, 11, 0.5)')
          .attr('stroke-dasharray', '4,4');
      }

      const subW = Math.max(6, x0.bandwidth() / 2 - 3);
      const groups = g
        .selectAll('g.clin-grp')
        .data(rows)
        .join('g')
        .attr('transform', (r) => `translate(${x0(r.name)},0)`);

      groups
        .append('rect')
        .attr('x', 0)
        .attr('y', (r) => ySlow(r.slowing_ratio))
        .attr('width', subW)
        .attr('height', (r) => Math.max(0, innerH - ySlow(r.slowing_ratio)))
        .attr('fill', '#f59e0b')
        .attr('rx', 2)
        .style('cursor', 'pointer')
        .on('mousemove', (event, r) => {
          showTip(event, [
            `${r.name} · Slowing Ratio`,
            `Ratio (δ+θ)/(α+β): ${r.slowing_ratio}`,
            `Reference threshold: ≥ 2.00`,
            r.flags.length ? `Flags: ${r.flags.join(', ')}` : 'Flags: Nominal',
          ]);
        })
        .on('mouseleave', hideTip);

      groups
        .append('rect')
        .attr('x', subW + 4)
        .attr('y', (r) => yTr(r.transients_per_min))
        .attr('width', subW)
        .attr('height', (r) => Math.max(0, innerH - yTr(r.transients_per_min)))
        .attr('fill', '#f43f5e')
        .attr('rx', 2)
        .style('cursor', 'pointer')
        .on('mousemove', (event, r) => {
          showTip(event, [
            `${r.name} · Transient Rate`,
            `Sharp candidates: ${r.transients_per_min} / min`,
            `Reference threshold: ≥ 6.0 / min`,
            r.flags.length ? `Flags: ${r.flags.join(', ')}` : 'Flags: Nominal',
          ]);
        })
        .on('mouseleave', hideTip);
    }
  }

  let ro = null;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => {
      if (!destroyed && stage.isConnected) draw();
    });
    ro.observe(stage);
  }

  renderModes();
  renderLegend();
  requestAnimationFrame(() => draw());

  return {
    destroy() {
      destroyed = true;
      if (ro) ro.disconnect();
    },
  };
}

const FOUR_BANDS = [
  { key: 'delta', symbol: 'δ', name: 'Delta', range: [0.5, 4], rangeLabel: '0.5–4 Hz', color: '#f59e0b', desc: 'Slow-wave / deep sleep / post-ictal or focal slowing' },
  { key: 'theta', symbol: 'θ', name: 'Theta', range: [4, 8], rangeLabel: '4–8 Hz', color: '#22d3ee', desc: 'Drowsiness / temporal slowing rhythm' },
  { key: 'alpha', symbol: 'α', name: 'Alpha', range: [8, 13], rangeLabel: '8–13 Hz', color: '#10b981', desc: 'Resting awake posterior background rhythm' },
  { key: 'beta', symbol: 'β', name: 'Beta', range: [13, 30], rangeLabel: '13–30 Hz', color: '#38bdf8', desc: 'Alert cognitive / fast cortical activity' },
];

function fftRadix2Client(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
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
}

/**
 * Computes averaged Hann-windowed Welch-style PSD (0.5–30 Hz) directly in browser from multi-channel EEG arrays.
 */
export function computeClientPsdSpectrum(channels = [], rateHz = 150) {
  const valid = (channels || []).filter((c) => Array.isArray(c) && c.length >= 32);
  if (!valid.length) return { spectrum: [], bands: [] };

  const minLen = Math.min(...valid.map((c) => c.length));
  let segLen = 256;
  while (segLen > minLen && segLen > 64) segLen >>= 1;
  const nfft = Math.max(64, segLen);
  const nFreqs = Math.floor(nfft / 2) + 1;

  const win = new Float64Array(nfft);
  let winSqSum = 0;
  for (let i = 0; i < nfft; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / nfft));
    win[i] = w;
    winSqSum += w * w;
  }

  const psdAccum = new Float64Array(nFreqs);
  const re = new Float64Array(nfft);
  const im = new Float64Array(nfft);
  const step = Math.max(1, Math.floor(nfft / 2));

  let totalSegs = 0;
  for (const ch of valid) {
    for (let start = 0; start + nfft <= ch.length; start += step) {
      let mean = 0;
      for (let i = 0; i < nfft; i++) mean += ch[start + i];
      mean /= nfft;
      for (let i = 0; i < nfft; i++) {
        re[i] = (ch[start + i] - mean) * win[i];
        im[i] = 0;
      }
      fftRadix2Client(re, im);
      for (let k = 0; k < nFreqs; k++) {
        const magSq = re[k] * re[k] + im[k] * im[k];
        const scale = k === 0 || k === nFreqs - 1 ? 1 / (rateHz * winSqSum) : 2 / (rateHz * winSqSum);
        psdAccum[k] += magSq * scale;
      }
      totalSegs++;
    }
  }

  if (!totalSegs) return { spectrum: [], bands: [] };

  const spectrum = [];
  for (let k = 0; k < nFreqs; k++) {
    const hz = (k * rateHz) / nfft;
    if (hz >= 0.5 && hz <= 30.5) {
      spectrum.push({
        hz: Math.round(hz * 100) / 100,
        psd: Math.round((psdAccum[k] / totalSegs) * 1000) / 1000,
      });
    }
  }
  return buildBandBreakdownFromSpectrum(spectrum);
}

function buildBandBreakdownFromSpectrum(spectrum, fallbackChannels = null) {
  const cleanSpec = (spectrum || []).filter((p) => p && Number.isFinite(p.hz) && p.hz >= 0.5 && p.hz <= 30.5);

  const bands = FOUR_BANDS.map((meta) => {
    const pts = cleanSpec.filter((p) => p.hz >= meta.range[0] && p.hz < meta.range[1]);
    let meanDensity = 0;
    let peakHz = (meta.range[0] + meta.range[1]) / 2;
    let peakPsd = -1;
    if (pts.length) {
      let sum = 0;
      for (const p of pts) {
        sum += p.psd;
        if (p.psd > peakPsd) {
          peakPsd = p.psd;
          peakHz = p.hz;
        }
      }
      meanDensity = sum / pts.length;
    } else if (fallbackChannels?.length) {
      const densities = fallbackChannels
        .map((c) => c.band_density_uv2_hz?.[meta.key])
        .filter((v) => typeof v === 'number');
      const rels = fallbackChannels
        .map((c) => {
          const v = c.relative_band_power?.[meta.key];
          return typeof v === 'number' ? (v <= 1 ? v * 100 : v) : null;
        })
        .filter((v) => v !== null);
      meanDensity = densities.length
        ? densities.reduce((a, b) => a + b, 0) / densities.length
        : rels.length
          ? rels.reduce((a, b) => a + b, 0) / rels.length
          : 0;
    }
    const bandwidth = meta.range[1] - meta.range[0];
    return {
      ...meta,
      density: Math.round(meanDensity * 1000) / 1000,
      integrated: meanDensity * bandwidth,
      peakHz: Math.round(peakHz * 10) / 10,
      sharePct: 0,
    };
  });

  const totalInt = bands.reduce((acc, b) => acc + b.integrated, 0);
  if (totalInt > 0) {
    bands.forEach((b) => {
      b.sharePct = Math.round((b.integrated / totalInt) * 1000) / 10;
    });
  } else if (fallbackChannels?.length) {
    const relTotals = bands.map((b) => {
      const vals = fallbackChannels
        .map((c) => c.relative_band_power?.[b.key])
        .filter((v) => typeof v === 'number')
        .map((v) => (v <= 1 ? v * 100 : v));
      return vals.length ? vals.reduce((a, x) => a + x, 0) / vals.length : 0;
    });
    const sumRel = relTotals.reduce((a, b) => a + b, 0) || 1;
    bands.forEach((b, i) => {
      b.sharePct = Math.round((relTotals[i] / sumRel) * 1000) / 10;
    });
  }

  return { spectrum: cleanSpec, bands };
}

function reconstructSpectrumFromChannels(channels = []) {
  const valid = (channels || []).filter((c) => c?.relative_band_power);
  if (!valid.length) return { spectrum: [], bands: FOUR_BANDS.map((b) => ({ ...b, density: 0, sharePct: 25, peakHz: (b.range[0] + b.range[1]) / 2 })) };
  const bandCenters = { delta: 2.2, theta: 6.0, alpha: 10.2, beta: 19.5 };
  const bandSigma = { delta: 1.3, theta: 1.6, alpha: 1.8, beta: 5.5 };
  const weights = {};
  FOUR_BANDS.forEach((b) => {
    const vals = valid.map((c) => {
      const d = c.band_density_uv2_hz?.[b.key];
      if (typeof d === 'number') return d;
      const r = c.relative_band_power?.[b.key] || 0;
      return (r <= 1 ? r * 100 : r) * 0.4;
    });
    weights[b.key] = vals.reduce((a, x) => a + x, 0) / vals.length;
  });

  const spectrum = [];
  for (let hz = 0.5; hz <= 30; hz += 0.5) {
    let psd = 0.08 / (hz + 0.5);
    for (const b of FOUR_BANDS) {
      const mu = bandCenters[b.key];
      const sig = bandSigma[b.key];
      psd += weights[b.key] * Math.exp(-Math.pow((hz - mu) / sig, 2));
    }
    spectrum.push({ hz: Math.round(hz * 10) / 10, psd: Math.round(psd * 1000) / 1000 });
  }
  return buildBandBreakdownFromSpectrum(spectrum, valid);
}

/**
 * Interactive D3 Spectral Power Density (PSD) breakdown chart for Alpha, Beta, Theta, and Delta EEG frequency bands.
 * Displays continuous 0.5–30 Hz PSD curve with shaded band zones alongside 4-band power density breakdown bars.
 */
export function createSpectralPowerDensityChart(containerEl, opts = {}) {
  let scaleMode = 'linear'; // 'linear' | 'db' | 'pct'
  let activeBandKey = null;
  let sourceLabel = opts.label || 'EEG Spectrum';
  let currentData = { spectrum: [], bands: [] };
  let destroyed = false;

  const setFromInputs = (o = {}) => {
    if (o.label) sourceLabel = o.label;
    const rec = o.eegRecord?.body || null;
    if (rec?.psd_spectrum?.length) {
      currentData = buildBandBreakdownFromSpectrum(rec.psd_spectrum, rec.channels);
      sourceLabel = o.label || rec.filename || 'Imported EEG CSV';
    } else if (o.channels?.length) {
      currentData = computeClientPsdSpectrum(o.channels, o.rateHz || 150);
    } else if (rec?.channels?.length) {
      currentData = reconstructSpectrumFromChannels(rec.channels);
      sourceLabel = o.label || rec.filename || 'EEG Band Summary';
    } else {
      currentData = buildBandBreakdownFromSpectrum([], null);
    }
  };
  setFromInputs(opts);

  containerEl.replaceChildren();
  containerEl.classList.add('eeg-d3-wrap');

  const toolbar = document.createElement('div');
  toolbar.className = 'eeg-d3-toolbar';

  const modeChips = document.createElement('div');
  modeChips.className = 'eeg-d3-chips';

  const bandChips = document.createElement('div');
  bandChips.className = 'eeg-d3-chips';

  const summaryBar = document.createElement('div');
  summaryBar.className = 'eeg-d3-live-bar mono';

  const stage = document.createElement('div');
  stage.className = 'eeg-d3-stage';

  const tooltip = document.createElement('div');
  tooltip.className = 'eeg-d3-tooltip mono';
  tooltip.style.display = 'none';

  toolbar.append(modeChips, bandChips);
  stage.append(tooltip);
  containerEl.append(toolbar, summaryBar, stage);

  const svg = d3.select(stage).append('svg').attr('class', 'eeg-d3-svg');

  const scaleDefs = [
    ['linear', 'PSD (µV²/Hz)'],
    ['db', 'Log PSD (dB)'],
    ['pct', 'Band Share (%)'],
  ];

  const renderControls = () => {
    modeChips.replaceChildren();
    scaleDefs.forEach(([id, lbl]) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'eeg-d3-chip' + (scaleMode === id ? ' active' : '');
      btn.style.setProperty('--chip-color', '#22d3ee');
      btn.textContent = lbl;
      btn.addEventListener('click', () => {
        scaleMode = id;
        renderControls();
        draw();
      });
      modeChips.append(btn);
    });

    bandChips.replaceChildren();
    FOUR_BANDS.forEach((b) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'eeg-d3-chip' + (!activeBandKey || activeBandKey === b.key ? ' active' : '');
      btn.style.setProperty('--chip-color', b.color);
      btn.textContent = `${b.symbol} ${b.name} (${b.rangeLabel})`;
      btn.title = b.desc;
      btn.addEventListener('click', () => {
        activeBandKey = activeBandKey === b.key ? null : b.key;
        renderControls();
        draw();
      });
      bandChips.append(btn);
    });
  };

  function showTip(event, lines) {
    tooltip.replaceChildren();
    lines.forEach((txt, idx) => {
      const div = document.createElement('div');
      if (idx === 0) {
        div.style.fontWeight = '700';
        div.style.color = '#22d3ee';
      }
      div.textContent = txt;
      tooltip.append(div);
    });
    tooltip.style.display = 'block';
    const rect = stage.getBoundingClientRect();
    const x = event.clientX - rect.left + 12;
    const y = Math.max(8, event.clientY - rect.top - 12);
    tooltip.style.left = `${Math.max(8, Math.min(Math.max(8, rect.width - 230), x))}px`;
    tooltip.style.top = `${y}px`;
  }

  function hideTip() {
    tooltip.style.display = 'none';
  }

  function bandForHz(hz) {
    return FOUR_BANDS.find((b) => hz >= b.range[0] && hz < b.range[1]) || FOUR_BANDS[3];
  }

  function draw() {
    if (destroyed || !stage.isConnected) return;
    svg.selectAll('*').remove();

    const { spectrum, bands } = currentData;
    const dominant = [...bands].sort((a, b) => b.sharePct - a.sharePct)[0];
    summaryBar.textContent = `${sourceLabel} · Dominant: ${dominant ? `${dominant.symbol} ${dominant.name} (${dominant.sharePct}%, ${dominant.density} µV²/Hz)` : '–'} · Hover spectrum or bars to inspect`;

    const width = Math.max(320, stage.clientWidth || containerEl.clientWidth || 640);
    const stackedLayout = width < 680;
    const height = stackedLayout ? 420 : 255;

    svg.attr('width', width).attr('height', height).attr('viewBox', `0 0 ${width} ${height}`);

    const leftW = stackedLayout ? width : Math.round(width * 0.61);
    const rightX = stackedLayout ? 0 : leftW + 8;
    const rightW = stackedLayout ? width : width - rightX;
    const specH = stackedLayout ? 210 : height;
    const barY = stackedLayout ? 216 : 0;
    const barH = stackedLayout ? 198 : height;

    // 1. Left / Top Panel: Continuous 0.5–30 Hz PSD Curve
    const mSpec = { top: 20, right: 16, bottom: 32, left: 50 };
    const sW = Math.max(120, leftW - mSpec.left - mSpec.right);
    const sH = Math.max(80, specH - mSpec.top - mSpec.bottom);
    const gSpec = svg.append('g').attr('transform', `translate(${mSpec.left},${mSpec.top})`);

    const xHz = d3.scaleLinear().domain([0.5, 30]).range([0, sW]);
    const toVal = (psd) => (scaleMode === 'db' ? 10 * Math.log10(Math.max(1e-4, psd)) : Math.max(0, psd));

    const vals = spectrum.map((p) => toVal(p.psd));
    const yMin = scaleMode === 'db' ? Math.min(-20, d3.min(vals) ?? -20) : 0;
    const yMax = scaleMode === 'db' ? Math.max(10, (d3.max(vals) ?? 15) + 4) : Math.max(5, (d3.max(vals) ?? 10) * 1.15);
    const yPsd = d3.scaleLinear().domain([yMin, yMax]).nice().range([sH, 0]);

    // Shaded Alpha, Beta, Theta, Delta frequency bands
    FOUR_BANDS.forEach((b) => {
      const bx0 = xHz(Math.max(0.5, b.range[0]));
      const bx1 = xHz(Math.min(30, b.range[1]));
      const isDim = activeBandKey && activeBandKey !== b.key;
      gSpec
        .append('rect')
        .attr('x', bx0)
        .attr('y', 0)
        .attr('width', Math.max(1, bx1 - bx0))
        .attr('height', sH)
        .attr('fill', b.color)
        .attr('fill-opacity', isDim ? 0.03 : 0.12);

      gSpec
        .append('line')
        .attr('x1', bx1)
        .attr('x2', bx1)
        .attr('y1', 0)
        .attr('y2', sH)
        .attr('stroke', 'rgba(148, 184, 214, 0.22)')
        .attr('stroke-dasharray', '3,3');

      gSpec
        .append('text')
        .attr('x', (bx0 + bx1) / 2)
        .attr('y', -6)
        .attr('text-anchor', 'middle')
        .attr('fill', b.color)
        .attr('opacity', isDim ? 0.4 : 0.95)
        .attr('font-family', 'JetBrains Mono, monospace')
        .attr('font-size', '10px')
        .attr('font-weight', '600')
        .text(`${b.symbol} ${b.name}`);
    });

    gSpec
      .append('g')
      .attr('class', 'eeg-d3-axis')
      .attr('transform', `translate(0,${sH})`)
      .call(d3.axisBottom(xHz).tickValues([0.5, 4, 8, 13, 20, 30]).tickFormat((d) => `${d}Hz`));

    gSpec
      .append('g')
      .attr('class', 'eeg-d3-axis')
      .call(d3.axisLeft(yPsd).ticks(4).tickFormat((d) => (scaleMode === 'db' ? `${d}dB` : `${d}`)));

    if (spectrum.length >= 2) {
      const defs = svg.append('defs');
      const gradId = `psd-grad-${Math.random().toString(36).slice(2, 8)}`;
      const lg = defs.append('linearGradient').attr('id', gradId).attr('x1', '0%').attr('x2', '100%');
      lg.append('stop').attr('offset', '0%').attr('stop-color', '#f59e0b');
      lg.append('stop').attr('offset', '18%').attr('stop-color', '#22d3ee');
      lg.append('stop').attr('offset', '38%').attr('stop-color', '#10b981');
      lg.append('stop').attr('offset', '100%').attr('stop-color', '#38bdf8');

      const clippedSpec = spectrum.filter((p) => p.hz >= 0.5 && p.hz <= 30);
      const area = d3
        .area()
        .x((p) => xHz(p.hz))
        .y0(sH)
        .y1((p) => yPsd(toVal(p.psd)))
        .curve(d3.curveMonotoneX);

      const line = d3
        .line()
        .x((p) => xHz(p.hz))
        .y((p) => yPsd(toVal(p.psd)))
        .curve(d3.curveMonotoneX);

      gSpec
        .append('path')
        .datum(clippedSpec)
        .attr('fill', `url(#${gradId})`)
        .attr('fill-opacity', 0.22)
        .attr('d', area);

      gSpec
        .append('path')
        .datum(clippedSpec)
        .attr('fill', 'none')
        .attr('stroke', `url(#${gradId})`)
        .attr('stroke-width', 2.2)
        .attr('d', line);

      const hoverG = gSpec.append('g').style('display', 'none');
      const hoverLine = hoverG.append('line').attr('y1', 0).attr('y2', sH).attr('stroke', '#e2e8f0').attr('stroke-dasharray', '3,3');
      const hoverDot = hoverG.append('circle').attr('r', 4).attr('fill', '#22d3ee').attr('stroke', '#040914').attr('stroke-width', 1.5);
      const bisectHz = d3.bisector((d) => d.hz).left;

      gSpec
        .append('rect')
        .attr('width', sW)
        .attr('height', sH)
        .attr('fill', 'transparent')
        .style('cursor', 'crosshair')
        .on('mousemove', (event) => {
          const [mx] = d3.pointer(event);
          const hz = Math.max(0.5, Math.min(30, xHz.invert(mx)));
          const idx = Math.min(clippedSpec.length - 1, Math.max(0, bisectHz(clippedSpec, hz)));
          const pt = clippedSpec[idx];
          if (!pt) return;
          const b = bandForHz(pt.hz);
          const px = xHz(pt.hz);
          const py = yPsd(toVal(pt.psd));
          hoverG.style('display', null);
          hoverLine.attr('x1', px).attr('x2', px);
          hoverDot.attr('cx', px).attr('cy', py).attr('fill', b.color);
          const db = (10 * Math.log10(Math.max(1e-4, pt.psd))).toFixed(1);
          showTip(event, [
            `${pt.hz.toFixed(1)} Hz · ${b.symbol} ${b.name} (${b.rangeLabel})`,
            `Power Density: ${pt.psd.toFixed(2)} µV²/Hz`,
            `Log Power: ${db} dB`,
            b.desc,
          ]);
        })
        .on('mouseleave', () => {
          hoverG.style('display', 'none');
          hideTip();
        });
    }

    // 2. Right / Bottom Panel: 4-Band Spectral Power Density Breakdown Bars
    const mBar = { top: 24, right: 64, bottom: 28, left: 90 };
    const bW = Math.max(100, rightW - mBar.left - mBar.right);
    const bH = Math.max(90, barH - mBar.top - mBar.bottom);
    const gBar = svg.append('g').attr('transform', `translate(${rightX + mBar.left},${barY + mBar.top})`);

    gBar
      .append('text')
      .attr('x', 0)
      .attr('y', -9)
      .attr('fill', '#cbd5e1')
      .attr('font-family', 'JetBrains Mono, monospace')
      .attr('font-size', '10px')
      .attr('font-weight', '600')
      .text(scaleMode === 'pct' ? '4-BAND SHARE (%)' : scaleMode === 'db' ? 'BAND POWER (dB µV²/Hz)' : 'MEAN DENSITY (µV²/Hz)');

    const yBand = d3
      .scaleBand()
      .domain(bands.map((b) => b.name))
      .range([0, bH])
      .padding(0.28);

    const metricForBand = (b) => {
      if (scaleMode === 'pct') return b.sharePct;
      if (scaleMode === 'db') return Math.max(0, 10 * Math.log10(Math.max(1, b.density)) + 10);
      return b.density;
    };

    const maxBarVal =
      scaleMode === 'pct'
        ? 100
        : Math.max(5, (d3.max(bands, metricForBand) || 10) * 1.15);
    const xBar = d3.scaleLinear().domain([0, maxBarVal]).range([0, bW]);

    gBar
      .append('g')
      .attr('class', 'eeg-d3-axis')
      .call(d3.axisLeft(yBand).tickSize(0))
      .selectAll('text')
      .attr('fill', (name) => FOUR_BANDS.find((b) => b.name === name)?.color || '#cbd5e1')
      .attr('font-weight', '600')
      .text((name) => {
        const meta = FOUR_BANDS.find((b) => b.name === name);
        return meta ? `${meta.symbol} ${meta.name}` : name;
      });

    gBar
      .append('g')
      .attr('class', 'eeg-d3-axis')
      .attr('transform', `translate(0,${bH})`)
      .call(d3.axisBottom(xBar).ticks(4).tickFormat((d) => (scaleMode === 'pct' ? `${d}%` : `${d}`)));

    gBar
      .selectAll('rect.band-bar-bg')
      .data(bands)
      .join('rect')
      .attr('class', 'band-bar-bg')
      .attr('x', 0)
      .attr('y', (b) => yBand(b.name))
      .attr('width', bW)
      .attr('height', yBand.bandwidth())
      .attr('rx', 4)
      .attr('fill', 'rgba(148, 184, 214, 0.08)');

    gBar
      .selectAll('rect.band-bar')
      .data(bands)
      .join('rect')
      .attr('class', 'band-bar')
      .attr('x', 0)
      .attr('y', (b) => yBand(b.name))
      .attr('width', (b) => Math.max(2, xBar(metricForBand(b))))
      .attr('height', yBand.bandwidth())
      .attr('rx', 4)
      .attr('fill', (b) => b.color)
      .attr('fill-opacity', (b) => (!activeBandKey || activeBandKey === b.key ? 0.92 : 0.25))
      .style('cursor', 'pointer')
      .on('mousemove', (event, b) => {
        showTip(event, [
          `${b.symbol} ${b.name} (${b.rangeLabel})`,
          `Mean Density: ${b.density.toFixed(2)} µV²/Hz`,
          `Relative Share: ${b.sharePct}%`,
          `Peak Frequency: ${b.peakHz} Hz`,
          b.desc,
        ]);
      })
      .on('mouseleave', hideTip);

    gBar
      .selectAll('text.band-val')
      .data(bands)
      .join('text')
      .attr('class', 'band-val mono')
      .attr('x', bW + 6)
      .attr('y', (b) => yBand(b.name) + yBand.bandwidth() / 2 + 4)
      .attr('fill', '#e2e8f0')
      .attr('font-size', '10px')
      .text((b) => (scaleMode === 'pct' ? `${b.sharePct}%` : `${b.density.toFixed(1)} · ${b.sharePct}%`));
  }

  let ro = null;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => {
      if (!destroyed && stage.isConnected) draw();
    });
    ro.observe(stage);
  }

  renderControls();
  requestAnimationFrame(() => draw());

  return {
    updateFromChannels(channels, rateHz = 150, label = 'Live 4-Ch Stream (Welch PSD)') {
      if (destroyed) return;
      setFromInputs({ channels, rateHz, label });
      draw();
    },
    updateFromRecord(eegRecord, label) {
      if (destroyed) return;
      setFromInputs({ eegRecord, label });
      draw();
    },
    destroy() {
      destroyed = true;
      if (ro) ro.disconnect();
    },
  };
}
