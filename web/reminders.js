const PREFS_KEY = 'ns-reminder-prefs-v1';
const FIRED_KEY = 'ns-reminder-fired-v1';
const SNOOZE_KEY = 'ns-reminder-snooze-v1';
const DISMISSED_KEY = 'ns-reminder-dismissed-v1';
const PAUSED_KEY = 'ns-reminder-paused-meds-v1';

const DEFAULT_PREFS = {
  browserEnabled: true,
  audioEnabled: true,
  snoozeMinutes: 15,
  graceWindowMinutes: 60,
};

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

export function getReminderPrefs() {
  const saved = readJson(PREFS_KEY, {});
  return { ...DEFAULT_PREFS, ...(saved && typeof saved === 'object' ? saved : {}) };
}

export function setReminderPrefs(patch) {
  const next = { ...getReminderPrefs(), ...patch };
  writeJson(PREFS_KEY, next);
  return next;
}

export function isMedicationPaused(medId) {
  const map = readJson(PAUSED_KEY, {});
  return Boolean(map[String(medId)]);
}

export function toggleMedicationPaused(medId) {
  const map = readJson(PAUSED_KEY, {});
  const k = String(medId);
  map[k] = !map[k];
  if (!map[k]) delete map[k];
  writeJson(PAUSED_KEY, map);
  return Boolean(map[k]);
}

/**
 * Parses comma- or whitespace-separated 24h times into sorted unique HH:MM strings.
 */
export function parseScheduleTimes(rawText) {
  if (!rawText || typeof rawText !== 'string') return [];
  const tokens = rawText
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out = [];
  for (const t of tokens) {
    let m = /^(\d{1,2}):(\d{2})$/.exec(t);
    if (!m && /^(\d{4})$/.test(t)) {
      m = [t, t.slice(0, 2), t.slice(2, 4)];
    }
    if (!m) continue;
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) continue;
    const norm = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    if (!out.includes(norm)) out.push(norm);
  }
  return out.sort().slice(0, 8);
}

function localDateKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function pruneOldSlots(map, todayKey) {
  const cleaned = {};
  for (const [k, v] of Object.entries(map || {})) {
    const datePart = k.split('|')[0];
    if (datePart >= todayKey || Date.now() - Date.parse(datePart + 'T00:00:00') < 7 * 864e5) {
      cleaned[k] = v;
    }
  }
  return cleaned;
}

export function getBrowserNotificationState() {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestBrowserNotificationPermission() {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  if (Notification.permission === 'granted') return 'granted';
  try {
    const result = await Notification.requestPermission();
    return result || Notification.permission;
  } catch {
    return Notification.permission || 'denied';
  }
}

let sharedAudioCtx = null;

/**
 * Plays a gentle 3-note chime (C5 -> E5 -> G5) via Web Audio API.
 */
export async function playMedicationChime() {
  const AudioCtor =
    typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
  if (!AudioCtor) {
    return { ok: false, reason: 'Web Audio API unavailable in this browser.' };
  }
  try {
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtor();
    }
    if (sharedAudioCtx.state === 'suspended') {
      await sharedAudioCtx.resume();
    }
    const now = sharedAudioCtx.currentTime;
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, idx) => {
      const osc = sharedAudioCtx.createOscillator();
      const gain = sharedAudioCtx.createGain();
      const t0 = now + idx * 0.16;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.14, t0 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.42);
      osc.connect(gain);
      gain.connect(sharedAudioCtx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.45);
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: err?.message || 'Audio playback blocked until user interaction.' };
  }
}

export function sendBrowserNotification(title, body, tag = 'ns-med-reminder') {
  if (getBrowserNotificationState() !== 'granted') return false;
  try {
    new Notification(title, {
      body,
      tag,
      icon: '/icon.svg',
      renotify: true,
    });
    return true;
  } catch {
    return false;
  }
}

export function snoozeReminder(slotKey, minutes = null) {
  const prefs = getReminderPrefs();
  const mins = Number(minutes) || prefs.snoozeMinutes || 15;
  const snoozeMap = readJson(SNOOZE_KEY, {});
  snoozeMap[slotKey] = Date.now() + mins * 60_000;
  writeJson(SNOOZE_KEY, snoozeMap);
}

export function dismissReminder(slotKey) {
  const dismissed = readJson(DISMISSED_KEY, {});
  dismissed[slotKey] = true;
  writeJson(DISMISSED_KEY, dismissed);
}

/**
 * Evaluates all patient medication records against local time and logged doses.
 */
export function evaluateMedicationReminders(records, nowMs = Date.now()) {
  const prefs = getReminderPrefs();
  const nowDate = new Date(nowMs);
  const todayKey = localDateKey(nowDate);

  const meds = (records || []).filter((r) => r.kind === 'medication');
  const doses = (records || []).filter((r) => r.kind === 'dose');
  const snoozeMap = pruneOldSlots(readJson(SNOOZE_KEY, {}), todayKey);
  const dismissed = pruneOldSlots(readJson(DISMISSED_KEY, {}), todayKey);
  const fired = pruneOldSlots(readJson(FIRED_KEY, {}), todayKey);

  const dueItems = [];

  for (const med of meds) {
    const body = med.body || {};
    if (body.reminders_enabled === false || isMedicationPaused(med.id)) continue;
    const times = Array.isArray(body.schedule_times) ? body.schedule_times : [];
    if (!times.length) continue;

    for (const timeStr of times) {
      const m = /^(\d{2}):(\d{2})$/.exec(String(timeStr));
      if (!m) continue;
      const schedDate = new Date(
        nowDate.getFullYear(),
        nowDate.getMonth(),
        nowDate.getDate(),
        Number(m[1]),
        Number(m[2]),
        0,
        0,
      );
      const scheduledMs = schedDate.getTime();
      const graceMs = (prefs.graceWindowMinutes || 60) * 60_000;

      if (nowMs < scheduledMs || nowMs > scheduledMs + graceMs) continue;

      const slotKey = `${todayKey}|${med.id}|${timeStr}`;
      if (dismissed[slotKey]) continue;

      // Skip if dose already logged (taken or missed) around this scheduled slot
      const windowStart = scheduledMs - 90 * 60_000;
      const alreadyLogged = doses.some((d) => {
        if (String(d.body?.medication_id) !== String(med.id)) return false;
        const t = Date.parse(d.occurred_at);
        return !Number.isNaN(t) && t >= windowStart && t <= nowMs + 5 * 60_000;
      });
      if (alreadyLogged) continue;

      const snoozedUntil = snoozeMap[slotKey] || 0;
      if (snoozedUntil && nowMs < snoozedUntil) continue;

      const lastFired = fired[slotKey] || 0;
      const shouldNotify = !lastFired || (snoozedUntil > 0 && lastFired < snoozedUntil);

      dueItems.push({
        slotKey,
        medId: med.id,
        name: body.name || 'Medication',
        dose: body.dose || '',
        timeStr,
        scheduledMs,
        minutesLate: Math.max(0, Math.floor((nowMs - scheduledMs) / 60_000)),
        shouldNotify,
      });
    }
  }

  return {
    dueItems: dueItems.sort((a, b) => a.scheduledMs - b.scheduledMs),
  };
}

export async function dispatchReminderAlerts(dueItems) {
  const prefs = getReminderPrefs();
  const toFire = (dueItems || []).filter((d) => d.shouldNotify);
  if (!toFire.length) return { audioPlayed: false, notifiedCount: 0 };

  const fired = readJson(FIRED_KEY, {});
  const now = Date.now();
  let notifiedCount = 0;

  for (const item of toFire) {
    fired[item.slotKey] = now;
    if (prefs.browserEnabled) {
      const ok = sendBrowserNotification(
        `Medication reminder: ${item.name}`,
        `${item.dose ? item.dose + ' — ' : ''}Scheduled for ${item.timeStr}. Tap NeuroSentinel to log your dose.`,
        item.slotKey,
      );
      if (ok) notifiedCount++;
    }
  }
  writeJson(FIRED_KEY, fired);

  let audioPlayed = false;
  if (prefs.audioEnabled) {
    const res = await playMedicationChime();
    audioPlayed = res.ok;
  }

  return { audioPlayed, notifiedCount };
}

export async function sendTestReminderAlert() {
  const prefs = getReminderPrefs();
  let audioRes = { ok: false, reason: 'Audio disabled in settings.' };
  if (prefs.audioEnabled) {
    audioRes = await playMedicationChime();
  }
  let notifSent = false;
  if (prefs.browserEnabled) {
    notifSent = sendBrowserNotification(
      'NeuroSentinel Test Reminder',
      'Browser and audio medication reminders are active on this device.',
      'ns-test-reminder',
    );
  }
  return {
    audioOk: audioRes.ok,
    audioReason: audioRes.reason,
    notifSent,
    permission: getBrowserNotificationState(),
  };
}

export function formatNextScheduleSummary(med, nowMs = Date.now()) {
  const body = med.body || {};
  const times = Array.isArray(body.schedule_times) ? body.schedule_times : [];
  if (!times.length) return 'No scheduled times';
  if (body.reminders_enabled === false || isMedicationPaused(med.id)) {
    return `Schedule: ${times.join(', ')} (reminders paused)`;
  }
  const d = new Date(nowMs);
  const nowHHMM = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const next = times.find((t) => t >= nowHHMM) || `${times[0]} tomorrow`;
  return `Schedule: ${times.join(', ')} · Next: ${next}`;
}
