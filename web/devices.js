// Universal hardware & transport bridges:
// - Bluetooth Low Energy (BLE GATT: Heart Rate, SpO2, Temp, Battery, Nordic UART & custom EEG/IMU notify)
// - USB Serial gateways (LoRa 433/868/915 MHz, Sub-GHz RF receivers, and Cellular SIM AT modems)
// - Wi-Fi / LAN WebSocket streams (ESP32 / local hubs)
// - Multi-format frame decoder (JSON, TTN LoRaWAN, key=value, SIM AT +CSQ / +CGNSINF)

const NUS_SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const NUS_TX_CHAR = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';
const HM10_SERVICE = 0xffe0;
const HM10_CHAR = 0xffe1;
const MUSE_SERVICE = 0xfe8d;

const BLE_OPTIONAL_SERVICES = [
  0x1800, // Generic Access
  0x1801, // Generic Attribute
  0x1809, // Health Thermometer
  0x180a, // Device Information
  0x180d, // Heart Rate
  0x180f, // Battery Service
  0x181a, // Environmental Sensing
  0x1822, // Pulse Oximeter
  HM10_SERVICE,
  MUSE_SERVICE,
  NUS_SERVICE,
];

let bleDevice = null;
let blePollTimer = null;
let serialPort = null;
let serialReader = null;
let serialKeepReading = false;
let wsConn = null;

export function hardwareSupport() {
  const conn =
    typeof navigator !== 'undefined'
      ? navigator.connection || navigator.mozConnection || navigator.webkitConnection
      : null;
  let inIframe = false;
  try {
    inIframe = typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    inIframe = true;
  }
  let bluetoothPolicyAllowed = true;
  try {
    const policy = typeof document !== 'undefined' ? document.permissionsPolicy || document.featurePolicy : null;
    if (policy && typeof policy.allowsFeature === 'function') {
      bluetoothPolicyAllowed = policy.allowsFeature('bluetooth');
    }
  } catch {}
  return {
    bluetooth: typeof navigator !== 'undefined' && 'bluetooth' in navigator,
    bluetoothPolicyAllowed,
    inIframe,
    serial: typeof navigator !== 'undefined' && 'serial' in navigator,
    websocket: typeof WebSocket !== 'undefined',
    nfc: typeof window !== 'undefined' && 'NDEFReader' in window,
    usb: typeof navigator !== 'undefined' && 'usb' in navigator,
    networkType:
      conn?.type ||
      conn?.effectiveType ||
      (typeof navigator !== 'undefined' && navigator.onLine ? 'online' : 'offline'),
  };
}

function parseHeartRateValue(dataView) {
  if (!dataView || dataView.byteLength < 2) return null;
  const flags = dataView.getUint8(0);
  const is16Bit = (flags & 0x01) !== 0;
  if (is16Bit && dataView.byteLength >= 3) return dataView.getUint16(1, true);
  return dataView.getUint8(1);
}

function parsePulseOxValue(dataView) {
  if (!dataView || dataView.byteLength < 5) return null;
  // Standard Bluetooth PLX SFLOAT-16 at bytes 1..2 (SpO2) and 3..4 (PR)
  const decodeSfloat = (raw) => {
    let mantissa = raw & 0x0fff;
    if (mantissa >= 0x0800) mantissa -= 0x1000;
    let exp = (raw >> 12) & 0x0f;
    if (exp >= 0x08) exp -= 0x10;
    if (raw === 0x07ff || raw === 0x0800 || raw === 0x07fe || raw === 0x0802) return null;
    return mantissa * Math.pow(10, exp);
  };
  const spo2 = decodeSfloat(dataView.getUint16(1, true));
  const pr = decodeSfloat(dataView.getUint16(3, true));
  return {
    spo2_pct: spo2 !== null && spo2 > 0 && spo2 <= 100 ? Math.round(spo2) : undefined,
    heart_rate_bpm: pr !== null && pr > 15 && pr < 260 ? Math.round(pr) : undefined,
  };
}

function parseHealthThermometerValue(dataView) {
  if (!dataView || dataView.byteLength < 5) return null;
  const flags = dataView.getUint8(0);
  const isFahrenheit = (flags & 0x01) !== 0;
  const raw = dataView.getUint32(1, true);
  let mantissa = raw & 0x00ffffff;
  if (mantissa >= 0x00800000) mantissa -= 0x01000000;
  const exp = (raw << 0) >> 24;
  let temp = mantissa * Math.pow(10, exp);
  if (isFahrenheit) temp = ((temp - 32) * 5) / 9;
  if (!Number.isFinite(temp) || temp < 20 || temp > 50) return null;
  return Math.round(temp * 10) / 10;
}

export function parseTelemetryFrame(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{')) {
    return JSON.parse(trimmed);
  }

  const obj = {};
  // Support SIM Cellular AT signal report: +CSQ: 22,0 -> RSSI dBm = -113 + 2*csq
  const csqMatch = /\+CSQ:\s*(\d{1,2})/i.exec(trimmed);
  if (csqMatch) {
    const csq = Number(csqMatch[1]);
    if (csq >= 0 && csq <= 31) {
      obj.rssi_dbm = -113 + 2 * csq;
      obj.network_tech = obj.network_tech || 'Cellular SIM';
    }
  }

  // Support SIM7000/SIM808 GNSS report: +CGNSINF: 1,1,2026...,lat,lon,...
  const gnssMatch = /\+CGNSINF:\s*\d,\d,[^,]*,(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(trimmed);
  if (gnssMatch) {
    obj.lat = Number(gnssMatch[1]);
    obj.lon = Number(gnssMatch[2]);
  }

  // Support key=value or key:value comma/space-separated frames from LoRa, RF, Wi-Fi, or SIM modems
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
  return Object.keys(obj).length ? obj : null;
}

export function evaluateLocalTelemetryPacket(payload) {
  const hr = payload.heart_rate_bpm ?? null;
  const spo2 = payload.spo2_pct ?? null;
  const accel = payload.accel_g ?? null;
  const temp = payload.temp_c ?? null;
  const bat = payload.battery_pct ?? null;
  const ecgRhythm = payload.ecg_rhythm ? String(payload.ecg_rhythm).trim().toLowerCase() : null;
  const pacemakerMode = payload.pacemaker_mode ? String(payload.pacemaker_mode).trim().toUpperCase() : null;
  const pacingPct = payload.pacing_pct ?? null;
  const leadImpedanceOhm = payload.lead_impedance_ohm ?? null;
  const pacemakerBatteryPct = payload.pacemaker_battery_pct ?? null;
  const shockDelivered = Boolean(payload.shock_delivered);
  const captureLoss = Boolean(payload.capture_loss);
  const posture = payload.posture ? String(payload.posture).trim().toLowerCase() : null;
  const fallDetected =
    Boolean(payload.fall_detected) ||
    (accel !== null && (accel >= 3.5 || (accel >= 3.0 && (posture === 'fallen' || posture === 'prone' || posture === 'supine'))));
  const sos = Boolean(payload.sos);

  const autoSosReasons = [];
  const warnings = [];

  if (sos) autoSosReasons.push('Hardware SOS panic trigger activated');
  if (fallDetected) {
    autoSosReasons.push(
      accel !== null ? `Collapse / fall detected (${accel} g${posture ? `, ${posture}` : ''})` : 'Collapse / fall detected',
    );
  }
  if (hr !== null && hr <= 35) autoSosReasons.push(`Critical bradycardia / asystole (${hr} bpm)`);
  else if (hr !== null && hr <= 45) warnings.push(`Low heart rate (${hr} bpm)`);
  if (hr !== null && hr >= 180) autoSosReasons.push(`Critical tachycardia / ventricular rate (${hr} bpm)`);
  else if (hr !== null && hr >= 130) warnings.push(`Elevated heart rate (${hr} bpm)`);
  if (spo2 !== null && spo2 <= 82) autoSosReasons.push(`Critical hypoxia (SpO2 ${spo2}%)`);
  else if (spo2 !== null && spo2 < 90) warnings.push(`Low SpO2 (${spo2}%)`);

  const lethalRhythms = new Set(['vfib', 'vtach', 'asystole', 'loss_of_capture', 'paced_failure', 'complete_heart_block', 'st_elevation']);
  if (ecgRhythm && lethalRhythms.has(ecgRhythm)) autoSosReasons.push(`Life-threatening cardiac rhythm (${ecgRhythm})`);
  else if (ecgRhythm && ['afib', 'svt', 'bradycardia', 'pvc_cluster', 'arrhythmia'].includes(ecgRhythm)) {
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
  if (!fallDetected && accel !== null && accel >= 2.2) warnings.push(`High accelerometry burst (${accel} g)`);
  if (temp !== null && temp >= 38.5) warnings.push(`Elevated temperature (${temp} °C)`);
  if (bat !== null && bat <= 15) warnings.push(`Low sensor battery (${bat}%)`);

  const anomalies = [...autoSosReasons, ...warnings];
  const severity = autoSosReasons.length > 0 ? 'lethal' : warnings.length > 0 ? 'warning' : 'nominal';

  return {
    id: `pkt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    deviceName: payload.device_name || 'Local hardware',
    transport: payload.transport || 'bluetooth',
    category: payload.category || 'custom',
    receivedAt: new Date().toISOString(),
    heartRateBpm: hr,
    spo2Pct: spo2,
    accelG: accel,
    tempC: temp,
    batteryPct: bat,
    rssiDbm: payload.rssi_dbm ?? null,
    snrDb: payload.snr_db ?? null,
    rsrpDbm: payload.rsrp_dbm ?? null,
    frequencyMhz: payload.frequency_mhz ?? null,
    networkTech: payload.network_tech ?? null,
    cellId: payload.cell_id ?? null,
    eegAlphaPct: payload.eeg_alpha_pct ?? null,
    eegDominantHz: payload.eeg_dominant_hz ?? null,
    lat: payload.lat ?? null,
    lon: payload.lon ?? null,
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
    rawSource: 'browser_hardware',
  };
}

export async function connectBleWearable(onPacket, onDisconnect, opts = {}) {
  const support = hardwareSupport();
  if (!support.bluetooth) {
    const err = new Error(
      'Web Bluetooth is not available in this browser. Use Google Chrome or Microsoft Edge over HTTPS or localhost.',
    );
    err.code = 'BLE_UNSUPPORTED';
    throw err;
  }
  if (!support.bluetoothPolicyAllowed) {
    const err = new Error(
      'Hardware Bluetooth is blocked inside this embedded preview iframe by browser Permissions Policy. Open the app in a full browser tab to scan nearby BLE devices.',
    );
    err.code = 'BLE_IFRAME_BLOCKED';
    throw err;
  }

  let device;
  try {
    const requestOpts = opts.filterMedicalOnly
      ? {
          filters: [
            { services: [0x180d] },
            { services: [0x1822] },
            { services: [0x1809] },
            { services: [NUS_SERVICE] },
            { services: [HM10_SERVICE] },
            { services: [MUSE_SERVICE] },
          ],
          optionalServices: BLE_OPTIONAL_SERVICES,
        }
      : {
          acceptAllDevices: true,
          optionalServices: BLE_OPTIONAL_SERVICES,
        };
    device = await navigator.bluetooth.requestDevice(requestOpts);
  } catch (err) {
    const msg = String(err?.message || '');
    if (
      err?.name === 'SecurityError' ||
      /permissions policy|feature policy|disallowed/i.test(msg)
    ) {
      const blockedErr = new Error(
        'Browser security policy blocked Web Bluetooth inside this preview frame. Open NeuroSentinel in a full browser tab to scan & connect Bluetooth hardware.',
      );
      blockedErr.code = 'BLE_IFRAME_BLOCKED';
      throw blockedErr;
    }
    if (err?.name === 'NotFoundError') {
      throw new Error('Bluetooth scan cancelled or no device selected.');
    }
    throw new Error(msg || 'Could not open Bluetooth scanner.');
  }

  if (!device.gatt) {
    throw new Error(`Selected device "${device.name || 'BLE device'}" does not expose a GATT server.`);
  }

  if (blePollTimer) {
    clearInterval(blePollTimer);
    blePollTimer = null;
  }
  if (bleDevice && bleDevice !== device && bleDevice.gatt?.connected) {
    try {
      bleDevice.gatt.disconnect();
    } catch {}
  }

  bleDevice = device;
  const handleDisconnect = () => {
    if (blePollTimer) {
      clearInterval(blePollTimer);
      blePollTimer = null;
    }
    if (bleDevice === device) {
      bleDevice = null;
    }
    onDisconnect?.();
  };
  device.addEventListener('gattserverdisconnected', handleDisconnect, { once: true });

  // Connect with a retry for flaky initial BLE handshakes
  let server = null;
  let lastConnectErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      server = await device.gatt.connect();
      if (server?.connected) break;
    } catch (err) {
      lastConnectErr = err;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  if (!server || !server.connected) {
    bleDevice = null;
    throw new Error(lastConnectErr?.message || `Failed to establish GATT connection with ${device.name || 'BLE device'}.`);
  }

  const attachedServices = [];
  let initialBattery = null;
  const deviceLabel = device.name || 'BLE Wearable';

  // 1. Standard Heart Rate Service (0x180D)
  try {
    const hrSvc = await server.getPrimaryService(0x180d);
    const hrChar = await hrSvc.getCharacteristic(0x2a37);
    await hrChar.startNotifications();
    hrChar.addEventListener('characteristicvaluechanged', (ev) => {
      const bpm = parseHeartRateValue(ev.target.value);
      if (bpm !== null && bpm > 0) {
        onPacket({
          device_name: deviceLabel,
          transport: 'bluetooth',
          network_tech: 'BLE Heart Rate (0x180D)',
          heart_rate_bpm: bpm,
          source: 'browser_hardware',
        });
      }
    });
    attachedServices.push('Heart Rate');
  } catch {}

  // 2. Pulse Oximeter Service (0x1822)
  try {
    const oxSvc = await server.getPrimaryService(0x1822);
    for (const charUuid of [0x2a5f, 0x2a5e]) {
      try {
        const oxChar = await oxSvc.getCharacteristic(charUuid);
        if (oxChar.properties.notify || oxChar.properties.indicate) {
          await oxChar.startNotifications();
          oxChar.addEventListener('characteristicvaluechanged', (ev) => {
            const parsed = parsePulseOxValue(ev.target.value);
            if (parsed && (parsed.spo2_pct !== undefined || parsed.heart_rate_bpm !== undefined)) {
              onPacket({
                device_name: deviceLabel,
                transport: 'bluetooth',
                network_tech: 'BLE PulseOx (0x1822)',
                source: 'browser_hardware',
                ...parsed,
              });
            }
          });
          attachedServices.push('SpO2');
          break;
        }
      } catch {}
    }
  } catch {}

  // 3. Health Thermometer Service (0x1809)
  try {
    const tempSvc = await server.getPrimaryService(0x1809);
    const tempChar = await tempSvc.getCharacteristic(0x2a1c);
    if (tempChar.properties.indicate || tempChar.properties.notify) {
      await tempChar.startNotifications();
      tempChar.addEventListener('characteristicvaluechanged', (ev) => {
        const tempC = parseHealthThermometerValue(ev.target.value);
        if (tempC !== null) {
          onPacket({
            device_name: deviceLabel,
            transport: 'bluetooth',
            network_tech: 'BLE Thermometer (0x1809)',
            temp_c: tempC,
            source: 'browser_hardware',
          });
        }
      });
      attachedServices.push('Thermometer');
    }
  } catch {}

  // 4. Battery Service (0x180F)
  let batCharRef = null;
  try {
    const batSvc = await server.getPrimaryService(0x180f);
    const batChar = await batSvc.getCharacteristic(0x2a19);
    batCharRef = batChar;
    const val = await batChar.readValue();
    initialBattery = val.getUint8(0);
    if (batChar.properties.notify) {
      await batChar.startNotifications();
      batChar.addEventListener('characteristicvaluechanged', (ev) => {
        onPacket({
          device_name: deviceLabel,
          transport: 'bluetooth',
          network_tech: 'BLE Battery (0x180F)',
          battery_pct: ev.target.value.getUint8(0),
          source: 'browser_hardware',
        });
      });
    }
    attachedServices.push('Battery');
  } catch {}

  // 5. Nordic UART Service & HM-10 BLE Serial (EEG/IMU/Pacemaker/JSON/KV telemetry)
  const attachUartChar = async (svcUuid, charUuid, label) => {
    try {
      const svc = await server.getPrimaryService(svcUuid);
      const txChar = await svc.getCharacteristic(charUuid);
      await txChar.startNotifications();
      let buf = '';
      const dec = new TextDecoder();
      txChar.addEventListener('characteristicvaluechanged', (ev) => {
        buf += dec.decode(ev.target.value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const line of lines) {
          try {
            const parsed = parseTelemetryFrame(line);
            if (parsed) {
              onPacket({
                device_name: deviceLabel,
                transport: 'bluetooth',
                network_tech: label,
                source: 'browser_hardware',
                ...parsed,
              });
            }
          } catch {}
        }
      });
      attachedServices.push(label);
    } catch {}
  };
  await attachUartChar(NUS_SERVICE, NUS_TX_CHAR, 'Nordic UART');
  await attachUartChar(HM10_SERVICE, HM10_CHAR, 'BLE Serial UART');

  // 6. Generic GATT Notify/Indicate fallback for custom wearables & medical sensors
  if (attachedServices.length === 0) {
    try {
      const services = await server.getPrimaryServices();
      const dec = new TextDecoder();
      for (const svc of services) {
        const chars = await svc.getCharacteristics().catch(() => []);
        for (const ch of chars) {
          if (ch.properties.notify || ch.properties.indicate) {
            try {
              await ch.startNotifications();
              ch.addEventListener('characteristicvaluechanged', (ev) => {
                const txt = dec.decode(ev.target.value);
                try {
                  const parsed = parseTelemetryFrame(txt);
                  if (parsed) {
                    onPacket({
                      device_name: deviceLabel,
                      transport: 'bluetooth',
                      network_tech: 'BLE Custom GATT',
                      source: 'browser_hardware',
                      ...parsed,
                    });
                  }
                } catch {}
              });
              attachedServices.push('Custom GATT');
            } catch {}
          }
        }
      }
    } catch {}
  }

  // Emit an initial connected heartbeat packet so the UI reflects the paired hardware immediately
  onPacket({
    device_name: deviceLabel,
    transport: 'bluetooth',
    network_tech: attachedServices.length ? `BLE (${attachedServices.join(', ')})` : 'BLE GATT Connected',
    ...(initialBattery !== null ? { battery_pct: initialBattery } : {}),
    source: 'browser_hardware',
  });

  // Periodically refresh battery / keepalive while GATT link stays active
  blePollTimer = setInterval(async () => {
    if (!bleDevice?.gatt?.connected) return;
    if (batCharRef) {
      try {
        const v = await batCharRef.readValue();
        onPacket({
          device_name: deviceLabel,
          transport: 'bluetooth',
          network_tech: 'BLE Battery (0x180F)',
          battery_pct: v.getUint8(0),
          source: 'browser_hardware',
        });
      } catch {}
    }
  }, 30000);

  return { name: deviceLabel, services: attachedServices };
}

export function disconnectBleWearable() {
  if (blePollTimer) {
    clearInterval(blePollTimer);
    blePollTimer = null;
  }
  if (bleDevice?.gatt?.connected) {
    bleDevice.gatt.disconnect();
  }
  bleDevice = null;
}

export function isBleConnected() {
  return Boolean(bleDevice?.gatt?.connected);
}

export async function connectSerialRadioGateway(baudRate, transportKind, onPacket, onDisconnect) {
  if (!('serial' in navigator)) {
    throw new Error('Web Serial is not supported in this browser or context (requires Chromium over HTTPS/localhost).');
  }
  const port = await navigator.serial.requestPort();
  await port.open({ baudRate: Number(baudRate) || 115200 });
  serialPort = port;
  serialKeepReading = true;

  const decoder = new TextDecoderStream();
  const closed = port.readable.pipeTo(decoder.writable);
  const reader = decoder.readable.getReader();
  serialReader = reader;

  const labelMap = {
    lora: 'USB LoRa Gateway',
    radio: 'USB RF Radio Receiver',
    sim: 'USB Cellular SIM Modem',
  };

  (async () => {
    let buffer = '';
    try {
      while (serialKeepReading) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          buffer += value;
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            try {
              const parsed = parseTelemetryFrame(line);
              if (parsed) {
                onPacket({
                  device_name: labelMap[transportKind] || 'USB Telemetry Bridge',
                  transport: transportKind,
                  source: 'browser_hardware',
                  ...parsed,
                });
              }
            } catch {}
          }
        }
      }
    } catch {
    } finally {
      await closed.catch(() => {});
      onDisconnect?.();
    }
  })();

  return { baudRate: Number(baudRate) || 115200 };
}

export async function disconnectSerialGateway() {
  serialKeepReading = false;
  const reader = serialReader;
  const port = serialPort;
  serialReader = null;
  serialPort = null;
  try {
    await reader?.cancel();
  } catch {}
  try {
    reader?.releaseLock?.();
  } catch {}
  try {
    await port?.close();
  } catch {}
}

export function isSerialConnected() {
  return Boolean(serialPort);
}

export function connectLanWebSocket(wsUrl, onPacket, onStatus) {
  if (wsConn) {
    wsConn.close();
    wsConn = null;
  }
  const ws = new WebSocket(wsUrl);
  wsConn = ws;
  ws.onopen = () => onStatus('connected');
  ws.onerror = () => onStatus('error');
  ws.onclose = () => {
    if (wsConn === ws) wsConn = null;
    onStatus('disconnected');
  };
  ws.onmessage = (ev) => {
    try {
      const parsed = typeof ev.data === 'string' ? parseTelemetryFrame(ev.data) : null;
      if (parsed) {
        onPacket({
          device_name: 'Wi-Fi / WebSocket Monitor',
          transport: 'wifi',
          network_tech: 'Wi-Fi WS',
          source: 'browser_hardware',
          ...parsed,
        });
      }
    } catch {}
  };
  return ws;
}

export function disconnectLanWebSocket() {
  if (wsConn) {
    wsConn.close();
    wsConn = null;
  }
}

export function isLanWsConnected() {
  return Boolean(wsConn && wsConn.readyState === WebSocket.OPEN);
}
