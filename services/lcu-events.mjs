import {createHash, randomBytes} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {connect as connectTls} from 'node:tls';

const topics = new Map([
  ['OnJsonApiEvent_lol-gameflow_v1_gameflow-phase', '/lol-gameflow/v1/gameflow-phase'],
  ['OnJsonApiEvent_lol-champ-select_v1_session', '/lol-champ-select/v1/session'],
  ['OnJsonApiEvent_lol-lobby_v2_lobby', '/lol-lobby/v2/lobby'],
]);
const eventTypes = new Set(['Create', 'Update', 'Delete']);
const maxPayload = 512 * 1024;
const maxQueuedBytes = 256 * 1024;
const firstRetryMs = 1000;
const maxRetryMs = 30000;
const maxUpgradeHeader = 16 * 1024;
const websocketGuid = '258EAFA5-E914-4714-95AB-DC116535C18A';
const utf8Decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});

function validUpgrade(response, accept) {
  const [status, ...lines] = response.split('\r\n');
  if (!/^HTTP\/1\.1 101(?: .*)?$/.test(status)) return false;
  const headers = new Map();
  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon <= 0) return false;
    const name = line.slice(0, colon).toLowerCase();
    const value = line.slice(colon + 1).trim();
    headers.set(name, headers.has(name) ? `${headers.get(name)},${value}` : value);
  }
  return headers.get('upgrade')?.toLowerCase() === 'websocket'
    && headers.get('connection')?.split(',').some(token => token.trim().toLowerCase() === 'upgrade')
    && headers.get('sec-websocket-accept') === accept
    && !headers.has('sec-websocket-extensions')
    && (!headers.has('sec-websocket-protocol') || headers.get('sec-websocket-protocol') === 'wamp');
}

function maskedFrame(opcode, payload) {
  const size = payload.length;
  const offset = size < 126 ? 2 : size < 65536 ? 4 : 10;
  const frame = Buffer.allocUnsafe(offset + 4 + size);
  frame[0] = 0x80 | opcode;
  frame[1] = 0x80 | (offset === 2 ? size : offset === 4 ? 126 : 127);
  if (offset === 4) frame.writeUInt16BE(size, 2);
  if (offset === 10) frame.writeBigUInt64BE(BigInt(size), 2);
  const mask = randomBytes(4);
  mask.copy(frame, offset);
  for (let index = 0; index < size; index++) {
    frame[offset + 4 + index] = payload[index] ^ mask[index % 4];
  }
  return frame;
}

export class LoopbackWebSocket extends EventEmitter {
  #socket;
  #timer;
  #limit;
  #accept;
  #state = 'connecting';
  #upgradeBuffer = Buffer.alloc(0);
  #header = Buffer.allocUnsafe(10);
  #headerBytes = 0;
  #frame = null;
  #fragment = null;

  constructor(url, {headers, handshakeTimeout = 4500, maxPayload: limit = maxPayload}) {
    super();
    const port = Number(/^wss:\/\/127\.0\.0\.1:(\d{1,5})\/$/.exec(url)?.[1]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Invalid LCU WebSocket URL');
    }
    const authorization = headers?.Authorization;
    if (typeof authorization !== 'string' || /[\r\n]/.test(authorization)) {
      throw new Error('Invalid LCU WebSocket authorization header');
    }
    this.#limit = limit;
    const key = randomBytes(16).toString('base64');
    this.#accept = createHash('sha1').update(key + websocketGuid).digest('base64');
    // Direct TLS keeps LCU's credentials on loopback even with a system proxy configured.
    this.#socket = connectTls({host: '127.0.0.1', port, rejectUnauthorized: false}, () => {
      if (this.#state !== 'connecting') return;
      this.#socket.write([
        'GET / HTTP/1.1',
        `Host: 127.0.0.1:${port}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Authorization: ${authorization}`,
        `Sec-WebSocket-Key: ${key}`,
        'Sec-WebSocket-Version: 13',
        'Sec-WebSocket-Protocol: wamp',
        '', '',
      ].join('\r\n'));
    });
    this.#timer = setTimeout(() => this.#fail('LCU WebSocket handshake timed out'), handshakeTimeout);
    this.#timer.unref?.();
    this.#socket.on('data', chunk => this.#receive(chunk));
    this.#socket.on('error', () => this.#fail('LCU WebSocket TLS error'));
    this.#socket.once('close', () => {
      clearTimeout(this.#timer);
      this.#fragment = null;
      this.#frame = null;
      this.#state = 'closed';
      this.emit('close');
    });
  }

  send(text) {
    if (this.#state !== 'open') throw new Error('LCU WebSocket is not open');
    this.#writeFrame(0x1, Buffer.from(text, 'utf8'));
  }

  #writeFrame(opcode, payload) {
    const frame = maskedFrame(opcode, payload);
    if (this.#socket.writableLength + frame.length > maxQueuedBytes) {
      this.#fail('LCU WebSocket write queue is full');
      return;
    }
    this.#socket.write(frame);
  }

  close(payload = Buffer.alloc(0)) {
    if (this.#state === 'open') {
      clearTimeout(this.#timer);
      this.#state = 'closing';
      this.#timer = setTimeout(() => this.#socket.destroy(), 500);
      this.#timer.unref?.();
      this.#socket.end(maskedFrame(0x8, payload));
      this.#socket.destroySoon();
    } else if (this.#state === 'connecting') {
      clearTimeout(this.#timer);
      this.#state = 'closing';
      this.#socket.destroy();
    }
  }

  #fail(message) {
    if (this.#state === 'closing' || this.#state === 'closed') return;
    clearTimeout(this.#timer);
    this.#state = 'closing';
    this.#fragment = null;
    this.#frame = null;
    this.#socket.destroy();
    this.emit('error', new Error(message));
  }

  #receive(chunk) {
    if (this.#state === 'connecting') {
      const response = Buffer.concat([this.#upgradeBuffer, chunk]);
      const end = response.indexOf('\r\n\r\n');
      if (end < 0 && response.length <= maxUpgradeHeader) {
        this.#upgradeBuffer = response;
        return;
      }
      this.#upgradeBuffer = null;
      if (end < 0 || end + 4 > maxUpgradeHeader || !validUpgrade(response.toString('latin1', 0, end), this.#accept)) {
        this.#fail('Invalid LCU WebSocket upgrade');
        return;
      }
      clearTimeout(this.#timer);
      this.#state = 'open';
      this.emit('open');
      chunk = response.subarray(end + 4);
    }

    let offset = 0;
    while (offset < chunk.length && this.#state === 'open') {
      if (!this.#frame) {
        offset = this.#readHeader(chunk, offset);
        if (!this.#frame) return;
      }
      const frame = this.#frame;
      const length = Math.min(frame.payload.length - frame.received, chunk.length - offset);
      chunk.copy(frame.payload, frame.received, offset, offset + length);
      frame.received += length;
      offset += length;
      if (frame.received === frame.payload.length) {
        this.#frame = null;
        this.#receiveFrame(frame);
      }
    }
  }

  #readHeader(chunk, offset) {
    while (offset < chunk.length) {
      this.#header[this.#headerBytes++] = chunk[offset++];
      if (this.#headerBytes < 2) continue;
      const sizeCode = this.#header[1] & 0x7f;
      const headerLength = sizeCode < 126 ? 2 : sizeCode === 126 ? 4 : 10;
      const opcode = this.#header[0] & 0x0f;
      const fin = (this.#header[0] & 0x80) !== 0;
      const control = opcode >= 8;
      const invalidFragment = !control && (this.#fragment ? opcode !== 0 : opcode === 0);
      if ((this.#header[0] & 0x70) || (this.#header[1] & 0x80)
        || (opcode > 2 && opcode < 8) || opcode > 10
        || (control && (!fin || sizeCode > 125)) || (opcode === 8 && sizeCode === 1)
        || invalidFragment) {
        this.#fail('Invalid LCU WebSocket frame');
        return offset;
      }
      if (sizeCode === 127 && this.#headerBytes >= 3 && (this.#header[2] & 0x80) !== 0) {
        this.#fail('Invalid LCU WebSocket payload length');
        return offset;
      }
      if (this.#headerBytes < headerLength) continue;

      const size = sizeCode === 127 ? Number(this.#header.readBigUInt64BE(2))
        : sizeCode === 126 ? this.#header.readUInt16BE(2) : sizeCode;
      const start = opcode === 0 ? this.#fragment.length : 0;
      if ((sizeCode === 126 && size < 126) || (sizeCode === 127 && size < 65536)
        || start + size > this.#limit) {
        this.#fail('Invalid LCU WebSocket payload length');
        return offset;
      }

      if (!fin && opcode !== 0) {
        this.#fragment = {opcode, chunks: [], length: 0, frames: 0};
      }
      const payload = Buffer.allocUnsafe(size);
      this.#frame = {opcode, fin, payload, received: 0};
      this.#headerBytes = 0;
      return offset;
    }
    return offset;
  }

  #receiveFrame({opcode, fin, payload}) {
    if (opcode === 8) {
      if (payload.length) {
        const code = payload.readUInt16BE(0);
        if (!((code >= 1000 && code <= 1014 && ![1004, 1005, 1006].includes(code))
          || (code >= 3000 && code <= 4999))) {
          this.#fail('Invalid LCU WebSocket close status');
          return;
        }
        try {
          utf8Decoder.decode(payload.subarray(2));
        } catch {
          this.#fail('Invalid LCU WebSocket close reason');
          return;
        }
      }
      this.close(payload);
      return;
    }
    if (opcode === 9) {
      this.#writeFrame(0xa, payload);
      return;
    }
    if (opcode === 0xa) return;
    if (this.#fragment) {
      if (++this.#fragment.frames > 4096) {
        this.#fail('Too many LCU WebSocket fragments');
        return;
      }
      if (payload.length > 0) {
        this.#fragment.chunks.push(payload);
        this.#fragment.length += payload.length;
      }
      if (!fin) return;
      opcode = this.#fragment.opcode;
      payload = this.#fragment.chunks.length === 0 ? Buffer.alloc(0) : this.#fragment.chunks.length === 1 ? this.#fragment.chunks[0] : Buffer.concat(this.#fragment.chunks, this.#fragment.length);
      this.#fragment = null;
    }
    if (opcode === 2) {
      this.emit('message', payload, true);
      return;
    }
    let text;
    try {
      text = utf8Decoder.decode(payload);
    } catch {
      this.#fail('Invalid LCU WebSocket text');
      return;
    }
    this.emit('message', text, false);
  }
}

function parseEvent(raw) {
  if (typeof raw === 'string') {
    if (Buffer.byteLength(raw) > maxPayload) return null;
  } else if (Buffer.isBuffer(raw) && raw.length <= maxPayload) {
    raw = raw.toString('utf8');
  } else {
    return null;
  }

  let frame;
  try { frame = JSON.parse(raw); } catch { return null; }
  if (!Array.isArray(frame) || frame.length !== 3 || frame[0] !== 8) return null;
  const [, topic, payload] = frame;
  const uri = topics.get(topic);
  if (!uri || payload?.uri !== uri || !eventTypes.has(payload.eventType)) return null;
  return {topic, uri, eventType: payload.eventType};
}

export function createLcuEventSubscriber({
  onEvent = () => {}, onStateChange = () => {}, diagnostic = () => {},
  webSocketFactory = (url, options) => new LoopbackWebSocket(url, options), debounceMs = 40,
} = {}) {
  let auth = null;
  let socket = null;
  let connected = false;
  let eventTimer = null;
  let retryTimer = null;
  let retryMs = firstRetryMs;

  function callbackFailure() {
    try { diagnostic('LCU event subscriber callback failed'); } catch {}
  }

  function notify(callback, value) {
    try { Promise.resolve(callback(value)).catch(callbackFailure); } catch { callbackFailure(); }
  }

  function setConnected(value) {
    if (connected === value) return;
    connected = value;
    notify(onStateChange, value);
  }

  function resetSocket(close) {
    const previous = socket;
    socket = null;
    clearTimeout(eventTimer);
    eventTimer = null;
    if (close) {
      try { previous?.close(); } catch {}
    }
    setConnected(false);
  }

  function scheduleRetry() {
    if (!auth || retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      connect();
    }, retryMs);
    retryTimer.unref?.();
    retryMs = Math.min(maxRetryMs, retryMs * 2);
  }

  function connect() {
    if (!auth || socket) return;
    const {port, password} = auth;
    let candidate;
    try {
      candidate = webSocketFactory(`wss://127.0.0.1:${port}/`, {
        headers: {Authorization: `Basic ${Buffer.from(`riot:${password}`).toString('base64')}`},
        rejectUnauthorized: false,
        followRedirects: false,
        handshakeTimeout: 4500,
        perMessageDeflate: false,
        maxPayload,
      });
    } catch {
      scheduleRetry();
      return;
    }
    socket = candidate;

    const ended = close => {
      if (socket !== candidate) return;
      resetSocket(close);
      scheduleRetry();
    };
    candidate.on('error', () => ended(true));
    candidate.on('close', () => ended(false));
    candidate.on('open', () => {
      if (socket !== candidate) return;
      try {
        for (const topic of topics.keys()) candidate.send(JSON.stringify([5, topic]));
      } catch {
        ended(true);
        return;
      }
      if (socket !== candidate) return;
      retryMs = firstRetryMs;
      setConnected(true);
    });
    candidate.on('message', (raw, isBinary) => {
      if (socket !== candidate || !connected || isBinary) return;
      const event = parseEvent(raw);
      if (!event) return;
      clearTimeout(eventTimer);
      eventTimer = setTimeout(() => {
        eventTimer = null;
        notify(onEvent, event);
      }, debounceMs);
    });
  }

  function disconnect() {
    auth = null;
    clearTimeout(retryTimer);
    retryTimer = null;
    retryMs = firstRetryMs;
    resetSocket(true);
  }

  function sync(nextAuth) {
    const {port, password} = nextAuth || {};
    if (!Number.isInteger(port) || port < 1 || port > 65535 || typeof password !== 'string' || !password) {
      disconnect();
      return;
    }
    if (auth?.port === port && auth.password === password) return;
    disconnect();
    auth = {port, password};
    connect();
  }

  return {sync, disconnect, isConnected: () => connected};
}
