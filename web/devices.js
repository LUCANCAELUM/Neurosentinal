// Browser hardware bridges: Web Bluetooth (BLE GATT), Web Serial (LoRa / RF USB gateway),
// and Wi-Fi / Internet SSE + direct LAN WebSocket / HTTP device polling.

const NUS_SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const NUS_TX_CHAR = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';

let bleDevice = null;
let serialPort = null;
let serialReader = null;
let serialKeepReading = false;
let wsConn = null;

export function hardwareSupport() {
  return {
    bluetooth: typeof navigator !== 'undefined' && 'bluetooth' in navigator,
    serial: typeof navigator !== 'undefined' && 'serial' in navigator,
    websocket: typeof WebSocket !== 'undefined',
  };
}

function parseHeartRateValue(dataView) {
  const flags = dataView.getUint8(0);
  const is16Bit = (flags & 0x01) !== 0;
  return is16Bit ? dataView.getUint16(1, true) : dataView.getUint8(1);
}

function parseLineFrame(line) {
  const trimmed = line.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{')) {
    return JSON.parse(trimmed);
  }
  // Support key=value or key:value comma-separated frames from LoRa/RF gateways
  const obj = {};
  for (const part of trimmed.split(/[,\s]+/)) {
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
    else if (k === 'freq') obj.frequency_mhz = Number(v);
    else if (k === 'sos') obj.sos = v === '1' || v.toLowerCase() === 'true';
  }
  return Object.keys(obj).length ? obj : null;
}

export async function connectBleWearable(onPacket, onDisconnect) {
  if (!('bluetooth' in navigator)) {
    throw new Error('Web Bluetooth is not supported in this browser or context (requires Chromium over HTTPS/localhost).');
  }

  const device = await navigator.bluetooth.requestDevice({
    filters: [{ services: [0x180d] }, { services: [NUS_SERVICE] }],
    optionalServices: [0x180d, 0x180f, 0x1809, 0x1822, NUS_SERVICE],
  }).catch(async (err) => {
    if (err?.name === 'NotFoundError') throw err;
    return navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: [0x180d, 0x180f, 0x1809, 0x1822, NUS_SERVICE],
    });
  });

  bleDevice = device;
  device.addEventListener('gattserverdisconnected', () => {
    bleDevice = null;
    onDisconnect?.();
  });

  const server = await device.gatt.connect();
  let subscribed = 0;

  try {
    const hrSvc = await server.getPrimaryService(0x180d);
    const hrChar = await hrSvc.getCharacteristic(0x2a37);
    await hrChar.startNotifications();
    hrChar.addEventListener('characteristicvaluechanged', (ev) => {
      const bpm = parseHeartRateValue(ev.target.value);
      onPacket({
        device_name: device.name || 'BLE Heart Rate Sensor',
        transport: 'bluetooth',
        heart_rate_bpm: bpm,
        source: 'browser_hardware',
      });
    });
    subscribed++;
  } catch {}

  try {
    const nusSvc = await server.getPrimaryService(NUS_SERVICE);
    const txChar = await nusSvc.getCharacteristic(NUS_TX_CHAR);
    await txChar.startNotifications();
    let buf = '';
    const dec = new TextDecoder();
    txChar.addEventListener('characteristicvaluechanged', (ev) => {
      buf += dec.decode(ev.target.value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const line of lines) {
        try {
          const parsed = parseLineFrame(line);
          if (parsed) {
            onPacket({
              device_name: device.name || 'BLE Wearable (UART)',
              transport: 'bluetooth',
              source: 'browser_hardware',
              ...parsed,
            });
          }
        } catch {}
      }
    });
    subscribed++;
  } catch {}

  if (subscribed === 0) {
    throw new Error('Connected to BLE device, but neither Heart Rate (0x180D) nor Nordic UART telemetry service was exposed.');
  }

  return { name: device.name || 'BLE Wearable' };
}

export function disconnectBleWearable() {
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
              const parsed = parseLineFrame(line);
              if (parsed) {
                onPacket({
                  device_name: transportKind === 'lora' ? 'USB LoRa Gateway' : 'USB RF Radio Receiver',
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
  try {
    await serialReader?.cancel();
  } catch {}
  try {
    await serialPort?.close();
  } catch {}
  serialReader = null;
  serialPort = null;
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
      const parsed = typeof ev.data === 'string' ? parseLineFrame(ev.data) : null;
      if (parsed) {
        onPacket({
          device_name: 'Wi-Fi / WebSocket Wearable',
          transport: 'wifi',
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
