import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash, generateKeyPairSync} from 'node:crypto';
import dgram from 'node:dgram';
import dns from 'node:dns/promises';
import {EventEmitter, once} from 'node:events';
import fs from 'node:fs/promises';
import https from 'node:https';
import {registerHooks, syncBuiltinESMExports} from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls, {createServer as createTlsServer} from 'node:tls';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import vm from 'node:vm';
import zlib from 'node:zlib';
import relayWorker, {RoomHub} from '../relay/worker.js';
import {DATA_FEED_KEYS, verifyFeedEnvelope} from '../services/data-feed.mjs';
import {createLcuEventSubscriber, LoopbackWebSocket} from '../services/lcu-events.mjs';
import {PinnedRelayWebSocket} from '../services/pinned-relay-websocket.mjs';
import {createRoomService, DISCOVERY_GROUP} from '../services/room.mjs';
import {loadServerSeed} from '../services/server-data-collector.mjs';
import {publishServerData} from '../services/server-data-publish.mjs';
import {dataHash, loadServerData, pruneServerData, stageServerData} from '../services/server-data-store.mjs';
import {packRoomState} from '../src/core/room-frame.mjs';
import {DEFAULT_RELAY_URL, RELAY_HEALTH, normalizeRelayUrl, sanitizeRelayState, sanitizeRelayStateFrame} from '../src/core/room-relay.mjs';
import {ROOM_PROTOCOL, PACKED_STATES_VERSION, encodeDiscovery} from '../src/core/room.mjs';

async function webSocketTlsFixture(t) {
  // Disposable self-signed certificate and key for the test server only.
  const key = [
    '-----BEGIN PRIVATE KEY-----',
    'MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgXLIFLEWyVqWQ9tIO',
    'HIyiettzXcd14Nv5dxMAkvANljGhRANCAASJM1qMTOrIkrHdoUH766y2ZZShNWOf',
    '5asP8rld3vEuEC3os6FAFQVp33LJmBZjRytgiq+ZG9KcmOXzJvtZK1ht',
    '-----END PRIVATE KEY-----'
  ].join('\n');
  const cert = [
    '-----BEGIN CERTIFICATE-----',
    'MIIBjzCCATSgAwIBAgIUbvagTQdi4kxOXTHOVdYkKzaucMYwCgYIKoZIzj0EAwIw',
    'FDESMBAGA1UEAwwJMTI3LjAuMC4xMB4XDTI2MTIwMTE4MTExMloXDTM2MTEyODE4',
    'MTExMlowFDESMBAGA1UEAwwJMTI3LjAuMC4xMFkwEwYHKoZIzj0CAQYIKoZIzj0D',
    'AQcDQgAEiTNajEzqyJKx3aFB++ustmWUoTVjn+WrD/K5Xd7xLhAt6LOhQBUFad9y',
    'yZgWY0crYIqvmRvSnJjl8yb7WStYbaNkMGIwHQYDVR0OBBYEFGfrcEoPI7DK239o',
    '/FH4Qdxy88HBMB8GA1UdIwQYMBaAFGfrcEoPI7DK239o/FH4Qdxy88HBMA8GA1Ud',
    'EwEB/wQFMAMBAf8wDwYDVR0RBAgwBocEfwAAATAKBggqhkjOPQQDAgNJADBGAiEA',
    'lv4Mnj7c1qZVo+d45FHjdNy1hC9bEODPqujlhvJN9Z4CIQCDxd/rDnTjgef3YFra',
    '0skxF02TJHwmNh5E7YODK51rGw==',
    '-----END CERTIFICATE-----'
  ].join('\n');
  const peer = Promise.withResolvers();
  const rawSockets = new Set();
  const server = createTlsServer({key, cert, ALPNProtocols: ['http/1.1']}, socket => {
    const closed = new Promise(resolve => socket.once('close', resolve));
    let data = Buffer.alloc(0);
    let wake;
    socket.on('data', chunk => {
      data = Buffer.concat([data, chunk]);
      wake?.();
    });
    socket.once('close', () => wake?.());
    socket.on('error', () => {});

    function waitForData() {
      assert.equal(socket.destroyed, false, 'TLS peer closed before receiving the expected bytes');
      return new Promise(resolve => { wake = resolve; });
    }

    function take(size) {
      const bytes = data.subarray(0, size);
      data = data.subarray(size);
      return bytes;
    }

    peer.resolve({
      socket, closed,
      async readUpgrade() {
        let end;
        while ((end = data.indexOf('\r\n\r\n')) < 0) await waitForData();
        const request = take(end + 4).toString('ascii');
        const key = /^Sec-WebSocket-Key: ([A-Za-z0-9+/]+==)\r$/im.exec(request)?.[1];
        assert.ok(key);
        assert.equal(Buffer.from(key, 'base64').length, 16);
        const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
        return {request, accept};
      },
      async readFrame() {
        while (data.length < 2) await waitForData();
        const [flags, length] = take(2);
        assert.equal(flags & 0xf0, 0x80, 'client frames use FIN with no extensions');
        assert.equal(length >> 7, 1, 'client frames are masked');
        let size = length & 0x7f;
        assert.notEqual(size, 127, 'fixture expects only short client messages');
        if (size === 126) {
          while (data.length < 2) await waitForData();
          size = take(2).readUInt16BE();
        }
        while (data.length < 4 + size) await waitForData();
        const mask = take(4);
        const payload = Buffer.from(take(size));
        for (let index = 0; index < payload.length; index++) payload[index] ^= mask[index % 4];
        return {opcode: flags & 0x0f, payload};
      },
    });
  });
  server.on('connection', socket => {
    rawSockets.add(socket);
    socket.once('close', () => rawSockets.delete(socket));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    for (const socket of rawSockets) socket.destroy();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  });
  return {peer: peer.promise, port: server.address().port, cert};
}

async function lcuTlsFixture(t) {
  const {peer, port} = await webSocketTlsFixture(t);
  const connected = Promise.withResolvers();
  const disconnected = Promise.withResolvers();
  const event = Promise.withResolvers();
  const states = [];
  const subscriber = createLcuEventSubscriber({
    onEvent: event.resolve,
    onStateChange(state) {
      states.push(state);
      (state ? connected : disconnected).resolve();
    },
  });
  t.after(() => subscriber.disconnect());
  subscriber.sync({port, password: 'lcu-fixture'});
  const client = await peer;
  const {request, accept} = await client.readUpgrade();
  return {client, request, accept, subscriber, states, connected, disconnected, event};
}

function lcuUpgradeResponse(accept, headers = []) {
  return [
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: keep-alive, Upgrade',
    'Sec-WebSocket-Accept: ' + accept,
    ...headers,
    '', '',
  ].join('\r\n');
}

function lcuServerFrameHeader(opcode, size, fin = true) {
  const lengthCode = size < 126 ? size : size < 65536 ? 126 : 127;
  const header = Buffer.alloc(lengthCode < 126 ? 2 : lengthCode === 126 ? 4 : 10);
  header[0] = (fin ? 0x80 : 0) | opcode;
  header[1] = lengthCode;
  if (lengthCode === 126) header.writeUInt16BE(size, 2);
  if (lengthCode === 127) header.writeBigUInt64BE(BigInt(size), 2);
  return header;
}

function lcuServerFrame(opcode, payload, fin = true) {
  return Buffer.concat([lcuServerFrameHeader(opcode, payload.length, fin), payload]);
}

test('LCU WebSocket authenticates over loopback TLS and handles fragmented WAMP, ping and close', {timeout: 5000}, async t => {
  const {client, request, accept, states, disconnected, event} = await lcuTlsFixture(t);
  assert.match(request, /^GET \/ HTTP\/1\.1\r\n/);
  assert.match(request, /^Host: 127\.0\.0\.1:\d+\r$/m);
  assert.match(request, /^Upgrade: websocket\r$/mi);
  assert.match(request, /^Connection: Upgrade\r$/mi);
  assert.match(request, /^Sec-WebSocket-Version: 13\r$/mi);
  assert.match(request, /^Sec-WebSocket-Protocol: wamp\r$/mi);
  assert.ok(request.includes('Authorization: Basic ' + Buffer.from('riot:lcu-fixture').toString('base64') + '\r\n'));

  const uri = '/lol-lobby/v2/lobby';
  const topic = 'OnJsonApiEvent_lol-lobby_v2_lobby';
  const message = Buffer.from(JSON.stringify([8, topic, {uri, eventType: 'Update', data: '角色'}]));
  const text = Buffer.alloc(512 * 1024, ' ');
  message.copy(text);
  const split = message.indexOf(Buffer.from('角')) + 1;
  const ping = Buffer.from('keepalive');
  const frames = [
    lcuServerFrame(0x1, text.subarray(0, split), false),
    lcuServerFrame(0x9, ping),
    lcuServerFrame(0x0, text.subarray(split, split + 200), false),
    lcuServerFrame(0x0, text.subarray(split + 200)),
    lcuServerFrame(0x2, Buffer.from(JSON.stringify([8, topic, {uri, eventType: 'Delete'}]))),
  ];
  const upgrade = lcuUpgradeResponse(accept, ['Sec-WebSocket-Protocol: wamp']);
  client.socket.write(upgrade.slice(0, 38));
  client.socket.write(Buffer.concat([Buffer.from(upgrade.slice(38)), ...frames]));

  for (const expected of [
    'OnJsonApiEvent_lol-gameflow_v1_gameflow-phase',
    'OnJsonApiEvent_lol-champ-select_v1_session',
    topic,
  ]) {
    const {opcode, payload} = await client.readFrame();
    assert.equal(opcode, 0x1);
    assert.deepEqual(JSON.parse(payload), [5, expected]);
  }
  assert.deepEqual(await client.readFrame(), {opcode: 0xa, payload: ping});
  assert.deepEqual(await event.promise, {topic, uri, eventType: 'Update'});

  const close = Buffer.from([0x03, 0xe8]);
  client.socket.write(lcuServerFrame(0x8, close));
  assert.deepEqual(await client.readFrame(), {opcode: 0x8, payload: close});
  await Promise.all([client.closed, disconnected.promise]);
  assert.deepEqual(states, [true, false]);
});

test('LCU WebSocket rejects redirects, incorrect upgrade proofs and invalid frame headers', async t => {
  for (const [name, reply] of [
    ['redirect', () => 'HTTP/1.1 302 Found\r\nLocation: https://example.invalid/\r\n\r\n'],
    ['incorrect accept digest', () => lcuUpgradeResponse('wrong')],
    ['unoffered protocol', accept => lcuUpgradeResponse(accept, ['Sec-WebSocket-Protocol: chat'])],
    ['case-mismatched protocol', accept => lcuUpgradeResponse(accept, ['Sec-WebSocket-Protocol: WAMP'])],
    ['unoffered extension', accept => lcuUpgradeResponse(accept, ['Sec-WebSocket-Extensions: permessage-deflate'])],
  ]) {
    await t.test(name, {timeout: 5000}, async inner => {
      const {client, states, accept} = await lcuTlsFixture(inner);
      client.socket.write(reply(accept));
      await client.closed;
      assert.deepEqual(states, []);
    });
  }

  for (const [name, frame] of [
    ['reserved bit', Buffer.from([0xc1, 0])],
    ['masked server frame', Buffer.from([0x81, 0x80])],
    ['signed 64-bit length prefix', Buffer.from([0x81, 127, 0x80])],
    ['oversized frame', lcuServerFrameHeader(0x1, 512 * 1024 + 1)],
    ['oversized fragmented message', Buffer.concat([
      lcuServerFrame(0x1, Buffer.from('x'), false),
      lcuServerFrameHeader(0x0, 512 * 1024),
    ])],
  ]) {
    await t.test(name, {timeout: 5000}, async inner => {
      const {client, accept, states, connected, disconnected} = await lcuTlsFixture(inner);
      client.socket.write(lcuUpgradeResponse(accept));
      await connected.promise;
      client.socket.write(frame);
      await Promise.all([client.closed, disconnected.promise]);
      assert.deepEqual(states, [true, false]);
    });
  }
});

test('LCU outbound text and pong share a bounded queue and close has a deadline', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  let socket, secure;
  const connect = t.mock.method(tls, 'connect', (_options, callback) => {
    secure = callback;
    socket = Object.assign(new EventEmitter(), {
      writableLength: 0, writes: [], destroys: 0,
      write(data) { this.writes.push(data); },
      end() {}, destroySoon() {},
      destroy() { this.destroys++; this.emit('close'); },
    });
    return socket;
  });
  syncBuiltinESMExports();
  t.after(() => { connect.mock.restore(); syncBuiltinESMExports(); });
  const url = 'wss://127.0.0.1:1234/';
  for (const Authorization of [undefined, 12, 'a\rb', 'a\nb']) {
    assert.throws(() => new LoopbackWebSocket(url, {headers: {Authorization}}), /authorization header/);
  }
  assert.equal(connect.mock.callCount(), 0);

  function open() {
    const ws = new LoopbackWebSocket(url, {headers: {Authorization: 'Basic fixture'}});
    secure();
    const key = /^Sec-WebSocket-Key: (.+)\r$/m.exec(socket.writes.pop())[1];
    const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.emit('data', Buffer.from(lcuUpgradeResponse(accept)));
    return ws;
  }
  for (const kind of ['text', 'pong']) {
    const ws = open();
    const send = kind === 'text' ? () => ws.send('a') : () => socket.emit('data', lcuServerFrame(9, Buffer.from('a')));
    socket.writableLength = 256 * 1024 - 7; // One byte plus the six-byte masked header.
    send();
    assert.equal(socket.writes.length, 1);
    const error = once(ws, 'error');
    socket.writableLength++;
    send();
    assert.match((await error)[0].message, /queue/);
    assert.equal(socket.writes.length, 1);
    assert.equal(socket.destroys, 1);
  }
  open().close();
  t.mock.timers.tick(499);
  assert.equal(socket.destroys, 0);
  t.mock.timers.tick(1);
  assert.equal(socket.destroys, 1);
  open().close();
  socket.emit('close');
  t.mock.timers.tick(500);
  assert.equal(socket.destroys, 0, 'timely close cancels the forced destroy');
});

test('main IPC renews the release window after reply serialization only for the current main window', async () => {
  const {createRequire} = await import('node:module');
  const {createIpcGuard} = createRequire(import.meta.url)('../electron/kernel/ipc-guard.cjs');
  const window = id => ({webContents: {id, mainFrame: {}}, destroyed: false, isDestroyed() { return this.destroyed; }});
  const main = window(1), companion = window(2);
  let currentMain = main;
  const handlers = new Map(), mainRequests = new Map(), activity = [], immediates = [], timers = [];
  let now = 0;
  const guard = createIpcGuard({
    ipcMain: {handle: (name, handler) => handlers.set(name, handler)},
    appWindows: () => [main, companion],
    getMainWindow: () => currentMain,
    mainRequests,
    mainRelease: {activity: sender => activity.push({sender, now, busy: mainRequests.has(sender.webContents.id)})},
    scheduleImmediate: callback => immediates.push(callback),
    scheduleTimeout(callback, delay) {
      assert.equal(delay, 0);
      const timer = {callback, detached: false, unref() { this.detached = true; }};
      timers.push(timer);
      return timer;
    },
  });
  const invoke = (name, sender) => handlers.get(name)({sender: sender.webContents, senderFrame: sender.webContents.mainFrame});
  for (const name of ['bootstrap', 'data-snapshot', 'window-info']) {
    guard(name, () => name);
    activity.length = 0;
    assert.equal(await invoke(name, main), name);
    assert.deepEqual(activity.map(event => event.busy), [true, false]);
    assert.equal(immediates.length, 1);
    assert.equal(timers.length, name === 'window-info' ? 0 : 1);
    // Model a synchronous reply that takes longer than the one-second quiet period.
    now += 1200;
    immediates.shift()();
    assert.deepEqual(activity.at(-1), {sender: main, now, busy: false});
    if (timers.length) {
      const timer = timers.shift();
      assert.equal(timer.detached, true);
      now++;
      timer.callback();
      assert.deepEqual(activity.at(-1), {sender: main, now, busy: false});
    }
  }
  activity.length = 0;
  assert.equal(await invoke('bootstrap', companion), 'bootstrap');
  assert.deepEqual([activity.length, immediates.length, timers.length], [0, 0, 0]);
  for (const replaced of [true, false]) {
    currentMain = main;
    main.destroyed = false;
    await invoke('bootstrap', main);
    if (replaced) currentMain = window(3);
    else main.destroyed = true;
    const before = activity.length;
    immediates.shift()();
    timers.shift().callback();
    assert.equal(activity.length, before);
  }
});

test('Hex OCR warmup waits 250 ms and retires pending work on context changes and destruction', async t => {
  const source = await fs.readFile(new URL('../electron/hex-card-scanner.cjs', import.meta.url), 'utf8');
  const timers = new Set(), module = {exports: {}};
  let warmups = 0;
  const worker = {warmup() { warmups++; }};
  const dependencies = {
    'hex-card-ocr.mjs': {createPersistentOcrWorker: () => worker},
    'hex-auto-session.mjs': {createHexAutoSession: () => ({
      reset() {}, snapshot: () => ({}), onDetection: () => ({}),
    })},
  };
  vm.runInNewContext(source.replaceAll('import(', 'importDependency('), {
    module, require: () => ({ipcMain: {handle() {}, removeHandler() {}}}),
    importDependency: async specifier => dependencies[specifier.split('/').at(-1)] || {},
    setTimeout(callback, delay) {
      const timer = {callback, delay, detached: false, unref() { this.detached = true; }};
      timers.add(timer);
      return timer;
    },
    clearTimeout: timer => timers.delete(timer), clearInterval() {},
  });
  const scanner = module.exports({getHero: () => null, getOwned: () => [], isQuitting: () => false});
  t.after(() => scanner.destroy());
  const active = {active: true, foreground: true, gameId: '100', hero: 'Ashe'};
  const pendingWarmup = () => {
    const matches = [...timers].filter(timer => timer.delay === 250);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].detached, true);
    return matches[0];
  };
  const fire = timer => { assert.ok(timers.delete(timer)); timer.callback(); };
  scanner.setContext(active);
  await scanner.syncHud();
  assert.equal(warmups, 0);
  const first = pendingWarmup();
  scanner.setContext(active);
  assert.equal(pendingWarmup(), first);
  scanner.setContext({...active, hero: 'Lux'});
  assert.equal(timers.has(first), false);
  fire(pendingWarmup());
  scanner.setContext({...active, foreground: false});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(warmups, 0, 'a timer awaiting dependencies must check its context again');

  scanner.setContext(active);
  fire(pendingWarmup());
  await scanner.syncHud();
  assert.equal(warmups, 1);
  scanner.setContext({...active, gameId: '101'});
  pendingWarmup();
  scanner.destroy();
  assert.equal(timers.size, 0);
  assert.equal(warmups, 1);
});

const seedPath = fileURLToPath(new URL('../data/', import.meta.url));
let seedPromise;

async function stagedDataFixture(t) {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'rift-backend-data-'));
  t.after(() => fs.rm(parent, {recursive:true, force:true}));
  const root = path.join(parent, 'candidate');
  const seed = await (seedPromise ??= loadServerSeed(seedPath));
  const first = await stageServerData(root, seed);
  const replacement = structuredClone(seed);
  Object.values(replacement.rankings.entries)[0].boards.top[0].samples++;
  return {parent, root, first, replacement};
}

test('replacing a candidate decompresses only the four prior datasets and preserves validated storage', async t => {
  const {root, first, replacement} = await stagedDataFixture(t);
  const gunzip = zlib.gunzip;
  const spy = t.mock.method(zlib, 'gunzip', (...args) => gunzip(...args));
  syncBuiltinESMExports();
  let updated;
  try {
    // A separate module instance captures the instrumented function in promisify().
    const {stageServerData} = await import('../services/server-data-store.mjs?wave2c-gunzip-spy');
    updated = await stageServerData(root, replacement, {expectedRelease:first.pointer.release});
    assert.equal(spy.mock.callCount(), 4);
  } finally {
    spy.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(updated.changed, true);
  assert.deepEqual(updated.removed, [first.pointer.release]);
  assert.deepEqual(await loadServerData(root), {
    pointer:updated.pointer, manifest:updated.manifest, bundle:replacement,
  });
  assert.deepEqual(updated.bundle, replacement);
  assert.deepEqual(await fs.readdir(path.join(root, 'releases')), [updated.pointer.release]);
});

test('staging detects a concurrent pointer change even when the release ID is unchanged', async t => {
  const {root, first, replacement} = await stagedDataFixture(t);
  const releases = path.join(root, 'releases');
  const pointerFile = path.join(root, 'current.json');
  const manifest = {...first.manifest, createdAt:'2026-10-21T00:00:00.000Z'};
  const manifestBytes = JSON.stringify(manifest);
  const concurrent = {...first.pointer, manifestSha256:dataHash(manifestBytes)};
  const rename = fs.rename;
  t.mock.method(fs, 'rename', async (from, to) => {
    await rename(from, to);
    if (path.dirname(to) === releases && path.basename(from).startsWith('.staging-')) {
      await fs.writeFile(path.join(releases, concurrent.release, 'manifest.json'), manifestBytes);
      await fs.writeFile(pointerFile, JSON.stringify(concurrent));
    }
  });

  await assert.rejects(stageServerData(root, replacement, {expectedRelease:first.pointer.release}), /另一轮资料更新/);
  const active = await loadServerData(root);
  assert.deepEqual(active.pointer, concurrent);
  assert.deepEqual(active.manifest, manifest);
  await assert.rejects(pruneServerData(root, {current: first}), /另一轮资料更新/);
});

test('pruning uses bounded regular file reads and enforces the 64 KiB current.json limit', async t => {
  const {root, first} = await stagedDataFixture(t);
  const opened = t.mock.method(fs, 'open');
  const pointerFile = path.join(root, 'current.json');
  const padded = JSON.stringify(first.pointer).padEnd(64 * 1024, ' ');
  await fs.writeFile(pointerFile, padded);
  assert.deepEqual((await pruneServerData(root, {current: first})).pointer, first.pointer);
  const reads = opened.mock.calls.map(call => call.arguments[1]);
  assert.ok(reads.length >= 6);
  assert.ok(reads.every(flags => process.platform === 'win32' ? flags === 'r' : (flags & fs.constants.O_NONBLOCK) !== 0));
  await fs.appendFile(pointerFile, ' ');
  await assert.rejects(pruneServerData(root, {current: first}), /超限/);
});

test('cached validation cannot prune a usable fallback after active files change on disk', async t => {
  const {parent, root: oldRoot, first, replacement} = await stagedDataFixture(t);
  const root = path.join(parent, 'updated');
  const current = await stageServerData(root, replacement);
  const releases = path.join(root, 'releases');
  const active = path.join(releases, current.pointer.release);
  const fallback = path.join(releases, first.pointer.release);
  await fs.cp(path.join(oldRoot, 'releases', first.pointer.release), fallback, {recursive: true});
  const pointerFile = path.join(root, 'current.json');
  const pointer = JSON.stringify({...current.pointer, previousRelease: first.pointer.release});
  await fs.writeFile(pointerFile, pointer);

  async function assertRetained(expectedError) {
    await assert.rejects(pruneServerData(root, {current, expectedRelease: current.pointer.release}), expectedError);
    assert.equal(await fs.readFile(pointerFile, 'utf8'), pointer);
    assert.equal(dataHash(await fs.readFile(path.join(fallback, 'manifest.json'))), first.pointer.manifestSha256);
  }
  const manifestFile = path.join(active, 'manifest.json');
  const manifest = await fs.readFile(manifestFile);
  await fs.appendFile(manifestFile, ' ');
  await assertRetained();
  await fs.writeFile(manifestFile, manifest);

  for (const file of Object.values(current.manifest.files)) {
    const target = path.join(active, file.file);
    const original = await fs.readFile(target);
    await fs.unlink(target);
    await assertRetained();
    const changed = Buffer.from(original);
    changed[0] ^= 1;
    await fs.writeFile(target, changed);
    await assertRetained();
    await fs.writeFile(target, original);
  }
  await t.test('release symlinks are rejected before their targets are read', async () => {
    const target = path.join(active, 'game.json.gz'), saved = target + '.saved';
    await fs.rename(target, saved);
    try {
      try { await fs.symlink(saved, target, 'file'); }
      catch (error) {
        if (process.platform !== 'win32' || error.code !== 'EPERM') throw error;
        // A junction exercises the same link check on Windows without symlink privileges.
        await fs.symlink(fallback, target, 'junction');
      }
      assert.ok((await fs.lstat(target)).isSymbolicLink());
      await assertRetained(/普通文件/);
    } finally {
      await fs.rm(target, {force:true});
      await fs.rename(saved, target);
    }
  });
  assert.deepEqual((await pruneServerData(root, {current})).removed, [first.pointer.release]);
});

test('staging verifies newly written compressed bytes before replacing the active pointer', async t => {
  const {root, first, replacement} = await stagedDataFixture(t);
  const writeFile = fs.writeFile;
  t.mock.method(fs, 'writeFile', (file, data, options) => {
    if (path.basename(file) === 'rankings.json.gz' &&
            path.basename(path.dirname(file)).startsWith('.staging-')) {
      data = Buffer.from(data);
      data[0] ^= 1;
    }
    return writeFile(file, data, options);
  });

  await assert.rejects(stageServerData(root, replacement), /压缩文件校验失败/);
  assert.deepEqual((await loadServerData(root)).pointer, first.pointer);
  assert.deepEqual(await fs.readdir(path.join(root, 'releases')), [first.pointer.release]);
});

test('publishing verifies the pinned key before writing and accepts matching PEM and KeyObject inputs', async t => {
  const {parent, root, first} = await stagedDataFixture(t);
  const publicRoot = path.join(parent, 'public');
  const keyFile = path.join(parent, 'key.pem');
  const {privateKey, publicKey} = generateKeyPairSync('ed25519');
  const wrongKey = generateKeyPairSync('ed25519').publicKey;
  const publicPEM = publicKey.export({type:'spki', format:'pem'});
  const keyId = 'wave2c-test';
  const clock = () => Date.parse('2026-10-21T00:00:00.000Z');
  const writeKey = key => fs.writeFile(keyFile, key.export({type:'pkcs8', format:'pem'}), {mode:0o600});
  await fs.writeFile(path.join(root, 'status.json'), JSON.stringify({
    state:'ok', limited:false, release:first.pointer.release,
  }));
  const options = {root, publicRoot, keyFile, keyId, clock};
  await writeKey(generateKeyPairSync('ec', {namedCurve: 'prime256v1'}).privateKey);
  await assert.rejects(publishServerData({...options, expectedPublicKey:publicKey}),
    {message:'发布私钥与固定公钥不匹配'});
  await assert.rejects(publishServerData(options), /发布密钥类型无效/);
  await writeKey(privateKey);
  await assert.rejects(publishServerData({...options, expectedPublicKey:wrongKey}),
    {message:'发布私钥与固定公钥不匹配'});
  await assert.rejects(fs.stat(publicRoot), {code:'ENOENT'});

  const published = await publishServerData({...options, expectedPublicKey:publicPEM});
  assert.equal(published.changed, true);
  const envelopePath = path.join(publicRoot, 'v1', 'patches', first.manifest.patch, 'latest.json');
  const envelope = JSON.parse(await fs.readFile(envelopePath, 'utf8'));
  assert.deepEqual(verifyFeedEnvelope(envelope, {keys:{[keyId]:publicPEM}}), published.manifest);
  const repeated = await publishServerData({...options, expectedPublicKey:publicKey});
  assert.equal(repeated.changed, false);
  assert.deepEqual(repeated.manifest, published.manifest);
});

test('both production CLIs resolve a configured pin and reject unknown key IDs before publication', async () => {
  for (const name of ['collect-server-data', 'publish-server-data']) {
    const source = await fs.readFile(new URL('../scripts/' + name + '.mjs', import.meta.url), 'utf8');
    const body = source.replace(/^import .*;\r?\n/gm, '');
    const collecting = name === 'collect-server-data';
    for (const [keyArgs, rejects] of [
      [[], false],
      [['--key-id', 'data-20261014'], false],
      [['--key-id=data-20261014'], false],
      [['--key-id', 'toString'], true],
      [['--key-id=unknown'], true],
      [['--key-id='], true],
    ]) {
      const args = ['--root', 'candidate', '--public-root', 'public', '--key', 'private.pem'];
      if (collecting) args.push('--seed', 'seed', '--max-champions', '1');
      args.push(...keyArgs);
      const processState = {argv: ['node', name, ...args], exitCode: 0};
      const calls = [], errors = [];
      const run = () => vm.runInNewContext('(async () => {' + body + '\n})()', {
        path, DATA_FEED_KEYS, process: processState, parseArgs: options => parseArgs({...options, args}),
        console: {log() {}, error(message) { errors.push(message); }},
        readServerDataSigningKey(_file, pin) { assert.equal(pin, DATA_FEED_KEYS['data-20261014']); calls.push('pin'); },
        collectServerData() { calls.push('collect'); return {state: 'ok'}; },
        publishServerData(options) {
          calls.push('publish');
          assert.equal(options.keyId, 'data-20261014');
          assert.equal(options.expectedPublicKey, DATA_FEED_KEYS['data-20261014']);
          return {changed: true, manifest: {patch:'16.21', release:'sample'}};
        },
        writeServerDataHealth() { calls.push('health'); },
      });
      if (rejects && collecting) await assert.rejects(run(), /未知.*密钥/);
      else await run();
      if (rejects && !collecting) {
        assert.match(errors.join(' '), /未知.*密钥/);
        assert.equal(processState.exitCode, 1);
      }
      assert.deepEqual(calls, rejects ? [] : collecting ? ['pin', 'collect', 'publish', 'health'] : ['publish']);
    }
  }
});

test('publisher exits with an error for unknown and empty equals-form key IDs', () => {
  const script = fileURLToPath(new URL('../scripts/publish-server-data.mjs', import.meta.url));
  for (const option of ['--key-id=unknown', '--key-id=']) {
    const result = spawnSync(process.execPath, [
      script, '--root=candidate', '--public-root=public', '--key=private.pem', option,
    ], {encoding: 'utf8', timeout: 5000});
    assert.ifError(result.error);
    assert.equal(result.status, 1, option);
    assert.match(result.stderr, /未知.*密钥/);
    assert.equal(result.stdout, '');
  }
});

test('relay URLs reject private reflected IPv4 addresses and retain public relays', () => {
  for (const host of [
    '127-0-0-1.sslip.io', 'a.10-0-0-1.nip.io', '169-254-169-254.sslip.io',
    '192.168.1.1.nip.io', '172-16-0-1.sslip.io', '0-0-0-0.sslip.io',
    '100-64-0-1.sslip.io', '127.0.0.1.nip.io', 'room.192-168-1-1.xip.io',
  ]) {
    assert.equal(normalizeRelayUrl('wss://' + host), null, host);
  }
  assert.equal(normalizeRelayUrl(DEFAULT_RELAY_URL), DEFAULT_RELAY_URL);
  assert.equal(normalizeRelayUrl('wss://8.8.8.8.nip.io'), 'wss://8.8.8.8.nip.io');
});

const relayState = () => ({
  kind: 'state', v: ROOM_PROTOCOL, from: 'Sender', at: 42,
  lineup: [{role: 'mid', champion: 'Ahri', clientCellId: 2}], pick: null,
  accountId: 'private-example',
});

test('a parsed relay state produces the same sanitized wire frame as raw JSON', () => {
  const state = relayState();
  const line = sanitizeRelayState(JSON.stringify(state), 'Sender');
  assert.deepEqual(JSON.parse(line), {
    kind: 'state', v: ROOM_PROTOCOL, from: 'Sender', at: 42,
    lineup: [{role: 'mid', champion: 'Ahri'}], pick: null,
  });
  assert.equal(line.endsWith('\n'), false);
  assert.deepEqual(sanitizeRelayStateFrame(state, 'Sender'), {line, large: false});
  assert.deepEqual(sanitizeRelayStateFrame(packRoomState(state), 'Sender'), {line, large: false});
  assert.equal(sanitizeRelayStateFrame(state, 'Other'), null);
  assert.equal(sanitizeRelayStateFrame({...state, encoding: 'unsupported'}, 'Sender'), null);
});

test('the owned relay serves 0.54.2 health and forwards a state after one parse', async t => {
  const url = new URL('../relay/node-server.mjs', import.meta.url);
  const mockWs = 'data:text/javascript,' + encodeURIComponent(`
    export const WebSocket = {OPEN: 1};
    export class WebSocketServer {
      clients = new Set();
      handleUpgrade(_request, socket, _head, accept) { accept(socket); }
      close() {}
    }`);
  const hook = registerHooks({resolve(name, context, next) {
    if (name === 'ws' && context.parentURL === url.href) return {url: mockWs, shortCircuit: true};
    return next(name, context);
  }});
  let relay;
  try { relay = (await import(url.href)).createRelayServer(); }
  finally { hook.deregister(); }
  t.after(relay.stop);
  relay.server.listen(0, '127.0.0.1');
  await once(relay.server, 'listening');
  const health = 'http://127.0.0.1:' + relay.server.address().port + '/healthz';
  const get = await fetch(health);
  assert.equal(get.status, 200);
  assert.equal(get.headers.get('cache-control'), 'no-store');
  assert.equal(RELAY_HEALTH.version, '0.54.2');
  assert.deepEqual(await get.json(), RELAY_HEALTH);
  const head = await fetch(health, {method: 'HEAD'});
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.match(await fs.readFile(url, 'utf8'), /Rift Buddy relay \$\{RELAY_HEALTH\.version\} listening/);

  function join(nick) {
    const socket = Object.assign(new EventEmitter(), {
      readyState: 1, bufferedAmount: 0, sent: [],
      send(line, done) { this.sent.push(line); done(); },
      close() { this.readyState = 3; queueMicrotask(() => this.emit('close')); },
      terminate() { this.close(); },
    });
    relay.server.emit('upgrade', {url: '/room/482913'}, socket, Buffer.alloc(0));
    const hello = {kind: 'hello', v: ROOM_PROTOCOL, room: '482913', pinHash: 'a'.repeat(64), nick};
    socket.emit('message', Buffer.from(JSON.stringify(hello)), false);
    assert.equal(JSON.parse(socket.sent[0]).kind, 'welcome');
    return socket;
  }
  const sender = join('Sender'), receiver = join('Receiver');
  const wire = Buffer.from(JSON.stringify(relayState())), before = receiver.sent.length;
  const expected = sanitizeRelayStateFrame(relayState(), 'Sender').line;
  const parse = t.mock.method(JSON, 'parse');
  sender.emit('message', wire, false);
  parse.mock.restore();
  assert.equal(parse.mock.callCount(), 1);
  assert.deepEqual(receiver.sent.slice(before), [expected]);
});

test('the Worker serves relay capabilities for GET and an empty HEAD with cache disabled', async () => {
  const target = 'https://relay.test/healthz';
  const expected = {
    ok: true, service: 'rift-buddy-relay', version: '0.54.2', protocol: ROOM_PROTOCOL,
    ballots: 1, multiVotes: 1, adoptions: 1, packedStates: PACKED_STATES_VERSION,
    receiverCapabilities: 1, championUsage: 1,
  };
  for (const method of ['GET', 'HEAD']) {
    const response = await relayWorker.fetch(new Request(target, {method}), {});
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/json');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    if (method === 'GET') assert.deepEqual(await response.json(), expected);
    else assert.equal(await response.text(), '');
  }
  const rejected = await relayWorker.fetch(new Request(target, {method: 'POST'}), {});
  assert.equal(rejected.status, 405);
  assert.equal(rejected.headers.get('allow'), 'GET, HEAD');
});

test('the Worker parses a joined state once and only forwards its sanitized fields', async t => {
  const socket = nick => ({
    readyState: 1, attachment: {nick}, sent: [],
    serializeAttachment(value) { this.attachment = value; },
    deserializeAttachment() { return this.attachment; },
    send(value) { this.sent.push(value); },
  });
  const sender = socket('Sender'), receiver = socket('Receiver'), waiting = socket(null);
  const hub = Object.assign(Object.create(RoomHub.prototype), {
    state: {getWebSockets: () => [sender, receiver, waiting]},
  });
  const raw = relayState(), wire = JSON.stringify(raw);
  const expected = sanitizeRelayStateFrame(raw, 'Sender');
  const parse = t.mock.method(JSON, 'parse');
  await hub.webSocketMessage(sender, wire);
  parse.mock.restore();
  assert.equal(parse.mock.callCount(), 1);
  assert.deepEqual(receiver.sent, [expected.line]);
  assert.deepEqual(sender.sent, []);
  assert.deepEqual(waiting.sent, []);
});

class MockLanSocket extends EventEmitter {
  constructor(remoteAddress) {
    super();
    this.remoteAddress = remoteAddress;
    this.destroyed = false;
    this.paused = false;
  }
  setKeepAlive() {}
  write() {}
  end() {}
  pause() { this.paused = true; }
  resume() { this.paused = false; }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit('close');
  }
}

function mockLanHost(t) {
  const server = new EventEmitter();
  server.listen = () => server.emit('listening');
  server.address = () => ({port: 47834});
  server.close = () => {};
  t.mock.method(net, 'createServer', onConnection => {
    server.on('connection', onConnection);
    return server;
  });
  return address => {
    const socket = new MockLanSocket(address);
    server.emit('connection', socket);
    return socket;
  };
}

test('LAN failure capacity evicts the oldest address and preserves an active penalty across 260 newcomers', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const connect = mockLanHost(t);
  const service = createRoomService({nick: 'Host', discovery: false});
  t.after(() => service.dispose());
  await service.host({code: '482913'});

  const penalized = '203.0.113.8';
  const newcomer = i => (i < 250 ? '192.0.2.' : '198.51.100.') + (i % 250 + 1);
  const badHello = Buffer.from('{"kind":"hello"}\n');
  function reject(address) {
    const socket = connect(address);
    if (socket.paused) t.mock.timers.tick(250);
    socket.emit('data', badHello);
    assert.equal(socket.destroyed, true);
  }

  reject(penalized);
  for (let i = 0; i < 130; i++) reject(newcomer(i));
  reject(penalized);
  for (let i = 130; i < 260; i++) reject(newcomer(i));

  const oldest = connect(newcomer(0));
  assert.equal(oldest.paused, false);
  oldest.destroy();
  const active = connect(penalized);
  assert.equal(active.paused, true);
  t.mock.timers.tick(499);
  assert.equal(active.paused, true);
  t.mock.timers.tick(1);
  assert.equal(active.paused, false);
  active.destroy();
});

test('a late LAN handshake failure leaves its replacement room running', async t => {
  mockLanHost(t);
  const oldSocket = new MockLanSocket('127.0.0.1');
  t.mock.method(net, 'connect', () => oldSocket);
  const service = createRoomService({nick: 'Local', discovery: false});
  t.after(() => service.dispose());
  const rejected = assert.rejects(
    service.join({host: '127.0.0.1', port: 47834, room: '482913', pin: '333333'}),
    /未能加入房间/,
  );
  service.leave();
  const replacement = await service.host({code: '314159'});
  oldSocket.destroy();
  await rejected;
  assert.deepEqual(service.snapshot(), replacement);
});

test('an abandoned relay digest cannot overwrite the replacement room PIN hash', {timeout: 2000}, async t => {
  const oldDigest = Promise.withResolvers(), socketReady = Promise.withResolvers();
  const oldPin = '333333', currentPin = '555555';
  const digest = pin => createHash('sha256').update(pin).digest();
  t.mock.method(crypto.subtle, 'digest', (_algorithm, data) => {
    const pin = Buffer.from(data).toString();
    return pin === oldPin ? oldDigest.promise : Promise.resolve(Uint8Array.from(digest(pin)).buffer);
  });
  const service = createRoomService({
    nick: 'Local', discovery: false, relayJoinAttempts: 1,
    webSocketFactory() {
      const socket = {
        readyState: 0, sent: [],
        send(text) { this.sent.push(text); },
        close() { this.readyState = 3; },
      };
      socketReady.resolve(socket);
      return socket;
    },
  });
  t.after(() => service.dispose());
  const url = 'wss://room.example.com';
  const rejected = assert.rejects(service.relay({url, room: '482913', pin: oldPin}), /已离开房间/);
  service.leave();
  const current = service.relay({url, room: '314159', pin: currentPin});
  current.catch(() => {});
  const socket = await socketReady.promise;
  oldDigest.resolve(Uint8Array.from(digest(oldPin)).buffer);
  await rejected;

  socket.readyState = 1;
  socket.onopen();
  assert.equal(JSON.parse(socket.sent[0]).pinHash, digest(currentPin).toString('hex'));
  socket.onmessage({data: JSON.stringify({kind: 'welcome', v: ROOM_PROTOCOL, room: '314159', members: []})});
  assert.equal((await current).link, 'connected');
});

test('LAN discovery joins each non-internal IPv4 interface and falls back when none work', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  let socket, memberships, works;
  t.mock.method(os, 'networkInterfaces', () => {
    if (works === undefined) throw Error('network interfaces unavailable');
    return {
      Loopback: [{family: 'IPv4', internal: true, address: '127.0.0.1'}],
      WiFi: [{family: 'IPv4', address: '192.0.2.8'}, {family: 'IPv6', address: '2001:db8::8'}],
      VPN: [{family: 'IPv4', address: '198.51.100.8'}],
    };
  });
  const service = createRoomService({discovery: false});
  t.after(() => service.dispose());
  t.mock.method(dgram, 'createSocket', () => {
    socket = new EventEmitter();
    socket.bind = (port, callback) => { assert.equal(port, 47835); callback(); };
    socket.close = () => {};
    socket.addMembership = (...args) => {
      memberships.push(args);
      if (args[1] && args[1] !== works) throw Error('interface unavailable');
    };
    return socket;
  });
  const interfaces = [[DISCOVERY_GROUP, '192.0.2.8'], [DISCOVERY_GROUP, '198.51.100.8']];
  for (works of ['198.51.100.8', null, undefined]) {
    memberships = [];
    const found = service.scan({port: 47835, timeoutMs: 50});
    socket.emit('message', Buffer.from(encodeDiscovery({room: '482913', port: 47834})), {address: '192.0.2.9'});
    t.mock.timers.tick(50);
    assert.deepEqual(await found, [{room: '482913', port: 47834, host: '192.0.2.9'}]);
    const attempted = works === undefined ? [] : interfaces;
    assert.deepEqual(memberships, works ? attempted : [...attempted, [DISCOVERY_GROUP]]);
  }
});

test('relay URLs reject reflected hexadecimal private IPv4 addresses', () => {
  for (const host of [
    '7f000001.nip.io', '0a000001.sslip.io', 'c0a80101.nip.io', 'a9fea9fe.nip.io',
    'ac100001.sslip.io', '0x7f000001.nip.io', 'room-64400001-tail.nip.io',
    'room.00000000.nip.io', '0xa000001.nip.io', '0x1.nip.io',
  ]) assert.equal(normalizeRelayUrl('wss://' + host), null, host);
  for (const url of [
    DEFAULT_RELAY_URL, 'wss://deadbeef.example.com', 'wss://a000001.example.com',
    'wss://08080808.nip.io', 'wss://0x8080808.nip.io',
  ]) {
    assert.equal(normalizeRelayUrl(url), url);
  }
});

function mockDefaultRelaySocket(t) {
  const sockets = [];
  t.mock.method(globalThis, 'WebSocket', function (url) {
    const socket = {
      url, readyState: 0, bufferedAmount: 0,
      send() {},
      close(code = 1000) {
        this.readyState = 3;
        this.onclose?.({code});
      },
    };
    sockets.push(socket);
    queueMicrotask(() => {
      if (socket.readyState !== 0) return;
      socket.readyState = 1;
      socket.onopen();
      const room = new URL(url).pathname.split('/').at(-1);
      socket.onmessage({data: JSON.stringify({kind: 'welcome', v: ROOM_PROTOCOL, room, members: []})});
    });
    return socket;
  });
  return sockets;
}

function mockPinnedRelayTls() {
  const sockets = [];
  function connect(options, onSecureConnect) {
    const socket = new EventEmitter();
    socket.options = options;
    socket.writableLength = 0;
    socket.destroyed = false;
    socket.destroy = () => {
      if (socket.destroyed) return;
      socket.destroyed = true;
      queueMicrotask(() => socket.emit('close'));
    };
    socket.end = socket.destroy;
    let upgraded = false;
    socket.write = data => {
      if (upgraded) return true;
      upgraded = true;
      const request = Buffer.from(data).toString('ascii');
      const key = /^Sec-WebSocket-Key: (\S+)\r$/mi.exec(request)?.[1];
      assert.ok(key, 'TLS transport sends an HTTP Upgrade');
      const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
      const room = /^GET \/room\/(\d+) HTTP\/1\.1\r\n/.exec(request)?.[1];
      const welcome = Buffer.from(JSON.stringify({kind: 'welcome', v: ROOM_PROTOCOL, room, members: []}));
      queueMicrotask(() => socket.emit('data', Buffer.concat([
        Buffer.from(lcuUpgradeResponse(accept)), lcuServerFrame(0x1, welcome),
      ])));
      return true;
    };
    sockets.push(socket);
    queueMicrotask(onSecureConnect);
    return socket;
  }
  return {connect, sockets};
}

function mockRelayDns(t, lookup, answer) {
  const osLookup = t.mock.method(dns, 'lookup', lookup);
  const doh = t.mock.method(https, 'request', (url, options, callback) => {
    const req = new EventEmitter();
    req.destroy = () => { req.destroyed = true; };
    req.end = () => queueMicrotask(() => {
      if (req.destroyed) return;
      const result = answer(url, options);
      if (result instanceof Error) {
        req.emit('error', result);
        return;
      }
      if (!result) return; // Simulate an unanswered query until it is cancelled.
      const response = new EventEmitter();
      response.statusCode = 200;
      response.destroy = () => {};
      callback(response);
      response.emit('data', Buffer.from(JSON.stringify(result)));
      response.emit('end');
    });
    return req;
  });
  syncBuiltinESMExports();
  t.after(() => {
    osLookup.mock.restore();
    doh.mock.restore();
    syncBuiltinESMExports();
  });
  return {osLookup, doh};
}

const relayTarget = {url: 'wss://relay.example.com:8443', room: '482913', pin: '482913'};

function assertPinnedRelayLookup(options, host, port, records) {
  assert.deepEqual({
    host: options.host,
    port: options.port,
    servername: options.servername,
    rejectUnauthorized: options.rejectUnauthorized,
    ALPNProtocols: options.ALPNProtocols,
    autoSelectFamily: options.autoSelectFamily,
  }, {host, port, servername: host, rejectUnauthorized: true, ALPNProtocols: ['http/1.1'], autoSelectFamily: records.length > 1});
  let single, all;
  options.lookup(host, {}, (...args) => { single = args; });
  options.lookup(host, {all: true}, (...args) => { all = args; });
  assert.deepEqual(single, [null, records[0].address, records[0].family]);
  assert.deepEqual(all, [null, records]);
}

test('the default WSS dial checks every resolved address and retains the TLS hostname', async t => {
  const localSockets = mockDefaultRelaySocket(t);
  const tlsMock = mockPinnedRelayTls();
  const publicAddresses = [{address: '8.8.8.8', family: 4}, {address: '2606:4700::1111', family: 6}];
  let answers = publicAddresses;
  const {osLookup, doh} = mockRelayDns(t, async () => answers, () => null);
  const service = createRoomService({tlsConnect: tlsMock.connect});
  t.after(() => service.dispose());

  for (const address of [
    '0.3.4.5', '10.0.0.1', '100.127.1.2', '127.2.3.4', '169.254.169.254',
    '172.31.2.3', '192.168.1.2', '::', '0:0:0:0:0:0:0:1', 'fd00::1',
    'febf::1', '::ffff:10.0.0.1', '0:0:0:0:0:ffff:7f00:1',
    '198.18.0.141', '192.0.2.9', '::ffff:198.19.0.1',
    '2001:0db8::1', '2002::1', '2001:0:1234::1', '2001::1',
    '::ffff:808', '::ffff:808:808:1', '0:0:0:ffff:808:808:0:1', '0:0:ffff:808:808:0:0:1',
    '2606:4700::1111%eth0', 'not-an-ip',
  ]) {
    answers = [...publicAddresses, {address}];
    await assert.rejects(service.relay(relayTarget), {message: '中继地址必须解析为公网 IP', final: true});
    assert.equal(service.snapshot().mode, 'idle', address);
  }
  answers = [];
  await assert.rejects(service.relay(relayTarget), /公网 IP/);
  assert.equal(tlsMock.sockets.length, 0);
  assert.equal(localSockets.length, 0);

  const lookupCount = osLookup.mock.callCount();
  answers = [...publicAddresses, {address: '::ffff:8.8.4.4', family: 6}];
  assert.equal((await service.relay(relayTarget)).link, 'connected');
  assert.equal(tlsMock.sockets.length, 1);
  assertPinnedRelayLookup(tlsMock.sockets[0].options, 'relay.example.com', 8443, [
    ...publicAddresses, {address: '8.8.4.4', family: 4},
  ]);
  assert.equal(osLookup.mock.callCount(), lookupCount + 1);
  for (const call of osLookup.mock.calls) {
    assert.deepEqual(call.arguments, ['relay.example.com', {all: true, verbatim: true}]);
  }
  assert.equal(doh.mock.callCount(), 0);

  service.leave();
  await service.relay({...relayTarget, url: 'ws://127.0.0.1:8787'});
  assert.equal(osLookup.mock.callCount(), lookupCount + 1);
  assert.equal(tlsMock.sockets.length, 1);
  assert.equal(localSockets.length, 1);
  assert.equal(localSockets[0].url, 'ws://127.0.0.1:8787/room/482913');
});

test('PinnedRelayWebSocket omits TLS SNI for IPv4 and bracketed IPv6 literal hosts', async () => {
  for (const {endpoint, host, httpHost, record} of [
    {endpoint: 'wss://3.27.9.233/room/482913', host: '3.27.9.233', httpHost: '3.27.9.233', record: {address: '3.27.9.233', family: 4}},
    {endpoint: 'wss://[2606:4700::1111]:8443/room/482913', host: '2606:4700::1111', httpHost: '[2606:4700::1111]:8443', record: {address: '2606:4700::1111', family: 6}},
  ]) {
    let seenOptions, upgradeRequest = '';
    const socket = new PinnedRelayWebSocket(endpoint, [record], (options, onConnect) => {
      seenOptions = options;
      const fake = new EventEmitter();
      fake.writableLength = 0;
      fake.write = chunk => { upgradeRequest += Buffer.from(chunk).toString('ascii'); return true; };
      fake.destroy = () => queueMicrotask(() => fake.emit('close'));
      fake.end = fake.destroy;
      queueMicrotask(onConnect);
      return fake;
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(seenOptions.host, host);
    assert.equal('servername' in seenOptions, false);
    assert.equal(seenOptions.rejectUnauthorized, true);
    assert.match(upgradeRequest, new RegExp(`^Host: ${httpHost.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\r$`, 'm'));
    socket.close();
  }
});

test('only the default resolver verifies pure TUN Fake-IP answers through DoH', async t => {
  const tlsMock = mockPinnedRelayTls();
  const fakeRecords = [{address: '198.18.1.240', family: 4}, {address: '198.19.1.42', family: 4}];
  const verifiedAddress = {address: '3.27.9.233', family: 4};
  let records = fakeRecords, verified = verifiedAddress.address;
  const {osLookup, doh} = mockRelayDns(t, async () => records, url => {
    const name = url.searchParams.get('name');
    return {
      Status: 0,
      Question: [{name, type: 1}],
      Answer: [{name, type: 1, TTL: 0, data: verified}],
    };
  });
  const service = createRoomService({tlsConnect: tlsMock.connect, relayJoinAttempts: 1});
  t.after(() => service.dispose());

  assert.equal((await service.relay(relayTarget)).link, 'connected');
  assert.equal(tlsMock.sockets.length, 1);
  assertPinnedRelayLookup(tlsMock.sockets[0].options, 'relay.example.com', 8443, [verifiedAddress]);
  assert.equal(osLookup.mock.callCount(), 1);
  assert.equal(doh.mock.callCount(), 1);
  const [url, opts] = doh.mock.calls[0].arguments;
  assert.equal(url.origin + url.pathname, 'https://cloudflare-dns.com/dns-query');
  assert.equal(url.searchParams.get('name'), 'relay.example.com');
  assert.equal(url.searchParams.get('type'), 'A');
  assert.equal(opts.rejectUnauthorized, true);
  service.leave();

  verified = '10.0.0.1';
  const refusal = {message: '中继地址必须解析为公网 IP', final: true};
  await assert.rejects(service.relay(relayTarget), refusal);
  assert.equal(doh.mock.callCount(), 5);
  records = [...fakeRecords, {address: '10.0.0.1', family: 4}];
  await assert.rejects(service.relay(relayTarget), refusal);
  records = fakeRecords;
  await assert.rejects(service.relay({...relayTarget, url: 'wss://8.8.8.8'}), refusal);
  assert.equal(doh.mock.callCount(), 5);

  const custom = createRoomService({tlsConnect: tlsMock.connect, resolveHost: async () => fakeRecords});
  t.after(() => custom.dispose());
  await assert.rejects(custom.relay(relayTarget), refusal);
  assert.equal(doh.mock.callCount(), 5);
  assert.equal(osLookup.mock.callCount(), 4);
  assert.equal(tlsMock.sockets.length, 1);
});

test('relay DNS marks invalid DoH data as a refusal and network failures as transport errors', async t => {
  const tlsMock = mockPinnedRelayTls();
  let osError;
  let response = {Status: 0, Question: [], Answer: []};
  const {doh} = mockRelayDns(t, async () => {
    if (osError) throw osError;
    return [{address: '198.18.1.240', family: 4}];
  }, () => response);
  const service = createRoomService({tlsConnect: tlsMock.connect, relayJoinAttempts: 1});
  t.after(() => service.dispose());

  await assert.rejects(service.relay(relayTarget), {message: '中继地址必须解析为公网 IP', final: true});
  response = Object.assign(Error('DoH connection reset'), {code: 'ECONNRESET'});
  await assert.rejects(service.relay(relayTarget), {message: '无法解析中继地址', transport: true});
  osError = Object.assign(Error('Resolver unavailable'), {code: 'EAI_AGAIN'});
  await assert.rejects(service.relay(relayTarget), {message: '无法解析中继地址', transport: true});
  assert.equal(doh.mock.callCount(), 8);
  assert.equal(tlsMock.sockets.length, 0);
});

test('an unanswered DoH query is aborted when leaving or reaching the relay DNS deadline', async t => {
  for (const reason of ['left', 'deadline']) {
    await t.test(reason, {timeout: 5000}, async inner => {
      inner.mock.timers.enable({apis: ['setTimeout']});
      const tlsMock = mockPinnedRelayTls();
      const started = Promise.withResolvers();
      const {doh} = mockRelayDns(inner, async () => [{address: '198.18.1.240', family: 4}], () => {
        started.resolve();
        return null;
      });
      const service = createRoomService({tlsConnect: tlsMock.connect, relayOpenTimeoutMs: 100, relayJoinAttempts: 1});
      inner.after(() => service.dispose());
      const expected = reason === 'left' ? /已离开房间/ : {message: '中继地址解析超时', transport: true};
      const result = assert.rejects(service.relay(relayTarget), expected);
      await started.promise;
      if (reason === 'left') service.leave();
      else inner.mock.timers.tick(100);
      await result;
      assert.equal(doh.mock.callCount(), 1);
      const [{arguments: [, options], result: request}] = doh.mock.calls;
      assert.equal(options.signal.aborted, true);
      assert.equal(request.destroyed, true);
      assert.equal(tlsMock.sockets.length, 0);
      assert.equal(service.snapshot().mode, 'idle');
    });
  }
});

test('pinned WSS handles the relay handshake, state, ping and custom close codes over TLS', async t => {
  for (const code of [4003, 4010]) {
    await t.test(String(code), {timeout: 5000}, async inner => {
      const {peer, port, cert} = await webSocketTlsFixture(inner);
      const records = [{address: '8.8.8.8', family: 4}];
      const host = 'relay.example.com';
      const member = '测试队友';
      const stateReceived = Promise.withResolvers();
      const failed = Promise.withResolvers();
      const service = createRoomService({
        resolveHost: async () => records,
        tlsConnect(options, onSecureConnect) {
          assertPinnedRelayLookup(options, host, port, records);
          // Route this isolated fixture to loopback and verify its test certificate.
          return tls.connect({
            ...options,
            ca: cert,
            checkServerIdentity: (_host, certificate) => tls.checkServerIdentity('127.0.0.1', certificate),
            lookup: (_host, _opts, callback) => callback(null, '127.0.0.1', 4),
          }, onSecureConnect);
        },
        onUpdate(snapshot) {
          const share = snapshot.members.find(entry => entry.nick === member)?.share;
          if (share) stateReceived.resolve(share);
          if (snapshot.link === 'failed') failed.resolve(snapshot);
        },
      });
      inner.after(() => service.dispose());

      const join = service.relay({...relayTarget, url: 'wss://' + host + ':' + port});
      const outcome = code === 4003 ? assert.rejects(join, {message: '昵称重复', final: true}) : join;
      void outcome.catch(() => {});
      const client = await peer;
      const {request, accept} = await client.readUpgrade();
      assert.equal(client.socket.servername, host);
      assert.equal(client.socket.alpnProtocol, 'http/1.1');
      assert.match(request, /^GET \/room\/482913 HTTP\/1\.1\r\n/);
      assert.ok(request.includes('Host: ' + host + ':' + port + '\r\n'));
      assert.match(request, /^Upgrade: websocket\r$/mi);
      assert.match(request, /^Connection: Upgrade\r$/mi);
      assert.match(request, /^Sec-WebSocket-Version: 13\r$/mi);
      const upgrade = lcuUpgradeResponse(accept);
      client.socket.write(upgrade.slice(0, 32));
      client.socket.write(upgrade.slice(32));

      const hello = await client.readFrame();
      assert.equal(hello.opcode, 0x1);
      assert.equal(JSON.parse(hello.payload).kind, 'hello');
      const roomPing = await client.readFrame();
      assert.equal(roomPing.opcode, 0x1);
      assert.equal(JSON.parse(roomPing.payload).kind, 'ping');

      if (code === 4010) {
        const welcome = {kind: 'welcome', v: ROOM_PROTOCOL, room: relayTarget.room, members: [{nick: member}]};
        client.socket.write(lcuServerFrame(0x1, Buffer.from(JSON.stringify(welcome))));
        assert.equal((await outcome).link, 'connected');

        const state = Buffer.from(JSON.stringify({...relayState(), from: member}));
        const split = state.indexOf(Buffer.from(member)) + 1;
        const ping = Buffer.from('relay-health');
        client.socket.write(Buffer.concat([
          lcuServerFrame(0x1, state.subarray(0, split), false),
          lcuServerFrame(0x9, ping),
          lcuServerFrame(0x0, state.subarray(split)),
        ]));
        assert.deepEqual(await client.readFrame(), {opcode: 0xa, payload: ping});
        assert.deepEqual((await stateReceived.promise).lineup, [{role: 'mid', champion: 'Ahri'}]);
      }

      const close = Buffer.from([code >> 8, code & 0xff, ...Buffer.from('连接结束')]);
      client.socket.write(lcuServerFrame(0x8, close));
      assert.deepEqual(await client.readFrame(), {opcode: 0x8, payload: close});
      await client.closed;
      if (code === 4003) await outcome;
      else assert.match((await failed.promise).warning, /队友版本不支持完整方案/);
    });
  }
});

test('an old reconnect DNS lookup cannot dial or retry after the room is replaced', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {connect, sockets} = mockPinnedRelayTls();
  const lookupStarted = Promise.withResolvers(), oldLookup = Promise.withResolvers();
  const calls = [];
  const service = createRoomService({
    relayBackoffMs: 5,
    tlsConnect: connect,
    resolveHost(host) {
      calls.push(host);
      if (host === 'first.example.com' && calls.length > 1) {
        lookupStarted.resolve();
        return oldLookup.promise;
      }
      return [{address: '8.8.8.8', family: 4}];
    },
  });
  t.after(() => service.dispose());
  await service.relay({url: 'wss://first.example.com', room: '482913', pin: '482913'});
  const closed = once(sockets[0], 'close');
  sockets[0].destroy();
  await closed;
  t.mock.timers.tick(5);
  await lookupStarted.promise;

  service.leave();
  const replacement = await service.relay({url: 'wss://second.example.com', room: '314159', pin: '314159'});
  oldLookup.resolve([{address: '8.8.4.4', family: 4}]);
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(20000);
  assert.deepEqual(calls, ['first.example.com', 'first.example.com', 'second.example.com']);
  assert.equal(sockets.length, 2);
  assert.equal(sockets[1].destroyed, false);
  assert.deepEqual(service.snapshot(), replacement);
});

test('an early LAN discovery error cancels the timer and closes its socket once', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const socket = new EventEmitter();
  let closes = 0;
  socket.bind = () => socket.emit('error', Error('test bind error'));
  socket.close = () => { closes++; };
  t.mock.method(dgram, 'createSocket', () => socket);
  const service = createRoomService();
  assert.deepEqual(await service.scan({timeoutMs: 50}), []);
  socket.emit('error', Error('test late error'));
  t.mock.timers.tick(50);
  assert.equal(closes, 1);
});

function workerRoomPeer({nick = null, readyState = 1, large = false} = {}) {
  return {
    readyState, sent: [], attachment: {room: '482913', nick, large},
    serializeAttachment(value) { this.attachment = value; },
    deserializeAttachment() { return this.attachment; },
    send(value) { this.sent.push(JSON.parse(value)); },
    close(code) { this.readyState = 2; this.closeCode = code; },
  };
}
const workerRoomPin = 'a'.repeat(64);
const workerRoomHello = nick => JSON.stringify({
  kind: 'hello', v: ROOM_PROTOCOL, room: '482913', pinHash: workerRoomPin, nick,
});

for (const replacementNick of ['Returning', 'New peer']) {
  test(`closing Worker sockets release room capacity before a join by ${replacementNick}`, async () => {
    const active = Array.from({length: 11}, (_, i) => workerRoomPeer({nick: 'Peer' + i}));
    const closing = workerRoomPeer({nick: 'Returning', readyState: 2, large: true});
    const joining = workerRoomPeer(), waiting = workerRoomPeer();
    const hub = Object.assign(Object.create(RoomHub.prototype), {
      state: {
        getWebSockets: () => [...active, closing, waiting, joining],
        storage: {get: async () => workerRoomPin},
      },
    });
    await hub.webSocketMessage(joining, workerRoomHello(replacementNick));
    assert.equal(joining.closeCode, undefined);
    assert.equal(joining.attachment.nick, replacementNick);
    assert.deepEqual(joining.sent[0].members.map(member => member.nick), active.map(peer => peer.attachment.nick));
    assert.deepEqual(active[0].sent.map(frame => [frame.kind, frame.from]), [
      ['leave', 'Returning'], ['join', replacementNick],
    ]);
    assert.equal(closing.attachment.left, true);
    await hub.webSocketClose(closing);
    assert.equal(active[0].sent.length, 2, 'the late close must not emit another departure');
    assert.deepEqual(joining.sent.map(frame => frame.kind), ['welcome']);
    assert.deepEqual(waiting.sent, []);
  });
}

test('the Worker clears the last member pin with unauthenticated sockets still open', async () => {
  const closing = workerRoomPeer({nick: 'Departing', readyState: 2}), waiting = workerRoomPeer();
  let pin = 'b'.repeat(64);
  const hub = Object.assign(Object.create(RoomHub.prototype), {
    state: {
      getWebSockets: () => [closing, waiting],
      storage: {
        async get() { return pin; },
        async put(_key, next) { pin = next; },
        async delete() { pin = undefined; },
      },
    },
  });
  await hub.webSocketClose(closing);
  assert.equal(pin, undefined);
  await hub.webSocketMessage(waiting, workerRoomHello('Departing'));
  assert.equal(waiting.attachment.nick, 'Departing');
  assert.equal(pin, workerRoomPin);
  await hub.webSocketClose(closing);
  assert.equal(pin, workerRoomPin);
  assert.deepEqual(waiting.sent.map(frame => frame.kind), ['welcome']);
});

test('a Worker peer closed during pin storage cannot join or leave a stale room claim', async () => {
  for (const waitDuring of ['get', 'put']) {
    const gate = Promise.withResolvers(), started = Promise.withResolvers();
    const joining = workerRoomPeer();
    let claimed;
    const hub = Object.assign(Object.create(RoomHub.prototype), {
      state: {
        getWebSockets: () => [joining],
        storage: {
          async get() {
            if (waitDuring === 'get') { started.resolve(); await gate.promise; }
            return claimed;
          },
          async put(_key, pin) {
            if (waitDuring === 'put') { started.resolve(); await gate.promise; }
            claimed = pin;
          },
          async delete() { claimed = undefined; },
        },
      },
    });
    const join = hub.webSocketMessage(joining, workerRoomHello('Leaving'));
    await started.promise;
    joining.close(1000);
    gate.resolve();
    await join;
    assert.equal(joining.attachment.nick, null);
    assert.equal(claimed, undefined);
    assert.deepEqual(joining.sent, []);
  }
});

test('PinnedRelayWebSocket and LoopbackWebSocket both use the exact RFC 6455 WebSocket GUID', async () => {
  const RFC_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
  // RFC 6455 Section 1.3 official test vector.
  assert.equal(
    createHash('sha1').update('dGhlIHNhbXBsZSBub25jZQ==' + RFC_GUID).digest('base64'),
    's3pPLMBiTxaQ9kYGzzhZRbK+xOo=',
  );
  const pinnedSource = await fs.readFile(new URL('../services/pinned-relay-websocket.mjs', import.meta.url), 'utf8');
  const lcuSource = await fs.readFile(new URL('../services/lcu-events.mjs', import.meta.url), 'utf8');
  assert.ok(pinnedSource.includes(RFC_GUID), 'PinnedRelayWebSocket must use the RFC 6455 GUID');
  assert.ok(lcuSource.includes(RFC_GUID), 'LoopbackWebSocket must use the RFC 6455 GUID');
});
