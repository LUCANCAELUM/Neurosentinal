// All user content is inserted as text nodes (see h), never as HTML.
import {
  initFirebase,
  handleFirestoreError,
  OperationType,
  sha256Hex,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  collection,
  query,
  where,
  limit,
  serverTimestamp,
  writeBatch,
} from './firebase.js';
import { computePatternsAndDecisionSupport } from './analysis.js';
import { trainAndPredictRisk, buildSampleMlDataset } from './ml.js';
import {
  hardwareSupport,
  parseTelemetryFrame,
  evaluateLocalTelemetryPacket,
  connectBleWearable,
  disconnectBleWearable,
  isBleConnected,
  connectSerialRadioGateway,
  disconnectSerialGateway,
  isSerialConnected,
  connectLanWebSocket,
  disconnectLanWebSocket,
  isLanWsConnected,
} from './devices.js';
import { createBrainVisualizer, drawMultiPlanarSlices } from './brain3d.js';
import { createHeartVisualizer, drawLiveEcgStrip } from './heart3d.js';
import { buildAdherenceAnalyticsCard } from './adherence_chart.js';
import { exportNeurologistPdf } from './pdf_report.js';
import {
  createInteractiveEegWaveform,
  createEegSummaryD3Chart,
  createSpectralPowerDensityChart,
} from './eeg_d3.js';
import {
  SEIZURE_STATUS_OPTIONS,
  getEmergencyContacts,
  setEmergencyContacts,
  addEmergencyContact,
  removeEmergencyContact,
  normalizePhoneForWhatsApp,
  captureBestGpsLocation,
  resolveSeizureStatus,
  buildSosDispatchPayload,
  playSosTone,
} from './sos.js';
import {
  getReminderPrefs,
  setReminderPrefs,
  isMedicationPaused,
  toggleMedicationPaused,
  parseScheduleTimes,
  getBrowserNotificationState,
  requestBrowserNotificationPermission,
  evaluateMedicationReminders,
  dispatchReminderAlerts,
  sendTestReminderAlert,
  snoozeReminder,
  dismissReminder,
  formatNextScheduleSummary,
  playMedicationChime,
} from './reminders.js';
import {
  drawSegmentedRiskGauge,
  drawBandWaveSparkline,
  drawVitalWaveform,
  drawSymmetryBars,
  drawRadarChart,
  drawSensingRing,
  drawTopomapMini,
} from './charts.js';

const $app = document.getElementById('app');

let fb = null; // { app, auth, db, googleProvider }
let fbUser = null; // Firebase Auth user or null
let profile = null; // Firestore user profile when signed in
let patients = []; // Accessible patient descriptors [{ id, name, role }]
let pid = null; // Selected patientId (UID in cloud mode, 'local' in local mode)
let data = null; // Current overview data
let tab = 'home';
let stale = false;
let timerStart = null;
let ticker = null;
let demo = null;
let liveEegPlaying = false;
let liveEegSpikeAt = 0;
let liveEegTime = 0;
let setupNeeded = false;
let authReady = false;
let signingIn = false;
let mlPreviewSample = false;
let wearableDevices = [];
let wearablePackets = [];
let latestDeviceSecret = null; // { device, webhook_url } shown once upon registration
let bleLabel = null;
let bleAttachedServices = [];
let bleErrorMsg = null;
let bleErrorCode = null;
let bleFilterMedicalOnly = false;
let serialLabel = null;
let lanWsStatus = 'disconnected';
let connectModalOpen = false;
let selectedConnectTransport = 'bluetooth';
let autoSosEnabled = true;
const lastAutoSosByDevice = new Map();
let cloudContacts = [];
let activeViewers = []; // Active Three.js instances disposed cleanly before re-render
let activeD3Charts = []; // Active D3 chart instances disposed cleanly before re-render
let brainFocusMode = 'auto'; // 'auto' | 'baseline' | 'temporal' | 'frontal'
let brainWireframe = false;
let brainElectrodes = true;
let brainHoloGrid = true;
let brainLobeMode = true;
let brainDeepAnatomy = false;
let brainArteries = true;
let heartPreviewBpm = 72;
let heartPreviewRhythm = 'nsr';
let heartShowPacemaker = true;
let heartShowConduction = true;
let heartShowCoronaries = true;
let heartWireframe = false;
let heartHoloGrid = true;
let lastDueCount = 0;
let sosSending = false;
let sosStatusId = 'active_seizure';
let activeSosDispatch = null;
let alertsDrawerOpen = false;

const LOCAL_STATE_KEY = 'ns-local-diary-v1';

const store = {
  get: (k, d) => {
    try {
      const raw = localStorage.getItem(k);
      return raw ? JSON.parse(raw) : d;
    } catch {
      return d;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(k, JSON.stringify(v));
      return true;
    } catch {
      return false;
    }
  },
  del: (k) => {
    try {
      localStorage.removeItem(k);
    } catch {}
  },
};

function applyTheme(themeName) {
  const isLight = themeName === 'light';
  document.documentElement.classList.toggle('light', isLight);
  document.documentElement.classList.toggle('dark', !isLight);
  store.set('ns-theme', themeName);
}
applyTheme(store.get('ns-theme', 'dark'));

const keepTimer = (v) => {
  timerStart = v;
  store.set('ns-timer', v);
};

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c);
  return el;
}

function brandLogoSvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', 'M3 12h4l2.5-7 4 14 2.5-7H21');
  svg.appendChild(p);
  return svg;
}

function bellSvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const p1 = document.createElementNS(ns, 'path');
  p1.setAttribute('d', 'M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9');
  const p2 = document.createElementNS(ns, 'path');
  p2.setAttribute('d', 'M13.73 21a2 2 0 0 1-3.46 0');
  svg.appendChild(p1);
  svg.appendChild(p2);
  return svg;
}

const toast = (msg) => {
  const t = document.getElementById('toast');
  t.textContent = msg;
  clearTimeout(t._h);
  t._h = setTimeout(() => (t.textContent = ''), 6000);
};

async function copyTextSafely(text, okMsg) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      toast(okMsg);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (ok) {
      toast(okMsg);
      return true;
    }
  } catch {}
  toast(`Copy manually: ${text}`);
  return false;
}

function localIso(d = new Date()) {
  const p = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${off >= 0 ? '+' : '-'}${p(off / 60)}:${p(off % 60)}`;
}

function makeId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

// Inline two-step confirm button (avoids modal dialogs inside iframes)
function confirmActionButton(label, confirmLabel, cls, onConfirm) {
  let armed = false;
  let timer = null;
  const btn = h('button', {
    type: 'button',
    class: cls,
    onclick: () => {
      if (!armed) {
        armed = true;
        btn.textContent = confirmLabel;
        btn.classList.add('sos');
        timer = setTimeout(() => {
          armed = false;
          btn.textContent = label;
          btn.classList.remove('sos');
        }, 4500);
      } else {
        clearTimeout(timer);
        armed = false;
        onConfirm();
      }
    },
  }, label);
  return btn;
}

function cleanupViewers() {
  if (demo) {
    clearInterval(demo);
    demo = null;
  }
  if (ticker) {
    clearInterval(ticker);
    ticker = null;
  }
  for (const v of activeViewers) {
    try {
      v.destroy();
    } catch {}
  }
  activeViewers = [];
  for (const c of activeD3Charts) {
    try {
      c.destroy();
    } catch {}
  }
  activeD3Charts = [];
}

/* ---------- Local Device Storage Helpers ---------- */
function getLocalDiary() {
  const raw = store.get(LOCAL_STATE_KEY, null);
  if (raw && Array.isArray(raw.records)) return raw;
  return {
    records: [],
    safety_plan: { emergency_number: '112', notes: '' },
    nextSeq: 1,
  };
}

function saveLocalDiary(state) {
  return store.set(LOCAL_STATE_KEY, state);
}

function buildOverviewFromRecords(role, records, safetyPlan, members = [], audit = []) {
  const sorted = [...records].sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at));
  return {
    role,
    records: sorted,
    safety_plan: safetyPlan || { emergency_number: '112', notes: '' },
    monitoring: {
      active: isBleConnected() || isSerialConnected() || isLanWsConnected() || wearablePackets.length > 0,
      reason:
        isBleConnected() || isSerialConnected() || isLanWsConnected() || wearablePackets.length > 0
          ? 'Wearable telemetry stream active. Threshold flags are informational screening aids only — not a medical diagnosis.'
          : 'No monitoring device is connected. NeuroSentinel provides diary tracking, risk-factor summaries, and EEG signal screening for clinician review.',
    },
    forecast: {
      available: true,
      reason: 'Informational summary of recently logged factors — not a medical forecast or seizure prediction.',
    },
    patterns: role !== 'caregiver' ? computePatternsAndDecisionSupport(sorted) : null,
    members,
    audit,
  };
}

/* ---------- Cloud Queue (used in cloud_and_local mode) ---------- */
const qKey = () => (fbUser ? `ns-queue-${fbUser.uid}` : 'ns-queue-none');
const getQueue = () => (fbUser ? store.get(qKey(), []) : []);
const setQueue = (q) => fbUser && store.set(qKey(), q);

function cacheKey(uid, targetPid) {
  return `ns-cache-${uid}-${targetPid}`;
}

function clearCloudCachesForUser(uid) {
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith(`ns-cache-${uid}-`))
      .forEach((k) => localStorage.removeItem(k));
  } catch {}
}

function isCloudAndLocal() {
  return Boolean(fbUser && profile && profile.storageMode === 'cloud_and_local');
}

/* ---------- Server EEG Stateless Analysis ---------- */
async function analyseEegFile(formEl) {
  let res;
  try {
    res = await fetch('/api/v1/eeg/analyse', {
      method: 'POST',
      headers: { 'X-NS': '1' },
      body: new FormData(formEl),
    });
  } catch {
    throw new Error('EEG file analysis requires a connection to the server.');
  }
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || 'Could not analyse EEG CSV.');
  return out;
}

function buildSampleEegCsvText() {
  const rate = 250;
  const rows = ['Fp1,Fp2,O1,O2'];
  for (let i = 0; i < rate * 6; i++) {
    const t = i / rate;
    const spike = i % 150 === 40 ? 115 : 0;
    const fp1 = (28 * Math.sin(2 * Math.PI * 2.5 * t) + spike).toFixed(2);
    const fp2 = (14 * Math.sin(2 * Math.PI * 10 * t)).toFixed(2);
    const o1 = (22 * Math.sin(2 * Math.PI * 10 * t)).toFixed(2);
    const o2 = (20 * Math.sin(2 * Math.PI * 10 * t)).toFixed(2);
    rows.push(`${fp1},${fp2},${o1},${o2}`);
  }
  return rows.join('\n');
}

async function analyseEegBlob(fileOrBlob, rate = 250, filename = 'recording.csv') {
  const fd = new FormData();
  fd.append('file', fileOrBlob, filename);
  fd.append('rate', String(rate));
  let res;
  try {
    res = await fetch('/api/v1/eeg/analyse', {
      method: 'POST',
      headers: { 'X-NS': '1' },
      body: fd,
    });
  } catch {
    throw new Error('EEG file analysis requires a connection to the server.');
  }
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || 'Could not analyse EEG CSV.');
  return out;
}

async function importSampleEegForSymmetry() {
  const blob = new Blob([buildSampleEegCsvText()], { type: 'text/csv' });
  const analysed = await analyseEegBlob(blob, 250, 'sample-eeg-250hz.csv');
  await saveRecord('eeg', analysed, new Date());
  toast(`Analysed sample EEG (${analysed.asymmetry_pct ?? 0}% asymmetry).`);
}

/* ---------- Firestore Operations ---------- */
async function syncEmailDirectory(user, prof) {
  if (!user?.email) return;
  const emailHash = await sha256Hex(user.email);
  const dirPath = `emailDirectory/${emailHash}`;
  try {
    await setDoc(doc(fb.db, 'emailDirectory', emailHash), {
      uid: user.uid,
      name: prof.name.slice(0, 80),
      role: prof.role,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, dirPath);
  }
}

async function loadCloudProfile(user) {
  const userPath = `users/${user.uid}`;
  let snap;
  try {
    snap = await getDoc(doc(fb.db, 'users', user.uid));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }
  if (!snap.exists()) return null;
  return snap.data();
}

async function createCloudProfile(user, role, storageMode) {
  const displayName = (user.displayName || user.email?.split('@')[0] || 'User').trim().slice(0, 80);
  const effectiveStorage = role === 'patient' ? storageMode : 'cloud';

  const userPath = `users/${user.uid}`;
  try {
    await setDoc(doc(fb.db, 'users', user.uid), {
      uid: user.uid,
      name: displayName,
      role,
      storageMode: effectiveStorage,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, userPath);
  }

  const privPath = `users/${user.uid}/private/info`;
  try {
    await setDoc(doc(fb.db, 'users', user.uid, 'private', 'info'), {
      uid: user.uid,
      email: (user.email || '').toLowerCase(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, privPath);
  }

  const prof = { uid: user.uid, name: displayName, role, storageMode: effectiveStorage };
  await syncEmailDirectory(user, prof);

  if (role === 'patient') {
    const patPath = `patients/${user.uid}`;
    try {
      const existingPat = await getDoc(doc(fb.db, 'patients', user.uid));
      if (!existingPat.exists()) {
        await setDoc(doc(fb.db, 'patients', user.uid), {
          ownerId: user.uid,
          ownerName: displayName,
          emergencyNumber: '112',
          safetyNotes: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, patPath);
    }
  }

  return prof;
}

async function loadCloudPatients(user, prof) {
  if (prof.role === 'patient') {
    return [{ id: user.uid, name: prof.name, role: 'patient' }];
  }
  const path = 'grants';
  try {
    const q = query(collection(fb.db, 'grants'), where('memberUid', '==', user.uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const g = d.data();
        return { id: g.patientId, name: g.patientName, role: 'patient' };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

async function writeCloudRecord(targetPid, recordPayload) {
  const recId = makeId('rec');
  const recPath = `patients/${targetPid}/records/${recId}`;
  try {
    await setDoc(doc(fb.db, 'patients', targetPid, 'records', recId), {
      patientId: targetPid,
      kind: recordPayload.kind,
      occurredAt: recordPayload.occurred_at,
      body: recordPayload.body,
      authorId: fbUser.uid,
      authorRole: targetPid === fbUser.uid ? 'patient' : profile.role,
      clientId: recordPayload.client_id ?? null,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, recPath);
  }

  const auditId = makeId('aud');
  try {
    await setDoc(doc(fb.db, 'patients', targetPid, 'audits', auditId), {
      patientId: targetPid,
      actorUid: fbUser.uid,
      actor: `${profile.name} (${targetPid === fbUser.uid ? 'patient' : profile.role})`,
      action: `added ${recordPayload.kind}`,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `patients/${targetPid}/audits/${auditId}`);
  }
  return recId;
}

async function flushQueue() {
  if (!fbUser || !profile) return;
  const q = getQueue();
  if (!q.length) return;
  let remaining = [...q];
  for (const item of q) {
    try {
      await writeCloudRecord(item.pid, item.record);
      remaining = remaining.filter((x) => x.record.client_id !== item.record.client_id);
      setQueue(remaining);
    } catch (err) {
      const msg = String(err?.message || '');
      if (msg.includes('offline') || msg.includes('network') || msg.includes('unavailable')) {
        return;
      }
      remaining = remaining.filter((x) => x.record.client_id !== item.record.client_id);
      setQueue(remaining);
      toast('An offline entry could not be synced.');
    }
  }
  if (q.length > 0 && remaining.length === 0) {
    toast('Offline entries synced to cloud.');
  }
}

async function fetchCloudOverview(targetPid) {
  const role = targetPid === fbUser.uid ? 'patient' : profile.role;
  const patPath = `patients/${targetPid}`;
  let patSnap;
  try {
    patSnap = await getDoc(doc(fb.db, 'patients', targetPid));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, patPath);
  }
  const patData = patSnap.exists() ? patSnap.data() : { emergencyNumber: '112', safetyNotes: '' };
  const safetyPlan = {
    emergency_number: patData.emergencyNumber || '112',
    notes: patData.safetyNotes || '',
  };

  const recColPath = `patients/${targetPid}/records`;
  let recSnap;
  try {
    const recQ =
      role === 'caregiver'
        ? query(collection(fb.db, 'patients', targetPid, 'records'), where('kind', 'in', ['seizure', 'aura', 'alert']), limit(250))
        : query(collection(fb.db, 'patients', targetPid, 'records'), limit(250));
    recSnap = await getDocs(recQ);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, recColPath);
  }

  const revColPath = `patients/${targetPid}/reviews`;
  let revSnap;
  try {
    revSnap = await getDocs(query(collection(fb.db, 'patients', targetPid, 'reviews'), limit(250)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, revColPath);
  }

  const reviewsByRecord = new Map();
  for (const d of revSnap.docs) {
    const v = d.data();
    const list = reviewsByRecord.get(v.recordId) ?? [];
    list.push({ label: v.label, role: v.reviewerRole, at: v.at });
    reviewsByRecord.set(v.recordId, list);
  }

  const records = recSnap.docs.map((d) => {
    const r = d.data();
    const history = (reviewsByRecord.get(d.id) ?? []).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const clinical = history.filter((x) => x.role === 'clinician');
    const current = (clinical.length > 0 ? clinical : history).at(-1) ?? null;
    return {
      id: d.id,
      kind: r.kind,
      occurred_at: r.occurredAt,
      body: r.body || {},
      author_role: r.authorRole,
      label: current ? current.label : null,
      labelled_by: current ? current.role : null,
      reviews: history,
    };
  });

  let members = [];
  let audit = [];
  if (role === 'patient') {
    try {
      const gSnap = await getDocs(query(collection(fb.db, 'grants'), where('patientId', '==', targetPid), limit(50)));
      members = gSnap.docs.map((d) => {
        const g = d.data();
        return { id: g.memberUid, grantId: d.id, name: g.memberName, role: g.memberRole };
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'grants');
    }

    try {
      const aSnap = await getDocs(query(collection(fb.db, 'patients', targetPid, 'audits'), limit(50)));
      audit = aSnap.docs
        .map((d) => {
          const a = d.data();
          const ts = a.createdAt?.toDate ? a.createdAt.toDate().toISOString() : localIso();
          return { actor: a.actor, action: a.action, at: ts };
        })
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
        .slice(0, 30);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, `patients/${targetPid}/audits`);
    }
  }

  try {
    const cSnap = await getDocs(query(collection(fb.db, 'patients', targetPid, 'emergencyContacts'), limit(50)));
    cloudContacts = cSnap.docs.map((d) => d.data());
    if (role === 'patient' && cloudContacts.length > 0) {
      setEmergencyContacts(cloudContacts);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `patients/${targetPid}/emergencyContacts`);
  }

  return buildOverviewFromRecords(role, records, safetyPlan, members, audit);
}

/* ---------- Unified Data Actions ---------- */
async function refresh() {
  if (!fbUser) {
    const local = getLocalDiary();
    pid = 'local';
    stale = false;
    data = buildOverviewFromRecords('patient', local.records, local.safety_plan, [], []);
    render();
    return;
  }

  if (setupNeeded) {
    renderSetup();
    return;
  }

  if (!pid) {
    data = null;
    render();
    return;
  }

  try {
    data = await fetchCloudOverview(pid);
    stale = false;
    if (isCloudAndLocal()) {
      store.set(cacheKey(fbUser.uid, pid), { data, at: localIso() });
    } else {
      clearCloudCachesForUser(fbUser.uid);
    }
  } catch (err) {
    const offline = !navigator.onLine || String(err?.message || '').toLowerCase().includes('offline');
    if (offline && isCloudAndLocal()) {
      const cached = store.get(cacheKey(fbUser.uid, pid), null);
      if (cached?.data) {
        data = cached.data;
        stale = cached.at || true;
      } else {
        data = null;
      }
    } else {
      toast('Could not load cloud data: ' + (err?.message || 'Error'));
    }
  }
  render();
}

async function saveRecord(kind, body, whenDate) {
  const occurredAt = localIso(whenDate);
  if (Date.parse(occurredAt) > Date.now() + 5 * 60 * 1000) {
    return toast('Timestamp cannot be in the future.');
  }

  if (!fbUser) {
    const local = getLocalDiary();
    const id = `local_${local.nextSeq++}`;
    local.records.unshift({
      id,
      kind,
      occurred_at: occurredAt,
      body,
      author_role: 'patient',
      label: null,
      labelled_by: null,
      reviews: [],
      client_id: makeId('loc'),
    });
    if (!saveLocalDiary(local)) {
      return toast('NOT SAVED: this browser is blocking local storage.');
    }
    toast(kind === 'alert' ? 'Local alert recorded. Sign in to notify shared caregivers.' : 'Saved on this phone.');
    await refresh();
    return;
  }

  const recordPayload = {
    kind,
    body,
    occurred_at: occurredAt,
    client_id: makeId('cid'),
  };

  if (!navigator.onLine) {
    if (kind === 'alert') {
      return toast('NOT SENT. You are offline. Call someone or your emergency number now.');
    }
    if (isCloudAndLocal()) {
      setQueue([...getQueue(), { pid, record: recordPayload }]);
      const cached = store.get(cacheKey(fbUser.uid, pid), null);
      if (cached?.data) {
        cached.data.records.unshift({
          id: recordPayload.client_id,
          kind,
          occurred_at: occurredAt,
          body,
          author_role: pid === fbUser.uid ? 'patient' : profile.role,
          label: null,
          labelled_by: null,
          reviews: [],
        });
        cached.data.patterns = computePatternsAndDecisionSupport(cached.data.records);
        store.set(cacheKey(fbUser.uid, pid), cached);
      }
      toast('Offline: saved on this phone, will upload to cloud later.');
      await refresh();
      return;
    }
    return toast('Offline: Cloud-only mode requires an internet connection to save.');
  }

  try {
    await writeCloudRecord(pid, recordPayload);
    toast(
      kind === 'alert'
        ? 'Alert posted to cloud. Caregivers with access see it when they open the app.'
        : isCloudAndLocal()
          ? 'Saved to cloud and this phone.'
          : 'Saved to cloud.',
    );
  } catch (err) {
    toast(err?.message || 'Could not save entry.');
  }
  await refresh();
}

async function deleteRecordById(recordId) {
  if (!fbUser) {
    const local = getLocalDiary();
    local.records = local.records.filter((r) => String(r.id) !== String(recordId));
    saveLocalDiary(local);
    toast('Deleted from this phone.');
    await refresh();
    return;
  }

  const recPath = `patients/${pid}/records/${recordId}`;
  try {
    await deleteDoc(doc(fb.db, 'patients', pid, 'records', recordId));
    toast('Deleted.');
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, recPath);
  }
  await refresh();
}

async function submitReview(recordId, label) {
  const at = localIso();
  if (!fbUser) {
    const local = getLocalDiary();
    const rec = local.records.find((r) => String(r.id) === String(recordId));
    if (!rec) return;
    rec.reviews = rec.reviews || [];
    rec.reviews.push({ label, role: 'patient', at });
    rec.label = label;
    rec.labelled_by = 'patient';
    saveLocalDiary(local);
    await refresh();
    return;
  }

  const revId = makeId('rev');
  const revPath = `patients/${pid}/reviews/${revId}`;
  const reviewerRole = pid === fbUser.uid ? 'patient' : profile.role;
  try {
    await setDoc(doc(fb.db, 'patients', pid, 'reviews', revId), {
      patientId: pid,
      recordId,
      reviewerId: fbUser.uid,
      reviewerRole,
      label,
      at,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, revPath);
  }
  await refresh();
}

async function saveSafetyPlan(emergencyNumber, notes) {
  if (!/^\+?[0-9]{3,15}$/.test(emergencyNumber.trim())) {
    return toast('Emergency number must be 3 to 15 digits.');
  }
  if (!fbUser) {
    const local = getLocalDiary();
    local.safety_plan = { emergency_number: emergencyNumber.trim(), notes: notes.trim() };
    saveLocalDiary(local);
    toast('Safety plan saved on this phone.');
    await refresh();
    return;
  }

  const patPath = `patients/${pid}`;
  try {
    await setDoc(
      doc(fb.db, 'patients', pid),
      {
        ownerId: fbUser.uid,
        ownerName: profile.name,
        emergencyNumber: emergencyNumber.trim(),
        safetyNotes: notes.trim(),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    toast('Saved.');
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, patPath);
  }
  await refresh();
}

async function saveEmergencyContact(formValues) {
  const { added } = addEmergencyContact(formValues);
  if (fbUser && profile?.role === 'patient' && pid === fbUser.uid) {
    const cPath = `patients/${pid}/emergencyContacts/${added.id}`;
    try {
      await setDoc(doc(fb.db, 'patients', pid, 'emergencyContacts', added.id), {
        id: added.id,
        patientId: pid,
        name: added.name,
        relation: added.relation,
        phone: added.phone,
        whatsapp: added.whatsapp,
        email: added.email,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      cloudContacts = [...cloudContacts.filter((c) => c.id !== added.id), added];
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, cPath);
    }
  }
  return added;
}

async function deleteEmergencyContact(contactId) {
  removeEmergencyContact(contactId);
  cloudContacts = cloudContacts.filter((c) => c.id !== contactId);
  if (fbUser && profile?.role === 'patient' && pid === fbUser.uid) {
    const cPath = `patients/${pid}/emergencyContacts/${contactId}`;
    try {
      await deleteDoc(doc(fb.db, 'patients', pid, 'emergencyContacts', contactId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, cPath);
    }
  }
}

async function grantAccessByEmail(email) {
  if (!fbUser) return;
  const emailHash = await sha256Hex(email);
  const dirPath = `emailDirectory/${emailHash}`;
  let dirSnap;
  try {
    dirSnap = await getDoc(doc(fb.db, 'emailDirectory', emailHash));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, dirPath);
  }

  if (!dirSnap.exists()) {
    return toast('No signed-in caregiver or clinician account was found for that email.');
  }
  const member = dirSnap.data();
  if (member.role === 'patient') {
    return toast('That account is registered as a patient, not a caregiver or clinician.');
  }
  if (member.uid === fbUser.uid) {
    return toast('You cannot grant access to yourself.');
  }

  const grantId = `${fbUser.uid}_${member.uid}`;
  const grantPath = `grants/${grantId}`;
  try {
    await setDoc(doc(fb.db, 'grants', grantId), {
      patientId: fbUser.uid,
      patientName: profile.name,
      memberUid: member.uid,
      memberName: member.name,
      memberRole: member.role,
      createdAt: serverTimestamp(),
    });
    toast(`Access granted to ${member.name} (${member.role}).`);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, grantPath);
  }
  await refresh();
}

async function revokeAccessGrant(grantId) {
  if (!fbUser) return;
  const grantPath = `grants/${grantId}`;
  try {
    await deleteDoc(doc(fb.db, 'grants', grantId));
    toast('Access removed.');
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, grantPath);
  }
  await refresh();
}

async function updateStorageMode(newMode) {
  if (!fbUser || !profile) return;
  const userPath = `users/${fbUser.uid}`;
  try {
    await setDoc(
      doc(fb.db, 'users', fbUser.uid),
      {
        storageMode: newMode,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    profile.storageMode = newMode;
    if (newMode === 'cloud') {
      clearCloudCachesForUser(fbUser.uid);
      toast('Switched to Cloud only. Local health record copies on this phone were cleared.');
    } else {
      toast('Switched to Cloud + local storage on this phone.');
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, userPath);
  }
  await refresh();
}

async function uploadLocalEntriesToCloud(clearLocalAfter = false) {
  if (!fbUser || !profile || profile.role !== 'patient') return;
  const local = getLocalDiary();
  if (!local.records.length) {
    return toast('No local entries on this phone to upload.');
  }

  const medIdMap = new Map();
  const meds = local.records.filter((r) => r.kind === 'medication');
  const others = local.records.filter((r) => r.kind !== 'medication');

  for (const m of meds) {
    const newId = await writeCloudRecord(fbUser.uid, {
      kind: m.kind,
      occurred_at: m.occurred_at,
      body: m.body,
      client_id: m.client_id || makeId('mig'),
    });
    medIdMap.set(String(m.id), newId);
  }

  for (const r of others) {
    const body = { ...r.body };
    if (r.kind === 'dose' && medIdMap.has(String(body.medication_id))) {
      body.medication_id = medIdMap.get(String(body.medication_id));
    }
    await writeCloudRecord(fbUser.uid, {
      kind: r.kind,
      occurred_at: r.occurred_at,
      body,
      client_id: r.client_id || makeId('mig'),
    });
  }

  if (local.safety_plan && (local.safety_plan.notes || local.safety_plan.emergency_number !== '112')) {
    await saveSafetyPlan(local.safety_plan.emergency_number || '112', local.safety_plan.notes || '');
  }

  if (clearLocalAfter) {
    store.del(LOCAL_STATE_KEY);
  }
  toast(`Uploaded ${local.records.length} local entries to cloud.`);
  await refresh();
}

async function deleteCloudAccount() {
  if (!fbUser) return;
  const uid = fbUser.uid;
  try {
    for (const sub of ['records', 'reviews', 'audits', 'emergencyContacts']) {
      const snap = await getDocs(query(collection(fb.db, 'patients', uid, sub), limit(250)));
      if (!snap.empty) {
        const batch = writeBatch(fb.db);
        snap.docs.forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
    }
    const gSnap = await getDocs(query(collection(fb.db, 'grants'), where('patientId', '==', uid), limit(50)));
    if (!gSnap.empty) {
      const batch = writeBatch(fb.db);
      gSnap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
    await deleteDoc(doc(fb.db, 'patients', uid)).catch(() => {});
    if (fbUser.email) {
      const hEmail = await sha256Hex(fbUser.email);
      await deleteDoc(doc(fb.db, 'emailDirectory', hEmail)).catch(() => {});
    }
    await deleteDoc(doc(fb.db, 'users', uid, 'private', 'info')).catch(() => {});
    await deleteDoc(doc(fb.db, 'users', uid));
    clearCloudCachesForUser(uid);
    store.del(qKey());
    await signOut(fb.auth);
    toast('Cloud account and records deleted.');
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${uid}`);
  }
}

async function handleGoogleSignIn() {
  if (!fb || signingIn) return;
  signingIn = true;
  render();
  try {
    await signInWithPopup(fb.auth, fb.googleProvider);
  } catch (err) {
    toast(err?.message || 'Sign-in was cancelled.');
  } finally {
    signingIn = false;
    render();
  }
}

async function handleSignOut() {
  if (!fb || !fbUser) return;
  const uid = fbUser.uid;
  clearCloudCachesForUser(uid);
  await signOut(fb.auth);
  profile = null;
  patients = [];
  pid = 'local';
  setupNeeded = false;
  tab = 'home';
  toast('Signed out. Using local storage on this phone.');
  await refresh();
}

/* ---------- Forms & Helpers ---------- */
function form(fields, button, onSubmit) {
  const f = h('form', {}, fields, h('button', { class: 'primary', type: 'submit', style: 'margin-top:8px' }, button));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = f.querySelector('button[type=submit]');
    btn.disabled = true;
    f.dataset.busy = '1';
    try {
      await onSubmit(Object.fromEntries(new FormData(f)), f);
    } catch (err) {
      toast(err?.message || 'Could not submit form.');
    } finally {
      btn.disabled = false;
      delete f.dataset.busy;
    }
  });
  return f;
}

const field = (label, name, props = {}) => h('label', {}, label, h('input', { name, ...props }));
const select = (label, name, opts) =>
  h('label', {}, label, h('select', { name }, opts.map(([v, t]) => h('option', { value: v }, t))));

function card(title, cls, ...kids) {
  const heading = title
    ? h('div', { class: 'card-head' }, typeof title === 'string' ? h('h2', {}, title) : title)
    : null;
  return h('section', { class: 'card ' + cls }, heading, kids);
}

function renderSetup() {
  cleanupViewers();
  const localCount = getLocalDiary().records.length;
  let selectedRole = 'patient';
  let selectedStorage = 'cloud_and_local';

  const draw = () => {
    $app.replaceChildren(
      h(
        'main',
        { class: 'auth', id: 'main' },
        card(
          'Finish cloud setup',
          'wide',
          h('p', { class: 'muted' }, `Signed in as ${fbUser.email}. Choose how you use NeuroSentinel and where to store your data.`),
          h('label', {}, 'I am',
            h(
              'select',
              {
                onchange: (e) => {
                  selectedRole = e.target.value;
                  draw();
                },
              },
              [
                ['patient', 'Tracking my own seizures'],
                ['caregiver', 'A caregiver'],
                ['clinician', 'A clinician'],
              ].map(([v, t]) => h('option', { value: v, selected: v === selectedRole }, t)),
            ),
          ),
          selectedRole === 'patient' && [
            h('h3', {}, 'Where should your records be stored?'),
            h('label', { class: 'choice' },
              h('input', {
                type: 'radio',
                name: 'storageMode',
                value: 'cloud_and_local',
                checked: selectedStorage === 'cloud_and_local',
                onchange: () => { selectedStorage = 'cloud_and_local'; },
              }),
              h('div', {}, h('strong', {}, 'Cloud + local storage on this phone'),
                h('div', { class: 'muted' }, 'Syncs to your cloud account and keeps a copy on this phone for offline use.')),
            ),
            h('label', { class: 'choice' },
              h('input', {
                type: 'radio',
                name: 'storageMode',
                value: 'cloud',
                checked: selectedStorage === 'cloud',
                onchange: () => { selectedStorage = 'cloud'; },
              }),
              h('div', {}, h('strong', {}, 'Cloud only'),
                h('div', { class: 'muted' }, 'Stores records only in the cloud. Nothing is cached in this phone’s local storage.')),
            ),
          ],
          h('div', { class: 'row', style: 'margin-top:14px' },
            h('button', {
              class: 'primary',
              onclick: async () => {
                try {
                  profile = await createCloudProfile(fbUser, selectedRole, selectedStorage);
                  setupNeeded = false;
                  patients = await loadCloudPatients(fbUser, profile);
                  pid = patients[0]?.id ?? null;
                  if (selectedRole === 'patient' && localCount > 0) {
                    await uploadLocalEntriesToCloud(false);
                  }
                  await refresh();
                } catch (err) {
                  toast(err?.message || 'Setup failed.');
                }
              },
            }, localCount > 0 && selectedRole === 'patient' ? `Save setup & upload ${localCount} local entries` : 'Save & continue'),
            h('button', { onclick: handleSignOut }, 'Cancel (use phone only)'),
          ),
        ),
      ),
    );
  };
  draw();
}

/* ---------- Views ---------- */
const when = (iso) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const of = (kind) => data.records.filter((r) => r.kind === kind);
const LABELS = {
  confirmed: 'Confirmed',
  suspected: 'Suspected',
  not_seizure: 'Not a seizure',
  insufficient: 'Insufficient information',
};
const tel = () => h('a', { class: 'btn sos', href: 'tel:' + data.safety_plan.emergency_number }, 'Call ' + data.safety_plan.emergency_number);

async function triggerOneTouchSos(customStatusId = null, opts = {}) {
  if (sosSending) return;
  sosSending = true;
  render();
  try {
    playSosTone().catch(() => {});
    const seizureStatus = resolveSeizureStatus({
      timerStart,
      selectedStatusId: customStatusId || sosStatusId,
      records: data?.records || [],
    });
    const gps = await captureBestGpsLocation(wearablePackets);
    const customContacts = getEmergencyContacts();
    const pkt = opts.telemetry || null;
    const reasons = Array.isArray(opts.reasons) ? opts.reasons : [];
    const dispatch = buildSosDispatchPayload({
      patientName: profile?.name || 'Patient',
      seizureStatus,
      gps,
      telemetry: pkt,
      reasons,
      safetyPlan: data?.safety_plan,
      sharedMembers: data?.members || [],
      customContacts,
    });

    const telemetrySnapshot = pkt
      ? {
          device_name: pkt.deviceName || null,
          transport: pkt.transport || null,
          category: pkt.category || null,
          heart_rate_bpm: pkt.heartRateBpm ?? null,
          spo2_pct: pkt.spo2Pct ?? null,
          ecg_rhythm: pkt.ecgRhythm ?? null,
          pacemaker_mode: pkt.pacemakerMode ?? null,
          lead_impedance_ohm: pkt.leadImpedanceOhm ?? null,
          shock_delivered: Boolean(pkt.shockDelivered),
          capture_loss: Boolean(pkt.captureLoss),
          accel_g: pkt.accelG ?? null,
          fall_detected: Boolean(pkt.fallDetected),
        }
      : null;

    await saveRecord(
      'alert',
      {
        message: dispatch.summaryText,
        seizure_status: seizureStatus.label,
        elapsed_seconds: seizureStatus.elapsedSeconds,
        gps,
        contacts_notified: dispatch.contactNames,
        trigger: opts.trigger || 'one_touch_sos',
        ...(telemetrySnapshot ? { telemetry: telemetrySnapshot } : {}),
      },
      new Date(),
    );

    if (!opts.skipHardwareEcho && (gps || wearableDevices.length > 0)) {
      forwardHardwareTelemetry(
        {
          device_name: 'NeuroSentinel Phone SOS',
          transport: 'internet',
          source: 'browser_hardware',
          sos: true,
          lat: gps?.lat ?? null,
          lon: gps?.lon ?? null,
        },
        true,
      ).catch(() => {});
    }

    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        new Notification('NeuroSentinel SOS Broadcast Sent', {
          body: `${seizureStatus.label} · ${gps ? `${gps.lat}, ${gps.lon}` : 'GPS unavailable'}`,
          tag: 'neurosentinel-sos',
        });
      } catch {}
    }

    activeSosDispatch = {
      ...dispatch,
      seizureStatus,
      gps,
      sentAt: new Date().toISOString(),
      trigger: opts.trigger || 'one_touch_sos',
    };
    alertsDrawerOpen = true;
    toast(
      gps
        ? `SOS broadcast active (${gps.lat}, ${gps.lon}) — ${dispatch.contactNames.length} contact(s) ready.`
        : `SOS broadcast active (${dispatch.contactNames.length} contact(s) ready).`,
    );
  } catch (err) {
    toast(err?.message || 'Could not send SOS broadcast.');
  } finally {
    sosSending = false;
    render();
  }
}

function handleTelemetryAutoSos(pkt) {
  if (!pkt || !autoSosEnabled || data?.role !== 'patient') return;
  const isCritical = pkt.severity === 'lethal' || Boolean(pkt.fallDetected) || Boolean(pkt.sos);
  if (!isCritical) return;
  const key = pkt.deviceName || pkt.deviceId || 'wearable';
  const now = Date.now();
  const prev = lastAutoSosByDevice.get(key) || 0;
  if (now - prev < 45000) return;
  lastAutoSosByDevice.set(key, now);

  const statusId = pkt.fallDetected ? 'fall_injury' : 'cardiac_pacemaker_emergency';
  const reasons = pkt.autoSosReasons?.length ? pkt.autoSosReasons : pkt.anomalies || ['Critical wearable reading'];
  toast(`AUTOMATIC SOS TRIGGERED (${pkt.deviceName}): ${reasons[0]}`);
  triggerOneTouchSos(statusId, {
    telemetry: pkt,
    reasons,
    trigger: pkt.fallDetected ? 'auto_fall' : 'auto_lethal',
    skipHardwareEcho: true,
  });
}

function compactSosAlertStrip() {
  if (!activeSosDispatch) return null;
  const d = activeSosDispatch;
  return h(
    'div',
    { class: 'compact-sos-strip', role: 'alert' },
    h('div', { class: 'compact-sos-content' },
      h('span', { class: 'live-dot on', style: 'background:#f43f5e;box-shadow:0 0 10px #f43f5e' }),
      h('strong', {}, d.trigger?.startsWith('auto_') ? 'AUTOMATIC SOS: ' : 'EMERGENCY SOS: '),
      h('span', { class: 'mono' }, d.seizureStatus?.label || 'Emergency active'),
      d.gps && h('span', { class: 'muted mono' }, ` · GPS: ${d.gps.lat}, ${d.gps.lon}`),
    ),
    h('div', { class: 'compact-sos-actions' },
      h('button', {
        type: 'button',
        class: 'primary',
        style: 'min-height:30px;padding:4px 12px;font-size:0.8rem',
        onclick: () => {
          alertsDrawerOpen = true;
          render();
        },
      }, 'Open Alerts'),
      h('button', {
        type: 'button',
        style: 'min-height:30px;padding:4px 10px;font-size:0.8rem',
        onclick: () => {
          activeSosDispatch = null;
          render();
        },
      }, 'Stand Down'),
    ),
  );
}

function buildAlertsNavButton(totalCount, hasUrgent) {
  return h(
    'button',
    {
      type: 'button',
      id: 'btn-alerts-tray',
      class: 'alerts-nav-btn' + (hasUrgent ? ' has-urgent' : '') + (alertsDrawerOpen ? ' active' : ''),
      title: `Alerts & Notifications (${totalCount} active)`,
      'aria-label': `Alerts & Notifications (${totalCount} active)`,
      'aria-expanded': alertsDrawerOpen ? 'true' : 'false',
      onclick: () => {
        alertsDrawerOpen = !alertsDrawerOpen;
        render();
      },
    },
    bellSvg(),
    h('span', { class: 'alerts-btn-label' }, 'Alerts'),
    totalCount > 0 && h('span', { class: 'alerts-btn-badge' }, String(totalCount)),
  );
}

function renderAlertsDrawer({ activeSosDispatch, unreviewedAlerts, deviceAlerts, dueReminders, onClose }) {
  const totalCount = (activeSosDispatch ? 1 : 0) + unreviewedAlerts.length + deviceAlerts.length + dueReminders.length;

  return h(
    'div',
    {
      class: 'alerts-drawer-backdrop',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': 'Alerts and Notifications Center',
      onclick: (e) => {
        if (e.target === e.currentTarget) onClose();
      },
    },
    h(
      'aside',
      { class: 'alerts-drawer-panel' },
      h(
        'div',
        { class: 'alerts-drawer-header' },
        h('div', { style: 'display:flex;align-items:center;gap:10px' },
          bellSvg(),
          h('h2', { style: 'margin:0;font-size:1.05rem;font-weight:700' }, 'Alerts & Notifications'),
          h('span', { class: 'alerts-btn-badge' }, String(totalCount)),
        ),
        h('div', { style: 'display:flex;align-items:center;gap:8px' },
          totalCount > 0 &&
            h('button', {
              type: 'button',
              style: 'min-height:30px;padding:4px 10px;font-size:0.78rem',
              title: 'Stand down active SOS and dismiss reminders',
              onclick: () => {
                activeSosDispatch = null;
                dueReminders.forEach((item) => dismissReminder(item.slotKey));
                render();
              },
            }, 'Dismiss reminders / SOS'),
          h('button', {
            type: 'button',
            class: 'icon-btn',
            'aria-label': 'Close alerts notification center',
            style: 'min-width:32px;min-height:32px;padding:0;font-size:1.1rem;line-height:1',
            onclick: onClose,
          }, '✕'),
        ),
      ),
      h(
        'div',
        { class: 'alerts-drawer-body' },
        // 1. Active Emergency SOS Broadcast
        activeSosDispatch && (() => {
          const d = activeSosDispatch;
          return h(
            'div',
            { class: 'alerts-card urgent' },
            h('div', { class: 'spread' },
              h('div', { style: 'display:flex;align-items:center;gap:8px' },
                h('span', { class: 'live-dot on', style: 'background:#f43f5e' }),
                h('strong', { style: 'color:#f43f5e;font-size:0.92rem' },
                  d.trigger?.startsWith('auto_') ? 'AUTOMATIC LETHAL / FALL SOS' : 'EMERGENCY SOS BROADCAST',
                ),
              ),
              h('span', { class: 'meta-line mono', style: 'font-size:0.75rem' }, when(d.sentAt)),
            ),
            h('div', { class: 'kv' },
              h('div', {},
                h('strong', {}, 'Status: '),
                h('span', { class: 'mono' }, d.seizureStatus.label),
              ),
              h('div', {},
                h('strong', {}, 'GPS: '),
                d.gps
                  ? h('span', { class: 'mono' },
                      `${d.gps.lat}, ${d.gps.lon}${d.gps.accuracy_m != null ? ` (±${d.gps.accuracy_m}m)` : ''} `,
                      h('a', { href: d.gps.maps_url, target: '_blank', rel: 'noopener noreferrer', style: 'color:#22d3ee;text-decoration:underline' }, 'Open Map Pin'),
                    )
                  : h('span', { class: 'muted' }, 'Location unavailable'),
              ),
              (d.telemetryLine || d.reasons?.length > 0) &&
                h('div', {},
                  h('strong', {}, 'Telemetry: '),
                  h('span', { class: 'mono', style: 'font-size:0.78rem' }, [d.reasons?.join('; '), d.telemetryLine].filter(Boolean).join(' · ')),
                ),
            ),
            h('div', { class: 'row', style: 'margin-top:6px;gap:6px' },
              (d.whatsappLinks || []).map((w) =>
                h('a', {
                  class: 'btn whatsapp',
                  style: 'min-height:32px;padding:4px 10px;font-size:0.8rem',
                  href: w.href,
                  target: '_blank',
                  rel: 'noopener noreferrer',
                }, `WhatsApp: ${w.name}`),
              ),
              d.smsHref && h('a', { class: 'btn sos', style: 'min-height:32px;padding:4px 10px;font-size:0.8rem', href: d.smsHref }, `SMS Contacts (${d.phones.length})`),
              d.callHref && h('a', { class: 'btn sos', style: 'min-height:32px;padding:4px 10px;font-size:0.8rem', href: d.callHref }, `Call ${d.phones[0]}`),
              d.mailHref && h('a', { class: 'btn primary', style: 'min-height:32px;padding:4px 10px;font-size:0.8rem', href: d.mailHref }, `Email (${d.emails.length})`),
              h('button', {
                type: 'button',
                style: 'min-height:32px;padding:4px 10px;font-size:0.8rem',
                onclick: async () => {
                  try {
                    if (navigator.share) {
                      await navigator.share({ title: 'NeuroSentinel SOS Alert', text: d.summaryText });
                      return;
                    }
                  } catch {}
                  await copyTextSafely(d.summaryText, 'SOS GPS & status message copied to clipboard.');
                },
              }, 'Copy Dispatch'),
              h('button', {
                type: 'button',
                style: 'min-height:32px;padding:4px 10px;font-size:0.8rem',
                onclick: () => {
                  activeSosDispatch = null;
                  render();
                },
              }, 'Stand Down SOS'),
            ),
          );
        })(),

        // 2. Unreviewed Patient Help Alerts
        unreviewedAlerts.length > 0 &&
          h('div', {},
            h('div', { class: 'alerts-drawer-section-title' },
              h('span', {}, 'Help Requests & Diary Alerts'),
              h('span', { class: 'mono' }, `${unreviewedAlerts.length} pending`),
            ),
            unreviewedAlerts.map((a) => {
              const gps = a.body?.gps;
              const statusTxt = a.body?.seizure_status;
              const tele = a.body?.telemetry;
              const teleBits = tele
                ? [
                    tele.device_name,
                    tele.heart_rate_bpm != null && `HR ${tele.heart_rate_bpm} bpm`,
                    tele.spo2_pct != null && `SpO2 ${tele.spo2_pct}%`,
                    tele.ecg_rhythm && `ECG ${tele.ecg_rhythm}`,
                    tele.pacemaker_mode && `PM ${tele.pacemaker_mode}`,
                    tele.lead_impedance_ohm != null && `Imp ${tele.lead_impedance_ohm}Ω`,
                    tele.fall_detected && 'FALL DETECTED',
                  ].filter(Boolean)
                : [];
              return h(
                'div',
                { class: 'alerts-card urgent', style: 'margin-bottom:8px' },
                h('div', { class: 'spread' },
                  h('strong', {}, statusTxt ? `SOS · ${statusTxt}` : 'Help requested'),
                  h('span', { class: 'meta-line mono', style: 'font-size:0.75rem' }, when(a.occurred_at)),
                ),
                a.body?.message && h('p', { style: 'margin:2px 0;font-size:0.85rem' }, a.body.message),
                teleBits.length > 0 &&
                  h('div', { class: 'meta-line mono', style: 'font-size:0.78rem' }, `Telemetry: ${teleBits.join(' · ')}`),
                gps &&
                  typeof gps.lat === 'number' &&
                  typeof gps.lon === 'number' &&
                  h('div', { class: 'sos-gps-chip mono', style: 'margin:4px 0;font-size:0.78rem' },
                    `GPS: ${gps.lat}, ${gps.lon} — `,
                    h('a', {
                      href: gps.maps_url || `https://maps.google.com/?q=${gps.lat},${gps.lon}`,
                      target: '_blank',
                      rel: 'noopener noreferrer',
                      style: 'color:#22d3ee',
                    }, 'Open Map Pin'),
                  ),
                h('div', { class: 'row', style: 'margin-top:4px' },
                  data.role !== 'patient' && tel(),
                  h('button', {
                    type: 'button',
                    class: 'primary',
                    style: 'min-height:30px;padding:4px 10px;font-size:0.8rem',
                    onclick: () => submitReview(a.id, 'confirmed'),
                  }, data.role === 'patient' ? 'Clear alert' : 'I have seen this'),
                ),
              );
            }),
          ),

        // 3. Hardware Monitoring Flags
        deviceAlerts.length > 0 &&
          h('div', {},
            h('div', { class: 'alerts-drawer-section-title' },
              h('span', {}, 'Wearable & Hardware Flags'),
              h('span', { class: 'mono' }, `${deviceAlerts.length} flags`),
            ),
            deviceAlerts.map((p) =>
              h(
                'div',
                { class: 'alerts-card warn', style: 'margin-bottom:8px' },
                h('div', { class: 'spread' },
                  h('strong', {}, `${p.deviceName} (${String(p.transport || '').toUpperCase()})`),
                  h('span', { class: 'meta-line mono', style: 'font-size:0.75rem' }, when(p.receivedAt)),
                ),
                h('div', { class: 'mono', style: 'font-size:0.82rem;color:#fca5a5' },
                  (p.anomalies || []).join(' · '),
                ),
                data?.role === 'patient' &&
                  h('div', { class: 'row', style: 'margin-top:4px' },
                    h('button', {
                      type: 'button',
                      style: 'min-height:30px;padding:4px 10px;font-size:0.8rem',
                      onclick: () =>
                        saveRecord(
                          'seizure',
                          {
                            duration_seconds: null,
                            awareness: 'unknown',
                            description: `Logged from monitoring device (${p.transport}): ${(p.anomalies || []).join(', ')}`,
                          },
                          new Date(p.receivedAt),
                        ),
                    }, 'Log event to diary'),
                  ),
              ),
            ),
          ),

        // 4. Medication Reminders
        dueReminders.length > 0 &&
          h('div', {},
            h('div', { class: 'alerts-drawer-section-title' },
              h('span', {}, 'Medication Due Reminders'),
              h('button', {
                type: 'button',
                class: 'icon-btn',
                style: 'min-height:24px;padding:2px 8px;font-size:0.75rem',
                onclick: () => playMedicationChime(),
              }, 'Play chime'),
            ),
            dueReminders.map((item) =>
              h(
                'div',
                { class: 'alerts-card warn', style: 'margin-bottom:8px' },
                h('div', { class: 'spread' },
                  h('strong', {}, `${item.name} ${item.dose}`),
                  h('span', { class: 'meta-line mono', style: 'font-size:0.75rem' },
                    item.minutesLate > 0 ? `${item.minutesLate}m overdue` : 'due now',
                  ),
                ),
                h('div', { class: 'muted mono', style: 'font-size:0.78rem' }, `Scheduled for ${item.timeStr}`),
                h('div', { class: 'row', style: 'margin-top:6px;gap:6px' },
                  h('button', {
                    type: 'button',
                    class: 'primary',
                    style: 'min-height:30px;padding:4px 10px;font-size:0.8rem',
                    onclick: () => saveRecord('dose', { medication_id: item.medId, status: 'taken' }, new Date()),
                  }, 'Mark taken'),
                  h('button', {
                    type: 'button',
                    style: 'min-height:30px;padding:4px 10px;font-size:0.8rem',
                    onclick: () => {
                      const prefs = getReminderPrefs();
                      const snoozeMins = prefs.snoozeMinutes || 15;
                      snoozeReminder(item.slotKey, snoozeMins);
                      toast(`Snoozed ${item.name} for ${snoozeMins}m`);
                      render();
                    },
                  }, 'Snooze 15m'),
                  h('button', {
                    type: 'button',
                    style: 'min-height:30px;padding:4px 10px;font-size:0.8rem',
                    onclick: () => {
                      dismissReminder(item.slotKey);
                      render();
                    },
                  }, 'Dismiss'),
                ),
              ),
            ),
          ),

        // 5. Empty State
        totalCount === 0 &&
          h(
            'div',
            { style: 'text-align:center;padding:48px 16px;color:var(--muted);display:flex;flex-direction:column;align-items:center;gap:12px' },
            h('div', { style: 'width:48px;height:48px;border-radius:50%;background:rgba(16,185,129,0.12);color:#10b981;display:grid;place-items:center;font-size:1.4rem' }, '✓'),
            h('strong', { style: 'color:var(--ink);font-size:1rem' }, 'All Systems Clear'),
            h('p', { class: 'muted', style: 'margin:0;font-size:0.86rem;max-width:320px' },
              'No active emergency broadcasts, unreviewed seizure alerts, or overdue medication doses.',
            ),
            h('div', { class: 'row', style: 'margin-top:10px' },
              h('button', {
                type: 'button',
                style: 'min-height:32px;padding:4px 12px;font-size:0.8rem',
                onclick: () => playSosTone(),
              }, 'Test SOS Tone'),
              h('button', {
                type: 'button',
                style: 'min-height:32px;padding:4px 12px;font-size:0.8rem',
                onclick: () => playMedicationChime(),
              }, 'Test Chime'),
            ),
          ),
      ),
    ),
  );
}

function eventItem(r) {
  const b = r.body || {};
  const canReview = data.role !== 'caregiver';
  const pick = h(
    'select',
    { 'aria-label': 'Review label', class: 'auto' },
    h('option', { value: '' }, 'Set label…'),
    Object.entries(LABELS).map(([v, t]) => h('option', { value: v }, t)),
  );
  pick.addEventListener('change', () => pick.value && submitReview(r.id, pick.value));
  return h(
    'li',
    {},
    h(
      'div',
      { class: 'spread' },
      h('strong', {}, when(r.occurred_at)),
      h('span', { class: 'meta-line mono' }, r.label ? `${LABELS[r.label]} · ${r.labelled_by}` : 'Not reviewed'),
    ),
    h(
      'div',
      { class: 'meta-line' },
      `Duration: ${b.duration_seconds == null ? 'unknown' : b.duration_seconds + ' s'} · Awareness: ${b.awareness || 'unknown'} · Reported by ${r.author_role}`,
    ),
    b.description && h('div', { style: 'margin-top:4px' }, b.description),
    h(
      'div',
      { class: 'row', style: 'margin-top:8px' },
      canReview && pick,
      data.role === 'patient' && confirmActionButton('Delete', 'Confirm delete', '', () => deleteRecordById(r.id)),
    ),
  );
}

/* ---------- Reusable 3D Brain Observatory Stage (BrainMed+ × BioSync × Acme HFO) ---------- */
function buildBrainObservatoryCard({ title, spanClass = 'span-8', riskLevel = 0.22, eegRecord = null }) {
  const stage = h('div', { class: 'brain-stage' });
  const sagCanvas = h('canvas', { title: 'Sagittal plane view', 'aria-label': 'Sagittal slice preview' });
  const corCanvas = h('canvas', { title: 'Coronal plane view', 'aria-label': 'Coronal slice preview' });
  const axiCanvas = h('canvas', { title: 'Axial plane view', 'aria-label': 'Axial slice preview' });

  const probeText = h('span', {}, 'Select or hover any 10-20 electrode node');
  const probeBadge = h('div', { class: 'hud-readout' }, h('strong', {}, '3D Cortex '), probeText);
  const channels = eegRecord?.body?.channels || [];
  const eegSummaryBadge = h(
    'div',
    { class: 'hud-readout' },
    eegRecord
      ? `${eegRecord.body.filename || 'EEG'} · ${channels.length} ch · ${eegRecord.body.rate_hz} Hz`
      : 'Anatomical Reference · 14 Cortical Nodes',
  );

  let viewer = null;
  const focusCoordsByMode = {
    auto: [-0.95, 0.18, 0.25],
    baseline: [0.0, 0.35, 0.2],
    temporal: [-1.25, 0.04, 0.12],
    frontal: [0.68, 0.78, 0.72],
  };

  const applyFocus = (mode, customCoords = null) => {
    brainFocusMode = mode;
    const coords = customCoords || focusCoordsByMode[mode] || focusCoordsByMode.auto;
    const effRisk = mode === 'baseline' ? 0.15 : mode === 'temporal' ? Math.max(0.68, riskLevel) : riskLevel;
    viewer?.setRiskLevel(effRisk, coords);
    drawMultiPlanarSlices({ sag: sagCanvas, cor: corCanvas, axi: axiCanvas }, coords, effRisk);
    stage.querySelectorAll('.brain-dock-btn[data-mode]').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === mode);
    });
  };

  sagCanvas.addEventListener('click', () => viewer?.setViewPreset('sagittal'));
  corCanvas.addEventListener('click', () => viewer?.setViewPreset('coronal'));
  axiCanvas.addEventListener('click', () => viewer?.setViewPreset('axial'));

  const tlTools = h(
    'div',
    { class: 'brain-tools-tl' },
    h('button', { type: 'button', class: 'brain-tool-btn', title: 'Zoom in', onclick: () => viewer?.zoom(0.82) }, '+'),
    h('button', { type: 'button', class: 'brain-tool-btn', title: 'Zoom out', onclick: () => viewer?.zoom(1.22) }, '−'),
    h('button', { type: 'button', class: 'brain-tool-btn', title: 'Reset 3D view', onclick: () => viewer?.resetView() }, '3D'),
    h('button', { type: 'button', class: 'brain-tool-btn', title: 'Axial top view', onclick: () => viewer?.setViewPreset('axial') }, 'AXI'),
    h('button', { type: 'button', class: 'brain-tool-btn', title: 'Sagittal side view', onclick: () => viewer?.setViewPreset('sagittal') }, 'SAG'),
    h('button', { type: 'button', class: 'brain-tool-btn', title: 'Coronal front view', onclick: () => viewer?.setViewPreset('coronal') }, 'COR'),
  );

  const sliceRail = h('div', { class: 'brain-slice-rail' }, sagCanvas, corCanvas, axiCanvas);
  const probeHud = h('div', { class: 'brain-probe-hud' }, probeBadge, eegSummaryBadge);

  const lobeBtn = h('button', {
    type: 'button',
    class: 'brain-dock-btn' + (brainLobeMode ? ' active' : ''),
    onclick: () => {
      brainLobeMode = !brainLobeMode;
      lobeBtn.classList.toggle('active', brainLobeMode);
      viewer?.setLobeMode(brainLobeMode);
    },
  }, 'Lobar Map');

  const deepBtn = h('button', {
    type: 'button',
    class: 'brain-dock-btn' + (brainDeepAnatomy ? ' active' : ''),
    onclick: () => {
      brainDeepAnatomy = !brainDeepAnatomy;
      deepBtn.classList.toggle('active', brainDeepAnatomy);
      viewer?.setDeepStructuresVisible(brainDeepAnatomy);
    },
  }, 'Deep Anatomy');

  const arteryBtn = h('button', {
    type: 'button',
    class: 'brain-dock-btn' + (brainArteries ? ' active' : ''),
    onclick: () => {
      brainArteries = !brainArteries;
      arteryBtn.classList.toggle('active', brainArteries);
      viewer?.setArteriesVisible(brainArteries);
    },
  }, 'Arteries');

  const wireBtn = h('button', {
    type: 'button',
    class: 'brain-dock-btn' + (brainWireframe ? ' active' : ''),
    onclick: () => {
      brainWireframe = !brainWireframe;
      wireBtn.classList.toggle('active', brainWireframe);
      viewer?.setWireframe(brainWireframe);
    },
  }, 'X-Ray Mesh');

  const elecBtn = h('button', {
    type: 'button',
    class: 'brain-dock-btn' + (brainElectrodes ? ' active' : ''),
    onclick: () => {
      brainElectrodes = !brainElectrodes;
      elecBtn.classList.toggle('active', brainElectrodes);
      viewer?.setElectrodesVisible(brainElectrodes);
    },
  }, '10-20 Nodes');

  const holoBtn = h('button', {
    type: 'button',
    class: 'brain-dock-btn' + (brainHoloGrid ? ' active' : ''),
    onclick: () => {
      brainHoloGrid = !brainHoloGrid;
      holoBtn.classList.toggle('active', brainHoloGrid);
      viewer?.setHoloGridVisible(brainHoloGrid);
    },
  }, 'Holo Rings');

  const bottomDock = h(
    'div',
    { class: 'brain-bottom-dock' },
    [
      ['auto', 'Live Model'],
      ['baseline', 'Baseline'],
      ['temporal', 'Temporal Focus'],
      ['frontal', 'Frontal Focus'],
    ].map(([m, lbl]) =>
      h('button', {
        type: 'button',
        class: 'brain-dock-btn' + (brainFocusMode === m ? ' active' : ''),
        'data-mode': m,
        onclick: () => applyFocus(m),
      }, lbl),
    ),
    lobeBtn,
    deepBtn,
    arteryBtn,
    wireBtn,
    elecBtn,
    holoBtn,
  );

  stage.append(tlTools, probeHud, sliceRail, bottomDock);

  requestAnimationFrame(() => {
    if (!stage.isConnected) return;
    viewer = createBrainVisualizer(stage, {
      riskLevel,
      anatomicalLobes: brainLobeMode,
      wireframe: brainWireframe,
      onElectrodeHover: (el) => {
        if (!el) {
          probeText.textContent = 'Select or hover any 10-20 electrode node';
          return;
        }
        const m = el.metric;
        probeText.textContent = m
          ? `${el.id} (${el.lobe} · ${el.brodmann || ''}) — ${el.function || ''} · Slow ${m.slowing_ratio ?? '–'}`
          : `${el.id} (${el.lobe} · ${el.brodmann || ''}) — ${el.function || ''}`;
      },
      onElectrodeSelect: (el) => {
        const m = el.metric;
        probeText.textContent = m
          ? `${el.id} Focused (${el.lobe} · ${el.brodmann || ''}) — ${el.function || ''} · ${m.screening_flags?.join(', ') || 'Normal'}`
          : `${el.id} Focused (${el.lobe} · ${el.brodmann || ''}) — ${el.function || ''}`;
        drawMultiPlanarSlices({ sag: sagCanvas, cor: corCanvas, axi: axiCanvas }, el.pos, riskLevel);
      },
    });
    if (channels.length) viewer.setChannels(channels);
    viewer.setLobeMode(brainLobeMode);
    viewer.setDeepStructuresVisible(brainDeepAnatomy);
    viewer.setArteriesVisible(brainArteries);
    viewer.setElectrodesVisible(brainElectrodes);
    viewer.setHoloGridVisible(brainHoloGrid);
    applyFocus(brainFocusMode);
    activeViewers.push(viewer);
  });

  return card(
    h('div', { class: 'spread', style: 'width:100%' },
      h('h2', {}, title),
      h('span', { class: 'meta-line mono' }, 'Drag to orbit · Scroll to zoom · Click slice planes'),
    ),
    `${spanClass} obsidian`,
    stage,
    h('div', { class: 'spectral-scale' },
      h('span', {}, '0.01'),
      h('div', { class: 'spectral-bar' }),
      h('span', {}, '0.50 Normalized Spectral Activity'),
    ),
  );
}

/* ---------- Reusable 3D Cardiac Observatory & Pacemaker Visualizer ---------- */
function buildHeartObservatoryCard({ title, spanClass = 'span-12', latestPkt = null }) {
  const bpm = latestPkt?.heartRateBpm ?? heartPreviewBpm;
  const rhythm = latestPkt?.ecgRhythm ?? heartPreviewRhythm;
  const severity =
    latestPkt?.severity ??
    (bpm <= 35 || bpm >= 180 || ['vtach', 'vfib', 'asystole', 'loss_of_capture'].includes(rhythm)
      ? 'lethal'
      : bpm <= 45 || bpm >= 130 || rhythm === 'afib'
        ? 'warning'
        : 'nominal');
  const pacemakerActive = Boolean(
    latestPkt?.pacemakerMode ||
      latestPkt?.category === 'pacemaker' ||
      latestPkt?.leadImpedanceOhm != null ||
      heartShowPacemaker,
  );

  const stage = h('div', { class: 'heart-stage' });
  const ecgCanvas = h('canvas', { class: 'heart-ecg-strip', role: 'img', 'aria-label': 'Synchronized live Lead II ECG strip' });
  const probeText = h('span', {}, 'Click or hover any heart chamber, vessel, or pacemaker lead');
  const probeBadge = h('div', { class: 'hud-readout' }, h('strong', {}, '3D Cardiac '), probeText);
  const paceSummary = latestPkt?.pacemakerMode
    ? `Pacemaker ${latestPkt.pacemakerMode}${latestPkt.pacingPct != null ? ` · ${latestPkt.pacingPct}% paced` : ''}${latestPkt.leadImpedanceOhm != null ? ` · ${latestPkt.leadImpedanceOhm} Ω` : ''}`
    : pacemakerActive
      ? 'Pacemaker Lead Ready (DDD Simulation / Live Telemetry)'
      : 'Native Conduction System (SA → AV → His-Purkinje)';
  const paceHud = h('div', { class: 'hud-readout' }, paceSummary);

  const bpmBadge = h(
    'div',
    { class: 'heart-bpm-badge' },
    h('div', { class: 'heart-bpm-num' }, `${Math.round(bpm)} BPM`),
    h('div', { class: 'meta-line mono', style: 'justify-content:flex-end' }, `${String(rhythm).toUpperCase()} · ${severity.toUpperCase()}`),
  );

  let viewer = null;

  const tlTools = h(
    'div',
    { class: 'brain-tools-tl' },
    h('button', { type: 'button', class: 'brain-tool-btn', title: 'Zoom in', onclick: () => viewer?.zoom(0.82) }, '+'),
    h('button', { type: 'button', class: 'brain-tool-btn', title: 'Zoom out', onclick: () => viewer?.zoom(1.22) }, '−'),
    h('button', { type: 'button', class: 'brain-tool-btn', title: 'Reset 3D view', onclick: () => viewer?.resetView() }, '3D'),
    h('button', { type: 'button', class: 'brain-tool-btn', title: 'Anterior view', onclick: () => viewer?.setViewPreset('anterior') }, 'ANT'),
    h('button', { type: 'button', class: 'brain-tool-btn', title: 'Left lateral view', onclick: () => viewer?.setViewPreset('left_lateral') }, 'LAT'),
    h('button', { type: 'button', class: 'brain-tool-btn', title: 'Superior vessels view', onclick: () => viewer?.setViewPreset('superior') }, 'SUP'),
    h('button', { type: 'button', class: 'brain-tool-btn', title: 'Pacemaker lead view', onclick: () => viewer?.setViewPreset('pacemaker') }, 'PACE'),
  );

  const wireBtn = h('button', {
    type: 'button',
    class: 'brain-dock-btn' + (heartWireframe ? ' active' : ''),
    onclick: () => {
      heartWireframe = !heartWireframe;
      wireBtn.classList.toggle('active', heartWireframe);
      viewer?.setWireframe(heartWireframe);
    },
  }, 'X-Ray Mesh');

  const condBtn = h('button', {
    type: 'button',
    class: 'brain-dock-btn' + (heartShowConduction ? ' active' : ''),
    onclick: () => {
      heartShowConduction = !heartShowConduction;
      condBtn.classList.toggle('active', heartShowConduction);
      viewer?.setConductionVisible(heartShowConduction);
    },
  }, 'Conduction');

  const paceBtn = h('button', {
    type: 'button',
    class: 'brain-dock-btn' + (pacemakerActive ? ' active' : ''),
    onclick: () => {
      heartShowPacemaker = !heartShowPacemaker;
      paceBtn.classList.toggle('active', heartShowPacemaker);
      viewer?.setPacemakerVisible(heartShowPacemaker);
    },
  }, 'Pacemaker Lead');

  const holoBtn = h('button', {
    type: 'button',
    class: 'brain-dock-btn' + (heartHoloGrid ? ' active' : ''),
    onclick: () => {
      heartHoloGrid = !heartHoloGrid;
      holoBtn.classList.toggle('active', heartHoloGrid);
      viewer?.setHoloGridVisible(heartHoloGrid);
    },
  }, 'Holo Rings');

  const presets = [
    [42, 'nsr', '42 Brady'],
    [72, 'nsr', '72 Sinus'],
    [148, 'nsr', '148 Tachy'],
    [195, 'vtach', '195 V-Tach'],
    [118, 'afib', 'AFib'],
  ];

  const bottomDock = h(
    'div',
    { class: 'brain-bottom-dock' },
    presets.map(([pBpm, pRhy, lbl]) =>
      h('button', {
        type: 'button',
        class: 'brain-dock-btn' + (heartPreviewBpm === pBpm && heartPreviewRhythm === pRhy && !latestPkt ? ' active' : ''),
        onclick: () => {
          heartPreviewBpm = pBpm;
          heartPreviewRhythm = pRhy;
          const nextSev = pBpm >= 180 || pRhy === 'vtach' ? 'lethal' : pBpm <= 45 || pBpm >= 130 || pRhy === 'afib' ? 'warning' : 'nominal';
          bpmBadge.firstChild.textContent = `${pBpm} BPM`;
          bpmBadge.lastChild.textContent = `${pRhy.toUpperCase()} · ${nextSev.toUpperCase()}`;
          viewer?.setTelemetry({ bpm: pBpm, rhythm: pRhy, severity: nextSev });
          bottomDock.querySelectorAll('.brain-dock-btn[data-hb]').forEach((b) => {
            b.classList.toggle('active', b.dataset.hb === `${pBpm}-${pRhy}`);
          });
        },
        'data-hb': `${pBpm}-${pRhy}`,
      }, lbl),
    ),
    wireBtn,
    condBtn,
    paceBtn,
    holoBtn,
  );

  stage.append(tlTools, h('div', { class: 'brain-probe-hud' }, probeBadge, paceHud), bpmBadge, bottomDock);

  requestAnimationFrame(() => {
    if (!stage.isConnected) return;
    viewer = createHeartVisualizer(stage, {
      bpm,
      rhythm,
      severity,
      pacemakerActive,
      pacemakerMode: latestPkt?.pacemakerMode || null,
      pacingPct: latestPkt?.pacingPct ?? null,
      leadImpedanceOhm: latestPkt?.leadImpedanceOhm ?? null,
      shockDelivered: Boolean(latestPkt?.shockDelivered),
      captureLoss: Boolean(latestPkt?.captureLoss),
      wireframe: heartWireframe,
      showConduction: heartShowConduction,
      showHoloGrid: heartHoloGrid,
      onPartHover: (part) => {
        probeText.textContent = part
          ? `${part.part} — ${part.info}`
          : 'Click or hover any heart chamber, vessel, or pacemaker lead';
      },
      onPartSelect: (part) => {
        probeText.textContent = `${part.part}: ${part.info}`;
      },
      onBeatFrame: (beatPhase, st) => {
        drawLiveEcgStrip(ecgCanvas, beatPhase, st.bpm, st.rhythm, st.severity);
      },
    });
    activeViewers.push(viewer);
  });

  return card(
    h('div', { class: 'spread', style: 'width:100%' },
      h('h2', {}, title),
      h('span', { class: 'meta-line mono' }, latestPkt ? `Synced to ${latestPkt.deviceName}` : 'Drag to orbit · Scroll to zoom · Test BPM presets'),
    ),
    `${spanClass} obsidian`,
    stage,
    ecgCanvas,
  );
}

function handleExportPdf() {
  try {
    const filename = exportNeurologistPdf({
      patientName: profile?.name || 'Patient',
      records: data?.records || [],
      safetyPlan: data?.safety_plan || {},
      contacts: getEmergencyContacts(),
      sharedMembers: data?.members || [],
      patterns: data?.patterns || null,
      ml: data?.role !== 'caregiver' ? trainAndPredictRisk(data?.records || []) : null,
      wearablePackets,
    });
    toast(`Exported neurologist PDF report (${filename}).`);
  } catch (err) {
    toast(err?.message || 'Could not generate PDF report.');
  }
}

/* ---------- Overview View (BrainMed+ × BioSync × PulseIQ Command Center) ---------- */
function homeView() {
  const events = of('seizure').filter((r) => r.label !== 'not_seizure');
  const recent = events.filter((r) => Date.now() - Date.parse(r.occurred_at) < 30 * 864e5);
  const meds = new Set(of('medication').map((r) => String(r.id)));
  const doses = of('dose').filter(
    (r) => meds.has(String(r.body?.medication_id)) && Date.now() - Date.parse(r.occurred_at) < 30 * 864e5,
  );
  const taken = doses.filter((d) => d.body.status === 'taken').length;
  const sleep = of('sleep')[0];
  const latestEeg = of('eeg')[0] || null;
  const risk = data.patterns?.risk_summary;
  const ml = data.role !== 'caregiver' ? trainAndPredictRisk(data.records) : null;
  const latestPkt = wearablePackets[0] || null;

  const normalizedRisk = ml?.ready
    ? ml.probability_pct / 100
    : risk?.level === 'elevated'
      ? 0.68
      : risk?.factors?.length
        ? 0.42
        : 0.18;

  const gaugeCanvas = h('canvas', { role: 'img', 'aria-label': 'Risk assessment gauge' });
  const gaugePct = ml?.ready ? ml.probability_pct : Math.round(normalizedRisk * 100);
  const gaugeTier = ml?.ready ? ml.tier : risk?.label || 'Baseline';
  const gaugeSub = ml?.ready ? `ML 24h (${ml.metrics.sample_windows}d)` : 'Diary Factor Index';

  // Compute EEG 5-band summary from latest imported EEG or baseline template
  const eegCh = latestEeg?.body?.channels || [];
  const avgBand = (k, fallback) => {
    if (!eegCh.length) return fallback;
    const vals = eegCh.map((c) => c.relative_band_power?.[k]).filter((v) => typeof v === 'number');
    if (!vals.length) return fallback;
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    return avg > 1 ? avg / 100 : avg;
  };
  const bands = [
    { symbol: 'γ', name: 'Gamma', range: '30–40 Hz', freq: 34.5, color: '#a855f7', power: avgBand('gamma', 0.14) },
    { symbol: 'β', name: 'Beta', range: '13–30 Hz', freq: 21.8, color: '#38bdf8', power: avgBand('beta', 0.24) },
    { symbol: 'α', name: 'Alpha', range: '8–13 Hz', freq: 10.2, color: '#10b981', power: avgBand('alpha', 0.31) },
    { symbol: 'δ', name: 'Delta', range: '0.5–4 Hz', freq: 2.3, color: '#f59e0b', power: avgBand('delta', 0.18) },
    { symbol: 'θ', name: 'Theta', range: '4–8 Hz', freq: 6.1, color: '#22d3ee', power: avgBand('theta', 0.13) },
  ];
  const bandCanvases = bands.map(() => h('canvas', { role: 'img', 'aria-label': 'EEG frequency band waveform' }));
  const homePsdHost = h('div', { 'aria-label': 'D3 Spectral Power Density breakdown chart for Alpha, Beta, Theta, and Delta' });

  requestAnimationFrame(() => {
    if (gaugeCanvas.isConnected) drawSegmentedRiskGauge(gaugeCanvas, gaugePct, gaugeTier, gaugeSub);
    bands.forEach((b, idx) => {
      if (bandCanvases[idx].isConnected) {
        drawBandWaveSparkline(bandCanvases[idx], b.color, b.freq, b.power, idx * 0.9);
      }
    });
    if (homePsdHost.isConnected && data.role !== 'caregiver') {
      const psdOpts = latestEeg
        ? { eegRecord: latestEeg }
        : (() => {
            const sim = generateEegStreamFrame(liveEegTime, false);
            return { channels: sim.channels, rateHz: sim.rate, label: 'Baseline 4-Ch EEG Spectrum (Import CSV for clinical data)' };
          })();
      const chart = createSpectralPowerDensityChart(homePsdHost, psdOpts);
      activeD3Charts.push(chart);
    }
  });

  const out = [];

  if (data.role === 'patient') {
    const contactCount = getEmergencyContacts().length + (data.members?.length || 0);
    out.push(
      card(
        h('div', { class: 'spread', style: 'width:100%' },
          h('h2', {}, 'One-Touch Emergency SOS'),
          h('span', { class: 'meta-line mono' }, `Contacts: ${contactCount} saved + ${data.safety_plan.emergency_number} · GPS ready`),
        ),
        'span-12 alert',
        h('div', { class: 'spread' },
          h('div', { class: 'row', style: 'flex:1' },
            h('select', {
              class: 'auto',
              'aria-label': 'Seizure status for SOS broadcast',
              onchange: (e) => { sosStatusId = e.target.value; },
            }, SEIZURE_STATUS_OPTIONS.map((o) => h('option', { value: o.id, selected: o.id === sosStatusId }, o.label))),
            h('button', {
              type: 'button',
              class: 'icon-btn',
              onclick: () => { tab = 'help'; render(); },
            }, 'Manage Contacts'),
          ),
          h('button', {
            type: 'button',
            class: 'sos sos-btn-hero sos-pulse',
            disabled: sosSending,
            onclick: () => triggerOneTouchSos(),
          }, sosSending ? 'Acquiring GPS & Broadcasting…' : 'SEND SOS NOW (GPS + Status)'),
        ),
      ),
    );
  }

  if (!fbUser) {
    out.push(
      card(
        'Local storage active on this device',
        'span-12 ok',
        h('div', { class: 'spread' },
          h('p', { style: 'margin:0' }, 'Signing in is optional. Your diary, ML model, safety plan, and EEG summaries are saved on this device. Sign in with Google anytime for cloud backup and clinician sharing.'),
          h('button', { class: 'primary', disabled: signingIn, onclick: handleGoogleSignIn }, signingIn ? 'Signing in…' : 'Sign in with Google'),
        ),
      ),
    );
  }

  // Hero 3D Brain Mapping Stage (span-8)
  out.push(
    buildBrainObservatoryCard({
      title: '3D Cortical Observation & Brain Mapping',
      spanClass: 'span-8',
      riskLevel: normalizedRisk,
      eegRecord: latestEeg,
    }),
  );

  // Right Telemetry & AI Insights Rail (span-4)
  out.push(
    card(
      h('div', { class: 'spread', style: 'width:100%' },
        h('h2', {}, 'AI Risk & Biometrics'),
        h('span', { class: 'meta-line mono' }, latestPkt ? `${(latestPkt.transport || 'device').toUpperCase()} Live` : 'Diary Mode'),
      ),
      'span-4',
      gaugeCanvas,
      h('div', { class: 'vitals-grid' },
        h('div', { class: 'vital-tile' },
          h('span', { class: 'meta-line' }, '30d Events'),
          h('div', { class: 'vital-num' }, String(recent.length)),
          h('span', { class: 'meta-line' }, events[0] ? when(events[0].occurred_at) : 'None logged'),
        ),
        data.role !== 'caregiver' &&
          h('div', { class: 'vital-tile' },
            h('span', { class: 'meta-line' }, 'Last Sleep'),
            h('div', { class: 'vital-num' }, sleep ? `${sleep.body.hours} h` : '–'),
            h('span', { class: 'meta-line' }, sleep ? when(sleep.occurred_at) : 'No sleep log'),
          ),
        data.role !== 'caregiver' &&
          h('div', { class: 'vital-tile' },
            h('span', { class: 'meta-line' }, '30d Doses'),
            h('div', { class: 'vital-num' }, doses.length ? `${taken}/${doses.length}` : '–'),
            h('span', { class: 'meta-line' }, 'Marked taken'),
          ),
        h('div', { class: 'vital-tile' },
          h('span', { class: 'meta-line' }, latestPkt ? 'Wearable HR' : 'ML Model'),
          h('div', { class: 'vital-num' },
            latestPkt?.heartRateBpm != null
              ? `${latestPkt.heartRateBpm} bpm`
              : ml?.ready
                ? `${ml.probability_pct}%`
                : `${ml?.requirements?.total_days ?? 0}/10d`,
          ),
          h('span', { class: 'meta-line' },
            latestPkt
              ? `${latestPkt.spo2Pct != null ? `SpO2 ${latestPkt.spo2Pct}%` : latestPkt.deviceName}`
              : ml?.ready
                ? `AUC ${ml.metrics.roc_auc ?? '–'}`
                : 'Needs 10+ days',
          ),
        ),
      ),
      risk &&
        h('div', { style: 'margin-top:4px' },
          risk.factors.length > 0
            ? h('ul', { class: 'list' }, risk.factors.slice(0, 3).map((f) => h('li', { style: 'padding:6px 0;font-size:0.85rem' }, f)))
            : h('p', { class: 'muted' }, 'No recent short sleep, missed doses, clusters, or auras logged.'),
        ),
      data.role !== 'caregiver' &&
        h('div', { class: 'row' },
          h('button', { type: 'button', onclick: () => { tab = 'risk'; render(); } }, 'Open Risk ML'),
          h('button', { type: 'button', onclick: () => { tab = 'devices'; render(); } }, 'Wearables'),
          h('button', { type: 'button', class: 'primary', onclick: handleExportPdf }, 'Export Neurologist PDF'),
        ),
    ),
  );

  // 3D Cardiac Observatory & Live Heartbeat Rate (BPM)
  if (data.role !== 'caregiver') {
    out.push(
      buildHeartObservatoryCard({
        title: '3D Cardiac Observatory & Live Heartbeat Rate (BPM)',
        spanClass: 'span-12',
        latestPkt,
      }),
    );
  }

  // Bottom 5-Column EEG Frequency Band Strip + D3 Spectral Power Density Breakdown
  if (data.role !== 'caregiver') {
    out.push(
      h(
        'section',
        { class: 'band-strip', 'aria-label': 'EEG Spectral Band Distribution' },
        bands.map((b, idx) =>
          h(
            'div',
            { class: 'band-card' },
            h('div', { class: 'band-top' },
              h('span', { class: 'band-name' }, `${b.symbol} ${b.name}`),
              h('span', { class: 'band-code' }, b.range),
            ),
            h('div', { class: 'band-hz' }, eegCh.length ? `${Math.round(b.power * 100)}% power` : `${b.freq} Hz`),
            bandCanvases[idx],
            h('div', { class: 'meta-line' }, eegCh.length ? `From ${latestEeg.body.filename || 'latest EEG'}` : 'Baseline wave (import EEG CSV)'),
          ),
        ),
      ),
      card(
        h('div', { class: 'spread', style: 'width:100%' },
          h('h2', {}, 'D3 Spectral Power Density (Delta · Theta · Alpha · Beta)'),
          h('button', { type: 'button', onclick: () => { tab = 'eeg'; render(); } }, 'Open Full EEG Monitor'),
        ),
        'span-12 obsidian',
        homePsdHost,
      ),
    );
  }

  // Signal status + Recent events
  out.push(
    card(
      'Decision-support & signal notice',
      'span-12 warn',
      h('p', { style: 'margin:0' }, `${data.monitoring.reason} ${risk?.disclaimer || ''}`),
    ),
    card(
      h('div', { class: 'spread', style: 'width:100%' },
        h('h2', {}, 'Recent logged events'),
        h('button', { type: 'button', onclick: () => { tab = 'log'; render(); } }, '+ Log entry'),
      ),
      'span-12',
      of('seizure').length ? h('ul', { class: 'list' }, of('seizure').slice(0, 6).map(eventItem)) : h('p', { class: 'muted' }, 'No seizure events logged yet.'),
    ),
  );

  return out;
}

/* ---------- Log View ---------- */
function logView() {
  const patient = data.role === 'patient';
  const whenField = (label) => field(label, 'at', { type: 'datetime-local', required: true, value: localIso().slice(0, 16) });
  const at = (v) => new Date(v.at);
  const meds = of('medication');
  return [
    card(
      'Record a seizure',
      'span-6',
      form(
        [
          whenField('When it started'),
          field('Duration in seconds (leave empty if unknown)', 'duration', { type: 'number', min: 0, max: 86400 }),
          select('Awareness', 'awareness', [
            ['unknown', 'Unknown'],
            ['aware', 'Stayed aware'],
            ['impaired', 'Impaired'],
          ]),
          h('label', {}, 'What happened', h('textarea', { name: 'description', maxlength: 2000, rows: 3 })),
        ],
        'Save event',
        (v) =>
          saveRecord(
            'seizure',
            { duration_seconds: v.duration === '' ? null : Number(v.duration), awareness: v.awareness, description: v.description },
            at(v),
          ),
      ),
    ),
    card(
      'Aura or warning feeling',
      'span-6',
      h('p', { class: 'muted' }, 'One tap records it now. An aura is not always followed by a seizure.'),
      h(
        'div',
        { class: 'row' },
        ['Déjà vu', 'Unusual smell', 'Unusual taste', 'Visual disturbance', 'Sudden fear', 'Stomach sensation', 'Tingling', 'Change in awareness'].map((s) =>
          h('button', { type: 'button', onclick: () => saveRecord('aura', { symptom: s }, new Date()) }, s),
        ),
      ),
      form([field('Something else', 'symptom', { required: true, maxlength: 80 })], 'Record aura', (v, f) => {
        f.reset();
        return saveRecord('aura', v, new Date());
      }),
      h('ul', { class: 'list' }, of('aura').slice(0, 5).map((r) => h('li', {}, `${r.body.symptom} · ${when(r.occurred_at)}`))),
    ),
    patient &&
      card(
        'Sleep log',
        'span-6',
        form(
          [
            whenField('When you woke'),
            field('Hours slept', 'hours', { type: 'number', step: '0.5', min: 0, max: 24, required: true }),
          ],
          'Save sleep',
          (v) => saveRecord('sleep', { hours: Number(v.hours) }, at(v)),
        ),
      ),
    patient &&
      (() => {
        const schedInput = h('input', {
          name: 'schedule_times',
          placeholder: '08:00, 20:00',
          value: '08:00, 20:00',
          autocomplete: 'off',
        });
        const remCheck = h('input', {
          type: 'checkbox',
          name: 'reminders_enabled',
          checked: true,
        });
        const medForm = h(
          'form',
          {},
          field('Medication name', 'name', { required: true, placeholder: 'e.g. Keppra / Levetiracetam' }),
          field('Dose', 'dose', { required: true, placeholder: '500 mg' }),
          h('label', {}, 'Scheduled dose times (24h HH:MM separated by commas)', schedInput),
          h(
            'div',
            { class: 'row', style: 'margin:4px 0 8px' },
            [
              ['08:00, 20:00', 'Twice daily (08:00, 20:00)'],
              ['08:00', 'Once daily (08:00)'],
              ['08:00, 14:00, 20:00', '3× daily (08:00, 14:00, 20:00)'],
              ['21:00', 'Bedtime (21:00)'],
            ].map(([preset, lbl]) =>
              h(
                'button',
                {
                  type: 'button',
                  class: 'icon-btn',
                  onclick: () => {
                    schedInput.value = preset;
                  },
                },
                lbl,
              ),
            ),
          ),
          h(
            'label',
            { class: 'choice' },
            remCheck,
            h(
              'div',
              {},
              h('strong', {}, 'Enable on-time reminder alerts & chime'),
              h('div', { class: 'muted' }, 'Alerts you via the Notification Center, browser popup, and audio chime when doses are due.'),
            ),
          ),
          h('button', { class: 'primary', type: 'submit', style: 'margin-top:8px' }, 'Add medication & activate reminders'),
        );
        medForm.addEventListener('submit', async (e) => {
          e.preventDefault();
          const btn = medForm.querySelector('button[type=submit]');
          btn.disabled = true;
          medForm.dataset.busy = '1';
          try {
            const fd = new FormData(medForm);
            const name = String(fd.get('name') || '').trim();
            const dose = String(fd.get('dose') || '').trim();
            let times = parseScheduleTimes(String(fd.get('schedule_times') || ''));
            // Always guarantee on-time reminder schedule even if user left it blank
            if (!times.length) {
              times = ['08:00', '20:00'];
            }
            const body = {
              name: name || 'Prescribed Medication',
              dose: dose || 'Standard dose',
              schedule_times: times,
              reminders_enabled: remCheck.checked !== false,
            };
            medForm.reset();
            schedInput.value = '08:00, 20:00';
            remCheck.checked = true;
            await saveRecord('medication', body, new Date());

            // Ensure browser notification permission is requested if not yet decided
            if (getBrowserNotificationState() === 'default') {
              try {
                await requestBrowserNotificationPermission();
              } catch {}
            }
            // Ensure audio and browser reminders are active
            setReminderPrefs({ browserEnabled: true, audioEnabled: true });

            toast(`Medication added! On-time alerts active for ${body.name} at ${times.join(', ')}.`);
            await checkMedicationReminders();
            render();
          } finally {
            btn.disabled = false;
            delete medForm.dataset.busy;
          }
        });

        return card(
          'Medication & adherence',
          'span-6',
          meds.length
            ? h(
                'ul',
                { class: 'list' },
                meds.map((med) => {
                  const last = of('dose').find((d) => String(d.body?.medication_id) === String(med.id));
                  const hasSched = Array.isArray(med.body?.schedule_times) && med.body.schedule_times.length > 0;
                  const paused = isMedicationPaused(med.id) || med.body?.reminders_enabled === false;
                  return h(
                    'li',
                    {},
                    h('strong', {}, `${med.body.name} ${med.body.dose}`),
                    h('div', { class: 'muted mono' }, formatNextScheduleSummary(med)),
                    h(
                      'div',
                      { class: 'meta-line mono', style: paused ? 'color:#f87171' : 'color:#34d399' },
                      paused
                        ? '⚠️ Reminders paused'
                        : `🔔 On-time alerts active: ${hasSched ? med.body.schedule_times.join(', ') : '08:00, 20:00'}`,
                    ),
                    h('div', { class: 'muted' }, last ? `Last logged: ${last.body.status} · ${when(last.occurred_at)}` : 'No doses logged'),
                    h(
                      'div',
                      { class: 'row', style: 'margin-top:6px' },
                      ['taken', 'missed'].map((s) =>
                        h('button', { type: 'button', onclick: () => saveRecord('dose', { medication_id: med.id, status: s }, new Date()) }, 'Mark ' + s),
                      ),
                      hasSched &&
                        h(
                          'button',
                          {
                            type: 'button',
                            onclick: () => {
                              const nowPaused = toggleMedicationPaused(med.id);
                              toast(nowPaused ? `Paused reminders for ${med.body.name}.` : `Resumed on-time reminders for ${med.body.name}.`);
                              render();
                            },
                          },
                          paused ? 'Resume reminders' : 'Pause reminders',
                        ),
                      h('button', {
                        type: 'button',
                        class: 'icon-btn',
                        title: 'Test reminder audio chime',
                        onclick: () => playMedicationChime(),
                      }, 'Test chime'),
                      confirmActionButton('Delete', 'Confirm delete', '', () => deleteRecordById(med.id)),
                    ),
                  );
                }),
              )
            : h('p', { class: 'muted' }, 'No medications added yet. Add scheduled 24-hour times below to enable browser & audio reminders.'),
          medForm,
        );
      })(),
    buildAdherenceAnalyticsCard({
      records: data.records,
      medications: of('medication'),
      h,
      card,
      toast,
      saveRecord,
    }),
  ];
}

function downloadJson(filename, obj) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/* ---------- Patterns & Diagnosis Support View (BioSync Analytics) ---------- */
function patternsView() {
  const p = data.patterns;
  const s = p.sleep;
  const brief = p.diagnostic_brief;
  const risk = p.risk_summary;
  const latestEeg = of('eeg')[0];
  const asymPct = typeof latestEeg?.body?.asymmetry_pct === 'number' ? latestEeg.body.asymmetry_pct : null;
  const symCanvas = h('canvas', { role: 'img', 'aria-label': 'Hemispheric symmetry spectrum' });

  const bars = (rows) => {
    const max = Math.max(1, ...rows.map((r) => r.count));
    return h(
      'div',
      { class: 'bars' },
      rows.map((r) => [h('span', {}, r.label), h('progress', { max, value: r.count, 'aria-label': r.label }), h('span', { class: 'mono' }, String(r.count))]),
    );
  };

  requestAnimationFrame(() => {
    if (symCanvas.isConnected) drawSymmetryBars(symCanvas, asymPct ?? 4);
  });

  return [
    card(
      'Descriptive clinical patterns',
      'span-12 warn',
      h('p', { style: 'margin:0' }, 'These are descriptive summaries and observed factors from logged entries. An association is not a cause, and automated screening does not establish a medical diagnosis.'),
    ),
    (() => {
      const quickFile = h('input', {
        type: 'file',
        accept: '.csv,text/csv',
        style: 'position:absolute;left:-9999px;width:1px;height:1px;opacity:0',
        onchange: async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          try {
            const analysed = await analyseEegBlob(file, 250, file.name || 'eeg.csv');
            await saveRecord('eeg', analysed, new Date());
            toast(`EEG imported (${analysed.asymmetry_pct != null ? `${analysed.asymmetry_pct}% asymmetry` : 'summary ready'}).`);
          } catch (err) {
            toast(err?.message || 'Could not import EEG CSV.');
          } finally {
            e.target.value = '';
          }
        },
      });
      return card(
        h('div', { class: 'spread', style: 'width:100%' },
          h('h2', {}, 'Brain Symmetry Index'),
          h('button', {
            type: 'button',
            class: asymPct != null ? 'icon-btn mono' : 'primary',
            onclick: () => {
              if (data.role === 'patient' && asymPct == null) {
                quickFile.click();
              } else {
                tab = 'eeg';
                render();
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }
            },
          }, asymPct != null ? `${asymPct}% asymmetry` : 'Import EEG for asymmetry'),
        ),
        'span-6',
        quickFile,
        h('div', { class: 'big' }, asymPct != null ? (1 - asymPct / 100).toFixed(2) : '–'),
        symCanvas,
        h('p', { class: 'muted' }, asymPct != null ? `Computed from ${latestEeg.body.filename || 'latest EEG recording'} inter-channel power balance.` : 'Import an EEG CSV to compute left/right hemispheric spectral symmetry.'),
        h('div', { class: 'row' },
          data.role === 'patient' &&
            h('button', {
              type: 'button',
              class: 'primary',
              onclick: () => quickFile.click(),
            }, 'Choose EEG CSV (250 Hz)'),
          data.role === 'patient' &&
            h('button', {
              type: 'button',
              onclick: async () => {
                try {
                  await importSampleEegForSymmetry();
                } catch (err) {
                  toast(err?.message || 'Could not analyse sample EEG.');
                }
              },
            }, 'Run Sample EEG'),
          h('button', {
            type: 'button',
            onclick: () => {
              tab = 'eeg';
              render();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            },
          }, 'Open EEG Tab'),
        ),
      );
    })(),
    card(
      'Observed diary risk factors',
      `span-6 ${risk.level === 'elevated' ? 'warn' : ''}`,
      h('div', { class: 'big' }, risk.label),
      risk.factors.length > 0
        ? h('ul', { class: 'list' }, risk.factors.map((f) => h('li', {}, f)))
        : h('p', { class: 'muted' }, 'No recent risk factors observed in logged entries.'),
      h('p', { class: 'muted' }, risk.disclaimer),
    ),
    p.enough_events
      ? [
          card('Time of day', 'span-4', bars(p.time_of_day)),
          card('Day of week', 'span-4', bars(p.day_of_week)),
          card(
            'Spacing & clusters',
            'span-4',
            h('div', { class: 'kv' },
              h('div', {}, h('strong', {}, 'Median gap'), h('div', { class: 'big' }, `${p.median_gap_days} d`)),
              h('div', {}, h('strong', {}, 'Clusters ≤24h'), h('div', { class: 'big' }, String(p.clusters_within_24h))),
            ),
            s.enough_data
              ? h('p', { class: 'muted' }, `Short sleep (<${s.threshold_hours}h): event within 24h on ${s.short.with_event}/${s.short.nights} nights vs ${s.other.with_event}/${s.other.nights} other nights.`)
              : h('p', { class: 'muted' }, `Sleep correlation needs ${s.minimum_nights} short and ${s.minimum_nights} other nights (${s.short.nights}/${s.other.nights} logged).`),
          ),
        ]
      : card('Event timing & sleep correlation', 'span-12', h('p', {}, `${p.event_count} events logged. Time-of-day and spacing charts appear from ${p.minimum_events} events.`)),
    card(
      h('div', { class: 'spread', style: 'width:100%' },
        h('h2', {}, 'Clinician Diagnostic Support Brief'),
        h('div', { class: 'row' },
          h('button', {
            type: 'button',
            class: 'primary',
            onclick: handleExportPdf,
          }, 'Export Neurologist PDF'),
          h('button', {
            type: 'button',
            onclick: () => downloadJson('neurosentinel-clinical-brief.json', { generated_at: localIso(), ...brief }),
          }, 'Export Brief (JSON)'),
        ),
      ),
      'span-12',
      h('p', { class: 'muted' }, brief.note),
      h(
        'div',
        { class: 'kv' },
        h('div', {}, h('strong', {}, 'Review consensus'), h('div', { class: 'muted' }, `Confirmed: ${brief.labels.confirmed} · Suspected: ${brief.labels.suspected} · Not seizure: ${brief.labels.not_seizure} · Unreviewed: ${brief.labels.unreviewed}`)),
        h('div', {}, h('strong', {}, 'Awareness semiology'), h('div', { class: 'muted' }, `Aware: ${brief.awareness.aware} · Impaired: ${brief.awareness.impaired} · Unknown: ${brief.awareness.unknown}`)),
        h('div', {}, h('strong', {}, 'Duration'), h('div', { class: 'muted' }, brief.median_duration_sec != null ? `Median: ${brief.median_duration_sec} s · Max: ${brief.max_duration_sec} s` : 'No durations recorded')),
        h('div', {}, h('strong', {}, '30-day dose adherence'), h('div', { class: 'muted' }, brief.adherence_pct != null ? `${brief.adherence_pct}% (${brief.doses_30d_taken}/${brief.doses_30d_total} logged taken)` : 'No doses logged')),
      ),
      h('div', { class: 'steps-timeline', style: 'margin-top:8px' },
        brief.top_auras.length > 0 &&
          h('div', { class: 'step-row' },
            h('strong', { class: 'mono' }, 'Aura Profile'),
            h('div', {}, brief.top_auras.map((a) => `${a.symptom} (${a.count})`).join(' · ')),
          ),
        brief.clinical_clues?.length > 0 &&
          h('div', { class: 'step-row' },
            h('strong', { class: 'mono' }, 'Clinical Clues'),
            h('ul', { style: 'margin:0;padding-left:18px' }, brief.clinical_clues.map((clue) => h('li', {}, clue))),
          ),
        brief.eeg_highlights.length > 0 &&
          h('div', { class: 'step-row' },
            h('strong', { class: 'mono' }, 'EEG Highlights'),
            h('ul', { style: 'margin:0;padding-left:18px' }, brief.eeg_highlights.map((e) =>
              h('li', {}, `${e.filename} (${when(e.occurred_at)}): `, e.flags.length ? e.flags.join('; ') : 'No automated screening flags'),
            )),
          ),
      ),
    ),
    buildAdherenceAnalyticsCard({
      records: data.records,
      medications: of('medication'),
      h,
      card,
      toast,
      saveRecord,
    }),
    card('All logged seizure events', 'span-12', h('ul', { class: 'list' }, of('seizure').map(eventItem))),
  ];
}

function drawRiskChart(canvas, timeline) {
  if (!timeline.length) return;
  const w = (canvas.width = Math.max(300, canvas.clientWidth) * devicePixelRatio);
  const hPx = (canvas.height = 190 * devicePixelRatio);
  canvas.style.height = '190px';
  const c = canvas.getContext('2d');
  const padL = 38 * devicePixelRatio;
  const padR = 16 * devicePixelRatio;
  const padT = 18 * devicePixelRatio;
  const padB = 28 * devicePixelRatio;
  const plotW = w - padL - padR;
  const plotH = hPx - padT - padB;

  c.clearRect(0, 0, w, hPx);
  c.font = `${10 * devicePixelRatio}px "JetBrains Mono", monospace`;

  for (const pct of [0, 50, 100]) {
    const y = padT + plotH * (1 - pct / 100);
    c.strokeStyle = 'rgba(148, 184, 214, 0.14)';
    c.beginPath();
    c.moveTo(padL, y);
    c.lineTo(w - padR, y);
    c.stroke();
    c.fillStyle = '#94a3b8';
    c.fillText(`${pct}%`, 4, y + 3 * devicePixelRatio);
  }

  const xAt = (i) => padL + (timeline.length === 1 ? plotW / 2 : (i / (timeline.length - 1)) * plotW);
  const yAt = (pct) => padT + plotH * (1 - pct / 100);

  timeline.forEach((pt, i) => {
    if (pt.had_seizure) {
      const x = xAt(i);
      c.strokeStyle = 'rgba(244, 63, 94, 0.72)';
      c.lineWidth = 2 * devicePixelRatio;
      c.beginPath();
      c.moveTo(x, padT);
      c.lineTo(x, padT + plotH);
      c.stroke();
    }
  });

  c.strokeStyle = '#22d3ee';
  c.lineWidth = 2.5 * devicePixelRatio;
  c.beginPath();
  timeline.forEach((pt, i) => {
    const x = xAt(i);
    const y = yAt(pt.probability_pct);
    if (i === 0) c.moveTo(x, y);
    else c.lineTo(x, y);
  });
  c.stroke();

  timeline.forEach((pt, i) => {
    const x = xAt(i);
    const y = yAt(pt.probability_pct);
    c.fillStyle = pt.had_seizure ? '#f43f5e' : '#10b981';
    c.beginPath();
    c.arc(x, y, 3.6 * devicePixelRatio, 0, Math.PI * 2);
    c.fill();
  });

  c.fillStyle = '#94a3b8';
  c.fillText(timeline[0].date, padL, hPx - 8);
  if (timeline.length > 1) {
    c.fillText(timeline[timeline.length - 1].date, w - padR - 68 * devicePixelRatio, hPx - 8);
  }
}

/* ---------- Risk ML View (Full Analysis HUD × BioSync Risk Console) ---------- */
function riskView() {
  const sourceRecords = mlPreviewSample ? buildSampleMlDataset() : data.records;
  const ml = trainAndPredictRisk(sourceRecords);
  const raw = ml.current_raw;

  const out = [
    card(
      h('div', { class: 'spread', style: 'width:100%' },
        h('h2', {}, 'ML Seizure Risk Prediction Dashboard'),
        h('div', { class: 'row' },
          h('button', {
            type: 'button',
            class: !mlPreviewSample ? 'primary' : '',
            onclick: () => { mlPreviewSample = false; render(); },
          }, `My diary (${data.records.length})`),
          h('button', {
            type: 'button',
            class: mlPreviewSample ? 'primary' : '',
            onclick: () => { mlPreviewSample = true; render(); },
          }, 'Synthetic 30d sample'),
        ),
      ),
      'span-12 warn',
      h('p', { style: 'margin:0' }, ml.disclaimer),
    ),
  ];

  if (!ml.ready) {
    const req = ml.requirements;
    out.push(
      card(
        'Training requirements (cold start)',
        'span-12',
        h('p', {}, 'Not enough longitudinal history in the selected dataset to fit a personal logistic regression model yet.'),
        h(
          'div',
          { class: 'kv' },
          h('div', {}, h('strong', {}, 'Logged timeline'), h('div', { class: 'big' }, `${req.total_days} / ${req.min_days} d`)),
          h('div', {}, h('strong', {}, 'Event days'), h('div', { class: 'big' }, `${req.positive_days} / ${req.min_positive_days}`)),
          h('div', {}, h('strong', {}, 'Event-free days'), h('div', { class: 'big' }, `${req.negative_days} / ${req.min_negative_days}`)),
        ),
        h('p', { class: 'muted' }, 'Keep logging sleep, medication doses, auras, and seizures — or toggle "Synthetic 30d sample" above to inspect the trained ML dashboard.'),
      ),
    );
    return out;
  }

  const gaugeCanvas = h('canvas', { role: 'img', 'aria-label': 'ML 24h risk gauge' });
  const radarCanvas = h('canvas', { role: 'img', 'aria-label': 'Risk factor radar plot' });
  const trajCanvas = h('canvas', { class: 'plot-canvas', role: 'img', 'aria-label': '21-day predicted risk trajectory vs logged seizures' });

  const radarAxes = [
    { label: 'Sleep <6h', value: raw.sleepHours != null && raw.sleepHours < 6 ? 0.9 : 0.2 },
    { label: 'Missed 48h', value: raw.missed48h ? 0.95 : 0.15 },
    { label: '7d Non-Adh', value: raw.adherencePct7d != null ? (100 - raw.adherencePct7d) / 100 : 0.25 },
    { label: 'Aura 24h', value: raw.aura24h ? 0.88 : 0.15 },
    { label: '7d Seizures', value: Math.min(1, 0.15 + raw.seizures7d * 0.25) },
    { label: '24h Score', value: ml.probability_pct / 100 },
  ];

  out.push(
    card(
      'Next 24-hour estimated risk',
      `span-4 ${ml.tier === 'Elevated' ? 'alert' : ml.tier === 'Moderate' ? 'warn' : 'ok'}`,
      gaugeCanvas,
      h(
        'div',
        { class: 'kv' },
        h('div', {}, h('strong', {}, 'Latest sleep'), h('div', { class: 'mono' }, raw.sleepHours != null ? `${raw.sleepHours} h` : 'Not logged')),
        h('div', {}, h('strong', {}, '7d adherence'), h('div', { class: 'mono' }, raw.adherencePct7d != null ? `${raw.adherencePct7d}%` : 'No doses')),
        h('div', {}, h('strong', {}, 'Missed (48h)'), h('div', { class: 'mono' }, raw.missed48h ? 'Yes' : 'No')),
        h('div', {}, h('strong', {}, 'Aura / 7d'), h('div', { class: 'mono' }, `${raw.aura24h ? 'Aura' : 'None'} · ${raw.seizures7d}`)),
      ),
    ),
    card(
      'Multi-Factor Risk Radar',
      'span-4 obsidian',
      radarCanvas,
      h('p', { class: 'muted' }, ml.model_info),
    ),
    card(
      'Model validation metrics',
      'span-4',
      h(
        'div',
        { class: 'kv' },
        h('div', {}, h('strong', {}, 'ROC-AUC'), h('div', { class: 'big' }, ml.metrics.roc_auc != null ? String(ml.metrics.roc_auc) : '–')),
        h('div', {}, h('strong', {}, 'Brier score'), h('div', { class: 'big' }, String(ml.metrics.brier_score))),
        h('div', {}, h('strong', {}, 'Balanced acc'), h('div', { class: 'big' }, `${ml.metrics.balanced_accuracy_pct}%`)),
        h('div', {}, h('strong', {}, 'Windows'), h('div', { class: 'big' }, `${ml.metrics.sample_windows}d`)),
      ),
      h('p', { class: 'muted' }, `Validation: ${ml.metrics.evaluation_type}. Lower Brier score and higher ROC-AUC indicate stronger historical calibration.`),
    ),
    card(
      'Feature log-odds contributions',
      'span-5',
      h('p', { class: 'muted' }, 'Positive log-odds push estimated 24h risk upward; negative values push it downward based on learned longitudinal weights.'),
      ml.contributions.map((c) =>
        h(
          'div',
          { class: 'contrib' },
          h('div', {}, h('strong', {}, c.label), h('div', { class: 'muted mono' }, `Weight: ${c.weight >= 0 ? '+' : ''}${c.weight}`)),
          h('div', { class: c.contribution > 0 ? 'pos' : c.contribution < 0 ? 'neg' : 'muted' }, `${c.contribution > 0 ? '+' : ''}${c.contribution}`),
        ),
      ),
    ),
    card(
      '21-day historical risk trajectory vs. logged seizures',
      'span-7 obsidian',
      h('p', { class: 'muted' }, 'Cyan curve: daily model-estimated risk (%). Crimson bars & markers: days with logged seizure events.'),
      trajCanvas,
    ),
  );

  requestAnimationFrame(() => {
    if (gaugeCanvas.isConnected) drawSegmentedRiskGauge(gaugeCanvas, ml.probability_pct, ml.tier, `${ml.metrics.sample_windows}d fit`);
    if (radarCanvas.isConnected) drawRadarChart(radarCanvas, radarAxes);
    if (trajCanvas.isConnected) drawRiskChart(trajCanvas, ml.timeline);
  });
  return out;
}

async function forwardHardwareTelemetry(payload, skipAutoAlert = false) {
  try {
    const res = await fetch('/api/v1/devices/telemetry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-NS': '1' },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const out = await res.json();
      if (out.packet) {
        wearablePackets = [out.packet, ...wearablePackets.filter((p) => p.id !== out.packet.id)].slice(0, 60);
        if (!skipAutoAlert) {
          handleTelemetryAutoSos(out.packet);
        }
        if (tab === 'devices' || tab === 'home') render();
      }
      return out.packet || null;
    }
  } catch {}
  const pkt = evaluateLocalTelemetryPacket(payload);
  wearablePackets = [pkt, ...wearablePackets.filter((p) => p.id !== pkt.id)].slice(0, 60);
  if (!skipAutoAlert) {
    handleTelemetryAutoSos(pkt);
  }
  if (tab === 'devices' || tab === 'home') render();
  return pkt;
}

/* ---------- Connect Monitoring Device Modal & Transport Selector ---------- */
function renderConnectDeviceModal({ onClose }) {
  const hw = hardwareSupport();
  const bleBlockedByIframe = !hw.bluetoothPolicyAllowed || bleErrorCode === 'BLE_IFRAME_BLOCKED';

  const transportTabs = [
    { id: 'bluetooth', title: 'Bluetooth (BLE)', icon: 'ᛒ', badge: isBleConnected() ? 'Connected' : 'Wireless' },
    { id: 'wifi', title: 'Wi-Fi / LAN', icon: '🛜', badge: isLanWsConnected() ? 'Connected' : 'Stream' },
    { id: 'radio', title: 'USB Radio Gateway', icon: '📻', badge: isSerialConnected() ? 'Connected' : 'LoRa/RF/SIM' },
    { id: 'sim', title: 'SIM Cellular Data', icon: '📶', badge: 'LTE-M/NB-IoT' },
    { id: 'internet', title: 'Cloud & LoRaWAN', icon: '☁️', badge: 'Webhook' },
  ];

  let currentSubView;
  if (selectedConnectTransport === 'bluetooth') {
    currentSubView = h('div', { class: 'connect-panel' },
      h('div', { class: 'spread' },
        h('strong', { style: 'font-size:0.95rem' }, 'Bluetooth Low Energy (BLE GATT & UART)'),
        h('span', { class: 'mono meta-line' }, isBleConnected() ? `Connected: ${bleLabel}` : bleBlockedByIframe ? 'Blocked in preview iframe' : 'Disconnected'),
      ),
      h('p', { class: 'muted', style: 'font-size:0.84rem;margin:0' },
        bleBlockedByIframe
          ? 'Embedded preview iframe blocks hardware Web Bluetooth. Open in a full browser tab to pair watches, pacemakers, or EEG bands directly.'
          : hw.bluetooth
            ? 'Scans nearby BLE watches, Heart Rate straps (0x180D), SpO2 (0x1822), Thermometers (0x1809), Battery (0x180F), Nordic UART, and custom GATT wearables.'
            : 'Web Bluetooth is unavailable in this browser (use Google Chrome or Microsoft Edge over HTTPS/localhost).',
      ),
      !isBleConnected()
        ? [
            h('label', { class: 'choice', style: 'margin:4px 0 6px;padding:6px 10px' },
              h('input', {
                type: 'checkbox',
                checked: bleFilterMedicalOnly,
                onchange: (e) => { bleFilterMedicalOnly = e.target.checked; },
              }),
              h('span', { style: 'font-size:0.82rem' }, 'Filter medical GATT services only (uncheck to show all BLE devices)'),
            ),
            h('div', { class: 'row', style: 'gap:8px' },
              h('button', {
                type: 'button',
                class: 'primary',
                onclick: async (ev) => {
                  const btn = ev.currentTarget;
                  const prevText = btn.textContent;
                  btn.disabled = true;
                  btn.textContent = 'Scanning BLE…';
                  bleErrorMsg = null;
                  bleErrorCode = null;
                  try {
                    const res = await connectBleWearable(
                      (pkt) => forwardHardwareTelemetry(pkt),
                      () => {
                        bleLabel = null;
                        bleAttachedServices = [];
                        toast('Bluetooth device disconnected.');
                        render();
                      },
                      { filterMedicalOnly: bleFilterMedicalOnly },
                    );
                    bleLabel = res.name;
                    bleAttachedServices = res.services || [];
                    toast(`Connected via Bluetooth: ${res.name}`);
                    render();
                  } catch (err) {
                    bleErrorMsg = err?.message || 'Bluetooth connection failed.';
                    bleErrorCode = err?.code || null;
                    toast(bleErrorMsg);
                    render();
                  } finally {
                    if (btn.isConnected) {
                      btn.disabled = false;
                      btn.textContent = prevText;
                    }
                  }
                },
              }, 'Scan & connect Bluetooth device'),
              (bleBlockedByIframe || hw.inIframe) &&
                h('a', {
                  href: window.location.href,
                  target: '_blank',
                  rel: 'noopener noreferrer',
                  class: 'pill',
                  style: 'text-decoration:none;display:inline-flex;align-items:center;padding:8px 12px;font-size:0.84rem',
                }, 'Open Full Tab for BLE ↗'),
            ),
            bleErrorMsg &&
              h('div', { class: 'alert-banner', style: 'margin-top:6px;font-size:0.82rem;padding:8px 10px' }, bleErrorMsg),
          ]
        : h('div', { class: 'row' },
            h('button', {
              type: 'button',
              onclick: () => {
                disconnectBleWearable();
                bleLabel = null;
                bleAttachedServices = [];
                toast('Bluetooth wearable disconnected.');
                render();
              },
            }, 'Disconnect Bluetooth'),
          ),
    );
  } else if (selectedConnectTransport === 'wifi') {
    let wsInputVal = 'ws://192.168.4.1/ws';
    const wsInput = h('input', {
      type: 'text',
      value: wsInputVal,
      placeholder: 'ws://192.168.4.1/ws',
      oninput: (e) => { wsInputVal = e.target.value; },
    });
    currentSubView = h('div', { class: 'connect-panel' },
      h('div', { class: 'spread' },
        h('strong', { style: 'font-size:0.95rem' }, 'Wi-Fi / LAN WebSocket Telemetry Stream'),
        h('span', { class: 'mono meta-line' }, isLanWsConnected() ? 'WebSocket Open' : `Status: ${lanWsStatus.toUpperCase()}`),
      ),
      h('p', { class: 'muted', style: 'font-size:0.84rem;margin:0' },
        'Connect directly to ESP32 / Arduino / Raspberry Pi Wi-Fi access points or local network WebSocket broadcasters streaming JSON or key-value vitals frames.',
      ),
      h('label', {}, 'WebSocket Stream URL (ws:// or wss://)', wsInput),
      h('div', { class: 'row', style: 'gap:6px' },
        [['ws://192.168.4.1/ws', 'ESP32 AP'], ['ws://127.0.0.1:8080/ws', 'Local Bridge'], ['wss://echo.websocket.events', 'Test Server']].map(([url, lbl]) =>
          h('button', {
            type: 'button',
            class: 'icon-btn',
            style: 'font-size:0.78rem',
            onclick: () => { wsInput.value = url; wsInputVal = url; },
          }, lbl),
        ),
      ),
      h('div', { class: 'row', style: 'margin-top:6px' },
        !isLanWsConnected()
          ? h('button', {
              type: 'button',
              class: 'primary',
              onclick: () => {
                try {
                  connectLanWebSocket(
                    wsInput.value || wsInputVal,
                    (pkt) => forwardHardwareTelemetry(pkt),
                    (st) => {
                      lanWsStatus = st;
                      render();
                    },
                  );
                  toast('Connecting to Wi-Fi stream…');
                  render();
                } catch (err) {
                  toast(err?.message || 'Could not open WebSocket.');
                }
              },
            }, 'Connect Wi-Fi Stream')
          : h('button', {
              type: 'button',
              onclick: () => {
                disconnectLanWebSocket();
                lanWsStatus = 'disconnected';
                toast('Wi-Fi stream disconnected.');
                render();
              },
            }, 'Disconnect Wi-Fi Stream'),
      ),
    );
  } else if (selectedConnectTransport === 'radio') {
    let serialKind = 'lora';
    let serialBaud = '115200';
    currentSubView = h('div', { class: 'connect-panel' },
      h('div', { class: 'spread' },
        h('strong', { style: 'font-size:0.95rem' }, 'USB Serial Radio Gateway (LoRa / RF / SIM Modem)'),
        h('span', { class: 'mono meta-line' }, isSerialConnected() ? `Connected (${serialLabel})` : 'Disconnected'),
      ),
      h('p', { class: 'muted', style: 'font-size:0.84rem;margin:0' },
        hw.serial
          ? 'Plug in a USB LoRa gateway (433/868/915 MHz), sub-GHz RF receiver dongle, or USB cellular modem (SIM7000/Quectel AT).'
          : 'Web Serial is unavailable in this browser/iframe context (requires Chrome/Edge over HTTPS/localhost). Use the HTTP webhooks below.',
      ),
      !isSerialConnected()
        ? [
            h('div', { class: 'row', style: 'gap:8px' },
              h('select', { class: 'auto', onchange: (e) => { serialKind = e.target.value; } },
                [
                  ['lora', 'LoRa (433 / 868 / 915 MHz)'],
                  ['radio', 'Sub-GHz RF Wave (OOK / FSK)'],
                  ['sim', 'SIM Cellular Modem (AT Commands)'],
                ].map(([v, t]) => h('option', { value: v }, t)),
              ),
              h('select', { class: 'auto', onchange: (e) => { serialBaud = e.target.value; } },
                ['115200', '9600', '57600'].map((b) => h('option', { value: b }, `${b} baud`)),
              ),
            ),
            h('div', { class: 'row', style: 'margin-top:6px' },
              h('button', {
                type: 'button',
                class: 'primary',
                disabled: !hw.serial,
                onclick: async () => {
                  try {
                    const res = await connectSerialRadioGateway(
                      serialBaud,
                      serialKind,
                      (pkt) => forwardHardwareTelemetry(pkt),
                      () => {
                        serialLabel = null;
                        toast('USB radio gateway disconnected.');
                        render();
                      },
                    );
                    serialLabel = `${serialKind.toUpperCase()} @ ${res.baudRate}`;
                    toast(`USB radio gateway connected (${serialLabel})`);
                    render();
                  } catch (err) {
                    toast(err?.message || 'USB serial connection failed.');
                  }
                },
              }, 'Connect USB Radio Gateway'),
            ),
          ]
        : h('div', { class: 'row' },
            h('button', {
              type: 'button',
              onclick: async () => {
                await disconnectSerialGateway();
                serialLabel = null;
                render();
              },
            }, 'Disconnect USB Gateway'),
          ),
    );
  } else if (selectedConnectTransport === 'sim') {
    currentSubView = h('div', { class: 'connect-panel' },
      h('div', { class: 'spread' },
        h('strong', { style: 'font-size:0.95rem' }, 'SIM Cellular Data (LTE-M / NB-IoT / 4G / 5G)'),
        h('span', { class: 'mono meta-line' }, 'Autonomous Mobile Uplink'),
      ),
      h('p', { class: 'muted', style: 'font-size:0.84rem;margin:0' },
        'Connect standalone cellular GPS & vital trackers using SIM data. The device transmits HTTP POST requests directly to NeuroSentinel over mobile networks.',
      ),
      h('div', { class: 'row', style: 'margin-top:6px' },
        h('button', {
          type: 'button',
          class: 'primary',
          onclick: () => {
            onClose();
            const regCard = document.getElementById('register-device-card');
            if (regCard) regCard.scrollIntoView({ behavior: 'smooth' });
          },
        }, 'Register SIM Device & Get Webhook Credentials'),
      ),
    );
  } else {
    // 'internet' / LoRaWAN cloud
    currentSubView = h('div', { class: 'connect-panel' },
      h('div', { class: 'spread' },
        h('strong', { style: 'font-size:0.95rem' }, 'Cloud Webhook & LoRaWAN Gateway (TTN / ChirpStack)'),
        h('span', { class: 'mono meta-line' }, 'HTTP REST Ingest'),
      ),
      h('p', { class: 'muted', style: 'font-size:0.84rem;margin:0' },
        'Send JSON or comma-separated telemetry frames via HTTP POST to /api/v1/devices/telemetry with header X-NS: 1.',
      ),
      h('pre', { class: 'mono', style: 'font-size:0.75rem;padding:8px;background:var(--surface);border-radius:8px;overflow-x:auto' },
        `POST /api/v1/devices/telemetry\nHeader: Content-Type: application/json\nHeader: X-NS: 1\nBody: {"heartRateBpm": 72, "spo2Pct": 98, "transport": "lora"}`,
      ),
    );
  }

  return h(
    'div',
    {
      class: 'modal-backdrop',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': 'Connect Monitoring Device',
      onclick: (e) => {
        if (e.target === e.currentTarget) onClose();
      },
    },
    h(
      'div',
      { class: 'modal-dialog' },
      h(
        'div',
        { class: 'modal-header' },
        h('div', {},
          h('h2', { style: 'margin:0;font-size:1.1rem;font-weight:700' }, 'Connect Monitoring Device'),
          h('div', { class: 'meta-line muted' }, 'Select how to connect your sensor, wearable, or gateway:'),
        ),
        h('button', {
          type: 'button',
          class: 'icon-btn',
          'aria-label': 'Close connect device modal',
          style: 'min-width:32px;min-height:32px;padding:0;font-size:1.1rem;line-height:1',
          onclick: onClose,
        }, '✕'),
      ),
      h(
        'div',
        { class: 'modal-body' },
        h(
          'div',
          { class: 'transport-choice-grid' },
          transportTabs.map((t) =>
            h(
              'button',
              {
                type: 'button',
                class: 'transport-choice-btn' + (selectedConnectTransport === t.id ? ' active' : ''),
                onclick: () => {
                  selectedConnectTransport = t.id;
                  render();
                },
              },
              h('span', { class: 'transport-choice-icon' }, t.icon),
              h('span', { class: 'transport-choice-title' }, t.title),
              h('span', { class: 'transport-choice-badge' }, t.badge),
            ),
          ),
        ),
        currentSubView,
        h('div', { style: 'border-top:1px solid var(--line);padding-top:12px' },
          h('div', { style: 'font-weight:600;font-size:0.84rem;margin-bottom:6px' }, 'Quick Test & Simulator Presets:'),
          h('div', { class: 'row', style: 'gap:6px' },
            h('button', {
              type: 'button',
              class: 'sos',
              style: 'font-size:0.78rem;padding:4px 10px;min-height:30px',
              onclick: async () => {
                await forwardHardwareTelemetry({
                  device_name: 'Simulated Pacemaker',
                  category: 'pacemaker',
                  transport: selectedConnectTransport,
                  heart_rate_bpm: 26,
                  spo2_pct: 80,
                  ecg_rhythm: 'loss_of_capture',
                  pacemaker_mode: 'DDD',
                  capture_loss: true,
                  lead_impedance_ohm: 2450,
                  shock_delivered: true,
                  source: 'browser_hardware',
                });
                toast('Lethal pacemaker packet simulated & auto-SOS dispatched!');
                render();
              },
            }, 'Simulate Pacemaker Lethal (26 bpm)'),
            h('button', {
              type: 'button',
              class: 'sos',
              style: 'font-size:0.78rem;padding:4px 10px;min-height:30px',
              onclick: async () => {
                await forwardHardwareTelemetry({
                  device_name: 'Simulated Wearer Watch',
                  category: 'smartwatch',
                  transport: selectedConnectTransport,
                  heart_rate_bpm: 118,
                  accel_g: 4.2,
                  fall_detected: true,
                  posture: 'fallen',
                  lat: -1.2921,
                  lon: 36.8219,
                  source: 'browser_hardware',
                });
                toast('Wearer collapse/fall simulated & auto-SOS dispatched!');
                render();
              },
            }, 'Simulate Collapse / Fall (4.2g)'),
            h('button', {
              type: 'button',
              style: 'font-size:0.78rem;padding:4px 10px;min-height:30px',
              onclick: async () => {
                await forwardHardwareTelemetry({
                  device_name: 'Simulated Health Sensor',
                  category: 'chest_patch',
                  transport: selectedConnectTransport,
                  heart_rate_bpm: 72,
                  spo2_pct: 98,
                  temp_c: 36.8,
                  battery_pct: 95,
                  source: 'browser_hardware',
                });
                toast('Nominal telemetry packet simulated.');
                render();
              },
            }, 'Simulate Normal (72 bpm)'),
          ),
        ),
      ),
    ),
  );
}

/* ---------- Devices View (Universal Multi-Transport Monitoring Hub) ---------- */
function devicesView() {
  const hw = hardwareSupport();
  const latestPkt = wearablePackets[0];
  const activeAlerts = wearablePackets.filter((p) => p.anomalies?.length).slice(0, 3);
  const anyConnected = isBleConnected() || isSerialConnected() || isLanWsConnected();

  const countTransport = (t) => wearablePackets.filter((p) => p.transport === t).length;
  const regTransport = (t) => wearableDevices.filter((d) => d.transport === t).length;

  const ringCanvas = h('canvas', { role: 'img', 'aria-label': 'Wearable sensing session ring' });
  const hrWave = h('canvas', { role: 'img', 'aria-label': 'Heart rate waveform' });
  const spo2Wave = h('canvas', { role: 'img', 'aria-label': 'SpO2 plethysmogram' });
  const accelWave = h('canvas', { role: 'img', 'aria-label': 'Motion accelerometer trace' });
  const tempWave = h('canvas', { role: 'img', 'aria-label': 'RF / Cellular signal trace' });

  requestAnimationFrame(() => {
    if (ringCanvas.isConnected) {
      drawSensingRing(
        ringCanvas,
        anyConnected || wearablePackets.length > 0,
        anyConnected ? 'ACTIVE' : wearablePackets.length ? 'UPLINK' : 'STANDBY',
        anyConnected ? 'Live Hardware' : `${wearableDevices.length} Registered`,
        anyConnected ? '#10b981' : '#22d3ee',
      );
    }
    if (hrWave.isConnected) drawVitalWaveform(hrWave, '#f43f5e', 'ecg', 0.1);
    if (spo2Wave.isConnected) drawVitalWaveform(spo2Wave, '#22d3ee', 'spo2', 0.3);
    if (accelWave.isConnected) drawVitalWaveform(accelWave, '#60a5fa', 'wave', 0.5);
    if (tempWave.isConnected) drawVitalWaveform(tempWave, '#10b981', 'wave', 0.8);
  });

  const transports = [
    {
      id: 'bluetooth',
      title: 'Bluetooth (BLE)',
      live: isBleConnected(),
      detail: isBleConnected() ? `Connected: ${bleLabel}` : hw.bluetooth ? 'BLE GATT + UART Ready' : 'Requires Chromium HTTPS',
    },
    {
      id: 'lora',
      title: 'LoRa / LoRaWAN',
      live: isSerialConnected() || countTransport('lora') > 0,
      detail: `${regTransport('lora')} nodes · ${countTransport('lora')} pkts`,
    },
    {
      id: 'radio',
      title: 'RF Radio Waves',
      live: countTransport('radio') > 0,
      detail: `433/868/915 MHz · ${countTransport('radio')} pkts`,
    },
    {
      id: 'wifi',
      title: 'Wi-Fi / LAN WS',
      live: isLanWsConnected() || countTransport('wifi') > 0,
      detail: isLanWsConnected() ? 'WebSocket Open' : `${regTransport('wifi')} nodes · ${countTransport('wifi')} pkts`,
    },
    {
      id: 'sim',
      title: 'SIM Cellular Data',
      live: countTransport('sim') > 0,
      detail: `LTE-M/NB-IoT/4G · ${regTransport('sim')} SIMs · ${countTransport('sim')} pkts`,
    },
    {
      id: 'internet',
      title: 'Cloud / Internet',
      live: countTransport('internet') > 0,
      detail: `Browser net: ${hw.networkType} · ${countTransport('internet')} pkts`,
    },
  ];

  const out = [
    card(
      h('div', { class: 'spread', style: 'width:100%' },
        h('div', {},
          h('h2', {}, 'Universal Monitoring Device Matrix (All Transports + Cardiac & Pacemakers)'),
          h('div', { class: 'meta-line muted' }, 'Pair Bluetooth wearables, connect USB gateways, Wi-Fi streams, or register cellular SIM trackers.'),
        ),
        h('div', { class: 'row', style: 'align-items:center;gap:10px' },
          h('button', {
            type: 'button',
            class: 'primary',
            id: 'btn-open-connect-modal',
            style: 'min-height:38px;padding:8px 16px;font-weight:600',
            onclick: () => {
              connectModalOpen = true;
              render();
            },
          }, '＋ Connect Device'),
          h('label', { class: 'choice', style: 'margin:0;padding:6px 10px' },
            h('input', {
              type: 'checkbox',
              checked: autoSosEnabled,
              onchange: (e) => { autoSosEnabled = e.target.checked; },
            }),
            h('span', {}, 'Auto-send SOS on lethal reading or collapse/fall'),
          ),
        ),
      ),
      'span-12 obsidian',
      h('p', { class: 'muted' }, 'Connect EEG headbands, smartwatches, chest ECG patches, cardiac pacemakers/ICDs, bed motion radars, LoRaWAN gateways, sub-GHz RF receivers, Wi-Fi ESP32 streams, and SIM cellular trackers. Lethal cardiac/vital readings and collapses automatically dispatch SOS with GPS to your emergency contacts & relatives.'),
      h(
        'div',
        { class: 'transport-matrix' },
        transports.map((tr) =>
          h(
            'div',
            {
              class: 'transport-node' + (tr.live ? ' live' : ''),
              role: 'button',
              tabindex: '0',
              title: `Click to connect or configure ${tr.title}`,
              style: 'cursor:pointer',
              onclick: () => {
                selectedConnectTransport = tr.id;
                connectModalOpen = true;
                render();
              },
            },
            h('div', { style: 'display:flex;align-items:center;justify-content:space-between' },
              h('div', { style: 'font-weight:600;font-size:0.88rem' },
                h('span', { class: 'live-dot' + (tr.live ? ' on' : '') }),
                tr.title,
              ),
              h('span', { style: 'font-size:0.75rem;color:var(--accent-solid);font-weight:600' }, tr.live ? 'Active' : 'Connect ↗'),
            ),
            h('div', { class: 'meta-line mono' }, tr.detail),
          ),
        ),
      ),
    ),
    card(
      'Session telemetry hub',
      'span-4 obsidian',
      h('div', { style: 'display:grid;place-items:center;padding:8px 0' }, ringCanvas),
      h('div', { class: 'meta-line mono', style: 'justify-content:center' },
        `BLE: ${isBleConnected() ? 'ON' : 'OFF'} · USB: ${isSerialConnected() ? 'ON' : 'OFF'} · WS: ${isLanWsConnected() ? 'ON' : 'OFF'}`,
      ),
    ),
    card(
      'Live multi-modal biometrics & cardiac pacemaker',
      'span-8',
      h('div', { class: 'vitals-grid' },
        h('div', { class: 'vital-tile' },
          h('span', { class: 'meta-line' }, 'Heart Rate'),
          hrWave,
          h('div', { class: 'vital-num' }, latestPkt?.heartRateBpm != null ? `${latestPkt.heartRateBpm} BPM` : '– BPM'),
        ),
        h('div', { class: 'vital-tile' },
          h('span', { class: 'meta-line' }, 'Oxygen Saturation'),
          spo2Wave,
          h('div', { class: 'vital-num' }, latestPkt?.spo2Pct != null ? `${latestPkt.spo2Pct}%` : '– %'),
        ),
        h('div', { class: 'vital-tile' },
          h('span', { class: 'meta-line' }, 'Motion / Collapse'),
          accelWave,
          h('div', { class: 'vital-num' }, latestPkt?.fallDetected ? 'FALL!' : latestPkt?.accelG != null ? `${latestPkt.accelG} g` : '– g'),
        ),
        h('div', { class: 'vital-tile' },
          h('span', { class: 'meta-line' }, 'Pacemaker / ECG'),
          tempWave,
          h('div', { class: 'vital-num' },
            latestPkt?.pacemakerMode
              ? `${latestPkt.pacemakerMode} ${latestPkt.leadImpedanceOhm ? `${latestPkt.leadImpedanceOhm}Ω` : ''}`
              : latestPkt?.ecgRhythm
                ? latestPkt.ecgRhythm.toUpperCase()
                : latestPkt?.rsrpDbm != null
                  ? `${latestPkt.rsrpDbm} dBm`
                  : latestPkt?.rssiDbm != null
                    ? `${latestPkt.rssiDbm} dBm`
                    : '–',
          ),
        ),
      ),
      h('div', { class: 'meta-line mono' },
        latestPkt
          ? `Last packet: ${latestPkt.deviceName} (${latestPkt.transport.toUpperCase()}${latestPkt.networkTech ? ' · ' + latestPkt.networkTech : ''}) · Severity: ${(latestPkt.severity || 'nominal').toUpperCase()} · ${when(latestPkt.receivedAt)}`
          : 'Waiting for first packet from Bluetooth, LoRa, RF Radio, Wi-Fi, or SIM Cellular Data.',
      ),
    ),
    buildHeartObservatoryCard({
      title: '3D Heartbeat & Pacemaker Lead Telemetry',
      spanClass: 'span-12',
      latestPkt,
    }),
  ];

  if (activeAlerts.length > 0) {
    out.push(
      card(
        h('div', { class: 'spread', style: 'width:100%' },
          h('h2', {}, `Device Screening Alerts (${activeAlerts.length})`),
          h('button', {
            type: 'button',
            class: 'primary',
            style: 'min-height:30px;padding:4px 12px;font-size:0.8rem',
            onclick: () => {
              alertsDrawerOpen = true;
              render();
            },
          }, 'View in Alerts Notification Center'),
        ),
        'span-12 warn',
        activeAlerts.map((a) =>
          h('div', { class: 'reminder-item', style: 'margin-bottom:6px' },
            h('div', {},
              h('strong', {}, `${a.deviceName} (${String(a.transport || '').toUpperCase()})`),
              h('div', { class: 'mono', style: 'font-size:0.82rem;color:#fca5a5' }, `${when(a.receivedAt)}: ${a.anomalies.join(' · ')}`),
            ),
            data?.role === 'patient' &&
              h('div', { class: 'row' },
                h('button', {
                  type: 'button',
                  style: 'min-height:28px;padding:3px 10px;font-size:0.8rem',
                  onclick: () =>
                    saveRecord(
                      'seizure',
                      {
                        duration_seconds: null,
                        awareness: 'unknown',
                        description: `Logged from monitoring device (${a.transport}): ${a.anomalies.join(', ')}`,
                      },
                      new Date(a.receivedAt),
                    ),
                }, 'Log to diary'),
              ),
          ),
        ),
      ),
    );
  }

  const bleBlockedByIframe = !hw.bluetoothPolicyAllowed || bleErrorCode === 'BLE_IFRAME_BLOCKED';
  out.push(
    card(
      'Bluetooth (BLE GATT & Wearables)',
      'span-4',
      h('p', { class: 'muted' },
        bleBlockedByIframe
          ? 'Embedded preview iframe blocks hardware Web Bluetooth. Open in a full browser tab to pair watches, pacemakers, or EEG bands directly.'
          : hw.bluetooth
            ? 'Scans nearby BLE watches, Heart Rate straps (0x180D), SpO2 (0x1822), Thermometers (0x1809), Battery (0x180F), Nordic UART & custom GATT wearables.'
            : 'Web Bluetooth API is unavailable in this browser (use Chrome/Edge over HTTPS or localhost).'),
      h('p', {},
        'Status: ',
        h('strong', { class: 'mono' },
          isBleConnected()
            ? `Connected (${bleLabel}${bleAttachedServices.length ? ' · ' + bleAttachedServices.join(', ') : ''})`
            : bleBlockedByIframe
              ? 'Blocked in preview frame'
              : 'Disconnected',
        ),
      ),
      !isBleConnected()
        ? [
            h('label', { class: 'choice', style: 'margin:6px 0 8px;padding:6px 10px' },
              h('input', {
                type: 'checkbox',
                checked: bleFilterMedicalOnly,
                onchange: (e) => { bleFilterMedicalOnly = e.target.checked; },
              }),
              h('span', { style: 'font-size:0.82rem' }, 'Filter medical GATT services only (uncheck to show all BLE devices)'),
            ),
            h('div', { class: 'row' },
              h('button', {
                type: 'button',
                class: 'primary',
                onclick: async (ev) => {
                  const btn = ev.currentTarget;
                  const prevText = btn.textContent;
                  btn.disabled = true;
                  btn.textContent = 'Scanning BLE…';
                  bleErrorMsg = null;
                  bleErrorCode = null;
                  try {
                    // Invoke immediately in click handler so Chrome keeps user activation for requestDevice()
                    const res = await connectBleWearable(
                      (pkt) => forwardHardwareTelemetry(pkt),
                      () => {
                        bleLabel = null;
                        bleAttachedServices = [];
                        toast('Bluetooth device disconnected.');
                        render();
                      },
                      { filterMedicalOnly: bleFilterMedicalOnly },
                    );
                    bleLabel = res.name;
                    bleAttachedServices = res.services || [];
                    bleErrorMsg = null;
                    bleErrorCode = null;
                    toast(`Connected via Bluetooth: ${res.name}${bleAttachedServices.length ? ` (${bleAttachedServices.join(', ')})` : ''}`);
                    render();
                  } catch (err) {
                    bleErrorMsg = err?.message || 'Bluetooth connection failed.';
                    bleErrorCode = err?.code || null;
                    toast(bleErrorMsg);
                    render();
                  } finally {
                    if (btn.isConnected) {
                      btn.disabled = false;
                      btn.textContent = prevText;
                    }
                  }
                },
              }, 'Scan & connect BLE'),
              (bleBlockedByIframe || hw.inIframe) &&
                h('a', {
                  href: window.location.href,
                  target: '_blank',
                  rel: 'noopener noreferrer',
                  class: 'pill',
                  style: 'text-decoration:none;display:inline-flex;align-items:center;padding:8px 12px',
                }, 'Open Full Tab for BLE ↗'),
            ),
            bleErrorMsg &&
              h('div', { class: 'alert-banner', style: 'margin-top:8px;font-size:0.82rem;padding:8px 10px' },
                bleErrorMsg,
              ),
          ]
        : h('button', {
            type: 'button',
            onclick: () => {
              disconnectBleWearable();
              bleLabel = null;
              bleAttachedServices = [];
              bleErrorMsg = null;
              bleErrorCode = null;
              toast('Bluetooth wearable disconnected.');
              render();
            },
          }, 'Disconnect BLE'),
    ),
  );

  let serialBaud = '115200';
  let serialKind = 'lora';
  out.push(
    card(
      'LoRa, RF Radio & SIM Modem (USB)',
      'span-4',
      h('p', { class: 'muted' }, hw.serial
        ? 'Connect USB LoRa gateways (433/868/915 MHz), sub-GHz RF receivers, or USB SIM cellular modems (SIM7000/Quectel AT).'
        : 'Web Serial unavailable in this iframe. Use the LoRa / RF / SIM cellular HTTP webhooks below.'),
      h('p', {}, 'Status: ', h('strong', { class: 'mono' }, isSerialConnected() ? `Connected (${serialLabel})` : 'Disconnected')),
      !isSerialConnected()
        ? [
            h('div', { class: 'row' },
              h('select', { class: 'auto', 'aria-label': 'Radio or SIM protocol', onchange: (e) => { serialKind = e.target.value; } },
                [
                  ['lora', 'LoRa (433/868/915)'],
                  ['radio', 'Sub-GHz RF Wave'],
                  ['sim', 'SIM Cellular Modem (AT)'],
                ].map(([v, t]) => h('option', { value: v }, t)),
              ),
              h('select', { class: 'auto', 'aria-label': 'Baud rate', onchange: (e) => { serialBaud = e.target.value; } },
                ['115200', '9600', '57600'].map((b) => h('option', { value: b }, `${b} baud`)),
              ),
            ),
            h('button', {
              type: 'button',
              class: 'primary',
              disabled: !hw.serial,
              onclick: async () => {
                try {
                  const res = await connectSerialRadioGateway(
                    serialBaud,
                    serialKind,
                    (pkt) => forwardHardwareTelemetry(pkt),
                    () => {
                      serialLabel = null;
                      toast('USB serial gateway disconnected.');
                      render();
                    },
                  );
                  serialLabel = `${serialKind.toUpperCase()} @ ${res.baudRate}`;
                  toast(`USB gateway connected (${serialLabel})`);
                  render();
                } catch (err) {
                  toast(err?.message || 'USB serial connection failed.');
                }
              },
            }, 'Connect USB LoRa / RF / SIM'),
          ]
        : h('button', {
            type: 'button',
            onclick: async () => {
              await disconnectSerialGateway();
              serialLabel = null;
              render();
            },
          }, 'Disconnect USB gateway'),
    ),
  );

  out.push(
    card(
      'Wi-Fi WebSocket & SIM Data Uplink',
      'span-4',
      h('p', { class: 'muted' }, 'Stream over local Wi-Fi WebSockets (ws://...) or send packets directly from any device over SIM cellular data (LTE-M, NB-IoT, 4G, 5G) using /api/v1/devices/sim.'),
      h('p', {}, 'WS Status: ', h('strong', { class: 'mono' }, isLanWsConnected() ? 'Connected' : lanWsStatus)),
      !isLanWsConnected()
        ? form(
            [field('Wi-Fi WebSocket URL', 'wsUrl', { placeholder: 'ws://192.168.1.42:81', required: true })],
            'Connect WebSocket',
            (v) => {
              try {
                connectLanWebSocket(
                  v.wsUrl,
                  (pkt) => forwardHardwareTelemetry(pkt),
                  (st) => {
                    lanWsStatus = st;
                    if (tab === 'devices') render();
                  },
                );
              } catch (err) {
                toast(err?.message || 'Could not open WebSocket.');
              }
            },
          )
        : h('button', {
            type: 'button',
            onclick: () => {
              disconnectLanWebSocket();
              lanWsStatus = 'disconnected';
              render();
            },
          }, 'Disconnect WebSocket'),
    ),
  );

  // Universal Device Registration (Supports All Categories & Transports including SIM Data)
  const simFieldsWrap = h('div', { class: 'kv' },
    field('SIM Network Tech (LTE-M / NB-IoT / 4G / 5G)', 'network_tech', { placeholder: 'LTE-M' }),
    field('Carrier / Operator (optional)', 'sim_carrier', { placeholder: 'Safaricom / Twilio / Hologram' }),
    field('APN (optional)', 'sim_apn', { placeholder: 'iot.1nce.net' }),
    field('SIM ICCID / IMEI (optional)', 'sim_iccid', { placeholder: '89014103211118510720' }),
  );
  const transportSel = h('select', { name: 'transport' }, [
    ['sim', 'SIM Cellular Data (LTE-M / NB-IoT / 4G / 5G / GSM)'],
    ['lora', 'LoRa / LoRaWAN Gateway (TTN / ChirpStack / Meshtastic)'],
    ['radio', 'RF Radio Waves (433 / 868 / 915 MHz OOK/FSK/SDR)'],
    ['wifi', 'Wi-Fi (ESP32 / HTTP / WebSocket / MQTT Bridge)'],
    ['bluetooth', 'Bluetooth Companion Relay (BLE)'],
    ['internet', 'Internet / Cloud HTTPS Webhook'],
  ].map(([v, t]) => h('option', { value: v }, t)));

  const updateSimVis = () => {
    simFieldsWrap.style.display = transportSel.value === 'sim' ? 'grid' : 'none';
  };
  transportSel.addEventListener('change', updateSimVis);
  updateSimVis();

  const regForm = h(
    'form',
    {},
    field('Device name', 'name', { placeholder: 'SIM7000 Tracker / EEG Headband / LoRa Node', required: true }),
    select('Monitoring device type', 'category', [
      ['eeg_headband', 'Wearable EEG Headband / Cap'],
      ['pacemaker', 'Cardiac Pacemaker / ICD'],
      ['cardiac_monitor', 'Wearable Cardiac / Holter ECG Monitor'],
      ['smartwatch', 'Smartwatch / Biometric Ring'],
      ['chest_patch', 'Chest ECG / Seizure Motion Patch'],
      ['bed_radar', 'Bedside Motion / mmWave Radar'],
      ['lora_node', 'LoRaWAN Sensor Node'],
      ['sim_tracker', 'SIM Cellular GPS & Vitals Tracker'],
      ['rf_beacon', 'Sub-GHz RF Radio Beacon'],
      ['custom', 'Custom Medical Monitor'],
    ]),
    h('label', {}, 'Connectivity transport', transportSel),
    h('div', { class: 'kv' },
      field('Radio frequency in MHz (optional)', 'frequency_mhz', { type: 'number', step: '0.1', placeholder: '868.1' }),
      field('Hardware ID / DevEUI / MAC (optional)', 'dev_eui', { placeholder: '70B3D57ED0050001' }),
    ),
    simFieldsWrap,
    h('button', { class: 'primary', type: 'submit', style: 'margin-top:8px' }, 'Register device & generate token'),
  );
  regForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = regForm.querySelector('button[type=submit]');
    btn.disabled = true;
    regForm.dataset.busy = '1';
    try {
      const v = Object.fromEntries(new FormData(regForm));
      const res = await fetch('/api/v1/devices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-NS': '1' },
        body: JSON.stringify({
          name: v.name,
          category: v.category,
          transport: v.transport,
          frequency_mhz: v.frequency_mhz ? Number(v.frequency_mhz) : null,
          dev_eui: v.dev_eui || null,
          network_tech: v.network_tech || null,
          sim_carrier: v.sim_carrier || null,
          sim_apn: v.sim_apn || null,
          sim_iccid: v.sim_iccid || null,
        }),
      });
      const outJson = await res.json().catch(() => ({}));
      if (!res.ok) return toast(outJson.error || 'Could not register device.');
      latestDeviceSecret = outJson;
      regForm.reset();
      updateSimVis();
      toast('Device registered across hub. Save the ingest token below.');
      render();
    } finally {
      btn.disabled = false;
      delete regForm.dataset.busy;
    }
  });

  out.push(
    card(
      'Register any monitoring device (SIM Data, LoRa, RF Radio, Wi-Fi, Bluetooth)',
      'span-12',
      h('p', { class: 'muted' }, 'Generate an authenticated endpoint for SIM cellular trackers, LoRaWAN gateways, sub-GHz RF bridges, Wi-Fi microcontrollers, or Bluetooth relays.'),
      regForm,
      latestDeviceSecret &&
        card(
          `Ingest credentials for ${latestDeviceSecret.device.name}`,
          'span-12 ok',
          h('p', {}, 'POST JSON, TTN LoRaWAN, or raw_frame AT/KV packets from your SIM modem, LoRa gateway, or Wi-Fi MCU to:'),
          h('pre', { class: 'pre' }, `${latestDeviceSecret.webhook_url}\nHeader: X-Device-Token: ${latestDeviceSecret.device.ingestToken}\nSIM / Cellular example: {"heart_rate_bpm":84,"spo2_pct":98,"accel_g":1.05,"rsrp_dbm":-91,"network_tech":"LTE-M","cell_id":"4021","sos":false}\nCompact AT/KV example: {"raw_frame":"HR=84,SPO2=98,ACCEL=1.05,RSRP=-91,TECH=LTE-M,+CSQ:22,0"}`),
        ),
      wearableDevices.length > 0 && [
        h('h3', {}, 'Registered devices'),
        h(
          'ul',
          { class: 'list' },
          wearableDevices.map((d) =>
            h(
              'li',
              {},
              h('div', { class: 'spread' },
                h('strong', {}, `${d.name} · ${(d.category || 'custom').replace('_', ' ')} · ${d.transport.toUpperCase()}`),
                h('span', { class: 'meta-line mono' }, d.lastSeenAt ? `Last packet ${when(d.lastSeenAt)}` : 'Waiting for packets'),
              ),
              h('div', { class: 'muted mono' },
                [
                  `Token: ${d.tokenPreview}`,
                  d.networkTech && `Tech: ${d.networkTech}`,
                  d.simCarrier && `Carrier: ${d.simCarrier}`,
                  d.simApn && `APN: ${d.simApn}`,
                  d.frequencyMhz && `${d.frequencyMhz} MHz`,
                  d.devEui && `ID ${d.devEui}`,
                ].filter(Boolean).join(' · '),
              ),
              h('div', { class: 'row', style: 'margin-top:8px' },
                h('button', {
                  type: 'button',
                  onclick: async () => {
                    try {
                      const res = await fetch('/api/v1/devices/telemetry', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'X-NS': '1' },
                        body: JSON.stringify({
                          device_id: d.id,
                          transport: d.transport,
                          heart_rate_bpm: 88,
                          spo2_pct: 98,
                          accel_g: 1.04,
                          temp_c: 36.7,
                          battery_pct: 91,
                          rssi_dbm: d.transport === 'lora' || d.transport === 'radio' ? -79 : -54,
                          snr_db: d.transport === 'lora' || d.transport === 'radio' ? 8.5 : null,
                          rsrp_dbm: d.transport === 'sim' ? -89 : null,
                          network_tech: d.networkTech || (d.transport === 'sim' ? 'LTE-M' : null),
                          frequency_mhz: d.frequencyMhz,
                          sos: false,
                        }),
                      });
                      if (!res.ok) {
                        const errOut = await res.json().catch(() => ({}));
                        return toast(errOut.error || 'Could not send test packet.');
                      }
                      toast(`Sent test ${d.transport.toUpperCase()} packet.`);
                    } catch {
                      toast('Could not send test packet.');
                    }
                  },
                }, 'Send test packet'),
                h('button', {
                  type: 'button',
                  onclick: async () => {
                    const res = await fetch(`/api/v1/devices/${d.id}`, { method: 'DELETE', headers: { 'X-NS': '1' } });
                    if (!res.ok) return toast('Could not remove device.');
                    wearableDevices = wearableDevices.filter((x) => x.id !== d.id);
                    if (latestDeviceSecret?.device?.id === d.id) latestDeviceSecret = null;
                    toast(`Removed ${d.name}.`);
                    render();
                  },
                }, 'Remove'),
              ),
            ),
          ),
        ),
      ],
    ),
    card(
      'Universal Protocol Frame Tester (SIM AT, LoRa, RF Radio, Wi-Fi, BLE)',
      'span-12',
      h('p', { class: 'muted' }, 'Paste or simulate any raw telemetry payload (JSON, SIM AT +CSQ/+CGNSINF, or compact key=value) to verify parsing and anomaly screening across any transport.'),
      (() => {
        const frameInput = h('textarea', {
          name: 'raw_frame',
          rows: 2,
          placeholder: 'HR=92,SPO2=97,ACCEL=1.12,RSRP=-88,TECH=LTE-M,CELL=4021,+CSQ:23,0',
        }, 'HR=92,SPO2=97,ACCEL=1.12,RSRP=-88,TECH=LTE-M,CELL=4021');
        const trSel = select('Transport', 'transport', [
          ['sim', 'SIM Cellular Data (LTE-M / NB-IoT / 4G/5G)'],
          ['lora', 'LoRa / LoRaWAN'],
          ['radio', 'RF Radio Waves'],
          ['wifi', 'Wi-Fi'],
          ['bluetooth', 'Bluetooth BLE'],
          ['internet', 'Internet'],
        ]);
        const f = h('form', {}, trSel, h('label', {}, 'Telemetry Frame (JSON, AT, or key=value)', frameInput),
          h('div', { class: 'row', style: 'margin-top:8px' },
            h('button', { class: 'primary', type: 'submit' }, 'Decode & ingest frame'),
            h('button', {
              type: 'button',
              onclick: () => {
                frameInput.value = 'HR=88,SPO2=98,ACCEL=1.02,RSRP=-90,TECH=NB-IoT,CELL=8842,+CSQ:21,0';
                toast('Loaded SIM LTE/NB-IoT sample into frame box.');
              },
            }, 'Load SIM LTE/NB-IoT sample'),
            h('button', {
              type: 'button',
              onclick: () => {
                frameInput.value = '{"device_name":"LoRa Collar","rssi_dbm":-76,"snr_db":9.4,"frequency_mhz":868.1,"heart_rate_bpm":81,"accel_g":1.03}';
                toast('Loaded LoRa 868MHz sample into frame box.');
              },
            }, 'Load LoRa 868MHz sample'),
            h('button', {
              type: 'button',
              class: 'sos',
              onclick: async () => {
                const raw = 'HR=28,SPO2=79,RHYTHM=loss_of_capture,PM_MODE=DDD,IMP=2480,SHOCK=1,FALL=0';
                frameInput.value = raw;
                const parsed = parseTelemetryFrame(raw);
                const tr = f.querySelector('select[name=transport]')?.value || 'bluetooth';
                await forwardHardwareTelemetry({
                  device_name: 'Simulated Cardiac Pacemaker',
                  category: 'pacemaker',
                  transport: tr,
                  source: 'browser_hardware',
                  ...parsed,
                });
              },
            }, 'Simulate Pacemaker Lethal Reading'),
            h('button', {
              type: 'button',
              class: 'sos',
              onclick: async () => {
                const raw = 'HR=118,SPO2=95,ACCEL=4.1,FALL=1,POSTURE=fallen';
                frameInput.value = raw;
                const parsed = parseTelemetryFrame(raw);
                const tr = f.querySelector('select[name=transport]')?.value || 'lora';
                await forwardHardwareTelemetry({
                  device_name: 'Simulated Wearable Fall Sensor',
                  category: 'smartwatch',
                  transport: tr,
                  source: 'browser_hardware',
                  ...parsed,
                });
              },
            }, 'Simulate Wearer Collapse / Fall'),
          ),
        );
        f.addEventListener('submit', async (e) => {
          e.preventDefault();
          const v = Object.fromEntries(new FormData(f));
          try {
            const parsed = parseTelemetryFrame(v.raw_frame);
            if (!parsed) return toast('Could not decode telemetry fields from frame.');
            await forwardHardwareTelemetry({
              device_name: `${String(v.transport).toUpperCase()} Bridge Device`,
              transport: v.transport,
              source: 'browser_hardware',
              ...parsed,
            });
            toast(`Decoded & ingested ${String(v.transport).toUpperCase()} telemetry packet.`);
          } catch (err) {
            toast(err?.message || 'Frame decode failed.');
          }
        });
        return f;
      })(),
    ),
    card(
      'Telemetry packet log',
      'span-12',
      wearablePackets.length > 0
        ? h(
            'ul',
            { class: 'list' },
            wearablePackets.slice(0, 12).map((p) =>
              h(
                'li',
                {},
                h('strong', {}, `${p.deviceName} (${p.transport.toUpperCase()}${p.networkTech ? ' · ' + p.networkTech : ''}${p.severity && p.severity !== 'nominal' ? ' · ' + p.severity.toUpperCase() : ''}) · ${when(p.receivedAt)}`),
                h(
                  'div',
                  { class: 'muted mono' },
                  [
                    p.heartRateBpm != null && `HR ${p.heartRateBpm} bpm`,
                    p.spo2Pct != null && `SpO2 ${p.spo2Pct}%`,
                    p.ecgRhythm && `ECG ${p.ecgRhythm}`,
                    p.pacemakerMode && `PM ${p.pacemakerMode}`,
                    p.leadImpedanceOhm != null && `Imp ${p.leadImpedanceOhm}Ω`,
                    p.fallDetected && `FALL (${p.posture || 'detected'})`,
                    p.accelG != null && `Accel ${p.accelG} g`,
                    p.rsrpDbm != null && `RSRP ${p.rsrpDbm} dBm`,
                    p.rssiDbm != null && `RSSI ${p.rssiDbm} dBm`,
                    p.snrDb != null && `SNR ${p.snrDb} dB`,
                    p.cellId && `Cell ${p.cellId}`,
                    p.eegAlphaPct != null && `EEG α ${p.eegAlphaPct}%`,
                    p.anomalies?.length && `Flags: ${p.anomalies.join(', ')}`,
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'Telemetry packet received',
                ),
              ),
            ),
          )
        : h('p', { class: 'muted' }, 'No packets logged yet.'),
    ),
  );

  return out;
}

function generateEegStreamFrame(tSec, injectSpike = false) {
  const rate = 150;
  const seconds = 4;
  const count = rate * seconds;
  const names = ['Fp1-F7', 'Fp2-F8', 'T3-T5', 'O1-O2'];
  const freqs = [10, 6.5, 19, 2.8];
  const channels = freqs.map((f, chIdx) =>
    Array.from({ length: count }, (_, j) => {
      const tt = tSec + j / rate;
      let val =
        22 * Math.sin(2 * Math.PI * f * tt + chIdx * 0.8) +
        9 * Math.sin(2 * Math.PI * (f * 0.42) * tt) +
        8 * (Math.random() - 0.5);
      if (injectSpike && chIdx < 2 && j >= count - 42 && j <= count - 34) {
        const dist = Math.abs(j - (count - 38));
        val += 128 * Math.exp(-(dist * dist) / 5);
      }
      return Math.round(val * 100) / 100;
    }),
  );
  return { channels, names, seconds, rate };
}

/* ---------- EEG View (D3 Interactive Waveforms + CSV Summary + 3D Cortex) ---------- */
function eegView() {
  const eegs = of('eeg');
  const latestEeg = eegs[0] || null;
  const latestChannels = latestEeg?.body?.channels || [];

  const normPct = (v) => (typeof v !== 'number' ? 0 : v <= 1 ? v * 100 : v);
  const avgBand = (k, def) => {
    if (!latestChannels.length) return def;
    const v = latestChannels.map((c) => c.relative_band_power?.[k]).filter((x) => typeof x === 'number');
    if (!v.length) return def;
    const avg = v.reduce((a, b) => a + b, 0) / v.length;
    return avg > 1 ? avg / 100 : avg;
  };

  const slowTopo = h('canvas', { role: 'img', 'aria-label': 'Slow band topomap' });
  const alphaTopo = h('canvas', { role: 'img', 'aria-label': 'Alpha band topomap' });
  const fastTopo = h('canvas', { role: 'img', 'aria-label': 'Fast band topomap' });
  const liveD3Host = h('div', { 'aria-label': 'Interactive D3 real-time EEG waveform' });
  const psdD3Host = h('div', { 'aria-label': 'Interactive D3 Spectral Power Density breakdown chart' });
  const streamStateBadge = h('span', { class: 'meta-line mono' }, liveEegPlaying ? 'Streaming @ 150 Hz' : 'Stream paused · Inspectable');
  let psdSourceMode = latestEeg ? 'csv' : 'live';

  let liveChart = null;
  let psdChart = null;
  let psdTick = 0;

  const startLiveInterval = () => {
    if (demo) clearInterval(demo);
    demo = setInterval(() => {
      if (!liveD3Host.isConnected || !liveEegPlaying) {
        clearInterval(demo);
        demo = null;
        return;
      }
      liveEegTime += 0.1;
      psdTick++;
      const spikeActive = Date.now() < liveEegSpikeAt;
      const frame = generateEegStreamFrame(liveEegTime, spikeActive);
      liveChart?.update(frame.channels, frame.names, frame.seconds, frame.rate);
      if (psdSourceMode === 'live' && psdTick % 3 === 0) {
        psdChart?.updateFromChannels(frame.channels, frame.rate, 'Live 4-Ch EEG Stream (Welch PSD)');
      }
    }, 100);
  };

  const toggleStreamBtn = h(
    'button',
    {
      type: 'button',
      class: 'primary',
      onclick: () => {
        liveEegPlaying = !liveEegPlaying;
        toggleStreamBtn.textContent = liveEegPlaying ? 'Pause live stream' : 'Start live stream';
        streamStateBadge.textContent = liveEegPlaying ? 'Streaming @ 150 Hz' : 'Stream paused · Inspectable';
        if (liveEegPlaying) startLiveInterval();
        else if (demo) {
          clearInterval(demo);
          demo = null;
        }
      },
    },
    liveEegPlaying ? 'Pause live stream' : 'Start live stream',
  );

  const spikeBtn = h(
    'button',
    {
      type: 'button',
      onclick: () => {
        liveEegSpikeAt = Date.now() + 1800;
        const frame = generateEegStreamFrame(liveEegTime, true);
        liveChart?.update(frame.channels, frame.names, frame.seconds, frame.rate);
        if (psdSourceMode === 'live') {
          psdChart?.updateFromChannels(frame.channels, frame.rate, 'Live 4-Ch EEG Stream + Transient Burst');
        }
        toast('Injected simulated sharp transient burst (crimson markers).');
      },
    },
    'Inject test spike burst',
  );

  requestAnimationFrame(() => {
    if (slowTopo.isConnected) drawTopomapMini(slowTopo, 'P(f) 0–8 Hz', 'Delta/Theta', Math.min(1, avgBand('delta', 0.2) + avgBand('theta', 0.2)));
    if (alphaTopo.isConnected) drawTopomapMini(alphaTopo, 'P(f) 8–13 Hz', 'Alpha', Math.min(1, avgBand('alpha', 0.35)));
    if (fastTopo.isConnected) drawTopomapMini(fastTopo, 'P(f) 13–40 Hz', 'Beta/Gamma', Math.min(1, avgBand('beta', 0.25) + avgBand('gamma', 0.15)));

    const initFrame = generateEegStreamFrame(liveEegTime, Date.now() < liveEegSpikeAt);
    if (liveD3Host.isConnected) {
      liveChart = createInteractiveEegWaveform(liveD3Host, {
        channels: initFrame.channels,
        names: initFrame.names,
        seconds: initFrame.seconds,
        rateHz: initFrame.rate,
        laneHeight: 52,
      });
      activeD3Charts.push(liveChart);
      if (liveEegPlaying) startLiveInterval();
    }
    if (psdD3Host.isConnected) {
      psdChart = createSpectralPowerDensityChart(
        psdD3Host,
        psdSourceMode === 'csv' && latestEeg
          ? { eegRecord: latestEeg }
          : { channels: initFrame.channels, rateHz: initFrame.rate, label: 'Live 4-Ch EEG Stream (Welch PSD)' },
      );
      activeD3Charts.push(psdChart);
    }
  });

  const psdLiveBtn = h('button', {
    type: 'button',
    class: 'eeg-d3-chip' + (psdSourceMode === 'live' ? ' active' : ''),
    onclick: () => {
      psdSourceMode = 'live';
      psdLiveBtn.classList.add('active');
      psdCsvBtn?.classList.remove('active');
      const f = generateEegStreamFrame(liveEegTime, Date.now() < liveEegSpikeAt);
      psdChart?.updateFromChannels(f.channels, f.rate, 'Live 4-Ch EEG Stream (Welch PSD)');
    },
  }, 'Live Stream PSD');

  const psdCsvBtn = latestEeg
    ? h('button', {
        type: 'button',
        class: 'eeg-d3-chip' + (psdSourceMode === 'csv' ? ' active' : ''),
        onclick: () => {
          psdSourceMode = 'csv';
          psdCsvBtn.classList.add('active');
          psdLiveBtn.classList.remove('active');
          psdChart?.updateFromRecord(latestEeg);
        },
      }, `CSV: ${latestEeg.body.filename || 'Latest Recording'}`)
    : null;

  const out = [
    buildBrainObservatoryCard({
      title: '3D Cortical EEG Mapping & Topomaps',
      spanClass: 'span-7',
      riskLevel: latestChannels.some((c) => c.screening_flags?.length) ? 0.72 : 0.26,
      eegRecord: latestEeg,
    }),
    card(
      'Band Topomaps & Stream Controls',
      'span-5',
      h('div', { class: 'topomap-row' }, slowTopo, alphaTopo, fastTopo),
      h('p', { class: 'muted' }, 'Interactive D3 real-time EEG monitor (simulated 4-channel stream for inspection; CSV recordings below hold imported clinical data).'),
      h('div', { class: 'row' }, toggleStreamBtn, spikeBtn),
      h('div', { class: 'kv' },
        h('div', {}, h('strong', {}, 'Latest CSV'), h('div', { class: 'muted mono' }, latestEeg ? `${latestEeg.body.filename || 'Recording'} (${latestChannels.length} ch)` : 'None imported')),
        h('div', {}, h('strong', {}, 'Alpha Avg'), h('div', { class: 'muted mono' }, latestChannels.length ? `${Math.round(avgBand('alpha', 0.35) * 100)}%` : '–')),
      ),
    ),
    card(
      h('div', { class: 'spread', style: 'width:100%' },
        h('h2', {}, 'D3 Spectral Power Density Breakdown (Delta · Theta · Alpha · Beta)'),
        h('div', { class: 'eeg-d3-chips' },
          psdLiveBtn,
          psdCsvBtn,
          h('button', { type: 'button', class: 'eeg-d3-chip', onclick: handleExportPdf }, 'Export Neurologist PDF'),
        ),
      ),
      'span-12 obsidian',
      psdD3Host,
    ),
    card(
      h('div', { class: 'spread', style: 'width:100%' },
        h('h2', {}, 'Interactive D3 Real-Time EEG Waveform'),
        streamStateBadge,
      ),
      'span-12 obsidian',
      liveD3Host,
    ),
  ];

  if (data.role === 'patient') {
    out.push(
      card(
        'Import & screen EEG CSV recording',
        'span-12',
        h('p', { class: 'muted' }, 'Upload CSV with channel names in the first row, then one sample per row in microvolts. Computes Welch PSD band power, quality checks, sharp transient candidates, and slowing ratio for clinician review (not an automated diagnosis).'),
        form(
          [
            field('CSV file', 'file', { type: 'file', accept: '.csv,text/csv', required: true }),
            field('Sampling rate (Hz)', 'rate', { type: 'number', min: 100, max: 2000, required: true, value: '250' }),
          ],
          'Import & screen CSV',
          async (_, f) => {
            try {
              const analysed = await analyseEegFile(f);
              await saveRecord('eeg', analysed, new Date());
              f.reset();
            } catch (err) {
              toast(err?.message || 'Could not import EEG CSV.');
            }
          },
        ),
        h('div', { class: 'row' },
          h('button', {
            type: 'button',
            class: 'primary',
            onclick: async () => {
              try {
                await importSampleEegForSymmetry();
              } catch (err) {
                toast(err?.message || 'Could not analyse sample EEG.');
              }
            },
          }, 'Run sample 4-Ch EEG now (compute symmetry & PSD)'),
          h('button', {
            type: 'button',
            onclick: () => {
              const blob = new Blob([buildSampleEegCsvText()], { type: 'text/csv' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = 'sample-eeg-250hz.csv';
              document.body.appendChild(a);
              a.click();
              a.remove();
              URL.revokeObjectURL(url);
            },
          }, 'Download sample EEG CSV (250 Hz)'),
        ),
      ),
    );
  }

  for (const r of eegs) {
    const b = r.body;
    const d3WaveHost = h('div', { 'aria-label': 'Interactive D3 imported EEG waveform' });
    const d3SummaryHost = h('div', { 'aria-label': 'Interactive D3 EEG CSV spectral summary' });

    out.push(
      card(
        h('div', { class: 'spread', style: 'width:100%' },
          h('h2', {}, b.filename || 'EEG recording'),
          h('span', { class: 'meta-line mono' },
            `${when(r.occurred_at)} · ${b.seconds} s @ ${b.rate_hz} Hz` +
              (typeof b.asymmetry_pct === 'number' ? ` · Asymmetry ${b.asymmetry_pct}%` : ''),
          ),
        ),
        'span-12',
        b.preview?.channels?.length
          ? d3WaveHost
          : h('p', { class: 'muted' }, 'No preview waveform samples stored in this record.'),
        h('h3', {}, 'Interactive D3 CSV Spectral & Screening Summary'),
        d3SummaryHost,
        h('h3', {}, 'Channel metrics table (for clinician review)'),
        h(
          'div',
          { class: 'table' },
          h(
            'table',
            {},
            h('tr', {}, ['Channel', 'Delta', 'Theta', 'Alpha', 'Beta', 'Gamma', 'Slow ratio', 'Transients/m', 'Screening & quality'].map((x) => h('th', {}, x))),
            (b.channels || []).map((c) => {
              const notes = [...(c.quality_problems || []), ...(c.screening_flags || [])];
              return h(
                'tr',
                {},
                h('td', {}, c.name),
                ['delta', 'theta', 'alpha', 'beta', 'gamma'].map((k) =>
                  h('td', {}, c.relative_band_power ? `${Math.round(normPct(c.relative_band_power[k]) * 10) / 10}%` : '–'),
                ),
                h('td', {}, c.slowing_ratio != null ? String(c.slowing_ratio) : '–'),
                h('td', {}, c.transients_per_min != null ? String(c.transients_per_min) : '–'),
                h('td', {}, notes.join('; ') || 'Nominal'),
              );
            }),
          ),
        ),
        data.role === 'patient' && confirmActionButton('Delete recording', 'Confirm delete', '', () => deleteRecordById(r.id)),
      ),
    );

    requestAnimationFrame(() => {
      if (b.preview?.channels?.length && d3WaveHost.isConnected) {
        const wChart = createInteractiveEegWaveform(d3WaveHost, {
          channels: b.preview.channels,
          names: (b.channels || []).map((c) => c.name),
          seconds: b.preview.seconds,
          rateHz: b.rate_hz,
          laneHeight: 50,
        });
        activeD3Charts.push(wChart);
      }
      if (d3SummaryHost.isConnected) {
        const sChart = createEegSummaryD3Chart(d3SummaryHost, b.channels || []);
        activeD3Charts.push(sChart);
      }
    });
  }
  return out;
}

/* ---------- Emergency View ---------- */
function helpView() {
  const ringCanvas = h('canvas', { role: 'img', 'aria-label': 'Seizure timer ring' });
  const note = h('p', { role: 'alert', class: 'muted' });
  const tick = () => {
    const s = timerStart ? Math.floor((Date.now() - timerStart) / 1000) : 0;
    const label = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    if (ringCanvas.isConnected) {
      drawSensingRing(ringCanvas, Boolean(timerStart), label, timerStart ? 'Seizure Timer' : 'Ready', s >= 300 ? '#f43f5e' : '#22d3ee');
    }
    note.textContent = s >= 300 ? '5 minutes have passed. Call emergency services now.' : '';
  };
  clearInterval(ticker);
  requestAnimationFrame(tick);
  if (timerStart) {
    ticker = setInterval(tick, 1000);
  }
  const plan = data.safety_plan;
  const customContacts = getEmergencyContacts();
  const gpsPreview = h('span', { class: 'meta-line mono' }, 'GPS acquired automatically on SOS tap (or wearable GNSS fallback).');
  return [
    data.role === 'patient' &&
      card(
        h('div', { class: 'spread', style: 'width:100%' },
          h('h2', {}, 'One-Touch Emergency SOS Broadcast'),
          h('span', { class: 'meta-line mono' }, `${customContacts.length + (data.members?.length || 0)} contacts + ${plan.emergency_number}`),
        ),
        'span-6 alert',
        h('p', { class: 'muted' }, 'One tap captures your live GPS coordinates, attaches your current seizure status, alerts shared caregivers/clinicians in real time, and opens ready-to-send SMS/Call/Email dispatch links.'),
        h('label', {}, 'Current Seizure Status',
          h('select', {
            onchange: (e) => { sosStatusId = e.target.value; },
          }, SEIZURE_STATUS_OPTIONS.map((o) => h('option', { value: o.id, selected: o.id === sosStatusId }, o.label))),
        ),
        gpsPreview,
        h('div', { class: 'row', style: 'margin-top:6px' },
          h('button', {
            type: 'button',
            class: 'sos sos-btn-hero sos-pulse',
            style: 'flex:1',
            disabled: sosSending,
            onclick: () => triggerOneTouchSos(),
          }, sosSending ? 'Broadcasting SOS & GPS…' : 'SEND SOS NOW (GPS + Status)'),
          h('button', {
            type: 'button',
            onclick: async () => {
              gpsPreview.textContent = 'Checking GPS…';
              const g = await captureBestGpsLocation(wearablePackets);
              gpsPreview.textContent = g
                ? `GPS Lock: ${g.lat}, ${g.lon}${g.accuracy_m != null ? ` (±${g.accuracy_m}m · ${g.source})` : ''}`
                : 'GPS unavailable (grant browser location permission or connect wearable GNSS).';
            },
          }, 'Test GPS'),
        ),
      ),
    data.role === 'patient' &&
      card(
        'Relatives & Trusted Emergency Contacts (Mobile + WhatsApp SOS)',
        'span-6',
        h('p', { class: 'muted' }, 'Add relatives and trusted contacts with both mobile and WhatsApp numbers. One-touch and automatic lethal/collapse SOS alerts generate instant WhatsApp, SMS, Call, and Email dispatches alongside shared cloud clinicians.'),
        customContacts.length > 0
          ? h('ul', { class: 'list' },
              customContacts.map((c) => {
                const waDigits = normalizePhoneForWhatsApp(c.whatsapp || c.phone || '');
                return h('li', {},
                  h('div', { class: 'spread' },
                    h('div', {},
                      h('strong', {}, `${c.name} (${c.relation || 'Relative / Trusted'})`),
                      h('div', { class: 'muted mono' },
                        [
                          c.phone && `Mobile: ${c.phone}`,
                          c.whatsapp && `WhatsApp: ${c.whatsapp}`,
                          c.email && c.email,
                        ].filter(Boolean).join(' · '),
                      ),
                    ),
                    confirmActionButton('Remove', 'Confirm', '', async () => {
                      await deleteEmergencyContact(c.id);
                      toast(`Removed ${c.name}.`);
                      render();
                    }),
                  ),
                  h('div', { class: 'row', style: 'margin-top:6px' },
                    waDigits.length >= 6 &&
                      h('a', {
                        class: 'btn whatsapp',
                        href: `https://wa.me/${waDigits}?text=${encodeURIComponent(`NeuroSentinel Emergency Contact Check-in for ${profile?.name || 'Patient'}.`)}`,
                        target: '_blank',
                        rel: 'noopener noreferrer',
                      }, 'WhatsApp'),
                    c.phone && h('a', { class: 'btn', href: `sms:${c.phone}` }, 'SMS'),
                    c.phone && h('a', { class: 'btn', href: `tel:${c.phone}` }, 'Call'),
                  ),
                );
              }),
            )
          : h('p', { class: 'muted' }, 'No relatives or trusted emergency contacts added yet.'),
        data.members?.length > 0 && [
          h('h3', {}, 'Shared Care Team (Cloud Real-Time)'),
          h('div', { class: 'meta-line' }, data.members.map((m) => `${m.name} (${m.role})`).join(' · ')),
        ],
        form(
          [
            h('div', { class: 'kv' },
              field('Relative / Contact name', 'name', { placeholder: 'Achieng Otieno', required: true }),
              field('Relation', 'relation', { placeholder: 'Mother / Spouse / Friend' }),
            ),
            h('div', { class: 'kv' },
              field('Mobile number (SMS & Call)', 'phone', { type: 'tel', placeholder: '+254700000000' }),
              field('WhatsApp number (blank = same as mobile)', 'whatsapp', { type: 'tel', placeholder: '+254700000000' }),
            ),
            field('Email (optional)', 'email', { type: 'email', placeholder: 'relative@example.com' }),
          ],
          'Save relative / trusted contact',
          async (v, f) => {
            const added = await saveEmergencyContact(v);
            f.reset();
            toast(`Saved relative / trusted contact: ${added.name}`);
            render();
          },
        ),
      ),
    card(
      'Seizure timer',
      'span-4 obsidian',
      h('div', { style: 'display:grid;place-items:center;padding:8px 0' }, ringCanvas),
      note,
      h(
        'div',
        { class: 'row', style: 'justify-content:center' },
        h('button', { class: 'primary', type: 'button', onclick: () => { if (!timerStart) { keepTimer(Date.now()); render(); } } }, 'Start'),
        h(
          'button',
          {
            type: 'button',
            onclick: () => {
              if (!timerStart) return toast('Tap Start first to begin timing.');
              const start = new Date(timerStart);
              const seconds = Math.round((Date.now() - timerStart) / 1000);
              keepTimer(null);
              clearInterval(ticker);
              saveRecord('seizure', { duration_seconds: seconds, awareness: 'unknown', description: 'Timed with the seizure timer.' }, start);
            },
          },
          'Stop & save',
        ),
        tel(),
      ),
    ),
    card(
      'First aid protocol',
      'span-4',
      h(
        'ul',
        { class: 'list' },
        [
          'Stay with the person and time the seizure.',
          'Move hard or sharp things away and cushion the head.',
          'Loosen anything tight around the neck.',
          'Turn them onto their side as soon as it is safe.',
          'Do not hold them down. Put nothing in their mouth.',
          'Stay until they are fully awake and aware.',
        ].map((x) => h('li', {}, x)),
      ),
      h('h3', {}, 'Call emergency services if'),
      h(
        'ul',
        {},
        [
          'It lasts 5 minutes or more, or another follows without recovery.',
          'Breathing is difficult or they do not wake.',
          'They are injured, or it happened in water.',
          'It is their first seizure, or they are pregnant or have diabetes.',
        ].map((x) => h('li', {}, x)),
      ),
    ),
    card(
      'Personal safety plan',
      'span-4',
      data.role === 'patient'
        ? form(
            [
              field('Emergency number', 'emergency_number', { type: 'tel', required: true, value: plan.emergency_number }),
              h(
                'label',
                {},
                'Instructions for helpers (agree these with your clinician)',
                h('textarea', { name: 'notes', rows: 6, maxlength: 2000 }, plan.notes),
              ),
            ],
            'Save plan',
            (v) => saveSafetyPlan(v.emergency_number, v.notes),
          )
        : h('p', { class: 'pre' }, plan.notes || 'No instructions written.'),
    ),
  ];
}

/* ---------- Settings View ---------- */
function settingsView() {
  const localCount = getLocalDiary().records.length;
  const currentTheme = store.get('ns-theme', 'dark');
  const remPrefs = getReminderPrefs();
  const notifState = getBrowserNotificationState();
  const out = [
    card(
      'Appearance & accessibility',
      'span-6',
      h('div', { class: 'row' },
        h('button', {
          type: 'button',
          class: currentTheme === 'dark' ? 'primary' : '',
          onclick: () => { applyTheme('dark'); render(); },
        }, 'Obsidian Dark Mode'),
        h('button', {
          type: 'button',
          class: currentTheme === 'light' ? 'primary' : '',
          onclick: () => { applyTheme('light'); render(); },
        }, 'BioSync Light Mode'),
        h('button', {
          type: 'button',
          onclick: () => store.set('ns-large', document.body.classList.toggle('large')),
        }, 'Toggle larger text'),
      ),
    ),
    card(
      'Medication reminder notifications',
      'span-6',
      h('p', { class: 'muted' }, 'Receive browser popup notifications and a gentle Web Audio chime when scheduled medications in your Log tab become due. Convenience aid only — requires browser permissions and open/background app access.'),
      h('div', { class: 'meta-line mono' }, `Browser Notification Permission: ${notifState.toUpperCase()}`),
      h('label', { class: 'choice' },
        h('input', {
          type: 'checkbox',
          checked: remPrefs.browserEnabled,
          onchange: (e) => {
            setReminderPrefs({ browserEnabled: e.target.checked });
            render();
          },
        }),
        h('div', {}, h('strong', {}, 'Browser popup notifications'), h('div', { class: 'muted' }, 'Shows an OS/browser notification card when a scheduled dose is due.')),
      ),
      h('label', { class: 'choice' },
        h('input', {
          type: 'checkbox',
          checked: remPrefs.audioEnabled,
          onchange: (e) => {
            setReminderPrefs({ audioEnabled: e.target.checked });
            render();
          },
        }),
        h('div', {}, h('strong', {}, 'Audio chime alert (Web Audio)'), h('div', { class: 'muted' }, 'Plays a gentle 3-note chime on this device when a medication slot becomes due.')),
      ),
      h('label', {}, 'Default snooze duration',
        h('select', {
          onchange: (e) => setReminderPrefs({ snoozeMinutes: Number(e.target.value) }),
        }, [10, 15, 30].map((m) => h('option', { value: String(m), selected: remPrefs.snoozeMinutes === m }, `${m} minutes`))),
      ),
      h('div', { class: 'row' },
        notifState !== 'granted' &&
          notifState !== 'unsupported' &&
          h('button', {
            type: 'button',
            class: 'primary',
            onclick: async () => {
              const perm = await requestBrowserNotificationPermission();
              toast(perm === 'granted' ? 'Browser notifications enabled.' : `Notification permission: ${perm}.`);
              render();
            },
          }, 'Enable browser notifications'),
        h('button', {
          type: 'button',
          onclick: async () => {
            if (notifState === 'default') {
              await requestBrowserNotificationPermission();
            }
            const res = await sendTestReminderAlert();
            const parts = [];
            parts.push(res.audioOk ? 'Audio chime played' : `Audio: ${res.audioReason}`);
            parts.push(res.notifSent ? 'Browser notification sent' : `Browser notification skipped (${res.permission})`);
            toast(parts.join(' · '));
            render();
          },
        }, 'Test chime & notification'),
      ),
    ),
    card(
      'Storage & cloud sync',
      'span-6',
      !fbUser
        ? [
            h('p', {}, `Currently storing data in local storage on this phone (${localCount} local record${localCount === 1 ? '' : 's'}). Signing in is optional.`),
            h('p', { class: 'muted' }, 'Sign in with Google to save your diary to the cloud, keep a synced copy on this phone, or share access with caregivers and clinicians.'),
            h('button', { class: 'primary', type: 'button', disabled: signingIn, onclick: handleGoogleSignIn }, signingIn ? 'Signing in…' : 'Sign in with Google'),
          ]
        : [
            h('p', {}, `Signed in as ${fbUser.email} (${profile.role}).`),
            profile.role === 'patient' && [
              h('label', { class: 'choice' },
                h('input', {
                  type: 'radio',
                  name: 'prefStorage',
                  checked: profile.storageMode === 'cloud_and_local',
                  onchange: () => updateStorageMode('cloud_and_local'),
                }),
                h('div', {}, h('strong', {}, 'Cloud + local storage on this phone'),
                  h('div', { class: 'muted' }, 'Saves to Firestore and keeps a cached copy + offline queue on this phone.')),
              ),
              h('label', { class: 'choice' },
                h('input', {
                  type: 'radio',
                  name: 'prefStorage',
                  checked: profile.storageMode === 'cloud',
                  onchange: () => updateStorageMode('cloud'),
                }),
                h('div', {}, h('strong', {}, 'Cloud only'),
                  h('div', { class: 'muted' }, 'Saves only in Firestore. Local health record copies on this phone are removed.')),
              ),
              localCount > 0 &&
                h('div', { class: 'row', style: 'margin-top:10px' },
                  h('button', { type: 'button', onclick: () => uploadLocalEntriesToCloud(true) }, `Upload ${localCount} local-only entries to cloud & clear local`),
                ),
            ],
            h('div', { class: 'row', style: 'margin-top:10px' },
              h('button', { type: 'button', onclick: handleSignOut }, 'Sign out (switch to phone-only mode)'),
            ),
          ],
    ),
  ];

  if (fbUser && data?.role === 'patient') {
    out.push(
      card(
        'People with access',
        'span-6',
        h('p', { class: 'muted' }, 'Caregivers see events, auras, alerts and your safety plan. Clinicians also see sleep, medication and EEG. Only add people you know.'),
        h(
          'ul',
          { class: 'list' },
          (data.members || []).map((m) =>
            h(
              'li',
              { class: 'spread' },
              `${m.name} · ${m.role}`,
              h('button', { type: 'button', onclick: () => revokeAccessGrant(m.grantId) }, 'Remove'),
            ),
          ),
        ),
        form(
          [field('Their Google email', 'email', { type: 'email', required: true })],
          'Give access',
          async (v, f) => {
            await grantAccessByEmail(v.email);
            f.reset();
          },
        ),
      ),
    );
  }

  if (data?.role === 'patient') {
    out.push(
      card(
        'Your data & audit log',
        'span-6',
        h('div', { class: 'row' },
          h('button', {
            type: 'button',
            class: 'primary',
            onclick: handleExportPdf,
          }, 'Export Neurologist PDF'),
          h('button', {
            type: 'button',
            onclick: () => downloadJson('neurosentinel-export.json', { exported_at: localIso(), safety_plan: data.safety_plan, records: data.records }),
          }, 'Download my data (JSON)'),
          data.patterns?.diagnostic_brief &&
            h('button', {
              type: 'button',
              onclick: () => downloadJson('neurosentinel-clinical-brief.json', { generated_at: localIso(), ...data.patterns.diagnostic_brief }),
            }, 'Download clinical brief (JSON)'),
        ),
        fbUser && data.audit?.length > 0 && [
          h('h3', {}, 'Activity log'),
          h('ul', { class: 'list' }, data.audit.slice(0, 10).map((a) => h('li', { class: 'muted' }, `${a.actor} ${a.action} · ${when(a.at)}`))),
        ],
      ),
    );
  }

  if (!fbUser) {
    out.push(
      card(
        'Local device data',
        'span-6',
        h('p', { class: 'muted' }, 'Clear all NeuroSentinel records saved in this phone’s local storage.'),
        confirmActionButton('Clear local device data', 'Confirm clear all local data', 'danger', () => {
          store.del(LOCAL_STATE_KEY);
          toast('Local device data cleared.');
          refresh();
        }),
      ),
    );
  } else {
    out.push(
      card(
        'Delete cloud account',
        'span-6',
        h('p', { class: 'muted' }, 'Permanently removes your cloud profile and, for patients, all cloud records.'),
        confirmActionButton('Delete my cloud account', 'Confirm permanent deletion', 'danger', deleteCloudAccount),
      ),
    );
  }

  out.push(
    card(
      'Developer Credits & Support Donations',
      'span-6',
      h('p', { class: 'muted' }, 'NeuroSentinel is engineered to keep seizure, EEG, cardiac/pacemaker monitoring, and emergency dispatch accessible.'),
      h('div', { class: 'kv' },
        h('div', {},
          h('strong', {}, 'Developer Credits'),
          h('div', { class: 'big', style: 'font-size:1.3rem' }, 'Byron Oyoo'),
        ),
        h('div', {},
          h('strong', {}, 'Donations (M-Pesa Paybill · KCB)'),
          h('div', { class: 'mono', style: 'margin-top:4px' }, 'Paybill: 522522 (KCB Bank)'),
          h('div', { class: 'mono' }, 'Account Number: 1355643775 (KCB Account)'),
        ),
      ),
      h('div', { class: 'row', style: 'margin-top:6px' },
        h('button', {
          type: 'button',
          onclick: () => copyTextSafely('522522', 'Copied Paybill: 522522'),
        }, 'Copy Paybill (522522)'),
        h('button', {
          type: 'button',
          onclick: () => copyTextSafely('1355643775', 'Copied KCB Account Number: 1355643775'),
        }, 'Copy KCB Account (1355643775)'),
      ),
    ),
  );

  return out;
}

// Preserve form drafts across redraws
function drafts() {
  const out = [];
  for (const f of $app.querySelectorAll('form:not([data-busy])'))
    for (const el of f.querySelectorAll('input:not([type=file]):not([type=checkbox]):not([type=radio]), textarea, select'))
      if (el.tagName === 'SELECT' ? el.selectedIndex > 0 : el.value !== el.defaultValue)
        out.push([`${tab}|${pid}|${f.querySelector('[type=submit]')?.textContent}|${el.name}`, el.value]);
  return new Map(out);
}

let drawn = '';
function render() {
  if (!authReady) return;
  if (fbUser && setupNeeded) return renderSetup();

  cleanupViewers();

  const keep = drawn === `${tab}|${pid}` ? drafts() : new Map();
  const focused = document.activeElement?.name;
  drawn = `${tab}|${pid}`;

  const effectiveRole = data?.role ?? (fbUser ? profile?.role : 'patient');
  const tabs = [
    ['home', 'Overview', homeView],
    ['log', 'Log', logView],
    ['patterns', 'Patterns', patternsView],
    ['risk', 'Risk ML', riskView],
    ['eeg', 'EEG', eegView],
    ['devices', 'Devices', devicesView],
    ['help', 'Emergency', helpView],
    ['settings', 'Settings', settingsView],
  ].filter(([id]) => !(effectiveRole === 'caregiver' && (id === 'patterns' || id === 'risk' || id === 'eeg' || id === 'devices')));

  const view = tabs.find((t) => t[0] === tab) ?? tabs[0];
  const chooser =
    fbUser &&
    profile?.role !== 'patient' &&
    patients.length > 0 &&
    h(
      'select',
      {
        'aria-label': 'Patient',
        class: 'auto',
        onchange: (e) => {
          pid = e.target.value;
          data = null;
          refresh();
        },
      },
      patients.map((p) => h('option', { value: p.id, selected: p.id === pid }, p.name)),
    );

  const pending = getQueue().length;
  const content = data
    ? view[2]()
    : view[0] === 'settings'
      ? settingsView()
      : [
          card(
            'Nothing to show',
            'span-12',
            h('p', {}, pid ? 'Could not load records.' : `Ask a patient to give access to ${fbUser?.email}, then reload.`),
          ),
        ];

  const subtitle = !fbUser
    ? 'Local phone · Optional sign-in'
    : `${profile.name} · ${profile.role} · ${profile.storageMode === 'cloud_and_local' ? 'Cloud + local' : 'Cloud only'}`;

  const currentTheme = store.get('ns-theme', 'dark');

  const unreviewedAlerts = (data?.records || []).filter((r) => r.kind === 'alert' && !r.reviews?.length);
  const deviceAlerts = wearablePackets.filter((p) => p.anomalies?.length).slice(0, 5);
  const dueReminders = data?.role === 'patient' ? evaluateMedicationReminders(data?.records || []).dueItems : [];
  const totalAlertsCount = (activeSosDispatch ? 1 : 0) + unreviewedAlerts.length + deviceAlerts.length + dueReminders.length;
  const hasUrgentAlerts = Boolean(activeSosDispatch) || unreviewedAlerts.length > 0 || deviceAlerts.some((d) => d.severity === 'lethal');

  $app.replaceChildren(
    h(
      'div',
      { class: 'topbar-wrap' },
      h(
        'header',
        { class: 'topbar' },
        h(
          'div',
          { class: 'brand-zone' },
          h('div', { class: 'brand-mark' }, brandLogoSvg()),
          h('div', {},
            h('h1', { class: 'brand-title' }, 'NeuroSentinel'),
            h('div', { class: 'brand-sub' }, subtitle),
          ),
        ),
        h(
          'nav',
          { class: 'segmented-nav', 'aria-label': 'Sections' },
          tabs.map(([id, label]) =>
            h(
              'button',
              {
                type: 'button',
                'aria-current': id === view[0] ? 'page' : null,
                onclick: () => {
                  tab = id;
                  render();
                },
              },
              label,
            ),
          ),
        ),
        h(
          'div',
          { class: 'action-zone' },
          chooser,
          buildAlertsNavButton(totalAlertsCount, hasUrgentAlerts),
          h('button', {
            type: 'button',
            class: 'icon-btn',
            title: 'Switch theme',
            onclick: () => {
              applyTheme(currentTheme === 'dark' ? 'light' : 'dark');
              render();
            },
          }, currentTheme === 'dark' ? 'Light' : 'Dark'),
          effectiveRole === 'patient' &&
            h('button', {
              type: 'button',
              class: 'sos sos-pulse',
              disabled: sosSending,
              title: 'One-touch SOS: broadcast GPS & seizure status to emergency contacts',
              onclick: () => triggerOneTouchSos(),
            }, sosSending ? 'Sending SOS…' : 'SOS · Emergency'),
          !fbUser
            ? h('button', { class: 'primary', type: 'button', disabled: signingIn, onclick: handleGoogleSignIn }, signingIn ? 'Signing in…' : 'Sign in')
            : h('button', { type: 'button', onclick: handleSignOut }, 'Sign out'),
        ),
      ),
    ),
    h(
      'main',
      { id: 'main' },
      stale &&
        card(
          'Offline',
          'span-12 warn',
          h('p', {}, `Showing a saved copy on this phone${typeof stale === 'string' ? ' from ' + when(stale) : ''}. New cloud alerts will not appear until reconnected.`),
        ),
      pending > 0 &&
        card(
          'Waiting to upload',
          'span-12 warn',
          h('p', {}, `${pending} entr${pending === 1 ? 'y is' : 'ies are'} queued on this phone and will upload to the cloud automatically.`),
        ),
      compactSosAlertStrip(),
      content,
      h(
        'footer',
        { class: 'credits-footer', 'aria-label': 'Developer credits and donations' },
        h('div', {},
          h('strong', {}, 'Developer Credits: '),
          h('span', {}, 'Byron Oyoo'),
        ),
        h('div', { class: 'credits-pill-group' },
          h('span', { class: 'muted' }, 'Donations:'),
          h('span', { class: 'credits-badge' }, 'Paybill: 522522 (KCB)'),
          h('span', { class: 'credits-badge' }, 'KCB Account: 1355643775'),
          h('button', {
            type: 'button',
            class: 'icon-btn',
            onclick: () => copyTextSafely('522522', 'Copied Paybill: 522522'),
          }, 'Copy Paybill'),
          h('button', {
            type: 'button',
            class: 'icon-btn',
            onclick: () => copyTextSafely('1355643775', 'Copied KCB Account Number: 1355643775'),
          }, 'Copy KCB Account'),
        ),
      ),
    ),
    alertsDrawerOpen &&
      renderAlertsDrawer({
        activeSosDispatch,
        unreviewedAlerts,
        deviceAlerts,
        dueReminders,
        onClose: () => {
          alertsDrawerOpen = false;
          render();
        },
      }),
    connectModalOpen &&
      renderConnectDeviceModal({
        onClose: () => {
          connectModalOpen = false;
          render();
        },
      }),
  );

  for (const el of $app.querySelectorAll('form input:not([type=file]):not([type=checkbox]):not([type=radio]), form textarea, form select')) {
    const key = `${tab}|${pid}|${el.form.querySelector('[type=submit]')?.textContent}|${el.name}`;
    if (keep.has(key)) {
      el.value = keep.get(key);
      if (el.name === focused) el.focus();
    }
  }
}

function reminderBanner() {
  const { dueItems } = evaluateMedicationReminders(data?.records || []);
  lastDueCount = dueItems.length;
  if (!dueItems.length) return null;
  const prefs = getReminderPrefs();
  const snoozeMins = prefs.snoozeMinutes || 15;
  const urgent = dueItems.some((d) => d.minutesLate >= 15);
  return card(
    h('div', { class: 'spread', style: 'width:100%' },
      h('h2', {}, `Medication dose reminder (${dueItems.length} due)`),
      h('button', {
        type: 'button',
        class: 'icon-btn',
        onclick: () => playMedicationChime(),
      }, 'Play chime'),
    ),
    `span-12 ${urgent ? 'alert' : 'warn'}`,
    dueItems.map((item) =>
      h(
        'div',
        { class: 'reminder-item' },
        h('div', {},
          h('strong', {}, `${item.name} ${item.dose}`),
          h('div', { class: 'muted mono' }, `Scheduled ${item.timeStr}${item.minutesLate > 0 ? ` (${item.minutesLate}m ago)` : ' (due now)'}`),
        ),
        h('div', { class: 'row' },
          h('button', {
            type: 'button',
            class: 'primary',
            onclick: () => saveRecord('dose', { medication_id: item.medId, status: 'taken' }, new Date()),
          }, 'Mark taken'),
          h('button', {
            type: 'button',
            onclick: () => {
              snoozeReminder(item.slotKey, snoozeMins);
              toast(`Snoozed ${item.name} for ${snoozeMins} minutes.`);
              render();
            },
          }, `Snooze ${snoozeMins}m`),
          h('button', {
            type: 'button',
            onclick: () => {
              dismissReminder(item.slotKey);
              render();
            },
          }, 'Dismiss'),
        ),
      ),
    ),
  );
}

async function checkMedicationReminders() {
  if (!data || data.role !== 'patient') return;
  const { dueItems } = evaluateMedicationReminders(data.records);
  await dispatchReminderAlerts(dueItems);
  const activeInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
  if (dueItems.length !== lastDueCount && !activeInput && tab !== 'eeg') {
    render();
  }
}

/* ---------- Boot ---------- */
timerStart = store.get('ns-timer', null);
if (store.get('ns-large', false)) document.body.classList.add('large');
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

async function boot() {
  try {
    fb = await initFirebase();
    onAuthStateChanged(fb.auth, async (user) => {
      fbUser = user;
      authReady = true;
      if (!user) {
        profile = null;
        patients = [];
        setupNeeded = false;
        pid = 'local';
        await refresh();
        await checkMedicationReminders();
        return;
      }

      try {
        profile = await loadCloudProfile(user);
        if (!profile) {
          setupNeeded = true;
          renderSetup();
          return;
        }
        setupNeeded = false;
        await syncEmailDirectory(user, profile);
        patients = await loadCloudPatients(user, profile);
        if (!patients.some((p) => p.id === pid)) {
          pid = patients[0]?.id ?? null;
        }
        await flushQueue();
        await refresh();
        await checkMedicationReminders();
      } catch (err) {
        toast('Could not load cloud profile: ' + (err?.message || 'Error'));
        await refresh();
      }
    });
  } catch (err) {
    console.warn('Firebase init failed, continuing in local device mode:', err);
    authReady = true;
    fbUser = null;
    await refresh();
    await checkMedicationReminders();
  }
}

addEventListener('online', () => {
  if (fbUser && profile) {
    flushQueue().then(refresh);
  }
});

setInterval(() => {
  checkMedicationReminders();
  if (
    fbUser &&
    profile &&
    profile.role !== 'patient' &&
    !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) &&
    tab !== 'eeg' &&
    tab !== 'log'
  ) {
    refresh();
  }
}, 15000);

function startWearableStream() {
  if (typeof EventSource === 'undefined') return;
  try {
    const es = new EventSource('/api/v1/devices/stream');
    es.addEventListener('init', (ev) => {
      const payload = JSON.parse(ev.data);
      wearableDevices = payload.devices || [];
      wearablePackets = payload.packets || [];
      if (tab === 'devices' || tab === 'home') render();
    });
    es.addEventListener('devices', (ev) => {
      const payload = JSON.parse(ev.data);
      wearableDevices = payload.devices || [];
      if (tab === 'devices') render();
    });
    es.addEventListener('telemetry', (ev) => {
      const payload = JSON.parse(ev.data);
      if (payload.devices) wearableDevices = payload.devices;
      if (payload.packet) {
        wearablePackets = [payload.packet, ...wearablePackets].slice(0, 60);
        if (payload.packet.anomalies?.length) {
          toast(`Wearable alert (${payload.packet.deviceName}): ${payload.packet.anomalies[0]}`);
        }
        handleTelemetryAutoSos(payload.packet);
      }
      if (tab === 'devices' || tab === 'home') render();
    });
  } catch {}
}

startWearableStream();
boot();

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (connectModalOpen) {
      connectModalOpen = false;
      render();
    } else if (alertsDrawerOpen) {
      alertsDrawerOpen = false;
      render();
    }
  }
});
