import crypto from 'node:crypto';
import type { Response } from 'express';

export type TransportKind = 'bluetooth' | 'lora' | 'radio' | 'wifi' | 'internet';

export interface WearableDevice {
  id: string;
  name: string;
  transport: TransportKind;
  ingestToken: string;
  frequencyMhz: number | null;
  devEui: string | null;
  createdAt: string;
  lastSeenAt: string | null;
  lastPacket: TelemetryPacket | null;
}

export interface TelemetryPacket {
  id: string;
  deviceId: string;
  deviceName: string;
  transport: TransportKind;
  receivedAt: string;
  heartRateBpm: number | null;
  spo2Pct: number | null;
  accelG: number | null;
  tempC: number | null;
  batteryPct: number | null;
  rssiDbm: number | null;
  snrDb: number | null;
  frequencyMhz: number | null;
  sos: boolean;
  anomalies: string[];
  rawSource: string;
}

class DeviceHub {
  private devices = new Map<string, WearableDevice>();
  private tokens = new Map<string, string>(); // token -> deviceId
  private packets: TelemetryPacket[] = [];
  private sseClients = new Set<Response>();

  listDevices(): Array<Omit<WearableDevice, 'ingestToken'> & { tokenPreview: string }> {
    return Array.from(this.devices.values()).map((d) => ({
      id: d.id,
      name: d.name,
      transport: d.transport,
      frequencyMhz: d.frequencyMhz,
      devEui: d.devEui,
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
    frequencyMhz?: number | null;
    devEui?: string | null;
  }): WearableDevice {
    const id = `dev_${crypto.randomBytes(6).toString('hex')}`;
    const ingestToken = `nsdev_${crypto.randomBytes(16).toString('hex')}`;
    const dev: WearableDevice = {
      id,
      name: input.name.trim().slice(0, 80),
      transport: input.transport,
      ingestToken,
      frequencyMhz: input.frequencyMhz ?? null,
      devEui: input.devEui?.trim().slice(0, 64) || null,
      createdAt: new Date().toISOString(),
      lastSeenAt: null,
      lastPacket: null,
    };
    this.devices.set(id, dev);
    this.tokens.set(ingestToken, id);
    this.broadcast('devices', { devices: this.listDevices() });
    return dev;
  }

  deleteDevice(id: string): boolean {
    const dev = this.devices.get(id);
    if (!dev) return false;
    this.tokens.delete(dev.ingestToken);
    this.devices.delete(id);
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
  ): TelemetryPacket {
    // Support standard TTN LoRaWAN v3 uplink_message.decoded_payload as well as flat JSON
    const uplink = (raw.uplink_message as Record<string, unknown> | undefined) ?? undefined;
    const decoded =
      (uplink?.decoded_payload as Record<string, unknown> | undefined) ??
      (raw.decoded_payload as Record<string, unknown> | undefined) ??
      raw;

    const rxMeta = Array.isArray(uplink?.rx_metadata)
      ? (uplink?.rx_metadata[0] as Record<string, unknown> | undefined)
      : undefined;
    const radioSettings = (uplink?.settings as Record<string, unknown> | undefined) ?? undefined;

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
    const rssiDbm = num(raw.rssi_dbm ?? raw.rssi ?? rxMeta?.rssi);
    const snrDb = num(raw.snr_db ?? raw.snr ?? rxMeta?.snr);
    const rawFreq = num(raw.frequency_mhz ?? raw.freq_mhz ?? radioSettings?.frequency);
    const frequencyMhz =
      rawFreq !== null && rawFreq > 1e6 ? Math.round((rawFreq / 1e6) * 1000) / 1000 : rawFreq;
    const sos = Boolean(decoded.sos ?? decoded.panic ?? decoded.emergency);

    const anomalies: string[] = [];
    if (sos) anomalies.push('Wearable SOS trigger activated');
    if (heartRateBpm !== null && heartRateBpm >= 130) {
      anomalies.push(`Elevated heart rate (${heartRateBpm} bpm)`);
    }
    if (heartRateBpm !== null && heartRateBpm > 0 && heartRateBpm <= 42) {
      anomalies.push(`Low heart rate (${heartRateBpm} bpm)`);
    }
    if (spo2Pct !== null && spo2Pct < 90) {
      anomalies.push(`Low SpO2 (${spo2Pct}%)`);
    }
    if (accelG !== null && accelG >= 2.2) {
      anomalies.push(`High accelerometry burst (${accelG} g)`);
    }

    const transport =
      (raw.transport as TransportKind | undefined) ?? device?.transport ?? 'wifi';

    const packet: TelemetryPacket = {
      id: `pkt_${crypto.randomBytes(6).toString('hex')}`,
      deviceId: device?.id ?? String(raw.device_id ?? 'ad_hoc'),
      deviceName: device?.name ?? String(raw.device_name ?? 'External wearable'),
      transport,
      receivedAt: new Date().toISOString(),
      heartRateBpm,
      spo2Pct,
      accelG,
      tempC,
      batteryPct,
      rssiDbm,
      snrDb,
      frequencyMhz: frequencyMhz ?? device?.frequencyMhz ?? null,
      sos,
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
