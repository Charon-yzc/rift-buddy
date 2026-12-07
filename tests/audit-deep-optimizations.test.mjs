import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import https from 'node:https';
import vm from 'node:vm';
import {EventEmitter, once} from 'node:events';
import {createRequire, registerHooks} from 'node:module';
import {publicAddress} from '../services/public-host.mjs';
import {sgpRequest} from '../services/match-history-sgp.mjs';
import {riotAliasRequest} from '../services/match-history-riot.mjs';
import {liveRequest} from '../services/live-client.mjs';
import {lcuRequest} from '../services/lcu.mjs';
import {downloadCatalog} from '../services/catalog-store.mjs';
import {tradeEdge, aggregateCombatStats} from '../src/core/live-estimate.mjs';
import {
 hasHexAugmentConflict,
 hexHeroAugmentTiers,
 hexAdaptiveCombos,
 evaluateHexOffers,
} from '../src/core/hex-augment-tiers.mjs';
import {inferHistoricalGroups, normalizeAkariMatch} from '../src/core/akari/bridge.mjs';
import {dateLabel} from '../src/ui.mjs';
import {ROOM_PROTOCOL, PACKED_STATES_VERSION} from '../src/core/room.mjs';
import {MAX_SOCKETS} from '../relay/room-hub.mjs';

const require = createRequire(import.meta.url);

test('publicAddress blocks zero-padded/compressed non-public IPv6 & zone IDs while preserving valid public IPv4 /16 neighbors', () => {
 // Previously bypassed IPv6 documentation, Teredo, benchmarking, and zone-scoped forms
 for (const blocked of [
  '2001:0db8::1',
  '2001:0db8:0000:0000:0000:0000:0000:0001',
  '2001::1',
  '2001:0000:1234::1',
  '2001:2::1',
  '2001:0002:0000::1',
  '2606:4700::1111%eth0',
  '::ffff:127.0.0.1',
  '192.0.0.1',
  '192.0.2.42',
  '192.88.99.1',
  '198.18.0.1',
  '198.19.255.254',
  '198.51.100.8',
  '203.0.113.9',
 ]) {
  assert.equal(publicAddress(blocked), false, `Expected ${blocked} to be rejected`);
 }

 // Legitimate public IPv4 addresses in adjacent /24s of 192.0/16, 192.2/16, 198.51/16, and APNIC 203.0/16
 for (const allowed of [
  '192.0.78.24',
  '192.2.10.5',
  '198.51.99.10',
  '198.51.101.10',
  '203.0.112.1',
  '203.0.114.88',
  '2606:4700:4700::1111',
 ]) {
  assert.equal(publicAddress(allowed), true, `Expected ${allowed} to be accepted as public`);
 }
});

test('HTTP client streams (SGP, Riot alias, LCU, LiveClient, Catalog) settle cleanly on post-header truncation or timeout', async t => {
 const origRequest = https.request;
 const origGet = https.get;
 let mode = 'aborted';
 const installMock = () => {
  const handler = (_urlOrOpts, maybeOpts, maybeCb) => {
   const cb = typeof maybeOpts === 'function' ? maybeOpts : maybeCb;
   const req = new EventEmitter();
   req.write = () => {};
   req.destroy = err => {
    req.destroyed = true;
    if (err) queueMicrotask(() => req.emit('error', err));
   };
   req.end = () => queueMicrotask(() => {
    const res = new EventEmitter();
    res.statusCode = 200;
    res.headers = {};
    res.resume = () => {};
    res.destroy = () => {};
    cb(res);
    res.emit('data', Buffer.from('{"partial":'));
    if (mode === 'aborted') res.emit('aborted');
    else if (mode === 'close') res.emit('close');
    else if (mode === 'timeout') req.emit('timeout');
   });
   return req;
  };
  https.request = handler;
  https.get = (...args) => { const req = handler(...args); req.end(); return req; };
 };
 t.after(() => {
  https.request = origRequest;
  https.get = origGet;
 });
 installMock();

 const servers = {aborted: 'KR', close: 'JP', timeout: 'EUW'};
 for (const currentMode of ['aborted', 'close', 'timeout']) {
  mode = currentMode;
  await assert.rejects(
   sgpRequest({server: servers[currentMode], route: '/match-history-query/v1/products/lol/player/abc/SUMMARY', token: 'tok'}),
   /战绩后台/,
  );
  await assert.rejects(
   riotAliasRequest({riotClientPort: 12345, riotClientAuthToken: 'secret'}, 'Player#KR1'),
   /玩家搜索/,
  );
  await assert.rejects(
   lcuRequest({port: 12345, password: 'secret'}, '/lol-gameflow/v1/gameflow-phase'),
   /客户端/,
  );
  await assert.rejects(
   liveRequest('/liveclientdata/activeplayer'),
   /局内/,
  );
 }

 // Also verify downloadCatalog settles when response closes mid-body without 'end'
 mode = 'close';
 await assert.rejects(
  downloadCatalog('https://example.com/catalog.json', {
   lookup: async () => [{address: '8.8.8.8', family: 4}],
   request: https.request,
  }),
  /中断/,
 );
});

test('tradeEdge preserves sign and never yields NaN or inverted advantage when HP is zero or incoming damage exceeds HP', () => {
 const champ = {
  id: 'Ashe',
  name: '艾希',
  stats: {
   hp: 610, hpperlevel: 101, mp: 280, mpperlevel: 35,
   armor: 26, armorperlevel: 4.6, spellblock: 30, spellblockperlevel: 1.3,
   attackdamage: 59, attackdamageperlevel: 2.95,
   attackspeed: 0.658, attackspeedperlevel: 3.33, movespeed: 325,
  },
 };
 const weakAgg = {...aggregateCombatStats(champ, 1, [], {version: '16.20.1', items: {}}), ad: 0, ap: 0, hp: 0};
 const strongAgg = {...aggregateCombatStats(champ, 18, [], {version: '16.20.1', items: {}}), ad: 350, hp: 3000};
 const edgeDead = tradeEdge(champ, 1, weakAgg, champ, 18, strongAgg, null);
 assert.equal(Number.isFinite(edgeDead), true);
 assert.ok(edgeDead < 0, `Expected 0-HP 0-AD champion to have negative trade edge, got ${edgeDead}`);

 // High HP tank taking slightly more than remaining HP while dealing tiny damage
 const lowDmgHighHp = {...weakAgg, ad: 1, hp: 500};
 const moderateEnemy = {...weakAgg, ad: 120, hp: 4000};
 const edgeLosing = tradeEdge(champ, 6, lowDmgHighHp, champ, 6, moderateEnemy, null);
 assert.equal(Number.isFinite(edgeLosing), true);
 assert.ok(edgeLosing < 0, `Expected losing trade to remain negative, got ${edgeLosing}`);
});

test('hex-augment-tiers normalizes string owned/offer IDs across conflict, synergy, dedup, and O(1) cross-hero combo lookup', async () => {
 const raw = JSON.parse(await fs.readFile(new URL('../data/game.json', import.meta.url), 'utf8'));
 const hero = raw.champions[0].id;
 // 1004 = 回归基本功 (disables ultimate); pick an ultimate augment from ULTIMATE_AUGMENT_IDS
 const {ULTIMATE_AUGMENT_IDS} = await import('../src/core/hex-mechanics.mjs');
 const ultAugId = ULTIMATE_AUGMENT_IDS.find(id => raw.augments.some(a => a.id === id)) || ULTIMATE_AUGMENT_IDS[0];

 assert.equal(hasHexAugmentConflict(ultAugId, ['1004']), true);
 assert.equal(hasHexAugmentConflict('1004', [String(ultAugId)]), true);

 // Synthetic data with cross-hero combos to verify O(1) index parity & string owned ID resolution
 const data = {
  ...raw,
  hexBuilds: {
   ...raw.hexBuilds,
   __TestHeroA: {
    patch: raw.patch,
    augmentStats: {combos: [{a: 1047, b: 1048, winRate: 58.4, delta: 4.2, pickRate: 0.5}]},
   },
   __TestHeroB: {
    patch: raw.patch,
    augmentStats: {combos: [{a: 1047, b: 1048, winRate: 56.0, delta: 3.0, pickRate: 0.5}]},
   },
  },
 };

 const verdict = evaluateHexOffers({
  data,
  hero,
  offers: [String(ultAugId), '1048', '1047'],
  owned: ['1004', '1047'],
 });
 const ultCard = verdict.cards.find(c => c.id === ultAugId);
 assert.ok(ultCard.conflicts.length > 0, 'String owned ID "1004" must trigger ultimate conflict');
 const ownedCard = verdict.cards.find(c => c.id === 1047);
 assert.equal(ownedCard.owned, true, 'String owned ID "1047" must mark offered 1047 as already owned');
 assert.notEqual(verdict.bestId, 1047, 'Already owned augment must never be recommended as bestId');
 const synCard = verdict.cards.find(c => c.id === 1048);
 assert.ok(synCard.synergies.length > 0, 'String owned ID "1047" must detect 1047+1048 synergy');
 assert.ok(synCard.comboStat, 'Cross-hero O(1) combo index must resolve partner stat');
 assert.doesNotMatch(synCard.comboStat.partnerName, /^#/, 'Partner name must resolve from numeric catalog key');

 const tiersNum = hexHeroAugmentTiers({data, hero, owned: [1004]});
 const tiersStr = hexHeroAugmentTiers({data, hero, owned: ['1004']});
 assert.equal(tiersStr.byId.get(ultAugId)?.conflicts.length, tiersNum.byId.get(ultAugId)?.conflicts.length);

 const combosStr = hexAdaptiveCombos({data, hero, owned: ['1004'], options: ['1048']});
 assert.ok(Array.isArray(combosStr));
});

test('relay/node-server allows immediate same-nick reconnect when prior socket is CLOSING, evicts silent sockets at MAX_SOCKETS, and sends empty body on HEAD', async t => {
 const url = new URL('../relay/node-server.mjs', import.meta.url);
 const mockWs = 'data:text/javascript,' + encodeURIComponent(`
  export const WebSocket = {OPEN: 1, CLOSING: 2, CLOSED: 3};
  export class WebSocketServer {
   clients = new Set();
   handleUpgrade(_req, socket, _head, accept) {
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
  relay = (await import(url.href + '?audit=' + Date.now())).createRelayServer();
 } finally {
  hook.deregister();
 }
 t.after(relay.stop);
 relay.server.listen(0, '127.0.0.1');
 await once(relay.server, 'listening');
 const baseUrl = `http://127.0.0.1:${relay.server.address().port}`;

 // 1. HEAD /healthz returns 200 with empty body
 const headRes = await fetch(`${baseUrl}/healthz`, {method: 'HEAD'});
 assert.equal(headRes.status, 200);
 assert.equal(await headRes.text(), '');

 const connect = (roomPath = '/room/777888') => {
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
 const pinHash = 'a'.repeat(64);
 const hello = nick => Buffer.from(JSON.stringify({
  kind: 'hello', v: ROOM_PROTOCOL, room: '777888', pinHash, nick, packedStates: PACKED_STATES_VERSION,
 }));

 // 2. Reconnect while previous socket is stuck in CLOSING (readyState 2)
 const observer = connect();
 observer.emit('message', hello('Bob'), false);
 const aliceOld = connect();
 aliceOld.emit('message', hello('Alice'), false);
 observer.sent.length = 0;

 // Alice's old socket enters CLOSING before TCP close completes
 aliceOld.readyState = 2;
 const aliceNew = connect();
 aliceNew.emit('message', hello('Alice'), false);
 assert.equal(aliceNew.closedWith, null, 'Replacement socket must not be rejected with 4003');
 assert.equal(JSON.parse(aliceNew.sent[0]).kind, 'welcome');

 // Late close of aliceOld must NOT broadcast a bogus leave for Alice,
 // while the valid reconnect emits leave(old) before join(new) matching Worker parity.
 const events = observer.sent.map(msg => JSON.parse(msg));
 assert.deepEqual(events.map(e => [e.kind, e.from || e.nick]), [['leave', 'Alice'], ['join', 'Alice']]);
 observer.sent.length = 0;
 aliceOld.emit('close');
 assert.equal(observer.sent.some(msg => JSON.parse(msg).kind === 'leave'), false);

 // 2b. Wrong PIN must never clear pinHash or evict a sole CLOSING member
 const pinRoom = '/room/888111';
 const wrongPinHash = 'b'.repeat(64);
 const helloRoom = (room, pin, nick) => Buffer.from(JSON.stringify({
  kind: 'hello', v: ROOM_PROTOCOL, room, pinHash: pin, nick, packedStates: PACKED_STATES_VERSION,
 }));
 const sole = connect(pinRoom);
 sole.emit('message', helloRoom('888111', pinHash, 'Sole'), false);
 sole.readyState = 2;
 const attacker1 = connect(pinRoom);
 attacker1.emit('message', helloRoom('888111', wrongPinHash, 'Eve'), false);
 assert.equal(attacker1.closedWith?.code, 4002, 'Wrong PIN must be rejected while sole member is CLOSING');
 const attacker2 = connect(pinRoom);
 attacker2.emit('message', helloRoom('888111', wrongPinHash, 'Eve2'), false);
 assert.equal(attacker2.closedWith?.code, 4002, 'Rejected handshake must not clear room pinHash');
 const legitimateReturn = connect(pinRoom);
 legitimateReturn.emit('message', helloRoom('888111', pinHash, 'Sole'), false);
 assert.equal(legitimateReturn.closedWith, null);
 assert.equal(JSON.parse(legitimateReturn.sent[0]).kind, 'welcome');

 // 3. Silent unhandshaken sockets are evicted when MAX_SOCKETS is reached
 const silentRoom = '/room/999000';
 const silentPeers = Array.from({length: MAX_SOCKETS}, () => connect(silentRoom));
 const legitimate = connect(silentRoom);
 assert.equal(legitimate.endedWith, '', 'Legitimate peer must be admitted by evicting a silent socket');
 assert.deepEqual(silentPeers[0].closedWith, {code: 4005, reason: 'Evicted silent connection'});
});

test('resolveAllowedExternalLink rejects non-string and malformed inputs with uniform policy error', () => {
 const {resolveAllowedExternalLink} = require('../electron/kernel/open-link-policy.cjs');
 for (const invalid of [null, undefined, 123, {}, 'not a url', 'javascript:alert(1)', 'http://op.gg/lol']) {
  assert.throws(
   () => resolveAllowedExternalLink(invalid, {
    data: {},
    safeSourceURL: u => typeof u === 'string' && u.startsWith('https://'),
    isReleaseNotesUrl: () => false,
   }),
   /不支持的链接/,
  );
 }
});

test('postgame renderer pads short item arrays to 6+1 slots and masks raw player names in streamer mode as defense-in-depth', async () => {
 const source = (await fs.readFile(new URL('../src/postgame.mjs', import.meta.url), 'utf8'))
  .replace("import {applyPresentation} from './presentation-view.mjs';", '')
  .replace('export function render', 'function render');
 const root = {innerHTML: '', addEventListener() {}};
 const ctx = {document: {getElementById: () => root}, window: {addEventListener() {}}};
 vm.runInNewContext(`${source}\nglobalThis.__renderPostgame = render;`, ctx);

 ctx.__renderPostgame({
  gameId: 987654,
  gameDuration: 1200,
  queueName: '单排',
  isWin: true,
  streamer: true,
  teams: [
   {teamId: 100, isWin: true, players: [{summonerName: 'RealSelf#CN1', isSelf: true, championId: 22, items: [3031]}]},
   {teamId: 200, isWin: false, players: [{summonerName: 'RealEnemy#CN1', isSelf: false, championId: 238, items: []}]},
  ],
 });

 assert.doesNotMatch(root.innerHTML, /RealSelf|RealEnemy/);
 assert.match(root.innerHTML, /玩家 2/);
 // 2 players * (6 main slots + 1 trinket slot): 1 icon + 13 empty placeholders
 assert.equal((root.innerHTML.match(/postgame-item-icon/g) || []).length, 1);
 assert.equal((root.innerHTML.match(/postgame-empty-item/g) || []).length, 13);
});

test('dateLabel formats valid dates and safely returns 未知 on malformed dates; inferHistoricalGroups prunes 16-player Arena sets fast', () => {
 assert.equal(dateLabel(''), '未知');
 assert.equal(dateLabel('not-a-valid-date'), '未知');
 assert.match(dateLabel('2026-05-01T00:00:00Z'), /^2026\//);

 // 16-player Arena lobby where only 2 players co-occurred >= 5 times
 const puuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
 const makeArenaGame = id => normalizeAkariMatch({
  json: {
   gameId: id,
   gameCreation: 1700000000000 + id * 1000,
   gameDuration: 900,
   gameMode: 'CHERRY',
   gameType: 'MATCHED_GAME',
   mapId: 30,
   queueId: 1700,
   endOfGameResult: 'GameComplete',
   participants: Array.from({length: 16}, (_, idx) => ({
    participantId: idx + 1,
    puuid: idx < 2 ? puuid(idx + 1) : puuid(100 + id * 20 + idx),
    championId: 22 + idx,
    teamId: 100,
    playerSubteamId: Math.floor(idx / 2) + 1,
    subteamPlacement: Math.floor(idx / 2) + 1,
    win: idx < 8,
   })),
  },
 }, 'sgp', puuid(1));

 const games = Array.from({length: 5}, (_, i) => makeArenaGame(i + 1));
 const visible16 = Array.from({length: 16}, (_, i) => puuid(i + 1));
 const start = performance.now();
 const groups = inferHistoricalGroups(games, visible16, 5);
 const elapsedMs = performance.now() - start;
 assert.equal(groups.length, 1);
 assert.deepEqual(groups[0].players, [puuid(1), puuid(2)]);
 assert.equal(groups[0].times, 5);
 assert.ok(elapsedMs < 150, `Expected pruned 16-player Arena group inference < 150ms, took ${elapsedMs.toFixed(1)}ms`);
});

test('Wave 2A: bgraToGray8 fixed-point luminance, C# 5.0 native OCR worker invariants, and O(1) Uint32Array bigram matcher parity & speed', async () => {
 const {bgraToGray8} = await import('../services/hex-card-ocr.mjs');
 const {matchAugmentByText, detectAugmentOffersFromOcrLines, fuseCardRecognition} = await import('../services/hex-card-matcher.mjs');

 // 1. bgraToGray8 validation & exact fixed-point ITU-R BT.601 conversion
 assert.equal(bgraToGray8(null, 10, 10), null);
 assert.equal(bgraToGray8(Buffer.alloc(39), 10, 1), null);
 assert.equal(bgraToGray8(Buffer.alloc(40), 0, 10), null);
 const sampleBgra = Buffer.from([
  0, 0, 0, 255,       // black -> 0
  255, 255, 255, 255, // white -> (255*256 + 128) >> 8 = 255
  0, 0, 255, 255,     // pure red -> (255*77 + 128) >> 8 = 77
  0, 255, 0, 255,     // pure green -> (255*150 + 128) >> 8 = 149
  255, 0, 0, 255,     // pure blue -> (255*29 + 128) >> 8 = 29
 ]);
 const gray = bgraToGray8(sampleBgra, 5, 1);
 assert.deepEqual([...gray], [0, 255, 77, 149, 29]);

 // Throughput on a typical 1354x233 title-band frame (1/4 size of BGRA, < 15ms)
 const bandBgra = Buffer.alloc(1354 * 233 * 4, 180);
 const t0 = performance.now();
 const bandGray = bgraToGray8(bandBgra, 1354, 233);
 const grayMs = performance.now() - t0;
 assert.equal(bandGray.length, 1354 * 233);
 assert.ok(grayMs < 25, `Expected 1354x233 BGRA->Gray8 < 25ms, took ${grayMs.toFixed(2)}ms`);

 // 2. C# 5.0 syntax & safety invariants for .NET Framework v4.0.30319 csc.exe
 const csSource = await fs.readFile(new URL('../electron/hex-ocr-worker.cs', import.meta.url), 'utf8');
 assert.doesNotMatch(csSource, /\?\.\w/, 'hex-ocr-worker.cs must not use C# 6 null-conditional ?. operators');
 assert.doesNotMatch(csSource, /\$"/, 'hex-ocr-worker.cs must not use C# 6 $"..." string interpolation');
 assert.doesNotMatch(csSource, /\bout\s+var\b/, 'hex-ocr-worker.cs must not use C# 7 inline out var');
 assert.doesNotMatch(csSource, /\bnameof\s*\(/, 'hex-ocr-worker.cs must not use C# 6 nameof()');
 assert.match(csSource, /class BoundedLineReader/, 'Chunked BoundedLineReader must be active');
 assert.match(csSource, /gate\.Wait\(WinRtTimeoutMs\)/, 'AwaitOp must enforce bounded WinRT timeout');
 assert.match(csSource, /GRAY8:/, 'Zero-PNG GRAY8 protocol must be supported');
 assert.match(csSource, /GetSoftwareBitmapAsync\(BitmapPixelFormat\.Bgra8,\s*BitmapAlphaMode\.Premultiplied\)/);
 // Both GRAY8: and B64: Main() handlers must report TimeoutException as "timeout" before bare decode_error catch
 const timeoutCatchMatches = csSource.match(/catch\s*\(\s*TimeoutException\s*\)\s*\{\s*status\s*=\s*"timeout";\s*\}\s*catch\s*\{\s*status\s*=\s*"decode_error";\s*\}/g) || [];
 assert.equal(timeoutCatchMatches.length, 2, 'Both GRAY8: and B64: handlers in Main() must map TimeoutException to status="timeout"');
 assert.match(csSource, /RecognizeGray8Line\(engine,\s*trimmed\)[\s\S]*?catch\s*\(\s*TimeoutException\s*\)\s*\{\s*status\s*=\s*"timeout";\s*\}\s*catch\s*\{\s*status\s*=\s*"decode_error";\s*\}/);
 assert.match(csSource, /RecognizeBytes\(engine,\s*bytes\)[\s\S]*?catch\s*\(\s*TimeoutException\s*\)\s*\{\s*status\s*=\s*"timeout";\s*\}\s*catch\s*\{\s*status\s*=\s*"decode_error";\s*\}/);

 // 3. O(1) Uint32Array bigram matcher exactness against reference multiset Dice + mutation invalidation
 const game = JSON.parse(await fs.readFile(new URL('../data/game.json', import.meta.url), 'utf8'));
 const augments = game.augments;
 const norm = t => String(t || '').toLowerCase().replace(/[\s·•:：\-—_'"“”‘’()（）\[\]【】,.，。!?！？]/g, '');
 const refLev = (a, b) => {
  const row = new Uint16Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) row[j] = j;
  for (let i = 1; i <= a.length; i++) {
   let diag = row[0]; row[0] = i;
   for (let j = 1; j <= b.length; j++) {
    const up = row[j];
    row[j] = Math.min(up + 1, row[j - 1] + 1, diag + Number(a[i - 1] !== b[j - 1]));
    diag = up;
   }
  }
  return 1 - row[b.length] / Math.max(a.length, b.length);
 };
 const refMatch = (text, list, topK = 3) => {
  const a = norm(text);
  if (a.length < 2) return [];
  const out = [];
  for (const aug of list) {
   if (!aug?.name) continue;
   const b = norm(aug.name);
   if (!b) continue;
   let s = 0;
   if (a === b) s = 1;
   else {
    const minL = Math.min(a.length, b.length), maxL = Math.max(a.length, b.length);
    if (minL >= 2) {
     const r = minL / maxL;
     if (r >= 0.65 && (a.includes(b) || b.includes(a))) s = Math.min(0.96, r + 0.25);
     else {
      const m = new Map();
      for (let i = 0; i < a.length - 1; i++) { const g = a.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); }
      let ov = 0;
      for (let i = 0; i < b.length - 1; i++) { const g = b.slice(i, i + 2), c = m.get(g) || 0; if (c > 0) { ov++; m.set(g, c - 1); } }
      const dice = (2 * ov) / (a.length + b.length - 2);
      s = minL >= 3 && maxL - minL <= 2 ? Math.max(dice, refLev(a, b) * 0.94) : dice;
     }
    }
   }
   if (s > 0.25) out.push({id: aug.id, name: aug.name, score: Math.round(s * 10000) / 10000});
  }
  return out.sort((x, y) => y.score - x.score).slice(0, topK);
 };

 const queries = [
  augments[0].name,
  augments[10].name.slice(0, -1) + '错',
  '回归基本功',
  '珠光护手!',
  '狂徒·铠甲',
  '未知乱码词条测试',
  '双刀',
 ];
 for (const q of queries) {
  assert.deepEqual(matchAugmentByText(q, augments, 4), refMatch(q, augments, 4), `Mismatch for query: ${q}`);
 }

 // Live mutation of an augment array invalidates WeakMap cache immediately (both name and id)
 const mutableAugs = augments.slice(0, 12).map(a => ({...a}));
 matchAugmentByText(mutableAugs[0].name, mutableAugs, 3);
 mutableAugs[0].name = '全新自定义海克斯棱彩';
 assert.equal(matchAugmentByText('全新自定义海克斯棱彩', mutableAugs, 1)[0]?.id, mutableAugs[0].id);
 mutableAugs[0].id = 999999;
 assert.equal(matchAugmentByText('全新自定义海克斯棱彩', mutableAugs, 1)[0]?.id, 999999);
 // bgraToGray8 must reject oversized/padded BGRA buffers rather than silently producing skewed output
 assert.equal(bgraToGray8(Buffer.alloc(5 * 1 * 4 + 4), 5, 1), null);

 // 3-card OCR line frame detection & fuseCardRecognition smoke
 const sample3 = augments.filter(a => norm(a.name).length >= 3).slice(0, 3);
 const detected = detectAugmentOffersFromOcrLines([
  {text: sample3[0].name, x: 520, y: 410, width: 140, height: 32},
  {text: sample3[1].name, x: 890, y: 412, width: 140, height: 32},
  {text: sample3[2].name, x: 1260, y: 411, width: 140, height: 32},
 ], augments, {imageWidth: 1920, imageHeight: 1080});
 assert.equal(detected.visible, true);
 assert.deepEqual(detected.slots.map(s => s.id), sample3.map(s => s.id));
 const fused = fuseCardRecognition({slot: 1, candidates: [{id: sample3[1].id, score: 0.51}]}, sample3[1].name, augments);
 assert.equal(fused.id, sample3[1].id);
});

test('Wave 2B & 2C: helper bundle closure pruning, 64MB solid LZMA installer directive, binaryPatch scalar-or-Set dedup, and recommend exactness', async () => {
 const {collectHelperBundlePaths, isExcludedServiceFile} = await import('../scripts/inspect-package.mjs');
 const {installerScript} = await import('../scripts/installer-script.mjs');
 const {filePatch} = await import('../scripts/binary-patch.mjs');
 const {createSlots, recommend} = await import('../src/core/recommend.mjs');
 const {buildRoleEvidence} = await import('../src/core/builds.mjs');

 // 1. Helper bundle closure includes every reachable file & ancestor dir while pruning > 4 MB of UI catalogs
 const closure = await collectHelperBundlePaths('.');
 assert.ok(closure && closure.files.size >= 40 && closure.files.size <= 180, `Unexpected helper closure size: ${closure?.files?.size}`);
 assert.equal(closure.files.has('services/client-helper.mjs'), true);
 assert.equal(closure.files.has('services/lcu-chat.mjs'), true, 'Dynamic import ./lcu-chat.mjs must be retained');
 assert.equal(closure.pathsWithDirs.has('services'), true);
 assert.equal(closure.pathsWithDirs.has('src'), true);
 assert.equal(closure.pathsWithDirs.has('src/core'), true);
 for (const pruned of [
  'src/core/hex-community-routes.json',
  'src/core/hex-draft-review.json',
  'services/storage.mjs',
  'services/hex-card-matcher.mjs',
  'services/hex-card-ocr.mjs',
  'services/room.mjs',
  'src/core/recommend.mjs',
 ]) {
  assert.equal(closure.files.has(pruned), false, `Expected ${pruned} to be pruned from elevated helper bundle`);
 }
 for (const retained of closure.files) {
  assert.equal(isExcludedServiceFile(retained), false);
 }

 // 2. NSIS solid LZMA 64 MB dictionary directive
 const nsis = installerScript({
  version: '1.3.2',
  directory: 'C:\\bundle',
  output: 'C:\\setup.exe',
  icon: 'C:\\icon.ico',
  files: ['开黑搭子.exe', 'resources/app.asar', 'resources/connection/node.exe'],
 });
 assert.match(nsis, /SetCompressor \/SOLID lzma\r?\nSetCompressorDictSize 64/);

 // 3. binaryPatch scalar-or-Set chunk index reconstructs both unique and repeated blocks identically
 const crypto = await import('node:crypto');
 const uniqueBlock = crypto.randomBytes(196608);
 const repeatedBlock = Buffer.alloc(131072, 0x5a);
 const baseBuf = Buffer.concat([uniqueBlock, repeatedBlock, crypto.randomBytes(16384), repeatedBlock]);
 const targetBuf = Buffer.concat([repeatedBlock, Buffer.from('inserted-header!'), uniqueBlock, repeatedBlock]);
 const patch = filePatch('resources/app.asar', baseBuf, targetBuf);
 const rebuilt = Buffer.concat(patch.operations.map(op => op.copy === undefined ? Buffer.from(op.data, 'base64') : baseBuf.subarray(op.copy, op.copy + op.bytes)));
 assert.deepEqual(rebuilt, targetBuf);
 assert.ok(patch.reusedBytes >= 262144, `Expected reusedBytes >= 262144, got ${patch.reusedBytes}`);

 // 4. Recommendation engine exact top candidate score parity (cold + warm + mutation invalidation)
 const data = JSON.parse(await fs.readFile(new URL('../data/game.json', import.meta.url), 'utf8'));
 data.builds = JSON.parse(await fs.readFile(new URL('../data/builds.json', import.meta.url), 'utf8')).entries;
 const pairStatistics = JSON.parse(await fs.readFile(new URL('../data/pair-statistics.json', import.meta.url), 'utf8'));
 const sourceRoles = buildRoleEvidence(data);
 const slots3 = createSlots().map(s => ({...s, party: ['mid', 'bottom', 'support'].includes(s.role)}));
 const top3 = recommend({slots: slots3, champions: data.champions, builds: data.builds, sourceRoles, pairStatistics, patch: data.patch, scope: 'party', style: 'fun', limit: 3});
 assert.equal(top3[0].id, 'top:-|jungle:-|mid:Vex|bottom:Ashe|support:Seraphine');
 assert.equal(top3[0].compositionFit.score, 90);
 assert.ok(Math.abs(top3[0].score - 99.06300279660918) < 1e-12);
 // Warm second call reuses publicScoreSnapshot and matches bit-for-bit
 const top3Warm = recommend({slots: slots3, champions: data.champions, builds: data.builds, sourceRoles, pairStatistics, patch: data.patch, scope: 'party', style: 'fun', limit: 3});
 assert.equal(top3Warm[0].id, top3[0].id);
 assert.equal(top3Warm[0].score, top3[0].score);
 // In-place mutation of champions invalidates populated profiles/graphs & composition caches immediately
 const mutableChamps = structuredClone(data.champions);
 const beforeMut = recommend({slots: slots3, champions: mutableChamps, builds: data.builds, sourceRoles, pairStatistics, patch: data.patch, scope: 'party', style: 'fun', limit: 3});
 const beforeMutWarm = recommend({slots: slots3, champions: mutableChamps, builds: data.builds, sourceRoles, pairStatistics, patch: data.patch, scope: 'party', style: 'fun', limit: 3});
 assert.equal(beforeMutWarm[0].score, beforeMut[0].score);
 const vex = mutableChamps.find(c => c.id === 'Vex');
 vex.info = {...vex.info, difficulty: 10};
 const afterMut = recommend({slots: slots3, champions: mutableChamps, builds: data.builds, sourceRoles, pairStatistics, patch: data.patch, scope: 'party', style: 'fun', limit: 3});
 assert.notEqual(afterMut.find(r => r.id === beforeMut[0].id)?.score, beforeMut[0].score);
});

test('downloadCatalog preserves size-limit and timeout errors even if res emits close during req.destroy', async () => {
 const {CATALOG_LIMIT} = await import('../src/core/catalog.mjs');
 for (const mode of ['size', 'timeout']) {
  const mockRequest = (_url, _opts, cb) => {
   const req = new EventEmitter();
   let res;
   req.destroy = err => {
    res?.emit('close');
    if (err) queueMicrotask(() => req.emit('error', err));
   };
   req.end = () => queueMicrotask(() => {
    res = new EventEmitter();
    res.statusCode = 200;
    res.resume = () => {};
    res.destroy = () => res.emit('close');
    cb(res);
    if (mode === 'size') res.emit('data', Buffer.alloc(CATALOG_LIMIT + 1));
   });
   return req;
  };
  await assert.rejects(
   downloadCatalog('https://example.com/catalog.json', {
    lookup: async () => [{address: '8.8.8.8', family: 4}],
    request: mockRequest,
    timeout: mode === 'timeout' ? 15 : 5000,
   }),
   mode === 'size' ? /组合库数据超过/ : /组合库下载超时/,
  );
 }
});

test('recommend() and non-deferred communityCandidates detach delivered rows when publicSnapshot is reused', async () => {
 const {createSlots, recommend, createRecommendationSearch} = await import('../src/core/recommend.mjs');
 const {buildRoleEvidence} = await import('../src/core/builds.mjs');
 const {DUOS, TRIOS} = await import('../src/core/rules.mjs');
 const data = JSON.parse(await fs.readFile(new URL('../data/game.json', import.meta.url), 'utf8'));
 data.builds = JSON.parse(await fs.readFile(new URL('../data/builds.json', import.meta.url), 'utf8')).entries;
 const pairStatistics = JSON.parse(await fs.readFile(new URL('../data/pair-statistics.json', import.meta.url), 'utf8'));
 const baseline = JSON.parse(await fs.readFile(new URL('../src/core/cooperation-baseline.json', import.meta.url), 'utf8'));
 const sourceRoles = buildRoleEvidence(data);
 const slots3 = createSlots().map(s => ({...s, party: ['mid', 'bottom', 'support'].includes(s.role)}));
 const slotsTopMidBot = createSlots().map(s => ({...s, party: ['top', 'mid', 'bottom'].includes(s.role)}));
 const makeCatalogStatus = patch => Object.fromEntries(
  [...DUOS, ...TRIOS].map(c => [c.id, {
   invalid: false, stale: false, patch: c.patch,
   historicalCompatible: true, historicalPatch: patch, historicalEvidence: 'audit-fixture',
  }]),
 );

 // Part A: Baseline-reviewed champions populate both publicSnapshot.profileTables and scoringGraphs (adaptive.edges)
 const reviewedChamps = structuredClone(data.champions);
 for (const c of reviewedChamps) {
  const anchor = baseline.sourceAnchors?.[c.id];
  if (anchor && c.mechanicSource) {
   c.mechanicSource = {
    ...c.mechanicSource,
    patch: anchor.input.patch,
    version: anchor.input.version,
    dataDragonURL: anchor.input.dataDragon.url,
    character: structuredClone(anchor.input.character),
   };
   c.combatStatsSource = {...c.combatStatsSource, patch: anchor.input.patch};
  }
 }
 const reviewedOpts = {
  champions: reviewedChamps, builds: data.builds, sourceRoles, pairStatistics,
  patch: baseline.patch, catalogStatus: makeCatalogStatus(baseline.patch),
  scope: 'party', style: 'fun', limit: 5,
 };
 const r1 = recommend({...reviewedOpts, slots: slots3});
 const communityCandidates = [];
 const r2 = recommend({...reviewedOpts, slots: slots3}, {communityCandidates});
 assert.equal(r2[0].id, r1[0].id);
 assert.equal(r2[0].score, r1[0].score);
 // Delivered member.c must still point to the caller's original champion record
 const firstMember = r2[0].analysis.members[0];
 assert.equal(firstMember.c, reviewedChamps.find(c => c.id === firstMember.champion));

 // Mutate returned member.p, adaptive.edges (plus sourceUrls), and non-deferred communityCandidates in place
 firstMember.p.poke = false;
 firstMember.p.aoe = false;
 firstMember.p.difficulty = 999;
 firstMember.p.roles.length = 0;
 firstMember.p.damageWeights.ad = 999;
 const rowWithEdge = r2.find(row => row.adaptive?.edges?.length > 0);
 assert.ok(rowWithEdge, 'Expected at least one warm row with adaptive.edges');
 const origEdgeCurrent = rowWithEdge.adaptive.edges[0].current;
 const origEdgeUrls = structuredClone(rowWithEdge.adaptive.edges[0].sourceUrls);
 rowWithEdge.adaptive.edges[0].current = !origEdgeCurrent;
 if (Array.isArray(rowWithEdge.adaptive.edges[0].sourceUrls)) {
  rowWithEdge.adaptive.edges[0].sourceUrls.push('poisoned-url');
 }
 assert.ok(communityCandidates.length > 0, 'Expected non-deferred communityCandidates to be populated');
 const ccMember = communityCandidates[0].analysis.members[0];
 assert.equal(ccMember.c, reviewedChamps.find(c => c.id === ccMember.champion));
 ccMember.p.difficulty = 999;
 ccMember.p.poke = false;
 ccMember.p.damageWeights.ap = 999;
 const ccWithEdge = communityCandidates.find(row => row.adaptive?.edges?.length > 0);
 if (ccWithEdge) {
  ccWithEdge.adaptive.edges[0].current = !ccWithEdge.adaptive.edges[0].current;
 }

 // Subsequent warm recommend() must remain bit-identical and unpoisoned
 const r3 = recommend({...reviewedOpts, slots: slots3});
 assert.equal(r3[0].id, r1[0].id);
 assert.equal(r3[0].score, r1[0].score);
 assert.equal(r3[0].analysis.members[0].p.difficulty, r1[0].analysis.members[0].p.difficulty);
 assert.deepEqual(r3[0].analysis.members[0].p.roles, r1[0].analysis.members[0].p.roles);
 assert.deepEqual(r3[0].analysis.members[0].p.damageWeights, r1[0].analysis.members[0].p.damageWeights);
 const r3MatchingEdgeRow = r3.find(row => row.id === rowWithEdge.id);
 assert.ok(r3MatchingEdgeRow?.adaptive?.edges?.length > 0);
 assert.equal(r3MatchingEdgeRow.adaptive.edges[0].current, origEdgeCurrent);
 assert.deepEqual(r3MatchingEdgeRow.adaptive.edges[0].sourceUrls, origEdgeUrls);

 // Part B: Current-patch recommend() mutation must not poison shared compositionScoreTables or createRecommendationSearch()
 const liveChamps = structuredClone(data.champions);
 const liveOpts = {
  champions: liveChamps, builds: data.builds, sourceRoles, pairStatistics,
  patch: data.patch, catalogStatus: makeCatalogStatus(data.patch),
  scope: 'party', style: 'fun', limit: 5,
 };
 const liveCold = recommend({...liveOpts, slots: slots3});
 const liveCc = [];
 const liveWarm = recommend({...liveOpts, slots: slots3}, {communityCandidates: liveCc});
 assert.ok(liveCc.length > 0);
 liveWarm[0].analysis.members[0].p.poke = false;
 liveWarm[0].analysis.members[0].p.aoe = false;
 liveWarm[0].analysis.members[0].p.difficulty = 999;
 liveCc[0].analysis.members[0].p.difficulty = 999;
 const liveAfter = recommend({...liveOpts, slots: slots3});
 assert.equal(liveAfter[0].id, liveCold[0].id);
 assert.equal(liveAfter[0].score, liveCold[0].score);

 recommend({...liveOpts, slots: slotsTopMidBot});
 const afterSearch = createRecommendationSearch({...liveOpts, slots: slotsTopMidBot}).advance({limit: 3}).rows;
 const controlChamps = structuredClone(data.champions);
 const controlSearch = createRecommendationSearch({...liveOpts, champions: controlChamps, slots: slotsTopMidBot}).advance({limit: 3}).rows;
 assert.equal(afterSearch[0].id, controlSearch[0].id);
 assert.equal(afterSearch[0].score, controlSearch[0].score);
});

test('GLOBAL_COMBO_INDEX guards non-object hexBuilds, separates patch keys, skips non-finite stats, and invalidates on in-place mutations', async () => {
 const raw = JSON.parse(await fs.readFile(new URL('../data/game.json', import.meta.url), 'utf8'));
 const hero = raw.champions[0].id;

 // 1. Non-object hexBuilds must return null comboStat cleanly without WeakMap TypeError
 for (const badHexBuilds of ['bad', 123, true, null, undefined]) {
  const verdict = evaluateHexOffers({
   data: {...raw, hexBuilds: badHexBuilds},
   hero,
   offers: [1048],
   owned: [1047],
  });
  assert.equal(verdict.cards[0].comboStat, null, `Expected null comboStat for hexBuilds=${String(badHexBuilds)}`);
 }

 // 2. byPatch must key directly by patch so undefined, null, and '' never collide
 const sharedPatchHexBuilds = {
  __PatchUndef: {patch: undefined, augmentStats: {combos: [{a: 1047, b: 1048, winRate: 60.0, delta: 5.0, pickRate: 0.9}]}},
  __PatchEmpty: {patch: '', augmentStats: {combos: [{a: 1047, b: 1048, winRate: 52.0, delta: 1.0, pickRate: 0.9}]}},
  __PatchNull: {patch: null, augmentStats: {combos: [{a: 1047, b: 1048, winRate: 56.0, delta: 3.0, pickRate: 0.9}]}},
 };
 const undefVerdict = evaluateHexOffers({data: {...raw, patch: undefined, hexBuilds: sharedPatchHexBuilds}, hero, offers: [1048], owned: [1047]});
 const emptyVerdict = evaluateHexOffers({data: {...raw, patch: '', hexBuilds: sharedPatchHexBuilds}, hero, offers: [1048], owned: [1047]});
 const nullVerdict = evaluateHexOffers({data: {...raw, patch: null, hexBuilds: sharedPatchHexBuilds}, hero, offers: [1048], owned: [1047]});
 assert.equal(undefVerdict.cards[0].comboStat?.delta, 5.0);
 assert.equal(emptyVerdict.cards[0].comboStat?.delta, 1.0);
 assert.equal(nullVerdict.cards[0].comboStat?.delta, 3.0);

 // 3. Non-finite winRate/delta entries are skipped instead of poisoning aggregates to NaN
 const nonFiniteData = {
  ...raw,
  hexBuilds: {
   __BadWr: {patch: raw.patch, augmentStats: {combos: [{a: 1047, b: 1048, winRate: Number.NaN, delta: 9.0, pickRate: 0.9}]}},
   __BadDelta: {patch: raw.patch, augmentStats: {combos: [{a: 1047, b: 1048, winRate: 58.0, delta: Number.POSITIVE_INFINITY, pickRate: 0.9}]}},
   __ValidA: {patch: raw.patch, augmentStats: {combos: [{a: 1047, b: 1048, winRate: 58.0, delta: 4.0, pickRate: 0.9}]}},
   __ValidBadPr: {patch: raw.patch, augmentStats: {combos: [{a: 1047, b: 1048, winRate: 58.0, delta: 4.0, pickRate: Number.POSITIVE_INFINITY}]}},
  },
 };
 const nfVerdict = evaluateHexOffers({data: nonFiniteData, hero, offers: [1048], owned: [1047]});
 assert.equal(nfVerdict.cards[0].comboStat?.winRate, 58.0);
 assert.equal(nfVerdict.cards[0].comboStat?.delta, 4.0);
 assert.equal(nfVerdict.cards[0].comboStat?.heroCount, 2);

 // 4. Structural and in-place combos mutations invalidate GLOBAL_COMBO_INDEX immediately
 const mutData = {
  ...raw,
  hexBuilds: {
   __MutSeed: {patch: raw.patch, augmentStats: {combos: []}},
  },
 };
 const initial = evaluateHexOffers({data: mutData, hero, offers: [1048], owned: [1047]});
 assert.equal(initial.cards[0].comboStat, null);

 // 4a. Adding a new hero ref in place
 mutData.hexBuilds.__MutAdded = {
  patch: raw.patch,
  augmentStats: {combos: [{a: 1047, b: 1048, winRate: 62.0, delta: 12.5, pickRate: 0.9}]},
 };
 assert.equal(evaluateHexOffers({data: mutData, hero, offers: [1048], owned: [1047]}).cards[0].comboStat?.delta, 12.5);

 // 4b. In-place mutation of a field inside an existing combos entry (same array + same element ref)
 mutData.hexBuilds.__MutAdded.augmentStats.combos[0].delta = 22.2;
 assert.equal(evaluateHexOffers({data: mutData, hero, offers: [1048], owned: [1047]}).cards[0].comboStat?.delta, 22.2);

 // 4c. In-place push into an existing combos array
 mutData.hexBuilds.__MutAdded.augmentStats.combos.push({a: 1047, b: 1058, winRate: 64.0, delta: 14.4, pickRate: 0.9});
 assert.equal(evaluateHexOffers({data: mutData, hero, offers: [1058], owned: [1047]}).cards[0].comboStat?.delta, 14.4);

 // 4d. In-place element replacement inside an existing combos array (same length)
 mutData.hexBuilds.__MutAdded.augmentStats.combos[0] = {a: 1047, b: 1048, winRate: 66.0, delta: 18.8, pickRate: 0.9};
 assert.equal(evaluateHexOffers({data: mutData, hero, offers: [1048], owned: [1047]}).cards[0].comboStat?.delta, 18.8);

 // 4e. In-place patch mutation on hero ref invalidates cached match
 mutData.hexBuilds.__MutAdded.patch = '0.0';
 assert.equal(evaluateHexOffers({data: mutData, hero, offers: [1048], owned: [1047]}).cards[0].comboStat, null);
});

test('relay/node-server enforces global 256-client saturation before evicting silent room peers', async t => {
 const url = new URL('../relay/node-server.mjs', import.meta.url);
 const mockWs = 'data:text/javascript,' + encodeURIComponent(`
  export const WebSocket = {OPEN: 1, CLOSING: 2, CLOSED: 3};
  export class WebSocketServer {
   clients = new Set();
   handleUpgrade(_req, socket, _head, accept) {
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
  relay = (await import(url.href + '?saturation=' + Date.now())).createRelayServer();
 } finally {
  hook.deregister();
 }
 t.after(relay.stop);

 const connect = roomPath => {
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

 const targetRoom = '/room/654321';
 const silentPeers = Array.from({length: MAX_SOCKETS}, () => connect(targetRoom));
 assert.equal(silentPeers.every(s => s.endedWith === ''), true);

 // Fill remaining global capacity up to 256 sockets across auxiliary rooms
 const auxPeers = [];
 const remaining = 256 - MAX_SOCKETS;
 for (let i = 0; i < remaining; i++) {
  const roomNum = 100000 + Math.floor(i / MAX_SOCKETS);
  const s = connect(`/room/${roomNum}`);
  assert.equal(s.endedWith, '', `Aux socket ${i} should be admitted`);
  auxPeers.push(s);
 }

 // Under 256-client saturation, upgrade to full room must reject 503 WITHOUT evicting any silent peer
 const rejected = connect(targetRoom);
 assert.match(rejected.endedWith, /^HTTP\/1\.1 503 Service Unavailable/);
 assert.equal(silentPeers.every(s => s.closedWith === null), true, 'Global saturation must not evict silent peers');

 // Once global capacity frees up by 1, upgrade to the full room evicts one silent peer and succeeds
 auxPeers[0].close(1000, 'leaving');
 await new Promise(resolve => queueMicrotask(resolve));
 const admitted = connect(targetRoom);
 assert.equal(admitted.endedWith, '', 'Upgrade should succeed once global clients drop below 256');
 assert.deepEqual(silentPeers[0].closedWith, {code: 4005, reason: 'Evicted silent connection'});
});

test('scripts/package.mjs validates win32/x64/Node24 together before freshness check and build-renderer', async () => {
 const pkgSource = await fs.readFile(new URL('../scripts/package.mjs', import.meta.url), 'utf8');
 const combinedIdx = pkgSource.indexOf("if(process.platform!=='win32'||process.arch!=='x64'||!process.version.startsWith('v24.'))");
 const freshnessIdx = pkgSource.indexOf('checkBaselineFreshness()');
 const rendererIdx = pkgSource.indexOf("import('./build-renderer.mjs')");
 assert.ok(combinedIdx >= 0, 'Combined win32/x64/Node24 check must exist at top of scripts/package.mjs');
 assert.ok(combinedIdx < freshnessIdx && combinedIdx < rendererIdx, 'Platform/arch/Node24 check must precede network freshness and build-renderer');
 assert.equal(pkgSource.slice(rendererIdx).includes("process.platform!=='win32'"), false, 'Split platform/arch check after build-renderer must be removed');
});
