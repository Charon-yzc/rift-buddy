import {createHash, randomBytes, randomFillSync} from 'node:crypto';
import net from 'node:net';
import {MAX_FRAME} from '../src/core/room.mjs';

const CONNECTING = 0, OPEN = 1, CLOSING = 2, CLOSED = 3;
const MAX_UPGRADE_HEADER = 16 * 1024;
const MAX_PAYLOAD = Math.max(MAX_FRAME * 2, 128 * 1024);
const MAX_QUEUED_BYTES = MAX_FRAME * 8;
const CLOSE_TIMEOUT_MS = 500;
const UPGRADE_END = '\r\n\r\n';
const WEBSOCKET_GUID = '258EAFA5-E914-4714-95AB-DC116535C18A';
const utf8 = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
const invalidHeaderValue = /[^\t\x20-\x7e\x80-\xff]/;
const trimHeader = value => value.replace(/^[\t ]+|[\t ]+$/g, '');

function validUpgrade(response, expectedAccept) {
 const [status, ...lines] = response.split('\r\n');
 if (!/^HTTP\/1\.1 101(?: .*)?$/.test(status) || invalidHeaderValue.test(status)) return false;
 const headers = new Map();
 for (const line of lines) {
  const colon = line.indexOf(':');
  if (colon < 1) return false;
  const field = line.slice(0, colon).toLowerCase();
  const value = trimHeader(line.slice(colon + 1));
  if (/[^\w!#$%&'*+.^`|~-]/.test(field) || invalidHeaderValue.test(value)) return false;
  headers.set(field, headers.has(field) ? `${headers.get(field)},${value}` : value);
 }
 return headers.get('upgrade')?.toLowerCase() === 'websocket'
  && headers.get('connection')?.split(',').some(token => trimHeader(token).toLowerCase() === 'upgrade')
  && headers.get('sec-websocket-accept') === expectedAccept
  && !headers.has('sec-websocket-extensions')
  && !headers.has('sec-websocket-protocol');
}

const IS_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
const MASK_POOL = Buffer.allocUnsafe(512);
let maskPoolOffset = MASK_POOL.length;

function nextMaskOffset() {
 if (maskPoolOffset + 4 > MASK_POOL.length) {
  randomFillSync(MASK_POOL);
  maskPoolOffset = 0;
 }
 const at = maskPoolOffset;
 maskPoolOffset += 4;
 return at;
}

function maskedFrame(opcode, payload) {
 const size = payload.length;
 const offset = size < 126 ? 2 : size < 65536 ? 4 : 10;
 const frame = Buffer.allocUnsafe(offset + 4 + size);
 frame[0] = 0x80 | opcode;
 frame[1] = 0x80 | (offset === 2 ? size : offset === 4 ? 126 : 127);
 if (offset === 4) frame.writeUInt16BE(size, 2);
 if (offset === 10) frame.writeBigUInt64BE(BigInt(size), 2);
 const mAt = nextMaskOffset();
 const m0 = MASK_POOL[mAt], m1 = MASK_POOL[mAt + 1], m2 = MASK_POOL[mAt + 2], m3 = MASK_POOL[mAt + 3];
 frame[offset] = m0;
 frame[offset + 1] = m1;
 frame[offset + 2] = m2;
 frame[offset + 3] = m3;
 const base = offset + 4;
 let i = 0;
 if (IS_LITTLE_ENDIAN && size >= 64 && ((frame.byteOffset + base) & 3) === 0 && (payload.byteOffset & 3) === 0) {
  const words = size >>> 2;
  const maskWord = m0 | (m1 << 8) | (m2 << 16) | (m3 << 24);
  const src32 = new Int32Array(payload.buffer, payload.byteOffset, words);
  const dst32 = new Int32Array(frame.buffer, frame.byteOffset + base, words);
  for (let w = 0; w < words; w++) dst32[w] = src32[w] ^ maskWord;
  i = words << 2;
 } else {
  const end4 = size - 3;
  for (; i < end4; i += 4) {
   frame[base + i] = payload[i] ^ m0;
   frame[base + i + 1] = payload[i + 1] ^ m1;
   frame[base + i + 2] = payload[i + 2] ^ m2;
   frame[base + i + 3] = payload[i + 3] ^ m3;
  }
 }
 for (; i < size; i++) frame[base + i] = payload[i] ^ frame[offset + (i & 3)];
 return frame;
}

function validCloseCode(code) {
 return Number.isInteger(code) && ((code >= 1000 && code <= 1014 && ![1004, 1005, 1006].includes(code))
  || (code >= 3000 && code <= 4999));
}

function closePayload(code, reason) {
 if (code === undefined && !reason) return Buffer.alloc(0);
 if (code === undefined) code = 1000;
 const bytes = Buffer.byteLength(reason);
 if (!validCloseCode(code) || bytes > 123) throw new RangeError('Invalid relay WebSocket close payload');
 const payload = Buffer.allocUnsafe(2 + bytes);
 payload.writeUInt16BE(code);
 payload.write(reason, 2);
 return payload;
}

export class PinnedRelayWebSocket {
 #socket;
 #state = CONNECTING;
 #expectedAccept;
 #upgrade = Buffer.allocUnsafe(MAX_UPGRADE_HEADER);
 #upgradeBytes = 0;
 #header = Buffer.allocUnsafe(10);
 #headerBytes = 0;
 #frame = null;
 #fragment = null;
 #closeTimer = null;
 #peerCode = 1006;
 #inputStopped = false;

 constructor(endpoint, records, tlsConnect) {
  const url = new URL(endpoint);
  if (url.protocol !== 'wss:' || !records.length) throw new Error('Invalid pinned relay endpoint');

  const host = url.hostname.startsWith('[') && url.hostname.endsWith(']')
   ? url.hostname.slice(1, -1) : url.hostname;
  const key = randomBytes(16).toString('base64');
  this.#expectedAccept = createHash('sha1').update(key + WEBSOCKET_GUID).digest('base64');
  this.#socket = tlsConnect({
   host,
   port: Number(url.port) || 443,
   ...(net.isIP(host) ? {} : {servername: host}),
   rejectUnauthorized: true,
   ALPNProtocols: ['http/1.1'],
   autoSelectFamily: records.length > 1,
   lookup: (_host, options, callback) => options?.all
    ? callback(null, records)
    : callback(null, records[0].address, records[0].family),
  }, () => {
   if (this.#state !== CONNECTING) return;
   this.#socket.write([
    `GET ${url.pathname}${url.search} HTTP/1.1`,
    `Host: ${url.host}`,
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Key: ${key}`,
    'Sec-WebSocket-Version: 13',
    '', '',
   ].join('\r\n'));
  });
  this.#socket.on('data', chunk => this.#receive(chunk));
  this.#socket.on('error', error => this.#fail(error));
  this.#socket.once('close', () => {
   clearTimeout(this.#closeTimer);
   this.#closeTimer = null;
   this.#stopInput();
   this.#state = CLOSED;
   this.onclose?.({code: this.#peerCode});
  });
 }

 get readyState() { return this.#state; }

 get bufferedAmount() {
  // The TLSSocket holds the whole write queue. Frames go straight to it.
  return this.#state === CLOSED ? 0 : this.#socket.writableLength;
 }

 send(text) {
  if (this.#state !== OPEN) throw new Error('Relay WebSocket is not open');
  if (typeof text !== 'string' || text.length > MAX_PAYLOAD) throw new RangeError('Invalid relay WebSocket text length');
  const payload = Buffer.from(text);
  if (payload.length > MAX_PAYLOAD) throw new RangeError('Invalid relay WebSocket text length');
  const frame = maskedFrame(1, payload);
  if (!this.#writeFrame(frame)) throw new Error('Relay WebSocket write queue is full');
 }

 close(code, reason = '') {
  if (this.#state === CONNECTING) {
   this.#state = CLOSING;
   this.#stopInput();
   this.#socket.destroy();
  } else if (this.#state === OPEN) {
   const frame = maskedFrame(8, closePayload(code, reason));
   this.#startClosing();
   this.#writeFrame(frame);
  }
 }

 #writeFrame(frame) {
  if (this.bufferedAmount + frame.length > MAX_QUEUED_BYTES) {
   this.#fail(new Error('Relay WebSocket write queue is full'));
   return false;
  }
  this.#socket.write(frame);
  return true;
 }

 #startClosing() {
  this.#state = CLOSING;
  this.#closeTimer = setTimeout(() => this.#socket.destroy(), CLOSE_TIMEOUT_MS);
  this.#closeTimer.unref?.();
 }

 #endWithClose(payload) {
  const frame = maskedFrame(8, payload);
  if (this.bufferedAmount + frame.length <= MAX_QUEUED_BYTES) this.#socket.end(frame);
  else this.#socket.destroy();
 }

 #stopInput() {
  this.#inputStopped = true;
  this.#upgrade = null;
  this.#frame = null;
  this.#fragment = null;
 }

 #fail(error, closeCode) {
  if (this.#inputStopped) return;
  this.#stopInput();
  if (this.#state === OPEN && closeCode !== undefined) {
   this.#startClosing();
   this.#endWithClose(closePayload(closeCode, ''));
  } else {
   this.#state = CLOSING;
   this.#socket.destroy();
  }
  this.onerror?.({error});
 }

 #readUpgrade(chunk) {
  const previousBytes = this.#upgradeBytes;
  this.#upgradeBytes += chunk.copy(this.#upgrade, previousBytes);
  const response = this.#upgrade.subarray(0, this.#upgradeBytes);
  const end = response.indexOf(UPGRADE_END, Math.max(0, previousBytes - (UPGRADE_END.length - 1)));
  if (end < 0 && response.length < MAX_UPGRADE_HEADER) return null;
  if (end < 0 || !validUpgrade(response.toString('latin1', 0, end), this.#expectedAccept)) {
   this.#fail(new Error('Invalid relay WebSocket upgrade'));
   return null;
  }
  this.#upgrade = null;
  this.#state = OPEN;
  this.onopen?.();
  return chunk.subarray(end + UPGRADE_END.length - previousBytes);
 }

 #receive(chunk) {
  if (this.#inputStopped) return;
  if (this.#state === CONNECTING) {
   chunk = this.#readUpgrade(chunk);
   if (!chunk) return;
  }
  let offset = 0;
  while (offset < chunk.length && !this.#inputStopped) {
   if (!this.#frame) {
    offset = this.#readFrameHeader(chunk, offset);
    if (!this.#frame) return;
   }
   const frame = this.#frame;
   const received = chunk.copy(frame.payload, frame.received, offset);
   frame.received += received;
   offset += received;
   if (frame.received === frame.payload.length) {
    this.#frame = null;
    this.#receiveFrame(frame);
   }
  }
 }

 #readFrameHeader(chunk, offset) {
  while (offset < chunk.length) {
   this.#header[this.#headerBytes++] = chunk[offset++];
   if (this.#headerBytes < 2) continue;
   const opcode = this.#header[0] & 0x0f;
   const fin = (this.#header[0] & 0x80) !== 0;
   const sizeCode = this.#header[1] & 0x7f;
   const control = opcode >= 8 && opcode <= 10;
   const invalidFragment = !control && ((opcode === 0) !== Boolean(this.#fragment));
   const invalidControl = control && (!fin || sizeCode > 125 || (opcode === 8 && sizeCode === 1));
   const invalidLength = sizeCode === 127 && this.#headerBytes >= 3 && (this.#header[2] & 0x80) !== 0;
   if ((this.#header[0] & 0x70) || (this.#header[1] & 0x80)
    || (opcode > 2 && !control) || invalidFragment || invalidControl || invalidLength) {
    this.#fail(new Error('Invalid relay WebSocket frame'), 1002);
    return offset;
   }
   const headerLength = sizeCode < 126 ? 2 : sizeCode === 126 ? 4 : 10;
   if (this.#headerBytes < headerLength) continue;

   const size = sizeCode === 127 ? Number(this.#header.readBigUInt64BE(2))
    : sizeCode === 126 ? this.#header.readUInt16BE(2) : sizeCode;
   const start = opcode === 0 ? this.#fragment.length : 0;
   if ((sizeCode === 126 && size < 126) || (sizeCode === 127 && size < 65536)) {
    this.#fail(new Error('Invalid relay WebSocket frame length'), 1002);
    return offset;
   }
   if (start + size > MAX_PAYLOAD) {
    this.#fail(new Error('Relay WebSocket payload exceeds the limit'), 1009);
    return offset;
   }
   if (!fin && opcode !== 0) this.#fragment = {opcode, data: Buffer.allocUnsafe(MAX_PAYLOAD), length: 0};
   const payload = this.#fragment && !control
    ? this.#fragment.data.subarray(start, start + size)
    : Buffer.allocUnsafe(size);
   this.#frame = {opcode, fin, payload, received: 0};
   this.#headerBytes = 0;
   return offset;
  }
  return offset;
 }

 #receiveFrame({opcode, fin, payload}) {
  if (opcode === 8) {
   this.#receiveClose(payload);
   return;
  }
  if (opcode === 9) {
   this.#writeFrame(maskedFrame(10, payload));
   return;
  }
  if (opcode === 10) return;

  if (this.#fragment) {
   this.#fragment.length += payload.length;
   if (!fin) return;
   opcode = this.#fragment.opcode;
   payload = this.#fragment.data.subarray(0, this.#fragment.length);
   this.#fragment = null;
  }
  let data = payload;
  if (opcode === 1) {
   try { data = utf8.decode(payload); }
   catch {
    this.#fail(new Error('Invalid relay WebSocket text'), 1007);
    return;
   }
  }
  if (this.#state === OPEN) this.onmessage?.({data});
 }

 #receiveClose(payload) {
  const code = payload.length ? payload.readUInt16BE() : 1005;
  if (payload.length && !validCloseCode(code)) {
   this.#fail(new Error('Invalid relay WebSocket close status'), 1002);
   return;
  }
  try { utf8.decode(payload.subarray(2)); }
  catch {
   this.#fail(new Error('Invalid relay WebSocket close reason'), 1007);
   return;
  }
  this.#peerCode = code;
  this.#stopInput();
  if (this.#state === OPEN) {
   this.#startClosing();
   this.#endWithClose(payload);
  } else {
   this.#socket.end();
  }
 }
}
