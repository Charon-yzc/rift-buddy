import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {EventEmitter, once} from 'node:events';
import {createRequire, Module, registerHooks} from 'node:module';
import {fileURLToPath} from 'node:url';
import {PACKED_STATES_VERSION, ROOM_PROTOCOL, MAX_FRAME} from '../src/core/room.mjs';
import {MAX_RELAY_MEMBERS, RELAY_HEALTH, RELAY_PING, RELAY_PONG} from '../src/core/room-relay.mjs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadPreload(relPath, {argv = []} = {}) {
  const fullPath = path.join(root, relPath);
  const exposed = new Map();
  const invokes = [];
  const emitter = new EventEmitter();
  const ipcRenderer = {
    invoke: (channel, ...args) => {
      invokes.push({channel, args});
      return Promise.resolve({channel, args});
    },
    on: (channel, listener) => emitter.on(channel, listener),
    removeListener: (channel, listener) => emitter.removeListener(channel, listener),
  };
  const contextBridge = {
    exposeInMainWorld: (name, api) => {
      assert.equal(exposed.has(name), false, `${relPath} exposed duplicate bridge ${name}`);
      exposed.set(name, api);
    },
  };
  const originalLoad = Module._load;
  const originalArgv = process.argv;
  delete require.cache[fullPath];
  process.argv = [...originalArgv, ...argv];
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') return {contextBridge, ipcRenderer};
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    require(fullPath);
  } finally {
    Module._load = originalLoad;
    process.argv = originalArgv;
    delete require.cache[fullPath];
  }
  return {exposed, invokes, emitter};
}

const PRELOAD_EXPECTATIONS = [
  {file: 'electron/preload.cjs', globalName: 'buddy', sampleInvoke: ['bootstrap', [], 'bootstrap', []], onMethods: 17},
  {file: 'electron/guide-preload.cjs', globalName: 'guide', sampleInvoke: ['reference', ['item', 3031, 'rift', 2], 'guide-reference', [{kind: 'item', id: 3031, mode: 'rift', revision: 2}]], onMethods: 2},
  {file: 'electron/hex-hud-preload.cjs', globalName: 'hexHud', sampleInvoke: ['remove', [42], 'hex-hud-remove', [42]], onMethods: 1},
  {file: 'electron/hex-micro-preload.cjs', globalName: 'hexMicro', argv: ['--rift-hex-window=economy'], sampleInvoke: ['control', ['fold', true], 'hex-micro-control', ['economy', 'fold', true]], onMethods: 3},
  {file: 'electron/hex-scan-preload.cjs', globalName: 'hexScan', sampleInvoke: ['override', [1, 99, 7], 'hex-scan-override', [{slot: 1, id: 99, offerRevision: 7}]], onMethods: 1},
  {file: 'electron/jungle-preload.cjs', globalName: 'jungleWidget', sampleInvoke: ['control', ['reset', 1], 'jungle-control', ['reset', 1]], onMethods: 1},
  {file: 'electron/peek-preload.cjs', globalName: 'windowPeek', sampleInvoke: ['restore', [], 'peek-control', ['restore']], onMethods: 1},
  {file: 'electron/postgame-preload.cjs', globalName: 'postGame', sampleInvoke: ['openHistory', ['12345'], 'postgame-open-history', ['12345']], onMethods: 2},
  {file: 'electron/skill-preload.cjs', globalName: 'skillWidget', sampleInvoke: ['control', ['pin', true], 'skill-control', ['pin', true]], onMethods: 1},
];

test('all nine Electron preload bridges are frozen, expose only functions and unsubscribe cleanly without leaking listeners', async () => {
  const actualPreloads = (await fs.readdir(path.join(root, 'electron'))).filter(name => name.includes('preload')).sort();
  assert.deepEqual(actualPreloads, PRELOAD_EXPECTATIONS.map(item => path.basename(item.file)).sort());

  for (const spec of PRELOAD_EXPECTATIONS) {
    const {exposed, invokes, emitter} = loadPreload(spec.file, {argv: spec.argv});
    assert.deepEqual([...exposed.keys()], [spec.globalName], spec.file);
    const api = exposed.get(spec.globalName);
    assert.equal(Object.isFrozen(api), true, `${spec.file} must freeze its exposed contextBridge API`);

    const entries = Object.entries(api);
    assert.ok(entries.length > 0, `${spec.file} exposes no methods`);
    for (const [name, fn] of entries) {
      assert.equal(typeof fn, 'function', `${spec.file}.${name} must be a function`);
      assert.equal(['send', 'on', 'once', 'invoke', 'ipcRenderer', 'require', 'process'].includes(name), false, `${spec.file} must not expose raw IPC/Node surface ${name}`);
    }

    // Verify representative invoke forwarding
    const [method, callArgs, expectedChannel, expectedArgs] = spec.sampleInvoke;
    await api[method](...callArgs);
    assert.deepEqual(invokes.at(-1), {channel: expectedChannel, args: expectedArgs}, `${spec.file}.${method}`);

    // Verify EVERY on* subscription strips Electron's event object and unsubscribes cleanly
    const onMethods = entries.filter(([name]) => /^on[A-Z]/.test(name));
    assert.equal(onMethods.length, spec.onMethods, `${spec.file} listener count`);
    for (const [name, subscribe] of onMethods) {
      const received = [];
      const unsubscribe = subscribe((...payload) => received.push(payload));
      assert.equal(typeof unsubscribe, 'function', `${spec.file}.${name} must return an unsubscribe function`);
      const channels = emitter.eventNames();
      assert.equal(channels.length, 1, `${spec.file}.${name} should register exactly one channel`);
      const channel = channels[0];
      const fakeEvent = {sender: {secret: true}};
      emitter.emit(channel, fakeEvent, 'alpha', 'beta');
      assert.equal(received.length, 1, `${spec.file}.${name} callback invoked`);
      assert.equal(received[0].includes(fakeEvent), false, `${spec.file}.${name} must never forward raw IpcRendererEvent`);
      unsubscribe();
      assert.equal(emitter.listenerCount(channel), 0, `${spec.file}.${name} must remove listener cleanly`);
    }
  }
});

test('main preload normalizes boolean flags and optional cancelPreselection arguments', async () => {
  const {exposed, invokes} = loadPreload('electron/preload.cjs');
  const buddy = exposed.get('buddy');
  await buddy.client('truthy');
  await buddy.client(true);
  await buddy.checkAppUpdate('truthy');
  await buddy.checkAppUpdate(true);
  await buddy.cancelPreselection();
  await buddy.cancelPreselection({champion: 'Ahri'});
  assert.deepEqual(invokes, [
    {channel: 'client-status', args: [false]},
    {channel: 'client-status', args: [true]},
    {channel: 'app-update-check', args: [false]},
    {channel: 'app-update-check', args: [true]},
    {channel: 'cancel-preselection', args: []},
    {channel: 'cancel-preselection', args: [{champion: 'Ahri'}]},
  ]);
});

async function createMockedRelay(t) {
  const url = new URL('../relay/node-server.mjs', import.meta.url);
  const mockWs = 'data:text/javascript,' + encodeURIComponent(`
    export const WebSocket = {OPEN: 1};
    export class WebSocketServer {
      clients = new Set();
      handleUpgrade(_request, socket, _head, accept) {
        this.clients.add(socket);
        socket.once('close', () => this.clients.delete(socket));
        accept(socket);
      }
      close() {}
    }`);
  const hook = registerHooks({
    resolve(name, context, next) {
      if (name === 'ws' && context.parentURL?.startsWith(url.href)) return {url: mockWs, shortCircuit: true};
      return next(name, context);
    },
  });
  let relay;
  try {
    relay = (await import(url.href + '?phase3=' + Date.now() + Math.random())).createRelayServer();
  } finally {
    hook.deregister();
  }
  t.after(relay.stop);
  relay.server.listen(0, '127.0.0.1');
  await once(relay.server, 'listening');
  const baseUrl = `http://127.0.0.1:${relay.server.address().port}`;
  const connect = (roomPath = '/room/654321') => {
    const socket = Object.assign(new EventEmitter(), {
      readyState: 1,
      bufferedAmount: 0,
      sent: [],
      closedWith: null,
      endedWith: '',
      end(data = '') { this.endedWith += String(data); },
      send(line, done) { this.sent.push(line); done?.(); },
      close(code, reason) {
        this.closedWith = {code, reason};
        this.readyState = 3;
        queueMicrotask(() => this.emit('close'));
      },
      terminate() { this.close(1006, 'terminated'); },
    });
    relay.server.emit('upgrade', {url: roomPath}, socket, Buffer.alloc(0));
    return socket;
  };
  return {relay, baseUrl, connect};
}

test('owned relay enforces HTTP methods/routes, upgrade path validation, PIN/nickname/capacity limits, ping/pong and clean room teardown', async t => {
  const {baseUrl, connect} = await createMockedRelay(t);

  // HTTP surface checks
  const rootRes = await fetch(`${baseUrl}/`);
  assert.equal(rootRes.status, 200);
  assert.match(await rootRes.text(), /rift-buddy room relay/);

  const notFound = await fetch(`${baseUrl}/missing`);
  assert.equal(notFound.status, 404);

  const methodNotAllowed = await fetch(`${baseUrl}/healthz`, {method: 'POST'});
  assert.equal(methodNotAllowed.status, 405);
  assert.equal(methodNotAllowed.headers.get('allow'), 'GET, HEAD');

  const health = await fetch(`${baseUrl}/healthz`);
  assert.deepEqual(await health.json(), RELAY_HEALTH);

  // Invalid WS room paths rejected before upgrade
  for (const badPath of ['/room/abc', '/room/12345', '/room/1234567', '/other']) {
    const rejected = connect(badPath);
    assert.match(rejected.endedWith, /^HTTP\/1\.1 404 Not Found/);
  }

  // Binary frame rejected (4009)
  const binPeer = connect('/room/654321');
  binPeer.emit('message', Buffer.from([1, 2, 3]), true);
  assert.deepEqual(binPeer.closedWith, {code: 4009, reason: 'Text only'});

  // Invalid hello rejected (4001)
  const badHello = connect('/room/654321');
  badHello.emit('message', Buffer.from(JSON.stringify({kind: 'hello', room: '000000'})), false);
  assert.deepEqual(badHello.closedWith, {code: 4001, reason: 'Invalid hello'});

  // Valid first peer establishes room PIN
  const pinA = '1'.repeat(64);
  const pinB = '2'.repeat(64);
  const helloFrame = (nick, {pinHash = pinA, packedStates = PACKED_STATES_VERSION} = {}) => Buffer.from(JSON.stringify({
    kind: 'hello', v: ROOM_PROTOCOL, room: '654321', pinHash, nick, packedStates,
  }));

  const p1 = connect('/room/654321');
  p1.emit('message', helloFrame('Alice'), false);
  assert.equal(JSON.parse(p1.sent[0]).kind, 'welcome');

  // Ping/pong works after handshake
  p1.emit('message', Buffer.from(RELAY_PING), false);
  assert.equal(p1.sent.at(-1), RELAY_PONG);

  // Wrong PIN rejected (4002)
  const wrongPin = connect('/room/654321');
  wrongPin.emit('message', helloFrame('Bob', {pinHash: pinB}), false);
  assert.deepEqual(wrongPin.closedWith, {code: 4002, reason: 'Wrong PIN'});

  // Duplicate nickname rejected (4003)
  const dupNick = connect('/room/654321');
  dupNick.emit('message', helloFrame('Alice'), false);
  assert.deepEqual(dupNick.closedWith, {code: 4003, reason: 'Duplicate nickname'});

  // Fill room to MAX_RELAY_MEMBERS and verify next peer gets 4004
  const members = [p1];
  for (let i = 2; i <= MAX_RELAY_MEMBERS; i++) {
    const peer = connect('/room/654321');
    peer.emit('message', helloFrame(`Member${i}`), false);
    assert.equal(JSON.parse(peer.sent[0]).kind, 'welcome');
    members.push(peer);
  }
  const overflow = connect('/room/654321');
  overflow.emit('message', helloFrame('Extra'), false);
  assert.deepEqual(overflow.closedWith, {code: 4004, reason: 'Room full'});

  // Slow receiver eviction on fanout (4009)
  const slowPeer = members[1];
  slowPeer.bufferedAmount = MAX_FRAME * 8 + 1;
  p1.emit('message', Buffer.from(JSON.stringify({
    kind: 'state', v: ROOM_PROTOCOL, from: 'Alice', at: 100, lineup: [], pick: null,
  })), false);
  assert.deepEqual(slowPeer.closedWith, {code: 4009, reason: 'Slow receiver'});

  // Leave frame closes peer (1000) and broadcasts leave; emptying room clears PIN so new PIN can join
  for (const peer of members) {
    if (peer.closedWith) continue;
    const nick = peer === p1 ? 'Alice' : `Member${members.indexOf(peer) + 1}`;
    peer.emit('message', Buffer.from(JSON.stringify({kind: 'leave', v: ROOM_PROTOCOL, from: nick})), false);
    assert.deepEqual(peer.closedWith, {code: 1000, reason: 'Leaving'});
  }
  const freshRoomPeer = connect('/room/654321');
  freshRoomPeer.emit('message', helloFrame('FreshHost', {pinHash: pinB}), false);
  assert.equal(JSON.parse(freshRoomPeer.sent[0]).kind, 'welcome');
});
