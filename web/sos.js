// One-Touch & Automatic Emergency SOS Broadcast + Mobile/WhatsApp Trusted Contacts Dispatch

const CONTACTS_KEY = 'ns-emergency-contacts-v1';
const LAST_GPS_KEY = 'ns-last-gps-v1';

export const SEIZURE_STATUS_OPTIONS = [
  { id: 'active_seizure', label: 'Active Seizure in Progress' },
  { id: 'aura_warning', label: 'Severe Aura / Pre-Seizure Warning' },
  { id: 'post_ictal', label: 'Post-Seizure Recovery / Confusion' },
  { id: 'fall_injury', label: 'Collapse / Fall Detected — Need Urgent Help' },
  { id: 'cardiac_pacemaker_emergency', label: 'Cardiac / Pacemaker Emergency — Lethal Reading' },
];

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function normalizePhoneForWhatsApp(raw) {
  let digits = String(raw || '').replace(/[^\d]/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  return digits.slice(0, 18);
}

function cleanPhoneInput(raw) {
  return String(raw || '').trim().replace(/[\s\-()]/g, '').slice(0, 24);
}

export function getEmergencyContacts() {
  const list = readJson(CONTACTS_KEY, []);
  return Array.isArray(list) ? list : [];
}

export function setEmergencyContacts(list = []) {
  const cleaned = (Array.isArray(list) ? list : []).slice(0, 50).map((c) => ({
    id: String(c.id || `ec_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`).slice(0, 64),
    name: String(c.name || '').trim().slice(0, 80),
    relation: String(c.relation || 'Relative / Trusted').trim().slice(0, 48),
    phone: cleanPhoneInput(c.phone),
    whatsapp: cleanPhoneInput(c.whatsapp || c.phone),
    email: String(c.email || '').trim().slice(0, 120),
  })).filter((c) => c.name);
  writeJson(CONTACTS_KEY, cleaned);
  return cleaned;
}

export function addEmergencyContact({ name, relation, phone, whatsapp, email, id = null }) {
  const cleanName = String(name || '').trim().slice(0, 80);
  const cleanRelation = String(relation || '').trim().slice(0, 48);
  const rawPhone = String(phone || '').trim();
  const rawWa = String(whatsapp || '').trim();
  const cleanPhone = cleanPhoneInput(rawPhone);
  const cleanWa = cleanPhoneInput(rawWa || rawPhone);
  const cleanEmail = String(email || '').trim().slice(0, 120);

  if (!cleanName) throw new Error('Enter the relative or trusted contact name.');
  if (!cleanPhone && !cleanWa && !cleanEmail) {
    throw new Error('Enter a mobile number, WhatsApp number, or email address.');
  }
  if (rawPhone && !/^\+?[0-9\s\-()]{3,24}$/.test(rawPhone)) {
    throw new Error('Mobile phone number contains invalid characters.');
  }
  if (rawWa && !/^\+?[0-9\s\-()]{3,24}$/.test(rawWa)) {
    throw new Error('WhatsApp number contains invalid characters.');
  }

  const entry = {
    id: id ? String(id).slice(0, 64) : `ec_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    relation: cleanRelation || 'Relative / Trusted',
    phone: cleanPhone,
    whatsapp: cleanWa,
    email: cleanEmail,
  };
  const existing = getEmergencyContacts().filter((c) => c.id !== entry.id);
  const next = [...existing, entry];
  writeJson(CONTACTS_KEY, next);
  return { contacts: next, added: entry };
}

export function removeEmergencyContact(id) {
  const next = getEmergencyContacts().filter((c) => c.id !== id);
  writeJson(CONTACTS_KEY, next);
  return next;
}

export function getLastKnownGps() {
  return readJson(LAST_GPS_KEY, null);
}

/**
 * Resolves GPS coordinates quickly (<= 1.8s) from Browser Geolocation, connected wearable GNSS, or last cached fix.
 */
export async function captureBestGpsLocation(wearablePackets = []) {
  const wearableGps = (wearablePackets || []).find(
    (p) => typeof p?.lat === 'number' && typeof p?.lon === 'number' && Number.isFinite(p.lat) && Number.isFinite(p.lon),
  );

  const browserFix = await new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve(null);
      return;
    }
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, 1800);

    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          const lat = Math.round(pos.coords.latitude * 1e6) / 1e6;
          const lon = Math.round(pos.coords.longitude * 1e6) / 1e6;
          const accuracyM = pos.coords.accuracy != null ? Math.round(pos.coords.accuracy) : null;
          const fix = {
            lat,
            lon,
            accuracy_m: accuracyM,
            source: 'device_gps',
            maps_url: `https://maps.google.com/?q=${lat},${lon}`,
            captured_at: new Date().toISOString(),
          };
          writeJson(LAST_GPS_KEY, fix);
          resolve(fix);
        },
        () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(null);
        },
        { enableHighAccuracy: true, timeout: 1700, maximumAge: 60000 },
      );
    } catch {
      clearTimeout(timer);
      if (!settled) resolve(null);
    }
  });

  if (browserFix) return browserFix;

  if (wearableGps) {
    const lat = Math.round(wearableGps.lat * 1e6) / 1e6;
    const lon = Math.round(wearableGps.lon * 1e6) / 1e6;
    const fix = {
      lat,
      lon,
      accuracy_m: null,
      source: `wearable_${wearableGps.transport || 'gnss'}`,
      maps_url: `https://maps.google.com/?q=${lat},${lon}`,
      captured_at: wearableGps.receivedAt || new Date().toISOString(),
    };
    writeJson(LAST_GPS_KEY, fix);
    return fix;
  }

  const cached = getLastKnownGps();
  if (cached && typeof cached.lat === 'number' && typeof cached.lon === 'number') {
    return {
      ...cached,
      source: 'last_known_gps',
    };
  }

  return null;
}

export function resolveSeizureStatus({ timerStart = null, selectedStatusId = 'active_seizure', records = [] } = {}) {
  if (timerStart && selectedStatusId === 'active_seizure') {
    const elapsedSeconds = Math.max(0, Math.round((Date.now() - timerStart) / 1000));
    const mm = Math.floor(elapsedSeconds / 60);
    const ss = String(elapsedSeconds % 60).padStart(2, '0');
    return {
      statusId: 'active_seizure',
      label: `Active Seizure (Timer ${mm}:${ss})`,
      elapsedSeconds,
    };
  }
  const latestSeizure = (records || []).find((r) => r.kind === 'seizure' && r.label !== 'not_seizure');
  const minsSince = latestSeizure ? Math.round((Date.now() - Date.parse(latestSeizure.occurred_at)) / 60000) : null;
  const opt = SEIZURE_STATUS_OPTIONS.find((o) => o.id === selectedStatusId) || SEIZURE_STATUS_OPTIONS[0];
  if (minsSince !== null && minsSince >= 0 && minsSince <= 20 && selectedStatusId === 'active_seizure') {
    return {
      statusId: opt.id,
      label: `${opt.label} (last event ${minsSince}m ago)`,
      elapsedSeconds: null,
    };
  }
  return {
    statusId: opt.id,
    label: opt.label,
    elapsedSeconds: null,
  };
}

export function buildSosDispatchPayload({
  patientName = 'Patient',
  seizureStatus,
  gps,
  telemetry = null,
  reasons = [],
  safetyPlan,
  sharedMembers = [],
  customContacts = [],
}) {
  const phones = [];
  const whatsappNumbers = [];
  const whatsappLinks = [];
  const emails = [];
  const contactNames = [];

  if (safetyPlan?.emergency_number) {
    phones.push(safetyPlan.emergency_number);
    contactNames.push(`Primary (${safetyPlan.emergency_number})`);
  }

  const gpsText = gps
    ? `GPS: ${gps.lat}, ${gps.lon}${gps.accuracy_m != null ? ` (±${gps.accuracy_m}m)` : ''} — Map: ${gps.maps_url}`
    : 'GPS: Location unavailable (enable browser location services)';

  const telemetryParts = [];
  if (telemetry) {
    if (telemetry.deviceName) telemetryParts.push(`Device: ${telemetry.deviceName} (${String(telemetry.transport || '').toUpperCase()})`);
    if (telemetry.heartRateBpm != null) telemetryParts.push(`HR: ${telemetry.heartRateBpm} bpm`);
    if (telemetry.spo2Pct != null) telemetryParts.push(`SpO2: ${telemetry.spo2Pct}%`);
    if (telemetry.ecgRhythm) telemetryParts.push(`ECG: ${telemetry.ecgRhythm}`);
    if (telemetry.pacemakerMode) telemetryParts.push(`Pacemaker: ${telemetry.pacemakerMode}`);
    if (telemetry.leadImpedanceOhm != null) telemetryParts.push(`Lead: ${telemetry.leadImpedanceOhm} Ω`);
    if (telemetry.shockDelivered) telemetryParts.push('ICD Shock: DELIVERED');
    if (telemetry.captureLoss) telemetryParts.push('Capture Loss: YES');
    if (telemetry.accelG != null) telemetryParts.push(`Accel: ${telemetry.accelG} g`);
    if (telemetry.fallDetected) telemetryParts.push(`Fall/Collapse: DETECTED${telemetry.posture ? ` (${telemetry.posture})` : ''}`);
  }
  const telemetryLine = telemetryParts.length ? ` Vitals/Telemetry: ${telemetryParts.join(', ')}.` : '';
  const reasonsLine = Array.isArray(reasons) && reasons.length ? ` Triggers: ${reasons.join('; ')}.` : '';

  const timestamp = new Date().toLocaleString();
  const smsBody = `EMERGENCY SOS (${patientName}) — Status: ${seizureStatus.label}.${reasonsLine}${telemetryLine} ${gpsText}. Time: ${timestamp}.`;

  for (const c of customContacts) {
    contactNames.push(`${c.name} (${c.relation || 'Relative / Trusted'})`);
    if (c.phone && !phones.includes(c.phone)) phones.push(c.phone);
    const waRaw = c.whatsapp || c.phone || '';
    const waDigits = normalizePhoneForWhatsApp(waRaw);
    if (waDigits.length >= 6 && !whatsappNumbers.includes(waDigits)) {
      whatsappNumbers.push(waDigits);
      whatsappLinks.push({
        name: c.name,
        relation: c.relation || 'Relative / Trusted',
        number: waRaw,
        href: `https://wa.me/${waDigits}?text=${encodeURIComponent(smsBody)}`,
      });
    }
    if (c.email && !emails.includes(c.email)) emails.push(c.email);
  }
  for (const m of sharedMembers) {
    contactNames.push(`${m.name} (${m.role})`);
  }

  const smsHref = phones.length
    ? `sms:${phones.join(',')}?body=${encodeURIComponent(smsBody)}`
    : null;
  const mailHref = emails.length
    ? `mailto:${emails.join(',')}?subject=${encodeURIComponent(`URGENT: NeuroSentinel SOS Alert — ${patientName}`)}&body=${encodeURIComponent(smsBody)}`
    : null;
  const callHref = phones.length ? `tel:${phones[0]}` : null;

  return {
    summaryText: smsBody,
    gpsText,
    telemetryLine: telemetryParts.join(' · '),
    reasons: Array.isArray(reasons) ? reasons : [],
    contactNames: contactNames.slice(0, 20),
    phones,
    whatsappNumbers,
    whatsappLinks,
    emails,
    smsHref,
    mailHref,
    callHref,
  };
}

let sosAudioCtx = null;
export async function playSosTone() {
  const AudioCtor =
    typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
  if (!AudioCtor) return false;
  try {
    if (!sosAudioCtx) sosAudioCtx = new AudioCtor();
    if (sosAudioCtx.state === 'suspended') await sosAudioCtx.resume();
    const now = sosAudioCtx.currentTime;
    // Urgent high-contrast triple pulse
    [880, 987.77, 880].forEach((freq, idx) => {
      const osc = sosAudioCtx.createOscillator();
      const gain = sosAudioCtx.createGain();
      const t0 = now + idx * 0.17;
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.18, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.14);
      osc.connect(gain);
      gain.connect(sosAudioCtx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.15);
    });
    return true;
  } catch {
    return false;
  }
}
