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
let setupNeeded = false;
let authReady = false;
let signingIn = false;
let mlPreviewSample = false;
let wearableDevices = [];
let wearablePackets = [];
let latestDeviceSecret = null; // { device, webhook_url } shown once upon registration
let bleLabel = null;
let serialLabel = null;
let lanWsStatus = 'disconnected';
let autoLogWearableSos = false;
let activeViewers = []; // Active Three.js instances disposed cleanly before re-render
let brainFocusMode = 'auto'; // 'auto' | 'baseline' | 'temporal' | 'frontal'
let brainWireframe = false;
let brainElectrodes = true;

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

const toast = (msg) => {
  const t = document.getElementById('toast');
  t.textContent = msg;
  clearTimeout(t._h);
  t._h = setTimeout(() => (t.textContent = ''), 6000);
};

function localIso(d = new Date()) {
  const p = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${off >= 0 ? '+' : '-'}${p(off / 60)}:${p(off % 60)}`;
}

function makeId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

// Inline two-step confirm button (avoids blocked window.confirm inside iframes)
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
  for (const v of activeViewers) {
    try {
      v.destroy();
    } catch {}
  }
  activeViewers = [];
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
    for (const sub of ['records', 'reviews', 'audits']) {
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

function alerts() {
  return of('alert')
    .filter((a) => !a.reviews.length)
    .map((a) =>
      card(
        'Help requested',
        'wide alert',
        h('p', {}, when(a.occurred_at) + (a.body.message ? ': ' + a.body.message : '')),
        h(
          'div',
          { class: 'row' },
          data.role !== 'patient' && tel(),
          h(
            'button',
            { onclick: () => submitReview(a.id, 'confirmed') },
            data.role === 'patient' ? 'Clear alert' : 'I have seen this',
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
    h('button', { type: 'button', class: 'brain-tool-btn', title: 'Reset 3D view', onclick: () => viewer?.resetView() }, '◎'),
    h('button', { type: 'button', class: 'brain-tool-btn', title: 'Axial top view', onclick: () => viewer?.setViewPreset('axial') }, 'AXI'),
    h('button', { type: 'button', class: 'brain-tool-btn', title: 'Sagittal side view', onclick: () => viewer?.setViewPreset('sagittal') }, 'SAG'),
    h('button', { type: 'button', class: 'brain-tool-btn', title: 'Coronal front view', onclick: () => viewer?.setViewPreset('coronal') }, 'COR'),
  );

  const sliceRail = h('div', { class: 'brain-slice-rail' }, sagCanvas, corCanvas, axiCanvas);
  const probeHud = h('div', { class: 'brain-probe-hud' }, probeBadge, eegSummaryBadge);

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
    wireBtn,
    elecBtn,
  );

  stage.append(tlTools, probeHud, sliceRail, bottomDock);

  requestAnimationFrame(() => {
    if (!stage.isConnected) return;
    viewer = createBrainVisualizer(stage, {
      riskLevel,
      wireframe: brainWireframe,
      onElectrodeHover: (el) => {
        if (!el) {
          probeText.textContent = 'Select or hover any 10-20 electrode node';
          return;
        }
        const m = el.metric;
        probeText.textContent = m
          ? `${el.id} (${el.lobe}) · Slow ${m.slowing_ratio ?? '–'} · ${m.transients_per_min ?? 0} tr/m`
          : `${el.id} · ${el.lobe}`;
      },
      onElectrodeSelect: (el) => {
        const m = el.metric;
        probeText.textContent = m
          ? `${el.id} Focused (${el.lobe}) · Alpha ${m.relative_band_power?.alpha ?? '–'} · ${m.screening_flags?.join(', ') || 'Normal'}`
          : `${el.id} Focused · ${el.lobe}`;
        drawMultiPlanarSlices({ sag: sagCanvas, cor: corCanvas, axi: axiCanvas }, el.pos, riskLevel);
      },
    });
    if (channels.length) viewer.setChannels(channels);
    viewer.setElectrodesVisible(brainElectrodes);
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
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  };
  const bands = [
    { symbol: 'γ', name: 'Gamma', range: '30–40 Hz', freq: 34.5, color: '#a855f7', power: avgBand('gamma', 0.14) },
    { symbol: 'β', name: 'Beta', range: '13–30 Hz', freq: 21.8, color: '#38bdf8', power: avgBand('beta', 0.24) },
    { symbol: 'α', name: 'Alpha', range: '8–13 Hz', freq: 10.2, color: '#10b981', power: avgBand('alpha', 0.31) },
    { symbol: 'δ', name: 'Delta', range: '0.5–4 Hz', freq: 2.3, color: '#f59e0b', power: avgBand('delta', 0.18) },
    { symbol: 'θ', name: 'Theta', range: '4–8 Hz', freq: 6.1, color: '#22d3ee', power: avgBand('theta', 0.13) },
  ];
  const bandCanvases = bands.map(() => h('canvas', { role: 'img', 'aria-label': 'EEG frequency band waveform' }));

  requestAnimationFrame(() => {
    if (gaugeCanvas.isConnected) drawSegmentedRiskGauge(gaugeCanvas, gaugePct, gaugeTier, gaugeSub);
    bands.forEach((b, idx) => {
      if (bandCanvases[idx].isConnected) {
        drawBandWaveSparkline(bandCanvases[idx], b.color, b.freq, b.power, idx * 0.9);
      }
    });
  });

  const out = [];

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
        h('span', { class: 'meta-line mono' }, latestPkt ? `${latestPkt.transport.toUpperCase()} Live` : 'Diary Mode'),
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
        ),
    ),
  );

  // Bottom 5-Column EEG Frequency Band Strip (BrainMed+ layout)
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
      card(
        'Medication & adherence',
        'span-6',
        meds.length
          ? h(
              'ul',
              { class: 'list' },
              meds.map((med) => {
                const last = of('dose').find((d) => String(d.body?.medication_id) === String(med.id));
                return h(
                  'li',
                  {},
                  h('strong', {}, `${med.body.name} ${med.body.dose}`),
                  h('div', { class: 'muted' }, last ? `Last logged: ${last.body.status} · ${when(last.occurred_at)}` : 'No doses logged'),
                  h(
                    'div',
                    { class: 'row', style: 'margin-top:6px' },
                    ['taken', 'missed'].map((s) =>
                      h('button', { type: 'button', onclick: () => saveRecord('dose', { medication_id: med.id, status: s }, new Date()) }, 'Mark ' + s),
                    ),
                    confirmActionButton('Delete', 'Confirm delete', '', () => deleteRecordById(med.id)),
                  ),
                );
              }),
            )
          : h('p', { class: 'muted' }, 'No medications added. This app does not send reminders.'),
        form(
          [field('Medication name', 'name', { required: true }), field('Dose', 'dose', { required: true, placeholder: '500 mg' })],
          'Add medication',
          (v, f) => {
            f.reset();
            return saveRecord('medication', v, new Date());
          },
        ),
      ),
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
    card(
      h('div', { class: 'spread', style: 'width:100%' },
        h('h2', {}, 'Brain Symmetry Index'),
        h('span', { class: 'meta-line mono' }, asymPct != null ? `${asymPct}% asymmetry` : 'Import EEG for asymmetry'),
      ),
      'span-6',
      h('div', { class: 'big' }, asymPct != null ? (1 - asymPct / 100).toFixed(2) : '–'),
      symCanvas,
      h('p', { class: 'muted' }, asymPct != null ? `Computed from ${latestEeg.body.filename || 'latest EEG recording'} inter-channel power balance.` : 'Upload an EEG CSV in the EEG tab to compute left/right spectral symmetry.'),
    ),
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
        h('button', {
          type: 'button',
          class: 'primary',
          onclick: () => downloadJson('neurosentinel-clinical-brief.json', { generated_at: localIso(), ...brief }),
        }, 'Export Brief (JSON)'),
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

async function forwardHardwareTelemetry(payload) {
  try {
    const res = await fetch('/api/v1/devices/telemetry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-NS': '1' },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const out = await res.json();
      if (out.packet?.sos && autoLogWearableSos && data?.role === 'patient') {
        await saveRecord('alert', { message: `Wearable SOS from ${out.packet.deviceName}` }, new Date());
      }
    }
  } catch {
    wearablePackets = [
      {
        id: makeId('pkt'),
        deviceName: payload.device_name || 'Local hardware',
        transport: payload.transport || 'bluetooth',
        receivedAt: new Date().toISOString(),
        heartRateBpm: payload.heart_rate_bpm ?? null,
        spo2Pct: payload.spo2_pct ?? null,
        accelG: payload.accel_g ?? null,
        tempC: payload.temp_c ?? null,
        rssiDbm: payload.rssi_dbm ?? null,
        snrDb: payload.snr_db ?? null,
        frequencyMhz: payload.frequency_mhz ?? null,
        sos: Boolean(payload.sos),
        anomalies: payload.sos ? ['Wearable SOS trigger activated'] : [],
        rawSource: 'browser_hardware',
      },
      ...wearablePackets,
    ].slice(0, 30);
    if (tab === 'devices') render();
  }
}

/* ---------- Devices View (Wearable Telemetry Dark Suite) ---------- */
function devicesView() {
  const hw = hardwareSupport();
  const latestPkt = wearablePackets[0];
  const activeAlerts = wearablePackets.filter((p) => p.anomalies?.length).slice(0, 3);
  const anyConnected = isBleConnected() || isSerialConnected() || isLanWsConnected();

  const ringCanvas = h('canvas', { role: 'img', 'aria-label': 'Wearable sensing session ring' });
  const hrWave = h('canvas', { role: 'img', 'aria-label': 'Heart rate waveform' });
  const spo2Wave = h('canvas', { role: 'img', 'aria-label': 'SpO2 plethysmogram' });
  const accelWave = h('canvas', { role: 'img', 'aria-label': 'Motion accelerometer trace' });
  const tempWave = h('canvas', { role: 'img', 'aria-label': 'RF / Skin temperature trace' });

  requestAnimationFrame(() => {
    if (ringCanvas.isConnected) {
      drawSensingRing(
        ringCanvas,
        anyConnected || wearablePackets.length > 0,
        anyConnected ? 'ACTIVE' : wearablePackets.length ? 'WEBHOOK' : 'IDLE',
        anyConnected ? 'Live Hardware' : `${wearableDevices.length} Registered`,
        anyConnected ? '#10b981' : '#38bdf8',
      );
    }
    if (hrWave.isConnected) drawVitalWaveform(hrWave, '#f43f5e', 'ecg', 0.1);
    if (spo2Wave.isConnected) drawVitalWaveform(spo2Wave, '#22d3ee', 'spo2', 0.3);
    if (accelWave.isConnected) drawVitalWaveform(accelWave, '#60a5fa', 'wave', 0.5);
    if (tempWave.isConnected) drawVitalWaveform(tempWave, '#10b981', 'wave', 0.8);
  });

  const out = [
    card(
      'Wearable medical device integration',
      'span-12 warn',
      h('div', { class: 'spread' },
        h('p', { style: 'margin:0;flex:1' }, 'Connect wearables directly over Bluetooth (BLE GATT), USB Serial LoRa / sub-GHz RF receivers, local Wi-Fi WebSockets, or Internet / LoRaWAN HTTP webhooks. Threshold alerts are screening aids only — not a medical diagnosis.'),
        h('label', { class: 'choice', style: 'margin:0' },
          h('input', {
            type: 'checkbox',
            checked: autoLogWearableSos,
            onchange: (e) => { autoLogWearableSos = e.target.checked; },
          }),
          h('span', {}, 'Auto-post SOS alert to diary'),
        ),
      ),
    ),
    card(
      'Session status',
      'span-4 obsidian',
      h('div', { style: 'display:grid;place-items:center;padding:8px 0' }, ringCanvas),
      h('div', { class: 'meta-line mono', style: 'justify-content:center' },
        `BLE: ${isBleConnected() ? 'ON' : 'OFF'} · RF: ${isSerialConnected() ? 'ON' : 'OFF'} · WS: ${isLanWsConnected() ? 'ON' : 'OFF'}`,
      ),
    ),
    card(
      'Live biometric vitals',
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
          h('span', { class: 'meta-line' }, 'Motion / Accel'),
          accelWave,
          h('div', { class: 'vital-num' }, latestPkt?.accelG != null ? `${latestPkt.accelG} g` : '– g'),
        ),
        h('div', { class: 'vital-tile' },
          h('span', { class: 'meta-line' }, 'Temp / RF Signal'),
          tempWave,
          h('div', { class: 'vital-num' },
            latestPkt?.tempC != null
              ? `${latestPkt.tempC} °C`
              : latestPkt?.rssiDbm != null
                ? `${latestPkt.rssiDbm} dBm`
                : '–',
          ),
        ),
      ),
      h('div', { class: 'meta-line mono' },
        latestPkt
          ? `Last packet: ${latestPkt.deviceName} (${latestPkt.transport.toUpperCase()}) · ${when(latestPkt.receivedAt)}`
          : 'Waiting for first packet from BLE, USB LoRa/RF, WebSocket, or webhook.',
      ),
    ),
  ];

  for (const a of activeAlerts) {
    out.push(
      card(
        `Wearable screening flag · ${a.deviceName} (${a.transport.toUpperCase()})`,
        'span-12 alert',
        h('p', {}, `${when(a.receivedAt)}: ${a.anomalies.join(' · ')}`),
        data?.role === 'patient' &&
          h('div', { class: 'row' },
            h('button', {
              type: 'button',
              class: 'primary',
              onclick: () =>
                saveRecord(
                  'seizure',
                  {
                    duration_seconds: null,
                    awareness: 'unknown',
                    description: `Logged from wearable screening flag (${a.transport}): ${a.anomalies.join(', ')}`,
                  },
                  new Date(a.receivedAt),
                ),
            }, 'Log event to diary'),
            h('button', {
              type: 'button',
              class: 'sos',
              onclick: () => saveRecord('alert', { message: `Wearable alert (${a.deviceName}): ${a.anomalies.join(', ')}` }, new Date()),
            }, 'Post help alert'),
          ),
      ),
    );
  }

  out.push(
    card(
      'Bluetooth (BLE GATT)',
      'span-4',
      h('p', { class: 'muted' }, hw.bluetooth
        ? 'Supports standard BLE Heart Rate (0x180D) and Nordic UART streams (HR, SpO2, Accel G, Temp).'
        : 'Web Bluetooth unavailable in this browser/iframe context (requires Chromium over HTTPS/localhost).'),
      h('p', {}, 'Status: ', h('strong', { class: 'mono' }, isBleConnected() ? `Connected (${bleLabel})` : 'Disconnected')),
      !isBleConnected()
        ? h('button', {
            type: 'button',
            class: 'primary',
            disabled: !hw.bluetooth,
            onclick: async () => {
              try {
                const res = await connectBleWearable(
                  (pkt) => forwardHardwareTelemetry(pkt),
                  () => {
                    bleLabel = null;
                    toast('Bluetooth wearable disconnected.');
                    render();
                  },
                );
                bleLabel = res.name;
                toast(`Connected to ${res.name}`);
                render();
              } catch (err) {
                toast(err?.message || 'Bluetooth connection failed.');
              }
            },
          }, 'Scan & connect BLE')
        : h('button', {
            type: 'button',
            onclick: () => {
              disconnectBleWearable();
              bleLabel = null;
              render();
            },
          }, 'Disconnect BLE'),
    ),
  );

  let serialBaud = '115200';
  let serialKind = 'lora';
  out.push(
    card(
      'LoRa & RF Radio (USB)',
      'span-4',
      h('p', { class: 'muted' }, hw.serial
        ? 'Connect USB LoRa (433/868/915 MHz) or sub-GHz RF receivers (Meshtastic, SX127x/SX1262).'
        : 'Web Serial unavailable here. Use the LoRaWAN HTTP webhook below for TTN/ChirpStack gateways.'),
      h('p', {}, 'Status: ', h('strong', { class: 'mono' }, isSerialConnected() ? `Connected (${serialLabel})` : 'Disconnected')),
      !isSerialConnected()
        ? [
            h('div', { class: 'row' },
              h('select', { class: 'auto', 'aria-label': 'Radio protocol', onchange: (e) => { serialKind = e.target.value; } },
                [['lora', 'LoRa (433/868/915)'], ['radio', 'Sub-GHz RF']].map(([v, t]) => h('option', { value: v }, t)),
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
                      toast('Serial radio gateway disconnected.');
                      render();
                    },
                  );
                  serialLabel = `${serialKind.toUpperCase()} @ ${res.baudRate}`;
                  toast(`Serial radio connected (${serialLabel})`);
                  render();
                } catch (err) {
                  toast(err?.message || 'Serial radio connection failed.');
                }
              },
            }, 'Connect USB LoRa / RF'),
          ]
        : h('button', {
            type: 'button',
            onclick: async () => {
              await disconnectSerialGateway();
              serialLabel = null;
              render();
            },
          }, 'Disconnect USB radio'),
    ),
  );

  out.push(
    card(
      'Wi-Fi WebSocket Stream',
      'span-4',
      h('p', { class: 'muted' }, 'Direct stream from an ESP32 or companion wearable over local Wi-Fi (e.g. ws://192.168.1.42:81).'),
      h('p', {}, 'Status: ', h('strong', { class: 'mono' }, isLanWsConnected() ? 'Connected' : lanWsStatus)),
      !isLanWsConnected()
        ? form(
            [field('WebSocket URL', 'wsUrl', { placeholder: 'ws://192.168.1.42:81', required: true })],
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

  out.push(
    card(
      'Register Wi-Fi, Internet, or LoRaWAN gateway',
      'span-12',
      h('p', { class: 'muted' }, 'Register a wearable or LoRaWAN bridge (The Things Network, ChirpStack, ESP32, or mobile companion) to generate an authenticated HTTPS webhook endpoint.'),
      form(
        [
          field('Device name', 'name', { placeholder: 'Wristband ESP32 / LoRa Node 1', required: true }),
          select('Transport', 'transport', [
            ['wifi', 'Wi-Fi (HTTP / MQTT bridge)'],
            ['internet', 'Internet / Cellular / Cloud Webhook'],
            ['lora', 'LoRa / LoRaWAN Gateway (TTN / ChirpStack)'],
            ['radio', 'RF Radio Bridge (433 / 868 / 915 MHz)'],
            ['bluetooth', 'Bluetooth Companion Relay'],
          ]),
          field('Radio frequency in MHz (optional)', 'frequency_mhz', { type: 'number', step: '0.1', placeholder: '868.1' }),
          field('Hardware ID / DevEUI (optional)', 'dev_eui', { placeholder: '70B3D57ED0050001' }),
        ],
        'Register device & generate token',
        async (v, f) => {
          const res = await fetch('/api/v1/devices', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-NS': '1' },
            body: JSON.stringify({
              name: v.name,
              transport: v.transport,
              frequency_mhz: v.frequency_mhz ? Number(v.frequency_mhz) : null,
              dev_eui: v.dev_eui || null,
            }),
          });
          const outJson = await res.json().catch(() => ({}));
          if (!res.ok) return toast(outJson.error || 'Could not register device.');
          latestDeviceSecret = outJson;
          f.reset();
          toast('Device registered. Save the ingest token shown below.');
          render();
        },
      ),
      latestDeviceSecret &&
        card(
          `Ingest credentials for ${latestDeviceSecret.device.name}`,
          'span-12 ok',
          h('p', {}, 'POST JSON packets (including TTN LoRaWAN uplink_message.decoded_payload) to:'),
          h('pre', { class: 'pre' }, `${latestDeviceSecret.webhook_url}\nHeader: X-Device-Token: ${latestDeviceSecret.device.ingestToken}\nBody example: {"heart_rate_bpm":84,"spo2_pct":98,"accel_g":1.05,"rssi_dbm":-74,"snr_db":9.2,"sos":false}`),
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
                h('strong', {}, `${d.name} · ${d.transport.toUpperCase()}`),
                h('span', { class: 'meta-line mono' }, d.lastSeenAt ? `Last packet ${when(d.lastSeenAt)}` : 'Waiting for packets'),
              ),
              h('div', { class: 'muted mono' }, `Token: ${d.tokenPreview}${d.frequencyMhz ? ` · ${d.frequencyMhz} MHz` : ''}${d.devEui ? ` · ID ${d.devEui}` : ''}`),
              h('div', { class: 'row', style: 'margin-top:8px' },
                h('button', {
                  type: 'button',
                  onclick: async () => {
                    await fetch('/api/v1/devices/telemetry', {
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
                        frequency_mhz: d.frequencyMhz,
                        sos: false,
                      }),
                    });
                    toast('Sent test HTTP packet to webhook.');
                  },
                }, 'Send test packet'),
                h('button', {
                  type: 'button',
                  onclick: async () => {
                    await fetch(`/api/v1/devices/${d.id}`, { method: 'DELETE', headers: { 'X-NS': '1' } });
                    wearableDevices = wearableDevices.filter((x) => x.id !== d.id);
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
      'Telemetry packet log',
      'span-12',
      wearablePackets.length > 0
        ? h(
            'ul',
            { class: 'list' },
            wearablePackets.slice(0, 10).map((p) =>
              h(
                'li',
                {},
                h('strong', {}, `${p.deviceName} (${p.transport.toUpperCase()}) · ${when(p.receivedAt)}`),
                h(
                  'div',
                  { class: 'muted mono' },
                  [
                    p.heartRateBpm != null && `HR ${p.heartRateBpm} bpm`,
                    p.spo2Pct != null && `SpO2 ${p.spo2Pct}%`,
                    p.accelG != null && `Accel ${p.accelG} g`,
                    p.rssiDbm != null && `RSSI ${p.rssiDbm} dBm`,
                    p.snrDb != null && `SNR ${p.snrDb} dB`,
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

function drawTraces(canvas, channels, names, seconds) {
  const w = (canvas.width = Math.max(260, canvas.clientWidth) * devicePixelRatio);
  const lane = 46 * devicePixelRatio;
  canvas.height = lane * channels.length + 22 * devicePixelRatio;
  canvas.style.height = canvas.height / devicePixelRatio + 'px';
  const c = canvas.getContext('2d');
  c.font = `${11 * devicePixelRatio}px "JetBrains Mono", monospace`;
  const scale = Math.max(
    1e-9,
    ...channels.flatMap((x) => {
      const m = x.reduce((a, b) => a + b, 0) / x.length;
      return x.map((v) => Math.abs(v - m));
    }),
  );
  channels.forEach((x, i) => {
    const mid = lane * (i + 0.5);
    const mean = x.reduce((a, b) => a + b, 0) / x.length;
    c.strokeStyle = i % 2 === 0 ? '#22d3ee' : '#10b981';
    c.lineWidth = 1.6 * devicePixelRatio;
    c.beginPath();
    x.forEach((v, j) => c.lineTo((j / (x.length - 1)) * w, mid - ((v - mean) / scale) * lane * 0.46));
    c.stroke();
    c.fillStyle = '#e2e8f0';
    c.fillText(names[i], 8, mid - lane * 0.28);
  });
  c.fillStyle = '#94a3b8';
  c.fillText('0 s', 8, canvas.height - 6);
  c.fillText(`${seconds} s · ±${Math.round(scale)} µV`, w - 165 * devicePixelRatio, canvas.height - 6);
}

/* ---------- EEG View (EEG Live Detection × Acme HFO Visualizer) ---------- */
function eegView() {
  const eegs = of('eeg');
  const latestEeg = eegs[0] || null;
  const latestChannels = latestEeg?.body?.channels || [];

  const avgBand = (k, def) => {
    if (!latestChannels.length) return def;
    const v = latestChannels.map((c) => c.relative_band_power?.[k]).filter((x) => typeof x === 'number');
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : def;
  };

  const slowTopo = h('canvas', { role: 'img', 'aria-label': 'Slow band topomap' });
  const alphaTopo = h('canvas', { role: 'img', 'aria-label': 'Alpha band topomap' });
  const fastTopo = h('canvas', { role: 'img', 'aria-label': 'Fast band topomap' });
  const demoCanvas = h('canvas', { class: 'plot-canvas', role: 'img', 'aria-label': 'Simulated waveforms, not real brain activity' });

  requestAnimationFrame(() => {
    if (slowTopo.isConnected) drawTopomapMini(slowTopo, 'P(f) 0–8 Hz', 'Delta/Theta', Math.min(1, avgBand('delta', 0.2) + avgBand('theta', 0.2)));
    if (alphaTopo.isConnected) drawTopomapMini(alphaTopo, 'P(f) 8–13 Hz', 'Alpha', avgBand('alpha', 0.35));
    if (fastTopo.isConnected) drawTopomapMini(fastTopo, 'P(f) 13–40 Hz', 'Beta/Gamma', Math.min(1, avgBand('beta', 0.25) + avgBand('gamma', 0.15)));
  });

  const out = [
    buildBrainObservatoryCard({
      title: '3D Cortical EEG Mapping & Topomaps',
      spanClass: 'span-7',
      riskLevel: latestChannels.some((c) => c.screening_flags?.length) ? 0.72 : 0.26,
      eegRecord: latestEeg,
    }),
    card(
      'Signal Viewer & Band Topomaps',
      'span-5',
      h('div', { class: 'topomap-row' }, slowTopo, alphaTopo, fastTopo),
      h('p', { class: 'muted' }, 'Simulated EEG oscilloscope (computer-generated demo, never saved):'),
      h(
        'button',
        {
          type: 'button',
          class: 'primary',
          onclick: () => {
            if (demo) {
              clearInterval(demo);
              demo = null;
              return;
            }
            let t = 0;
            const ch = [10, 6, 20, 3];
            demo = setInterval(() => {
              if (!demoCanvas.isConnected) {
                clearInterval(demo);
                demo = null;
                return;
              }
              t += 0.1;
              drawTraces(
                demoCanvas,
                ch.map((f, k) => Array.from({ length: 600 }, (_, j) => 20 * Math.sin(2 * Math.PI * f * (t + j / 150) + k) + 12 * (Math.random() - 0.5))),
                ['SIM 1', 'SIM 2', 'SIM 3', 'SIM 4'],
                4,
              );
            }, 100);
          },
        },
        'Start / stop simulated stream',
      ),
      demoCanvas,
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
            onclick: () => {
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
              const blob = new Blob([rows.join('\n')], { type: 'text/csv' });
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
    const canvas = h('canvas', { class: 'plot-canvas', role: 'img', 'aria-label': 'Imported EEG traces' });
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
        canvas,
        h('h3', {}, 'Spectral band power & transient screening (for clinician review)'),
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
                  h('td', {}, c.relative_band_power ? String(c.relative_band_power[k]) : '–'),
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
    if (b.preview?.channels?.length) {
      requestAnimationFrame(() =>
        canvas.isConnected && drawTraces(canvas, b.preview.channels, (b.channels || []).map((c) => c.name), b.preview.seconds),
      );
    }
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
  return [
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
              if (!timerStart) return;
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

  return out;
}

// Preserve form drafts across redraws
function drafts() {
  const out = [];
  for (const f of $app.querySelectorAll('form:not([data-busy])'))
    for (const el of f.querySelectorAll('input:not([type=file]), textarea, select'))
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
            confirmActionButton('Ask for help', 'Confirm help alert', 'sos', () =>
              saveRecord('alert', { message: 'I need help.' }, new Date()),
            ),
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
      data && alerts(),
      content,
    ),
  );

  for (const el of $app.querySelectorAll('form input:not([type=file]), form textarea, form select')) {
    const key = `${tab}|${pid}|${el.form.querySelector('[type=submit]')?.textContent}|${el.name}`;
    if (keep.has(key)) {
      el.value = keep.get(key);
      if (el.name === focused) el.focus();
    }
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
  }
}

addEventListener('online', () => {
  if (fbUser && profile) {
    flushQueue().then(refresh);
  }
});

setInterval(() => {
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
      }
      if (tab === 'devices' || tab === 'home') render();
    });
  } catch {}
}

startWearableStream();
boot();
