import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {EventEmitter} from 'node:events';
import {registerHooks} from 'node:module';
import {fileURLToPath} from 'node:url';
import {buildHexOcrWorker, createPersistentOcrWorker} from '../services/hex-card-ocr.mjs';
import {createRoomService} from '../services/room.mjs';
import {ROOM_PROTOCOL, makeMemberId, sanitizeMemberId, sanitizeShare, validateHello, validateWelcome, validateJoin, validateLeave} from '../src/core/room.mjs';
import {relayHello, validateRelayHello, relayWelcome, relayJoin, relayLeave, sanitizeRelayState, sanitizeRelayStateFrame} from '../src/core/room-relay.mjs';
import relayWorker, {RoomHub} from '../relay/worker.js';
import {withTempDir} from './helpers/test-fixtures.mjs';

const execFileAsync = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function renderSampleChinesePng() {
  // Generate a small crisp Chinese PNG buffer in memory via built-in .NET System.Drawing
  const script = `
Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap(320, 80)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::White)
$font = New-Object System.Drawing.Font("Microsoft YaHei UI", 24, [System.Drawing.FontStyle]::Bold)
$g.DrawString("海克斯测试", $font, [System.Drawing.Brushes]::Black, 20, 20)
$ms = New-Object System.IO.MemoryStream
$bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
[Console]::Out.Write([Convert]::ToBase64String($ms.ToArray()))
$g.Dispose(); $bmp.Dispose(); $ms.Dispose()
`;
  const {stdout} = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {windowsHide: true});
  return Buffer.from(stdout.trim(), 'base64');
}

test('native WinRT hex-ocr-worker compiles cleanly, recognizes in-memory PNG without temp files and distinguishes error states', {skip: process.platform !== 'win32'}, async t => {
  const dir = await withTempDir(t, 'phase4-native-ocr-');
  const exe = await buildHexOcrWorker(dir, path.join(root, 'electron/hex-ocr-worker.cs'));
  const stat = await fs.stat(exe);
  assert.ok(stat.size > 2000 && stat.size < 100000, `unexpected native OCR binary size: ${stat.size}`);

  // Second build hits SHA-256 stamp cache without recompiling
  const cachedExe = await buildHexOcrWorker(dir, path.join(root, 'electron/hex-ocr-worker.cs'));
  assert.equal(cachedExe, exe);

  const worker = createPersistentOcrWorker({executable: exe, preferNative: true});
  try {
    const ready = await worker.warmup();
    assert.equal(ready, true);
    assert.equal(worker.isNative(), true);
    assert.equal(worker.isReady(), true);
    const info = worker.engineInfo();
    assert.equal(typeof info.engine, 'boolean');

    // Corrupt PNG bytes return [] and report decode_error (or no_language_pack) without crashing the worker
    const badRows = await worker.recognizeLines(Buffer.from('not-a-png'));
    assert.deepEqual(badRows, []);
    assert.ok(['decode_error', 'no_language_pack'].includes(worker.lastStatus()));
    assert.equal(worker.isReady(), true, 'decode error must keep persistent native worker alive');

    // Real in-memory PNG buffer recognized with zero temp PNG writes in dir
    const png = await renderSampleChinesePng();
    const rows = await worker.recognizeLines(png);
    if (info.engine) {
      assert.equal(worker.lastStatus(), 'ok');
      assert.ok(rows.length >= 1, 'expected at least one OCR line');
      assert.ok(rows.some(r => /海克斯|测试/.test(r.text)), `unexpected OCR output: ${JSON.stringify(rows)}`);
    } else {
      assert.equal(worker.lastStatus(), 'no_language_pack');
    }
    const filesInDir = await fs.readdir(dir);
    assert.equal(filesInDir.some(f => f.endsWith('.png')), false, 'native OCR must not write temp PNGs');
  } finally {
    await worker.destroy();
    // Wait briefly for Windows to release the exe handle before withTempDir removes dir.
    await new Promise(r => setTimeout(r, 150));
  }
});

test('room protocol validates per-room random memberId, blocks spoofing and stays backward compatible with legacy peers', () => {
  const idA = makeMemberId();
  const idB = makeMemberId();
  assert.ok(sanitizeMemberId(idA));
  assert.ok(sanitizeMemberId(idB));
  assert.notEqual(idA, idB);
  assert.equal(sanitizeMemberId('short'), null);
  assert.equal(sanitizeMemberId('bad spaces!!'), null);

  // Hello / Welcome / Join / Leave round-trip with and without memberId
  const legacyHello = validateHello({kind: 'hello', v: ROOM_PROTOCOL, room: '123456', pin: '654321', nick: 'OldPeer'});
  assert.equal(legacyHello.memberId, undefined);
  const modernHello = validateHello({kind: 'hello', v: ROOM_PROTOCOL, room: '123456', pin: '654321', nick: 'NewPeer', memberId: idA});
  assert.equal(modernHello.memberId, idA);
  assert.equal(validateHello({kind: 'hello', v: ROOM_PROTOCOL, room: '123456', pin: '654321', nick: 'BadPeer', memberId: '!!!'}), null);

  const welcome = validateWelcome(relayWelcome('123456', [{nick: 'NewPeer', memberId: idA, packedStates: 2}, {nick: 'OldPeer'}, {nick: 'toString'}, {nick: 'constructor'}]));
  assert.deepEqual(welcome.members, ['NewPeer', 'OldPeer', 'toString', 'constructor']);
  assert.equal(Object.getPrototypeOf(welcome.memberIds), null, 'memberIds must use null prototype');
  assert.equal(welcome.memberIds.NewPeer, idA);
  assert.equal(welcome.memberIds.toString, undefined);
  assert.equal(welcome.memberIds.constructor, undefined);
  assert.equal(validateJoin(relayJoin('NewPeer', 2, idA)).memberId, idA);
  assert.equal(validateLeave(relayLeave('NewPeer', idA)).memberId, idA);

  // Relay hello & state anti-spoofing
  const pinHash = 'a'.repeat(64);
  const rHello = relayHello('123456', pinHash, 'NewPeer', {memberId: idA});
  assert.equal(validateRelayHello(rHello, {room: '123456'}).memberId, idA);

  const rawState = {kind: 'state', v: ROOM_PROTOCOL, from: 'NewPeer', lineup: [], pick: null, at: 10};
  const stamped = sanitizeRelayStateFrame(rawState, 'NewPeer', idA);
  assert.equal(JSON.parse(stamped.line).memberId, idA);
  assert.equal(JSON.parse(sanitizeRelayState(JSON.stringify(rawState), 'NewPeer', idA)).memberId, idA);
  assert.equal(sanitizeRelayStateFrame({...rawState, memberId: idB}, 'NewPeer', idA), null, 'spoofed memberId must be dropped');
  assert.equal(sanitizeRelayStateFrame({...rawState, memberId: idA}, 'OldPeer', null), null, 'unregistered peer cannot inject memberId');
  assert.equal(sanitizeShare({...rawState, memberId: 'bad id!'}), null);
});

test('LAN room service rotates random memberId per session and propagates it across host and guest', async t => {
  const hostSvc = createRoomService({nick: '房主', listenHost: '127.0.0.1', discovery: false});
  const guestSvc = createRoomService({nick: '队友', listenHost: '127.0.0.1', discovery: false});
  t.after(() => { guestSvc.dispose(); hostSvc.dispose(); });

  const hosted1 = await hostSvc.host({code: '314159'});
  const hostId1 = hosted1.members.find(m => m.self).memberId;
  assert.ok(sanitizeMemberId(hostId1));

  const joined = await guestSvc.join({host: '127.0.0.1', port: hosted1.port, room: hosted1.room, pin: hosted1.pin});
  const guestSelf = joined.members.find(m => m.self);
  const guestSawHost = joined.members.find(m => !m.self);
  assert.ok(sanitizeMemberId(guestSelf.memberId));
  assert.notEqual(guestSelf.memberId, hostId1);
  assert.equal(guestSawHost.memberId, hostId1);

  const hostSawGuest = hostSvc.snapshot().members.find(m => !m.self);
  assert.equal(hostSawGuest.memberId, guestSelf.memberId);

  // Leave and re-host produces a brand new uncorrelatable memberId
  guestSvc.leave();
  hostSvc.leave();
  assert.equal(hostSvc.snapshot().members[0].memberId, undefined);
  const hosted2 = await hostSvc.host({code: '314159'});
  const hostId2 = hosted2.members.find(m => m.self).memberId;
  assert.ok(sanitizeMemberId(hostId2));
  assert.notEqual(hostId2, hostId1);
});

test('Cloudflare Worker RoomHub rejects duplicate memberId and prevents state spoofing', async t => {
  const prevPair = globalThis.WebSocketRequestResponsePair;
  globalThis.WebSocketRequestResponsePair = class WebSocketRequestResponsePair {
    constructor(request, response) { this.request = request; this.response = response; }
  };
  t.after(() => {
    if (prevPair === undefined) delete globalThis.WebSocketRequestResponsePair;
    else globalThis.WebSocketRequestResponsePair = prevPair;
  });
  const store = new Map();
  const sockets = [];
  const state = {
    setWebSocketAutoResponse() {},
    acceptWebSocket(ws) { sockets.push(ws); },
    getWebSockets: () => sockets,
    storage: {
      get: async k => store.get(k),
      put: async (k, v) => store.set(k, v),
      delete: async k => store.delete(k),
    },
  };
  const hub = new RoomHub(state, {});
  const makeSocket = () => ({
    readyState: 1,
    attachment: {room: '654321', nick: null, at: Date.now()},
    sent: [],
    closed: null,
    serializeAttachment(v) { this.attachment = v; },
    deserializeAttachment() { return this.attachment; },
    send(msg) { this.sent.push(msg); },
    close(code, reason) { this.closed = {code, reason}; this.readyState = 3; },
  });

  const pinHash = 'b'.repeat(64);
  const idA = makeMemberId();
  const idB = makeMemberId();
  const s1 = makeSocket(), s2 = makeSocket(), s3 = makeSocket();
  sockets.push(s1, s2, s3);

  await hub.webSocketMessage(s1, JSON.stringify(relayHello('654321', pinHash, 'Alpha', {memberId: idA})));
  assert.equal(JSON.parse(s1.sent[0]).kind, 'welcome');

  // Duplicate memberId under a different nickname must be rejected with 4003
  await hub.webSocketMessage(s2, JSON.stringify(relayHello('654321', pinHash, 'Beta', {memberId: idA})));
  assert.equal(s2.closed?.code, 4003);

  // Distinct memberId joins cleanly and receives Alpha's memberId in welcome
  await hub.webSocketMessage(s3, JSON.stringify(relayHello('654321', pinHash, 'Gamma', {memberId: idB})));
  const welcome = JSON.parse(s3.sent[0]);
  assert.equal(welcome.kind, 'welcome');
  assert.equal(welcome.members[0].memberId, idA);

  // Spoofed state from Gamma carrying Alpha's memberId is dropped
  const before = s1.sent.length;
  await hub.webSocketMessage(s3, JSON.stringify({kind: 'state', v: ROOM_PROTOCOL, from: 'Gamma', memberId: idA, lineup: [], pick: null, at: 1}));
  assert.equal(s1.sent.length, before);

  // Legitimate state from Gamma is forwarded with Gamma's memberId
  await hub.webSocketMessage(s3, JSON.stringify({kind: 'state', v: ROOM_PROTOCOL, from: 'Gamma', memberId: idB, lineup: [], pick: null, at: 2}));
  assert.equal(s1.sent.length, before + 1);
  assert.equal(JSON.parse(s1.sent.at(-1)).memberId, idB);
});

test('native hex-ocr-worker rejects PATH: / arbitrary file paths directly via stdin', {skip: process.platform !== 'win32'}, async t => {
  const {spawn} = await import('node:child_process');
  const dir = await withTempDir(t, 'phase4-ocr-nopath-');
  const exe = await buildHexOcrWorker(dir, path.join(root, 'electron/hex-ocr-worker.cs'));
  const child = spawn(exe, [], {windowsHide: true, stdio: ['pipe', 'pipe', 'ignore']});
  const lines = [];
  let buf = '';
  const nextLine = () => new Promise((resolve, reject) => {
    const check = () => {
      const idx = buf.indexOf('\n');
      if (idx >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        resolve(line);
        return true;
      }
      return false;
    };
    if (check()) return;
    const onData = chunk => { buf += chunk; if (check()) child.stdout.off('data', onData); };
    child.stdout.on('data', onData);
    child.once('exit', () => reject(Error('worker exited early')));
  });
  child.stdout.setEncoding('utf8');
  try {
    const ready = await nextLine();
    assert.ok(ready.startsWith('READY '));
    child.stdin.write(`PATH:${path.join(root, 'assets/icon.png')}\n`);
    const resp = JSON.parse(await nextLine());
    assert.ok(['decode_error', 'no_language_pack'].includes(resp.status));
    assert.deepEqual(resp.rows, []);
    child.stdin.write('EXIT\n');
    child.stdin.end();
  } finally {
    await new Promise(resolve => {
      if (child.exitCode !== null) return resolve();
      const timer = setTimeout(() => { try { child.kill(); } catch {} resolve(); }, 400);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
    });
    await new Promise(r => setTimeout(r, 120));
  }
});

test('owned Node relay enforces memberId uniqueness/anti-spoofing, reserved-nick structuredClone and rotates memberId cleanly on 4003 reconnect', async t => {
  const url = new URL('../relay/node-server.mjs', import.meta.url);
  const mockWs = 'data:text/javascript,' + encodeURIComponent(`
    export const WebSocket = {OPEN: 1};
    export class WebSocketServer {
      constructor() { this.clients = new Set(); }
      handleUpgrade(_req, socket, _head, cb) {
        this.clients.add(socket);
        socket.once('close', () => this.clients.delete(socket));
        cb(socket);
      }
      close() {}
    }
  `);
  const hook = registerHooks({
    resolve(name, context, next) {
      if (name === 'ws' && context.parentURL?.startsWith(url.href)) return {url: mockWs, shortCircuit: true};
      return next(name, context);
    },
  });
  let relay;
  try {
    relay = (await import(url.href + '?phase4=' + Date.now() + Math.random())).createRelayServer();
  } finally {
    hook.deregister();
  }
  t.after(relay.stop);

  const connectRaw = room => {
    const sock = Object.assign(new EventEmitter(), {
      readyState: 1,
      bufferedAmount: 0,
      sent: [],
      closedWith: null,
      send(line, done) { this.sent.push(line); done?.(); },
      ping() { this.emit('pong'); },
      close(code, reason) {
        if (this.readyState === 3) return;
        this.closedWith = {code, reason};
        this.readyState = 3;
        queueMicrotask(() => this.emit('close'));
      },
      terminate() { this.close(1006, 'terminated'); },
    });
    relay.server.emit('upgrade', {url: `/room/${room}`}, sock, Buffer.alloc(0));
    return sock;
  };

  // 1. Live relay/node-server.mjs enforces duplicate memberId rejection and anti-spoofing
  const pinHash = 'c'.repeat(64);
  const idA = makeMemberId();
  const idB = makeMemberId();
  const ws1 = connectRaw('777888');
  const ws2 = connectRaw('777888');
  const ws3 = connectRaw('777888');

  ws1.emit('message', Buffer.from(JSON.stringify(relayHello('777888', pinHash, 'One', {memberId: idA}))), false);
  assert.equal(JSON.parse(ws1.sent[0]).kind, 'welcome');

  ws2.emit('message', Buffer.from(JSON.stringify(relayHello('777888', pinHash, 'Two', {memberId: idA}))), false);
  assert.equal(ws2.closedWith?.code, 4003, 'duplicate memberId must be closed with 4003');

  ws3.emit('message', Buffer.from(JSON.stringify(relayHello('777888', pinHash, 'Three', {memberId: idB}))), false);
  const welcome3 = JSON.parse(ws3.sent[0]);
  assert.equal(welcome3.members[0].memberId, idA);
  assert.equal(JSON.parse(ws1.sent.at(-1)).memberId, idB);

  const countBefore = ws1.sent.length;
  ws3.emit('message', Buffer.from(JSON.stringify({kind: 'state', v: ROOM_PROTOCOL, from: 'Three', memberId: idA, lineup: [], pick: null, at: 1})), false);
  assert.equal(ws1.sent.length, countBefore, 'spoofed memberId state must be dropped');
  ws3.emit('message', Buffer.from(JSON.stringify({kind: 'state', v: ROOM_PROTOCOL, from: 'Three', memberId: idB, lineup: [], pick: null, at: 2})), false);
  assert.equal(ws1.sent.length, countBefore + 1);
  assert.equal(JSON.parse(ws1.sent.at(-1)).memberId, idB);

  // 2. Stale-socket 4003 reconnect via createRoomService against real relay/node-server.mjs
  // rotates ownMemberId alongside nick rename AND keeps reserved-nick peers structuredClone-safe!
  const legacyToString = connectRaw('777999');
  const seenHellos = [];
  const clientSockets = [];
  const bridgeFactory = targetUrl => {
    const room = new URL(targetUrl).pathname.split('/').at(-1);
    const serverSock = Object.assign(new EventEmitter(), {
      readyState: 1,
      bufferedAmount: 0,
      send(line, done) {
        done?.();
        queueMicrotask(() => { if (clientSock.readyState === 1) clientSock.onmessage?.({data: line}); });
      },
      ping() { this.emit('pong'); },
      close(code = 1000, reason = '') {
        if (this.readyState === 3) return;
        this.readyState = 3;
        queueMicrotask(() => {
          this.emit('close');
          if (clientSock.readyState !== 3) {
            clientSock.readyState = 3;
            clientSock.onclose?.({code, reason});
          }
        });
      },
      terminate() { this.close(1006, 'terminated'); },
    });
    const clientSock = {
      readyState: 0,
      bufferedAmount: 0,
      serverSock,
      onopen: null, onmessage: null, onclose: null, onerror: null,
      send(data) {
        try {
          const parsed = JSON.parse(String(data));
          if (parsed.kind === 'hello') seenHellos.push(parsed);
        } catch {}
        serverSock.emit('message', Buffer.from(String(data)), false);
      },
      close(code = 1000, reason = '') {
        if (this.readyState === 3) return;
        this.readyState = 3;
        serverSock.close(code, reason);
      },
    };
    clientSockets.push(clientSock);
    queueMicrotask(() => {
      relay.server.emit('upgrade', {url: `/room/${room}`}, serverSock, Buffer.alloc(0));
      clientSock.readyState = 1;
      clientSock.onopen?.();
    });
    return clientSock;
  };

  // Seed a legacy peer named "toString" (no memberId) in room 777999
  const svc = createRoomService({nick: 'Player', relayBackoffMs: 15, webSocketFactory: bridgeFactory});
  t.after(() => svc.dispose());

  // First connect Player to establish pinHash, then join legacy "toString" peer, then simulate half-open drop
  const joined = await svc.relay({url: 'wss://relay.example.com', room: '777999', pin: '123456'});
  const originalMemberId = joined.members.find(m => m.self).memberId;
  assert.ok(sanitizeMemberId(originalMemberId));

  // Add a legacy peer named "toString" with the same pinHash
  legacyToString.emit('message', Buffer.from(JSON.stringify(relayHello('777999', seenHellos[0].pinHash, 'toString'))), false);
  await new Promise(r => setTimeout(r, 30));

  // Simulate half-open drop on client side ONLY (server still holds clientSockets[0].serverSock!)
  const firstClient = clientSockets[0];
  firstClient.readyState = 3;
  firstClient.onclose?.({code: 1006, reason: 'half-open'});

  await new Promise((resolve, reject) => {
    const deadline = setTimeout(() => reject(Error(`reconnect did not recover: ${JSON.stringify(svc.snapshot())}`)), 2500);
    const poll = setInterval(() => {
      const snap = svc.snapshot();
      const self = snap.members.find(m => m.self);
      if (snap.link === 'connected' && self?.nick === 'Player2') {
        clearTimeout(deadline);
        clearInterval(poll);
        resolve();
      }
    }, 15);
  });

  const finalSnap = svc.snapshot();
  // Must survive Electron IPC structuredClone cleanly even with legacy peer "toString" in welcome.members!
  const cloned = structuredClone(finalSnap);
  const toStringPeer = cloned.members.find(m => m.nick === 'toString');
  assert.ok(toStringPeer, 'legacy reserved-nick peer must be present');
  assert.equal(toStringPeer.memberId, undefined, 'reserved-nick peer must not inherit Object.prototype properties');

  const recoveredSelf = cloned.members.find(m => m.self);
  assert.equal(recoveredSelf.nick, 'Player2');
  assert.ok(sanitizeMemberId(recoveredSelf.memberId));
  assert.notEqual(recoveredSelf.memberId, originalMemberId, '4003 reconnect must rotate memberId');
  assert.ok(seenHellos.length >= 3);
  assert.notEqual(seenHellos.at(-1).memberId, seenHellos[0].memberId);

  firstClient.serverSock.close(1000, 'cleanup');
  legacyToString.close(1000, 'cleanup');
});
