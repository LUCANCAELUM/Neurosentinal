// Formatted Clinical PDF Report Export for Neurologist & Cardiologist Review (via bundled jsPDF UMD)

function getJsPdfCtor() {
  const ctor = globalThis.jspdf?.jsPDF || globalThis.jsPDF;
  if (!ctor) {
    throw new Error('PDF library is still loading. Please reload or try again in a moment.');
  }
  return ctor;
}

function fmtDate(iso) {
  if (!iso) return '–';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

function normPct(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '–';
  const pct = v <= 1 ? v * 100 : v;
  return `${Math.round(pct * 10) / 10}%`;
}

export function exportNeurologistPdf({
  patientName = 'Patient',
  records = [],
  safetyPlan = {},
  contacts = [],
  sharedMembers = [],
  patterns = null,
  ml = null,
  wearablePackets = [],
}) {
  const JsPDF = getJsPdfCtor();
  const doc = new JsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 42;
  const maxW = pageW - margin * 2;
  let y = 46;

  const ensureSpace = (needed = 40) => {
    if (y + needed <= pageH - 46) return;
    doc.addPage();
    y = 46;
  };

  const sectionHeader = (title) => {
    ensureSpace(44);
    y += 8;
    doc.setFillColor(12, 24, 42);
    doc.roundedRect(margin, y, maxW, 22, 4, 4, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(34, 211, 238);
    doc.text(title.toUpperCase(), margin + 10, y + 14.5);
    y += 32;
    doc.setTextColor(25, 35, 50);
  };

  const writeWrapped = (text, opts = {}) => {
    const size = opts.size ?? 9.5;
    const bold = opts.bold ?? false;
    const color = opts.color ?? [30, 41, 59];
    const indent = opts.indent ?? 0;
    const lineH = opts.lineH ?? size * 1.42;
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(...color);
    const lines = doc.splitTextToSize(String(text || ''), maxW - indent);
    for (const line of lines) {
      ensureSpace(lineH + 4);
      doc.text(line, margin + indent, y);
      y += lineH;
    }
  };

  // Top Header Banner
  doc.setFillColor(7, 13, 24);
  doc.rect(0, 0, pageW, 84, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(34, 211, 238);
  doc.text('NeuroSentinel Clinical Review Report', margin, 34);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(203, 213, 225);
  doc.text(`Patient: ${patientName}   |   Generated: ${new Date().toLocaleString()}`, margin, 53);
  doc.text('Comprehensive Seizure Diary, EEG Spectral Summaries, Medication Adherence & Cardiac/Wearable Telemetry', margin, 68);
  y = 102;

  // Clinical Disclaimer Box
  doc.setFillColor(255, 251, 235);
  doc.setDrawColor(245, 158, 11);
  doc.roundedRect(margin, y, maxW, 34, 4, 4, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(146, 64, 14);
  doc.text('CLINICAL DISCLAIMER:', margin + 8, y + 13);
  doc.setFont('helvetica', 'normal');
  doc.text(
    'Patient-recorded diary, screening EEG metrics, and telemetry summaries are informational aids for clinician review and do not establish a medical diagnosis.',
    margin + 8,
    y + 25,
    { maxWidth: maxW - 16 },
  );
  y += 46;

  // 1. Patient & Emergency Contacts Overview
  sectionHeader('1. Patient Safety Plan & Trusted / Relative Contacts');
  writeWrapped(`Primary Emergency Number: ${safetyPlan?.emergency_number || '112'}`, { bold: true });
  if (safetyPlan?.notes) {
    writeWrapped(`Care / First-Aid Instructions: ${safetyPlan.notes}`, { indent: 8 });
  }
  if (contacts.length > 0) {
    writeWrapped('Relatives & Trusted Contacts (SMS / Call / WhatsApp SOS):', { bold: true });
    for (const c of contacts) {
      const parts = [
        `${c.name} (${c.relation || 'Relative'})`,
        c.phone ? `Mobile: ${c.phone}` : null,
        c.whatsapp ? `WhatsApp: ${c.whatsapp}` : null,
        c.email ? `Email: ${c.email}` : null,
      ].filter(Boolean);
      writeWrapped(`• ${parts.join('  |  ')}`, { indent: 10, size: 9 });
    }
  } else {
    writeWrapped('No personal relatives or trusted contacts configured.', { color: [100, 116, 139], indent: 8 });
  }
  if (sharedMembers.length > 0) {
    writeWrapped(
      `Shared Care Team: ${sharedMembers.map((m) => `${m.name} (${m.role})`).join(', ')}`,
      { indent: 8, size: 9 },
    );
  }

  // 2. 30-Day Clinical Pattern & ML Risk Summary
  sectionHeader('2. Clinical Patterns & ML 24-Hour Risk Summary');
  const brief = patterns?.diagnostic_brief;
  if (brief) {
    writeWrapped(
      `Consensus Labels — Confirmed: ${brief.labels?.confirmed ?? 0}, Suspected: ${brief.labels?.suspected ?? 0}, Not Seizure: ${brief.labels?.not_seizure ?? 0}, Unreviewed: ${brief.labels?.unreviewed ?? 0}`,
    );
    writeWrapped(
      `Awareness Semiology — Aware: ${brief.awareness?.aware ?? 0}, Impaired: ${brief.awareness?.impaired ?? 0}, Unknown: ${brief.awareness?.unknown ?? 0}`,
    );
    writeWrapped(
      `Duration Profile — ${brief.median_duration_sec != null ? `Median ${brief.median_duration_sec}s, Max ${brief.max_duration_sec}s` : 'No durations recorded'}   |   30d Dose Adherence: ${brief.adherence_pct != null ? `${brief.adherence_pct}% (${brief.doses_30d_taken}/${brief.doses_30d_total})` : 'No doses logged'}`,
    );
    if (Array.isArray(brief.clinical_clues) && brief.clinical_clues.length > 0) {
      writeWrapped('Observed Clinical Clues:', { bold: true });
      for (const clue of brief.clinical_clues) {
        writeWrapped(`• ${clue}`, { indent: 10, size: 9 });
      }
    }
  } else {
    writeWrapped('Insufficient logged diary history for pattern summary.', { color: [100, 116, 139] });
  }

  if (ml?.ready) {
    writeWrapped(
      `Personalized ML 24h Risk Index: ${ml.probability_pct}% (${ml.tier})  |  ROC-AUC: ${ml.metrics?.roc_auc ?? '–'}  |  Brier: ${ml.metrics?.brier_score ?? '–'}  |  Balanced Acc: ${ml.metrics?.balanced_accuracy_pct ?? '–'}% (${ml.metrics?.sample_windows ?? 0}d fit)`,
      { bold: true, color: [15, 23, 42] },
    );
  } else {
    const req = ml?.requirements;
    writeWrapped(
      `ML Personal Model: Needs 10+ logged days with event & event-free windows (currently ${req?.total_days ?? 0} days logged).`,
      { color: [100, 116, 139], size: 9 },
    );
  }

  // 3. Medication Adherence Report
  sectionHeader('3. Medication Adherence Report');
  const meds = records.filter((r) => r.kind === 'medication');
  const doses = records.filter((r) => r.kind === 'dose');
  if (meds.length === 0) {
    writeWrapped('No medications recorded.', { color: [100, 116, 139] });
  } else {
    for (const m of meds) {
      const mDoses = doses.filter((d) => String(d.body?.medication_id) === String(m.id));
      const d30 = mDoses.filter((d) => Date.now() - Date.parse(d.occurred_at) < 30 * 864e5);
      const taken30 = d30.filter((d) => d.body?.status === 'taken').length;
      const pct30 = d30.length ? `${Math.round((taken30 / d30.length) * 100)}%` : 'No doses logged';
      const sched = Array.isArray(m.body?.schedule_times) && m.body.schedule_times.length
        ? m.body.schedule_times.join(', ')
        : 'As directed';
      writeWrapped(
        `• ${m.body?.name || 'Medication'} ${m.body?.dose || ''} — Schedule: [${sched}] — 30d Adherence: ${pct30} (${taken30}/${d30.length} taken)`,
        { bold: true, size: 9.2 },
      );
      const recentDoses = mDoses.slice(0, 4).map((d) => `${d.body?.status} (${fmtDate(d.occurred_at)})`);
      if (recentDoses.length) {
        writeWrapped(`Recent doses: ${recentDoses.join(' · ')}`, { indent: 14, size: 8.5, color: [71, 85, 105] });
      }
    }
  }

  // 4. Seizure & Aura Log
  sectionHeader('4. Seizure & Aura Event Log');
  const seizures = records.filter((r) => r.kind === 'seizure').slice(0, 40);
  const auras = records.filter((r) => r.kind === 'aura').slice(0, 20);
  if (seizures.length === 0) {
    writeWrapped('No seizure events logged.', { color: [100, 116, 139] });
  } else {
    for (const s of seizures) {
      const b = s.body || {};
      const dur = b.duration_seconds != null ? `${b.duration_seconds}s` : 'unknown dur';
      const lbl = s.label ? `${s.label} (${s.labelled_by})` : 'unreviewed';
      writeWrapped(
        `• ${fmtDate(s.occurred_at)}  |  Dur: ${dur}  |  Awareness: ${b.awareness || 'unknown'}  |  Review: ${lbl}`,
        { bold: true, size: 9 },
      );
      if (b.description) {
        writeWrapped(`Notes: ${b.description}`, { indent: 14, size: 8.6, color: [71, 85, 105] });
      }
    }
  }
  if (auras.length > 0) {
    writeWrapped(
      `Recent Auras (${auras.length}): ${auras.map((a) => `${a.body?.symptom || 'Aura'} (${fmtDate(a.occurred_at)})`).join(' · ')}`,
      { size: 8.8, color: [51, 65, 85] },
    );
  }

  // 5. EEG Recording & Welch PSD Summaries
  sectionHeader('5. EEG Recording & Welch Spectral Power Density Summaries');
  const eegs = records.filter((r) => r.kind === 'eeg').slice(0, 10);
  if (eegs.length === 0) {
    writeWrapped('No EEG CSV recordings imported.', { color: [100, 116, 139] });
  } else {
    for (const e of eegs) {
      const b = e.body || {};
      writeWrapped(
        `Recording: ${b.filename || 'EEG.csv'}   |   Date: ${fmtDate(e.occurred_at)}   |   ${b.seconds ?? '–'} s @ ${b.rate_hz ?? '–'} Hz   |   Asymmetry: ${b.asymmetry_pct != null ? `${b.asymmetry_pct}%` : '–'}`,
        { bold: true, size: 9.2 },
      );
      const chs = Array.isArray(b.channels) ? b.channels : [];
      for (const c of chs) {
        const bp = c.relative_band_power || {};
        const flags = [...(c.quality_problems || []), ...(c.screening_flags || [])].join('; ') || 'Nominal';
        writeWrapped(
          `${c.name}: δ ${normPct(bp.delta)}, θ ${normPct(bp.theta)}, α ${normPct(bp.alpha)}, β ${normPct(bp.beta)}, γ ${normPct(bp.gamma)} | Slow ratio: ${c.slowing_ratio ?? '–'} | Tr/min: ${c.transients_per_min ?? '–'} | ${flags}`,
          { indent: 10, size: 8.3, color: [51, 65, 85] },
        );
      }
      y += 4;
    }
  }

  // 6. Cardiac, Pacemaker & Wearable Emergency Alerts / Telemetry
  sectionHeader('6. Cardiac, Pacemaker & Wearable Emergency Alerts / Telemetry');
  const sosAlerts = records.filter((r) => r.kind === 'alert').slice(0, 20);
  if (sosAlerts.length > 0) {
    writeWrapped(`Logged SOS / Critical Alerts (${sosAlerts.length}):`, { bold: true });
    for (const a of sosAlerts) {
      const gps = a.body?.gps;
      const gpsTxt = gps && typeof gps.lat === 'number' ? ` | GPS: ${gps.lat}, ${gps.lon}` : '';
      writeWrapped(
        `• ${fmtDate(a.occurred_at)} — ${a.body?.seizure_status || a.body?.trigger || 'SOS'}: ${a.body?.message || ''}${gpsTxt}`,
        { indent: 8, size: 8.6 },
      );
    }
  } else {
    writeWrapped('No SOS emergency alerts logged.', { color: [100, 116, 139], size: 9 });
  }

  const packets = (wearablePackets || []).slice(0, 12);
  if (packets.length > 0) {
    writeWrapped(`Recent Wearable & Pacemaker Telemetry (${packets.length}):`, { bold: true });
    for (const p of packets) {
      const metrics = [
        p.heartRateBpm != null ? `HR ${p.heartRateBpm} bpm` : null,
        p.spo2Pct != null ? `SpO2 ${p.spo2Pct}%` : null,
        p.ecgRhythm ? `ECG ${p.ecgRhythm}` : null,
        p.pacemakerMode ? `PM ${p.pacemakerMode}` : null,
        p.pacingPct != null ? `Pacing ${p.pacingPct}%` : null,
        p.leadImpedanceOhm != null ? `Imp ${p.leadImpedanceOhm}Ω` : null,
        p.pacemakerBatteryPct != null ? `PM Bat ${p.pacemakerBatteryPct}%` : null,
        p.shockDelivered ? 'ICD SHOCK' : null,
        p.captureLoss ? 'CAPTURE LOSS' : null,
        p.fallDetected ? `COLLAPSE/FALL (${p.posture || 'detected'})` : null,
        p.accelG != null ? `Accel ${p.accelG}g` : null,
      ].filter(Boolean);
      writeWrapped(
        `• ${fmtDate(p.receivedAt)} · ${p.deviceName} (${String(p.transport || '').toUpperCase()}, ${p.severity || 'nominal'}): ${metrics.join(', ') || 'Heartbeat packet'}`,
        { indent: 8, size: 8.4, color: p.severity === 'lethal' ? [190, 18, 60] : [51, 65, 85] },
      );
    }
  }

  // Page footer numbering
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `NeuroSentinel Clinical Summary · Confidential Patient Record · Page ${p} of ${totalPages}`,
      margin,
      pageH - 22,
    );
  }

  const stamp = new Date().toISOString().slice(0, 10);
  const filename = `neurosentinel-neurologist-report-${stamp}.pdf`;
  const blob = doc.output('blob');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return filename;
}
