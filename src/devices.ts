import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Response } from 'express';

export type TransportKind = 'bluetooth' | 'lora' | 'radio' | 'wifi' | 'sim' | 'internet';
export type DeviceCategory =
  | 'eeg_headband'
  | 'smartwatch'
  | 'chest_patch'
  | 'pacemaker'
  | 'cardiac_monitor'
  | 'bed_radar'
  | 'lora_node'
  | 'sim_tracker'
  | 'rf_beacon'
  | 'custom';

export interface WearableDevice {
  id: string;
  name: string;
  transport: TransportKind;
  category: DeviceCategory;
  protocol: string | null;
  ingestToken: string;
  frequencyMhz: number | null;
  devEui: string | null;
  simIccid: string | null;
  simApn: string | null;
  simCarrier: string | null;
  networkTech: string | null;
  createdAt: string;
  lastSeenAt: string | null;
  lastPacket: TelemetryPacket | null;
}

export interface TelemetryPacket {
  id: string;
  deviceId: string;
  deviceName: string;
  transport: TransportKind;
  category: DeviceCategory;
  receivedAt: string;
  heartRateBpm: number | null;
  spo2Pct: number | null;
  accelG: number | null;
  tempC: number | null;
  batteryPct: number | null;
  rssiDbm: number | null;
  snrDb: number | null;
  rsrpDbm: number | null;
  frequencyMhz: number | null;
  networkTech: string | null;
  cellId: string | null;
  eegAlphaPct: number | null;
  eegDominantHz: number | null;
  lat: number | null;
  lon: number | null;
  ecgRhythm: string | null;
  pacemakerMode: string | null;
  pacingPct: number | null;
  leadImpedanceOhm: number | null;
  pacemakerBatteryPct: number | null;
  shockDelivered: boolean;
  captureLoss: boolean;
  fallDetected: boolean;
  posture: string | null;
  sos: boolean;
  severity: 'nominal' | 'warning' | 'lethal';
  autoSosReasons: string[];
  anomalies: string[];
  rawSource: string;
}

const PERSIST_PATH = path.join(process.cwd(), '.ns-devices.json');

function parseKeyValueString(rawText: string): Record<string, unknown> {
  const trimmed = rawText.trim();
  if (!trimmed) return {};
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {}
  }
  const obj: Record<string, unknown> = {};
  const csqMatch = /\+CSQ:\s*(\d{1,2})/i.exec(trimmed);
  if (csqMatch) {
    const csq = Number(csqMatch[1]);
    if (csq >= 0 && csq <= 31) {
      obj.rssi_dbm = -113 + 2 * csq;
      obj.network_tech = obj.network_tech || 'Cellular SIM';
    }
  }
  const gnssMatch = /\+CGNSINF:\s*\d,\d,[^,]*,(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(trimmed);
  if (gnssMatch) {
    obj.lat = Number(gnssMatch[1]);
    obj.lon = Number(gnssMatch[2]);
  }
  for (const part of trimmed.split(/[,\s;]+/)) {
    const [rawK, rawV] = part.split(/[:=]/);
    if (!rawK || rawV === undefined) continue;
    const k = rawK.trim().toLowerCase();
    const v = rawV.trim();
    if (k === 'hr' || k === 'bpm') obj.heart_rate_bpm = Number(v);
    else if (k === 'spo2') obj.spo2_pct = Number(v);
    else if (k === 'accel' || k === 'g') obj.accel_g = Number(v);
    else if (k === 'temp') obj.temp_c = Number(v);
    else if (k === 'bat' || k === 'battery') obj.battery_pct = Number(v);
    else if (k === 'rssi') obj.rssi_dbm = Number(v);
    else if (k === 'snr') obj.snr_db = Number(v);
    else if (k === 'rsrp') obj.rsrp_dbm = Number(v);
    else if (k === 'freq') obj.frequency_mhz = Number(v);
    else if (k === 'tech' || k === 'rat') obj.network_tech = v;
    else if (k === 'cell' || k === 'cid') obj.cell_id = v;
    else if (k === 'lat') obj.lat = Number(v);
    else if (k === 'lon' || k === 'lng') obj.lon = Number(v);
    else if (k === 'alpha') obj.eeg_alpha_pct = Number(v);
    else if (k === 'hz') obj.eeg_dominant_hz = Number(v);
    else if (k === 'rhythm' || k === 'ecg') obj.ecg_rhythm = v.toLowerCase();
    else if (k === 'pm_mode' || k === 'mode') obj.pacemaker_mode = v.toUpperCase();
    else if (k === 'pacing') obj.pacing_pct = Number(v);
    else if (k === 'imp' || k === 'impedance') obj.lead_impedance_ohm = Number(v);
    else if (k === 'pm_bat') obj.pacemaker_battery_pct = Number(v);
    else if (k === 'shock') obj.shock_delivered = v === '1' || v.toLowerCase() === 'true';
    else if (k === 'capture_loss' || k === 'caploss') obj.capture_loss = v === '1' || v.toLowerCase() === 'true';
    else if (k === 'fall' || k === 'collapse' || k === 'impact') obj.fall_detected = v === '1' || v.toLowerCase() === 'true';
    else if (k === 'posture') obj.posture = v.toLowerCase();
    else if (k === 'sos' || k === 'panic') obj.sos = v === '1' || v.toLowerCase() === 'true';
  }
  return obj;
}

function normalizeTransport(raw: unknown, fallback: TransportKind = 'wifi'): TransportKind {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'bluetooth' || s === 'ble') return 'bluetooth';
  if (s === 'lora' || s === 'lorawan') return 'lora';
  if (s === 'radio' || s === 'rf' || s === 'subghz' || s === 'sdr') return 'radio';
  if (s === 'sim' || s === 'cellular' || s === 'lte' || s === 'lte-m' || s === 'nb-iot' || s === '4g' || s === '5g' || s === 'gsm') {
    return 'sim';
  }
  if (s === 'wifi' || s === 'wi-fi' || s === 'lan') return 'wifi';
  if (s === 'internet' || s === 'cloud' || s === 'https' || s === 'mqtt') return 'internet';
  return fallback;
}

class DeviceHub {
  private devices = new Map<string, WearableDevice>();
  private tokens = new Map<string, string>(); // token -> deviceId
  private packets: TelemetryPacket[] = [];
  private sseClients = new Set<Response>();

  constructor() {
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(PERSIST_PATH)) return;
      const raw = JSON.parse(fs.readFileSync(PERSIST_PATH, 'utf8'));
      if (Array.isArray(raw?.devices)) {
        for (const d of raw.devices as WearableDevice[]) {
          if (d?.id && d?.ingestToken) {
            this.devices.set(d.id, d);
            this.tokens.set(d.ingestToken, d.id);
          }
        }
      }
      if (Array.isArray(raw?.packets)) {
        this.packets = (raw.packets as TelemetryPacket[]).slice(0, 60);
      }
    } catch {}
  }

  private saveToDisk(): void {
    try {
      const payload = {
        devices: Array.from(this.devices.values()),
        packets: this.packets.slice(0, 60),
      };
      fs.writeFileSync(PERSIST_PATH, JSON.stringify(payload, null, 2), 'utf8');
    } catch {}
  }

  listDevices(): Array<Omit<WearableDevice, 'ingestToken'> & { tokenPreview: string }> {
    return Array.from(this.devices.values()).map((d) => ({
      id: d.id,
      name: d.name,
      transport: d.transport,
      category: d.category || 'custom',
      protocol: d.protocol ?? null,
      frequencyMhz: d.frequencyMhz,
      devEui: d.devEui,
      simIccid: d.simIccid ?? null,
      simApn: d.simApn ?? null,
      simCarrier: d.simCarrier ?? null,
      networkTech: d.networkTech ?? null,
      createdAt: d.createdAt,
      lastSeenAt: d.lastSeenAt,
      lastPacket: d.lastPacket,
      tokenPreview: d.ingestToken.slice(0, 8) + '…',
    }));
  }

  getRecentPackets(limit = 30): TelemetryPacket[] {
    return this.packets.slice(0, limit);
  }

  registerDevice(input: {
    name: string;
    transport: TransportKind;
    category?: DeviceCategory;
    protocol?: string | null;
    frequencyMhz?: number | null;
    devEui?: string | null;
    simIccid?: string | null;
    simApn?: string | null;
    simCarrier?: string | null;
    networkTech?: string | null;
  }): WearableDevice {
    const id = `dev_${crypto.randomBytes(6).toString('hex')}`;
    const ingestToken = `nsdev_${crypto.randomBytes(16).toString('hex')}`;
    const dev: WearableDevice = {
      id,
      name: input.name.trim().slice(0, 80),
      transport: input.transport,
      category: input.category ?? 'custom',
      protocol: input.protocol?.trim().slice(0, 48) || null,
      ingestToken,
      frequencyMhz: input.frequencyMhz ?? null,
      devEui: input.devEui?.trim().slice(0, 64) || null,
      simIccid: input.simIccid?.trim().slice(0, 32) || null,
      simApn: input.simApn?.trim().slice(0, 64) || null,
      simCarrier: input.simCarrier?.trim().slice(0, 48) || null,
      networkTech: input.networkTech?.trim().slice(0, 32) || null,
      createdAt: new Date().toISOString(),
      lastSeenAt: null,
      lastPacket: null,
    };
    this.devices.set(id, dev);
    this.tokens.set(ingestToken, id);
    this.saveToDisk();
    this.broadcast('devices', { devices: this.listDevices() });
    return dev;
  }

  deleteDevice(id: string): boolean {
    const dev = this.devices.get(id);
    if (!dev) return false;
    this.tokens.delete(dev.ingestToken);
    this.devices.delete(id);
    this.saveToDisk();
    this.broadcast('devices', { devices: this.listDevices() });
    return true;
  }

  findByToken(token: string): WearableDevice | undefined {
    const id = this.tokens.get(token);
    return id ? this.devices.get(id) : undefined;
  }

  findById(id: string): WearableDevice | undefined {
    return this.devices.get(id);
  }

  ingestTelemetry(
    device: WearableDevice | null,
    raw: Record<string, unknown>,
    sourceLabel = 'http',
    defaultTransport: TransportKind = 'wifi',
  ): TelemetryPacket {
    const parsedRawFrame = typeof raw.raw_frame === 'string' ? parseKeyValueString(raw.raw_frame) : {};

    // Support TTN LoRaWAN v3, ChirpStack, cellular SIM wrappers, and flat JSON/KV
    const uplink = (raw.uplink_message as Record<string, unknown> | undefined) ?? undefined;
    const simWrapper = (raw.telemetry as Record<string, unknown> | undefined) ?? (raw.data as Record<string, unknown> | undefined);
    const decoded: Record<string, unknown> = {
      ...parsedRawFrame,
      ...(simWrapper && typeof simWrapper === 'object' && !Array.isArray(simWrapper) ? simWrapper : {}),
      ...((uplink?.decoded_payload as Record<string, unknown> | undefined) ??
        (raw.decoded_payload as Record<string, unknown> | undefined) ??
        (raw.object as Record<string, unknown> | undefined) ??
        raw),
    };

    const rxMeta = Array.isArray(uplink?.rx_metadata)
      ? (uplink?.rx_metadata[0] as Record<string, unknown> | undefined)
      : Array.isArray(raw.rxInfo)
        ? (raw.rxInfo[0] as Record<string, unknown> | undefined)
        : undefined;
    const radioSettings =
      (uplink?.settings as Record<string, unknown> | undefined) ??
      (raw.txInfo as Record<string, unknown> | undefined) ??
      undefined;

    const num = (v: unknown): number | null => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    };

    const heartRateBpm = num(decoded.heart_rate_bpm ?? decoded.heartRateBpm ?? decoded.hr ?? decoded.bpm);
    const spo2Pct = num(decoded.spo2_pct ?? decoded.spo2 ?? decoded.SpO2);
    const accelG = num(decoded.accel_g ?? decoded.accelG ?? decoded.motion_g);
    const tempC = num(decoded.temp_c ?? decoded.tempC ?? decoded.temperature);
    const batteryPct = num(decoded.battery_pct ?? decoded.battery ?? decoded.bat);
    const rssiDbm = num(decoded.rssi_dbm ?? raw.rssi_dbm ?? raw.rssi ?? rxMeta?.rssi);
    const snrDb = num(decoded.snr_db ?? raw.snr_db ?? raw.snr ?? rxMeta?.snr ?? rxMeta?.loRaSNR);
    const rsrpDbm = num(decoded.rsrp_dbm ?? raw.rsrp_dbm ?? raw.rsrp);
    const rawFreq = num(decoded.frequency_mhz ?? raw.frequency_mhz ?? raw.freq_mhz ?? radioSettings?.frequency);
    const frequencyMhz =
      rawFreq !== null && rawFreq > 1e6 ? Math.round((rawFreq / 1e6) * 1000) / 1000 : rawFreq;
    const eegAlphaPct = num(decoded.eeg_alpha_pct ?? decoded.alpha_pct);
    const eegDominantHz = num(decoded.eeg_dominant_hz ?? decoded.dominant_hz);
    const lat = num(decoded.lat ?? raw.lat ?? decoded.latitude);
    const lon = num(decoded.lon ?? raw.lon ?? decoded.lng ?? decoded.longitude);
    const ecgRhythmRaw = decoded.ecg_rhythm ?? decoded.rhythm ?? decoded.ecg ?? null;
    const ecgRhythm = ecgRhythmRaw ? String(ecgRhythmRaw).trim().toLowerCase().slice(0, 48) : null;
    const pacemakerModeRaw = decoded.pacemaker_mode ?? decoded.pm_mode ?? null;
    const pacemakerMode = pacemakerModeRaw ? String(pacemakerModeRaw).trim().toUpperCase().slice(0, 24) : null;
    const pacingPct = num(decoded.pacing_pct ?? decoded.pacing);
    const leadImpedanceOhm = num(decoded.lead_impedance_ohm ?? decoded.impedance ?? decoded.imp);
    const pacemakerBatteryPct = num(decoded.pacemaker_battery_pct ?? decoded.pm_bat);
    const shockDelivered = Boolean(decoded.shock_delivered ?? decoded.shock ?? false);
    const captureLoss = Boolean(decoded.capture_loss ?? decoded.caploss ?? false);
    const postureRaw = decoded.posture ?? null;
    const posture = postureRaw ? String(postureRaw).trim().toLowerCase().slice(0, 24) : null;
    const explicitFall = Boolean(
      decoded.fall_detected ?? decoded.fall ?? decoded.collapse ?? decoded.collapse_detected ?? false,
    );
    const impactCollapse =
      accelG !== null &&
      (accelG >= 3.5 || (accelG >= 3.0 && (posture === 'fallen' || posture === 'prone' || posture === 'supine')));
    const fallDetected = explicitFall || impactCollapse;
    const sos = Boolean(decoded.sos ?? decoded.panic ?? decoded.emergency);

    const networkTechRaw = decoded.network_tech ?? raw.network_tech ?? raw.rat ?? device?.networkTech ?? null;
    const networkTech = networkTechRaw ? String(networkTechRaw).slice(0, 32) : null;
    const cellIdRaw = decoded.cell_id ?? raw.cell_id ?? raw.cid ?? null;
    const cellId = cellIdRaw ? String(cellIdRaw).slice(0, 48) : null;

    const autoSosReasons: string[] = [];
    const warnings: string[] = [];

    if (sos) autoSosReasons.push('Hardware SOS panic trigger activated');
    if (fallDetected) {
      autoSosReasons.push(
        accelG !== null
          ? `Collapse / fall detected (${accelG} g${posture ? `, posture: ${posture}` : ''})`
          : `Collapse / fall detected${posture ? ` (${posture})` : ''}`,
      );
    }
    if (heartRateBpm !== null && heartRateBpm <= 35) {
      autoSosReasons.push(`Critical bradycardia / asystole (${heartRateBpm} bpm)`);
    } else if (heartRateBpm !== null && heartRateBpm <= 45) {
      warnings.push(`Low heart rate (${heartRateBpm} bpm)`);
    }
    if (heartRateBpm !== null && heartRateBpm >= 180) {
      autoSosReasons.push(`Critical tachycardia / ventricular rate (${heartRateBpm} bpm)`);
    } else if (heartRateBpm !== null && heartRateBpm >= 130) {
      warnings.push(`Elevated heart rate (${heartRateBpm} bpm)`);
    }
    if (spo2Pct !== null && spo2Pct <= 82) {
      autoSosReasons.push(`Critical hypoxia (SpO2 ${spo2Pct}%)`);
    } else if (spo2Pct !== null && spo2Pct < 90) {
      warnings.push(`Low SpO2 (${spo2Pct}%)`);
    }

    const lethalRhythms = new Set(['vfib', 'vtach', 'asystole', 'loss_of_capture', 'paced_failure', 'complete_heart_block', 'st_elevation']);
    const warnRhythms = new Set(['afib', 'svt', 'bradycardia', 'pvc_cluster', 'arrhythmia']);
    if (ecgRhythm && lethalRhythms.has(ecgRhythm)) {
      autoSosReasons.push(`Life-threatening cardiac rhythm (${ecgRhythm})`);
    } else if (ecgRhythm && warnRhythms.has(ecgRhythm)) {
      warnings.push(`Cardiac rhythm alert (${ecgRhythm})`);
    }

    if (shockDelivered) autoSosReasons.push('ICD / Pacemaker defibrillation shock delivered');
    if (captureLoss) autoSosReasons.push('Pacemaker loss of capture detected');
    if (leadImpedanceOhm !== null && (leadImpedanceOhm < 200 || leadImpedanceOhm > 2000)) {
      autoSosReasons.push(`Critical pacemaker lead impedance fault (${leadImpedanceOhm} Ω)`);
    }
    if (pacemakerBatteryPct !== null && pacemakerBatteryPct <= 10) {
      autoSosReasons.push(`Critical pacemaker battery depletion (${pacemakerBatteryPct}%)`);
    }

    if (!fallDetected && accelG !== null && accelG >= 2.2) {
      warnings.push(`High accelerometry burst (${accelG} g)`);
    }
    if (tempC !== null && tempC >= 38.5) {
      warnings.push(`Elevated temperature (${tempC} °C)`);
    }
    if (batteryPct !== null && batteryPct <= 15) {
      warnings.push(`Low sensor battery (${batteryPct}%)`);
    }

    const anomalies = [...autoSosReasons, ...warnings];
    const severity: 'nominal' | 'warning' | 'lethal' =
      autoSosReasons.length > 0 ? 'lethal' : warnings.length > 0 ? 'warning' : 'nominal';

    const transport = normalizeTransport(raw.transport ?? decoded.transport, device?.transport ?? defaultTransport);
    const category = (device?.category ?? decoded.category ?? raw.category ?? 'custom') as DeviceCategory;

    const packet: TelemetryPacket = {
      id: `pkt_${crypto.randomBytes(6).toString('hex')}`,
      deviceId: device?.id ?? String(raw.device_id ?? 'ad_hoc'),
      deviceName: device?.name ?? String(raw.device_name ?? 'External monitoring device'),
      transport,
      category,
      receivedAt: new Date().toISOString(),
      heartRateBpm,
      spo2Pct,
      accelG,
      tempC,
      batteryPct,
      rssiDbm,
      snrDb,
      rsrpDbm,
      frequencyMhz: frequencyMhz ?? device?.frequencyMhz ?? null,
      networkTech,
      cellId,
      eegAlphaPct,
      eegDominantHz,
      lat,
      lon,
      ecgRhythm,
      pacemakerMode,
      pacingPct,
      leadImpedanceOhm,
      pacemakerBatteryPct,
      shockDelivered,
      captureLoss,
      fallDetected,
      posture,
      sos,
      severity,
      autoSosReasons,
      anomalies,
      rawSource: sourceLabel,
    };

    if (device) {
      device.lastSeenAt = packet.receivedAt;
      device.lastPacket = packet;
    }

    this.packets.unshift(packet);
    if (this.packets.length > 60) {
      this.packets.length = 60;
    }

    this.saveToDisk();
    this.broadcast('telemetry', { packet, devices: this.listDevices() });
    return packet;
  }

  addSseClient(res: Response): void {
    this.sseClients.add(res);
    res.on('close', () => {
      this.sseClients.delete(res);
    });
  }

  private broadcast(event: string, data: unknown): void {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of this.sseClients) {
      try {
        client.write(payload);
      } catch {
        this.sseClients.delete(client);
      }
    }
  }
}

export const deviceHub = new DeviceHub();
