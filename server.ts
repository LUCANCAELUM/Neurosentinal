import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { z, ZodError, type ZodType } from 'zod';
import { deviceHub } from './src/devices.js';
import { parseCsv, previewEeg, summariseEeg } from './src/eeg.js';
import {
  GrantSchema,
  KIND_SCHEMAS,
  LoginSchema,
  NewRecordSchema,
  RegisterSchema,
  ReviewSchema,
  SafetyPlanSchema,
} from './src/models.js';
import { analysePatterns } from './src/patterns.js';
import { store, type RecordKind, type Role, type User } from './src/store.js';

const PORT = Number(process.env.PORT || 3000);
const WEB_DIR = path.join(process.cwd(), 'web');
const FIREBASE_CONFIG_PATH = path.join(process.cwd(), 'firebase-applet-config.json');
const SESSION_SECONDS = 7 * 86400;

const READ: Record<Exclude<Role, 'patient'>, Set<RecordKind>> = {
  caregiver: new Set(['seizure', 'aura', 'alert']),
  clinician: new Set(['seizure', 'aura', 'sleep', 'medication', 'dose', 'alert', 'eeg']),
};

const WRITE: Record<Role, Set<RecordKind>> = {
  patient: new Set(['seizure', 'aura', 'sleep', 'medication', 'dose', 'alert']),
  caregiver: new Set(['seizure', 'aura']),
  clinician: new Set(),
};

const ALL_KINDS = new Set<RecordKind>([
  'seizure',
  'aura',
  'sleep',
  'medication',
  'dose',
  'alert',
  'eeg',
]);

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface AuthedRequest extends Request {
  user?: User;
}

const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, '+00:00');
const digest = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

const publicUser = (u: User) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  role: u.role,
});

function parseBody<T>(schema: ZodType<T>, raw: unknown): T {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new HttpError(400, 'Expected a JSON object.');
  }
  return schema.parse(raw);
}

function requireSignedIn(req: AuthedRequest, _res: Response, next: NextFunction) {
  const token = typeof req.cookies?.ns_session === 'string' ? req.cookies.ns_session : '';
  const user = token ? store.getValidSessionUser(digest(token)) : undefined;
  if (!user) {
    return next(new HttpError(401, 'Please sign in.'));
  }
  req.user = user;
  next();
}

function requireAccess(user: User, pid: number): Role {
  if (user.id === pid && user.role === 'patient') {
    return 'patient';
  }
  if (store.hasGrant(pid, user.id)) {
    return user.role;
  }
  throw new HttpError(404, 'Not found.');
}

function ownerOnly(user: User, pid: number) {
  if (requireAccess(user, pid) !== 'patient') {
    throw new HttpError(403, 'Only the patient can do this.');
  }
}

function audit(patientId: number, user: User, action: string) {
  store.addAudit(patientId, `${user.name} (${user.role})`, action, nowIso());
}

function loadRecords(pid: number, kinds: Set<RecordKind>) {
  const rows = store.getRecordsForPatient(pid, kinds);
  const out = rows.map((r) => {
    const history = store.getReviews(r.id).map((v) => ({
      label: v.label,
      role: v.reviewerRole,
      at: v.at,
    }));
    const clinical = history.filter((h) => h.role === 'clinician');
    const current = (clinical.length > 0 ? clinical : history).at(-1) ?? null;
    return {
      id: r.id,
      kind: r.kind,
      occurred_at: r.occurredAt,
      body: r.body,
      author_role: r.authorRole,
      label: current ? current.label : null,
      labelled_by: current ? current.role : null,
      reviews: history,
    };
  });
  return out.sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at));
}

function parseIntParam(raw: string | string[]): number {
  const str = Array.isArray(raw) ? raw[0] : raw;
  const n = Number(str);
  if (!Number.isInteger(n) || n < 1) {
    throw new HttpError(404, 'Not found.');
  }
  return n;
}

const app = express();
app.set('trust proxy', 1);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
});

const failures = new Map<string, number[]>();

app.use(express.json({ limit: '8mb' }));
app.use(cookieParser());

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
});

app.use((req, _res, next) => {
  if (req.path.startsWith('/api/') && req.method !== 'GET' && req.method !== 'HEAD') {
    const isDeviceWebhook =
      req.path.startsWith('/api/v1/devices/') &&
      (Boolean(req.get('X-Device-Token')) || Boolean(req.get('Authorization')));
    if (!isDeviceWebhook && req.get('X-NS') !== '1') {
      return next(new HttpError(403, 'Missing request header.'));
    }
  }
  next();
});

// Serve Firebase client config to zero-build frontend
app.get('/firebase-applet-config.json', (_req, res, next) => {
  if (!fs.existsSync(FIREBASE_CONFIG_PATH)) {
    return next(new HttpError(404, 'Firebase config not found.'));
  }
  res.sendFile(FIREBASE_CONFIG_PATH);
});

// Stateless EEG CSV parsing, Welch spectral analysis & signal screening
app.post('/api/v1/eeg/analyse', upload.single('file'), (req, res, next) => {
  try {
    if (!req.file) {
      throw new HttpError(400, 'Choose a CSV file.');
    }
    const rate = Number(req.body?.rate);
    if (!Number.isFinite(rate)) {
      throw new HttpError(422, 'Sampling rate must be between 100 and 2000 Hz.');
    }
    const text = req.file.buffer.toString('utf8');
    let result: Record<string, unknown>;
    try {
      const { names, data } = parseCsv(text);
      const summary = summariseEeg(names, data, rate);
      result = {
        ...summary,
        preview: previewEeg(data, rate),
        filename: (req.file.originalname || 'recording.csv').slice(0, 100),
      };
    } catch (e) {
      throw new HttpError(422, e instanceof Error ? e.message : 'Invalid CSV file.');
    }
    return res.json(result);
  } catch (err) {
    next(err);
  }
});

// Universal monitoring device management & telemetry ingestion (Bluetooth / LoRa / RF Radio / Wi-Fi / SIM Data / Internet)
const DeviceRegisterSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    transport: z.enum(['bluetooth', 'lora', 'radio', 'wifi', 'sim', 'internet']),
    category: z
      .enum([
        'eeg_headband',
        'smartwatch',
        'chest_patch',
        'pacemaker',
        'cardiac_monitor',
        'bed_radar',
        'lora_node',
        'sim_tracker',
        'rf_beacon',
        'custom',
      ])
      .optional()
      .default('custom'),
    protocol: z.string().trim().max(48).nullable().optional().default(null),
    frequency_mhz: z.number().min(1).max(6000).nullable().optional().default(null),
    dev_eui: z.string().trim().max(64).nullable().optional().default(null),
    sim_iccid: z.string().trim().max(32).nullable().optional().default(null),
    sim_apn: z.string().trim().max(64).nullable().optional().default(null),
    sim_carrier: z.string().trim().max(48).nullable().optional().default(null),
    network_tech: z.string().trim().max(32).nullable().optional().default(null),
  })
  .strict();

app.get('/api/v1/devices', (_req, res) => {
  return res.json({
    devices: deviceHub.listDevices(),
    packets: deviceHub.getRecentPackets(25),
  });
});

app.post('/api/v1/devices', (req, res, next) => {
  try {
    const d = parseBody(DeviceRegisterSchema, req.body);
    const dev = deviceHub.registerDevice({
      name: d.name,
      transport: d.transport,
      category: d.category,
      protocol: d.protocol ?? null,
      frequencyMhz: d.frequency_mhz ?? null,
      devEui: d.dev_eui ?? null,
      simIccid: d.sim_iccid ?? null,
      simApn: d.sim_apn ?? null,
      simCarrier: d.sim_carrier ?? null,
      networkTech: d.network_tech ?? null,
    });
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    const webhookPath =
      d.transport === 'lora'
        ? '/api/v1/devices/lora'
        : d.transport === 'sim'
          ? '/api/v1/devices/sim'
          : d.transport === 'radio'
            ? '/api/v1/devices/radio'
            : '/api/v1/devices/telemetry';
    return res.status(201).json({
      device: dev,
      webhook_url: `${baseUrl}${webhookPath}`,
    });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/v1/devices/:id', (req, res, next) => {
  try {
    const ok = deviceHub.deleteDevice(req.params.id);
    if (!ok) throw new HttpError(404, 'Device not found.');
    return res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

function handleTelemetryIngest(
  req: Request,
  res: Response,
  next: NextFunction,
  defaultTransport: 'bluetooth' | 'lora' | 'radio' | 'wifi' | 'sim' | 'internet' = 'wifi',
) {
  try {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpError(400, 'Expected a JSON object.');
    }
    const rawBearer = req.get('Authorization')?.replace(/^Bearer\s+/i, '').trim();
    const token = (req.get('X-Device-Token') || rawBearer || String(body.device_token || '')).trim();

    let device = token ? deviceHub.findByToken(token) : undefined;
    if (!device && body.device_id && req.get('X-NS') === '1') {
      device = deviceHub.findById(String(body.device_id));
    }

    if (token && !device) {
      throw new HttpError(401, 'Invalid device ingest token.');
    }
    if (!device && req.get('X-NS') !== '1') {
      throw new HttpError(401, 'Missing X-Device-Token or Authorization Bearer token.');
    }

    const packet = deviceHub.ingestTelemetry(
      device ?? null,
      body as Record<string, unknown>,
      req.get('X-NS') === '1' && body.source === 'browser_hardware' ? 'browser_hardware' : 'http_webhook',
      defaultTransport,
    );
    return res.status(201).json({ packet });
  } catch (err) {
    next(err);
  }
}

app.post('/api/v1/devices/telemetry', (req, res, next) => handleTelemetryIngest(req, res, next, 'wifi'));
app.post('/api/v1/devices/lora', (req, res, next) => handleTelemetryIngest(req, res, next, 'lora'));
app.post('/api/v1/devices/sim', (req, res, next) => handleTelemetryIngest(req, res, next, 'sim'));
app.post('/api/v1/devices/radio', (req, res, next) => handleTelemetryIngest(req, res, next, 'radio'));
app.post('/api/v1/devices/ingest', (req, res, next) => handleTelemetryIngest(req, res, next, 'internet'));

app.get('/api/v1/devices/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  res.write(`event: init\ndata: ${JSON.stringify({ devices: deviceHub.listDevices(), packets: deviceHub.getRecentPackets(20) })}\n\n`);
  deviceHub.addSseClient(res);
  const keepAlive = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(keepAlive);
    }
  }, 25000);
  req.on('close', () => clearInterval(keepAlive));
});

function startSession(req: Request, res: Response, userId: number, payload: unknown) {
  const token = crypto.randomBytes(32).toString('base64url');
  store.createSession(digest(token), userId, Date.now() + SESSION_SECONDS * 1000);
  const isHttps = req.secure || req.get('x-forwarded-proto') === 'https' || process.env.NS_SECURE_COOKIES === '1';
  res.cookie('ns_session', token, {
    maxAge: SESSION_SECONDS * 1000,
    httpOnly: true,
    sameSite: isHttps ? 'none' : 'lax',
    secure: isHttps,
  });
  return res.json(payload);
}

app.post('/api/v1/register', async (req, res, next) => {
  try {
    const d = parseBody(RegisterSchema, req.body);
    if (store.findUserByEmail(d.email)) {
      throw new HttpError(409, 'That email is already registered.');
    }
    const passwordHash = await bcrypt.hash(d.password, 10);
    const user = store.createUser(d.email, d.name, d.role, passwordHash);
    return startSession(req, res, user.id, { id: user.id });
  } catch (err) {
    next(err);
  }
});

app.post('/api/v1/login', async (req, res, next) => {
  try {
    const d = parseBody(LoginSchema, req.body);
    const key = `${req.ip ?? 'local'}|${d.email.toLowerCase()}`;
    const cutoff = Date.now() - 300_000;
    const recent = (failures.get(key) ?? []).filter((t) => t > cutoff);
    failures.set(key, recent);
    if (recent.length >= 5) {
      throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
    }
    const u = store.findUserByEmail(d.email);
    const ok = u ? await bcrypt.compare(d.password, u.passwordHash) : false;
    if (!u || !ok) {
      recent.push(Date.now());
      failures.set(key, recent);
      throw new HttpError(401, 'Email or password is incorrect.');
    }
    failures.delete(key);
    return startSession(req, res, u.id, { id: u.id });
  } catch (err) {
    next(err);
  }
});

app.post('/api/v1/logout', requireSignedIn, (req: AuthedRequest, res) => {
  const token = typeof req.cookies?.ns_session === 'string' ? req.cookies.ns_session : '';
  if (token) store.deleteSession(digest(token));
  const isHttps = req.secure || req.get('x-forwarded-proto') === 'https' || process.env.NS_SECURE_COOKIES === '1';
  res.clearCookie('ns_session', {
    httpOnly: true,
    sameSite: isHttps ? 'none' : 'lax',
    secure: isHttps,
  });
  return res.json({ ok: true });
});

app.get('/api/v1/me', requireSignedIn, (req: AuthedRequest, res) => {
  const u = req.user!;
  const patients =
    u.role === 'patient'
      ? [publicUser(u)]
      : store.getPatientsForMember(u.id).map(publicUser);
  return res.json({ user: publicUser(u), patients });
});

app.delete('/api/v1/me', requireSignedIn, async (req: AuthedRequest, res, next) => {
  try {
    const u = req.user!;
    const pw = typeof req.body?.password === 'string' ? req.body.password : '';
    const ok = await bcrypt.compare(pw, u.passwordHash);
    if (!ok) {
      throw new HttpError(403, 'Password is incorrect.');
    }
    store.deleteUser(u.id);
    return res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.get('/api/v1/patients/:pid/overview', requireSignedIn, (req: AuthedRequest, res, next) => {
  try {
    const pid = parseIntParam(req.params.pid);
    const u = req.user!;
    const role = requireAccess(u, pid);
    const kinds = role === 'patient' ? ALL_KINDS : READ[role];
    const records = loadRecords(pid, kinds);
    const plan = store.getSafetyPlan(pid);

    const data: Record<string, unknown> = {
      role,
      records,
      safety_plan: plan ?? { emergency_number: '112', notes: '' },
      monitoring: {
        active: false,
        reason: 'No monitoring device is connected. NeuroSentinel provides diary and EEG signal screening summaries only.',
      },
      forecast: {
        available: true,
        reason: 'Informational summary of logged diary risk factors — not a clinical seizure prediction.',
      },
    };

    if (role !== 'caregiver') {
      data.patterns = analysePatterns(
        records.filter((r) => r.kind === 'seizure'),
        records.filter((r) => r.kind === 'sleep'),
      );
    }

    if (role === 'patient') {
      data.members = store.getMembers(pid).map(publicUser);
      data.audit = store.getRecentAudits(pid, 30);
    } else {
      audit(pid, u, 'viewed records');
    }

    return res.json(data);
  } catch (err) {
    next(err);
  }
});

app.post('/api/v1/patients/:pid/records', requireSignedIn, (req: AuthedRequest, res, next) => {
  try {
    const pid = parseIntParam(req.params.pid);
    const u = req.user!;
    const role = requireAccess(u, pid);
    const d = parseBody(NewRecordSchema, req.body);

    if (!WRITE[role].has(d.kind)) {
      throw new HttpError(403, 'Your role cannot add this record.');
    }

    const cleanBody = KIND_SCHEMAS[d.kind].parse(d.body) as Record<string, unknown>;
    if (d.kind === 'dose') {
      const medId = Number(cleanBody.medication_id);
      const med = store.getRecord(pid, medId);
      if (!med || med.kind !== 'medication') {
        throw new HttpError(422, 'Unknown medication.');
      }
    }

    if (d.client_id) {
      const existing = store.findRecordByClientId(pid, d.client_id);
      if (existing) {
        return res.json({ id: existing.id, duplicate: true });
      }
    }

    const rec = store.createRecord(
      pid,
      d.kind,
      d.occurred_at,
      cleanBody,
      u.id,
      role,
      d.client_id ?? null,
    );
    audit(pid, u, `added ${d.kind}`);
    return res.status(201).json({ id: rec.id });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/v1/patients/:pid/records/:rid', requireSignedIn, (req: AuthedRequest, res, next) => {
  try {
    const pid = parseIntParam(req.params.pid);
    const rid = parseIntParam(req.params.rid);
    const u = req.user!;
    ownerOnly(u, pid);
    const row = store.getRecord(pid, rid);
    if (!row) {
      throw new HttpError(404, 'Not found.');
    }
    store.deleteRecord(rid);
    audit(pid, u, `deleted ${row.kind}`);
    return res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.post('/api/v1/patients/:pid/records/:rid/reviews', requireSignedIn, (req: AuthedRequest, res, next) => {
  try {
    const pid = parseIntParam(req.params.pid);
    const rid = parseIntParam(req.params.rid);
    const u = req.user!;
    const role = requireAccess(u, pid);
    const rec = store.getRecord(pid, rid);
    if (!rec) {
      throw new HttpError(404, 'Not found.');
    }

    const d = parseBody(ReviewSchema, req.body);
    if (rec.kind === 'alert') {
      if (d.label !== 'confirmed') {
        throw new HttpError(422, 'Alerts can only be acknowledged.');
      }
    } else if (rec.kind !== 'seizure' || role === 'caregiver') {
      throw new HttpError(403, 'Your role cannot review this record.');
    }

    store.addReview(rid, u.id, role, d.label, nowIso());
    audit(pid, u, rec.kind === 'alert' ? 'acknowledged an alert' : `labelled an event ${d.label}`);
    return res.status(201).json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.post('/api/v1/patients/:pid/members', requireSignedIn, (req: AuthedRequest, res, next) => {
  try {
    const pid = parseIntParam(req.params.pid);
    const u = req.user!;
    ownerOnly(u, pid);
    const d = parseBody(GrantSchema, req.body);
    const member = store.findUserByEmail(d.email);
    if (!member || member.role === 'patient') {
      throw new HttpError(404, 'No caregiver or clinician account uses that email.');
    }
    store.addGrant(pid, member.id);
    audit(pid, u, `gave access to ${member.name}`);
    return res.status(201).json(publicUser(member));
  } catch (err) {
    next(err);
  }
});

app.delete('/api/v1/patients/:pid/members/:mid', requireSignedIn, (req: AuthedRequest, res, next) => {
  try {
    const pid = parseIntParam(req.params.pid);
    const mid = parseIntParam(req.params.mid);
    const u = req.user!;
    ownerOnly(u, pid);
    store.removeGrant(pid, mid);
    audit(pid, u, 'removed access');
    return res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.put('/api/v1/patients/:pid/safety-plan', requireSignedIn, (req: AuthedRequest, res, next) => {
  try {
    const pid = parseIntParam(req.params.pid);
    const u = req.user!;
    ownerOnly(u, pid);
    const d = parseBody(SafetyPlanSchema, req.body);
    store.setSafetyPlan(pid, d);
    audit(pid, u, 'updated the safety plan');
    return res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.post(
  '/api/v1/patients/:pid/eeg',
  requireSignedIn,
  upload.single('file'),
  (req: AuthedRequest, res, next) => {
    try {
      const pid = parseIntParam(req.params.pid);
      const u = req.user!;
      ownerOnly(u, pid);

      if (!req.file) {
        throw new HttpError(400, 'Choose a CSV file.');
      }

      const rate = Number(req.body?.rate);
      if (!Number.isFinite(rate)) {
        throw new HttpError(422, 'Sampling rate must be between 100 and 2000 Hz.');
      }

      const text = req.file.buffer.toString('utf8');
      let result: Record<string, unknown>;
      try {
        const { names, data } = parseCsv(text);
        const summary = summariseEeg(names, data, rate);
        result = {
          ...summary,
          preview: previewEeg(data, rate),
          filename: (req.file.originalname || 'recording.csv').slice(0, 100),
        };
      } catch (e) {
        throw new HttpError(422, e instanceof Error ? e.message : 'Invalid CSV file.');
      }

      const rec = store.createRecord(pid, 'eeg', nowIso(), result, pid, 'patient', null);
      audit(pid, u, 'imported an EEG file');
      return res.status(201).json({ id: rec.id });
    } catch (err) {
      next(err);
    }
  },
);

app.get('/api/v1/patients/:pid/export', requireSignedIn, (req: AuthedRequest, res, next) => {
  try {
    const pid = parseIntParam(req.params.pid);
    const u = req.user!;
    ownerOnly(u, pid);
    const plan = store.getSafetyPlan(pid) ?? null;
    res.setHeader('Content-Disposition', 'attachment; filename=neurosentinel-export.json');
    return res.json({
      exported_at: nowIso(),
      safety_plan: plan,
      records: loadRecords(pid, ALL_KINDS),
    });
  } catch (err) {
    next(err);
  }
});

app.use('/api', (_req, _res, next) => {
  next(new HttpError(404, 'Not found.'));
});

app.use('/vendor/three', express.static(path.join(process.cwd(), 'node_modules', 'three')));
app.use('/vendor/d3', express.static(path.join(process.cwd(), 'node_modules', 'd3')));
app.use('/vendor/jspdf', express.static(path.join(process.cwd(), 'node_modules', 'jspdf')));
app.use(express.static(WEB_DIR));

app.get('/', (_req, res) => {
  res.sendFile(path.join(WEB_DIR, 'index.html'));
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ZodError) {
    const msg = err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ');
    return res.status(422).json({ error: msg });
  }
  if (err instanceof multer.MulterError) {
    const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    return res.status(status).json({ error: err.message });
  }
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message });
  }
  console.error('Unhandled error:', err);
  return res.status(500).json({ error: 'Something went wrong on the server.' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`NeuroSentinel listening on http://0.0.0.0:${PORT}`);
});
