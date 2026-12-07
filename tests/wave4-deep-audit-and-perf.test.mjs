import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

import { canonicalJSON, fingerprint } from '../src/core/content-fingerprint.mjs';
import { utf8BytesExceed, MAX_FRAME, validateWelcome, PACKED_STATES_VERSION } from '../src/core/room.mjs';
import { roomBallotBoard } from '../src/core/room-ballot.mjs';
import { createCompositionMechanics } from '../src/core/composition-mechanics.mjs';
import { deriveLocalHexRankings, buildHexRankings } from '../src/core/hex-rankings.mjs';
import { createRendererDataState } from '../src/renderer-data-state.mjs';
import { selectBuildSource } from '../src/core/build-source.mjs';
import { filterMatches } from '../src/core/match-history/model.mjs';
import { evaluateHistoryFilter, matchesRules } from '../src/core/match-history/filters.mjs';
import { referenceItemTiles, renderReferenceItemList } from '../src/item-reference-view.mjs';
import { createReferenceFocusController } from '../src/controllers/reference-focus.mjs';
import { createRoomActionHandler } from '../src/controllers/room-actions.mjs';
import { generationBaseIdentity } from '../services/data-generation.mjs';
import { bgraToGray8 } from '../services/hex-card-ocr.mjs';
import { PinnedRelayWebSocket } from '../services/pinned-relay-websocket.mjs';

const require = createRequire(import.meta.url);
const { projectRendererData, projectRendererChanges } = require('../electron/kernel/data-projection.cjs');
const createPostgameWindow = require('../electron/postgame-window.cjs');

const game = JSON.parse(fs.readFileSync(new URL('../data/game.json', import.meta.url), 'utf8'));

test('Wave 4: projectRendererChanges omits duplicate builds map on incremental buildSources updates while renderer derives identical builds', () => {
  const entryA = {
    champion: 'Ashe', role: 'bottom', region: 'global', tier: 'emerald_plus',
    patch: '16.21', parserVersion: 3, fetchedAt: '2026-10-20T00:00:00Z',
  };
  const entryB = {
    champion: 'Ahri', role: 'mid', region: 'global', tier: 'emerald_plus',
    patch: '16.21', parserVersion: 3, fetchedAt: '2026-10-21T00:00:00Z',
  };
  const shared = new Map();
  const initialData = {
    patch: '16.21',
    version: '16.21.1',
    champions: [],
    items: {},
    runes: [],
    spells: {},
    augments: [],
    buildSource: { region: 'global', tier: 'emerald_plus' },
    buildSources: { 'Ashe:bottom:global:emerald_plus:16.21': entryA },
    builds: { 'Ashe:bottom': entryA },
    hexBuilds: {},
  };
  for (const [k, v] of Object.entries(initialData)) shared.set(k, v);

  const rendererState = createRendererDataState({
    getSource: () => ({ region: 'global', tier: 'emerald_plus' }),
    catalog: { prepare: c => c, install: () => {}, inspect: () => ({ status: {}, loadoutStatus: {} }) },
    images: { prepare: () => ({}), install: () => {} },
    projectSource: selectBuildSource,
  });
  rendererState.bootstrap({ data: projectRendererData(initialData), revision: 1 });
  assert.deepEqual(rendererState.current().builds, { 'Ashe:bottom': entryA });

  // Simulate incremental refreshBuild(['builds', 'buildSources', 'hexBuilds'])
  const updatedSources = {
    ...initialData.buildSources,
    'Ahri:mid:global:emerald_plus:16.21': entryB,
  };
  const updatedBuilds = {
    'Ashe:bottom': entryA,
    'Ahri:mid': entryB,
  };
  const nextData = { ...initialData, buildSources: updatedSources, builds: updatedBuilds };
  const delta = projectRendererChanges(nextData, ['builds', 'buildSources', 'hexBuilds'], shared, false);

  assert.equal(Object.hasOwn(delta, 'builds'), false, 'incremental delta must omit duplicate builds when buildSources is in delta');
  assert.equal(delta.buildSources, updatedSources);
  assert.equal(Object.hasOwn(delta, 'hexBuilds'), false, 'unchanged hexBuilds must be omitted');

  rendererState.accept({ revision: 2, replace: false, changes: delta });
  assert.deepEqual(rendererState.current().builds, updatedBuilds);
});

test('Wave 4: postgame-window cancels pending late setImmediate publish on hide and invalidates report cache on privacy/theme changes', async () => {
  const sent = [];
  const handlers = new Map();
  let streamer = false;
  let theme = 'hextech';

  class FakeBrowserWindow extends EventEmitter {
    constructor() {
      super();
      this.destroyed = false;
      this.visible = false;
      this.webContents = Object.assign(new EventEmitter(), {
        mainFrame: {},
        setWindowOpenHandler() {},
        send: (channel, payload) => sent.push([channel, payload]),
      });
    }
    setAlwaysOnTop() {}
    setBounds() {}
    showInactive() { this.visible = true; }
    hide() { this.visible = false; }
    isVisible() { return this.visible; }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; this.emit('closed'); }
    loadFile() { queueMicrotask(() => this.emit('ready-to-show')); }
  }

  const pg = createPostgameWindow({
    root: path.resolve('.'),
    isStreamer: () => streamer,
    getPresentation: () => ({ theme, textScale: 1 }),
    electron: {
      BrowserWindow: FakeBrowserWindow,
      ipcMain: {
        handle: (name, fn) => handlers.set(name, fn),
        removeHandler: name => handlers.delete(name),
      },
      screen: {
        getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
      },
    },
  });

  const sampleReport = {
    gameId: 12345,
    displayGameId: '12345',
    teams: [{
      teamId: 100,
      players: [
        { puuid: 'secret-1', summonerId: 11, summonerName: 'Alice', isSelf: true },
        { puuid: 'secret-2', summonerId: 22, summonerName: 'Bob', isSelf: false },
      ],
    }],
  };

  pg.show(sampleReport);
  await new Promise(r => queueMicrotask(r));
  // Immediately hide BEFORE setImmediate fires
  pg.hide();
  await new Promise(r => setImmediate(r));

  assert.equal(sent.at(-1)[0], 'postgame-reset', 'late setImmediate must not emit postgame-update(null) after hide()');

  // Re-show and verify privacy & presentation cache invalidation
  sent.length = 0;
  pg.show(sampleReport);
  await new Promise(r => setImmediate(r));
  const normalPayload = sent.find(([ch]) => ch === 'postgame-update')?.[1];
  assert.equal(normalPayload.teams[0].players[1].summonerName, 'Bob');
  assert.equal(normalPayload.teams[0].players[0].puuid, undefined);

  streamer = true;
  theme = 'daylight';
  pg.refreshPrivacy();
  const streamerPayload = sent.at(-1)[1];
  assert.equal(streamerPayload.streamer, true);
  assert.equal(streamerPayload.teams[0].players[0].summonerName, '你');
  assert.equal(streamerPayload.teams[0].players[1].summonerName, '玩家 2');
  assert.equal(streamerPayload.presentation.theme, 'daylight');
  pg.destroy();
});

test('Wave 4: utf8BytesExceed matches TextEncoder byte length across BMP, emoji surrogate pairs, and lone surrogates', () => {
  const encoder = new TextEncoder();
  const samples = [
    '',
    'a'.repeat(MAX_FRAME - 1),
    'a'.repeat(MAX_FRAME),
    'a'.repeat(MAX_FRAME + 1),
    '中'.repeat(21845), // 21845 * 3 = 65535
    '中'.repeat(21846), // 21846 * 3 = 65538
    '😀'.repeat(16383) + 'abc', // 16383 * 4 + 3 = 65535
    '😀'.repeat(16384), // 65536
    '😀'.repeat(16384) + 'a', // 65537
    'x'.repeat(30000) + '\ud800' + '中'.repeat(11844) + '\udfff', // lone surrogates -> 3 UTF-8 bytes each
  ];
  for (const str of samples) {
    const actualBytes = encoder.encode(str).length;
    for (const limit of [MAX_FRAME - 1, MAX_FRAME]) {
      assert.equal(utf8BytesExceed(str, limit), actualBytes > limit, `mismatch for len=${str.length} bytes=${actualBytes} limit=${limit}`);
    }
  }

  const welcome = validateWelcome({
    kind: 'welcome',
    v: 1,
    room: '123456',
    packedStates: PACKED_STATES_VERSION,
    members: [
      { nick: ' 队长\u200b ', memberId: 'member_12345678', packedStates: PACKED_STATES_VERSION },
      { nick: '队员B', packedStates: 0 },
    ],
  });
  assert.deepEqual(welcome.members, ['队长', '队员B']);
  assert.deepEqual(welcome.packedMembers, ['队长']);
  assert.deepEqual({ ...welcome.memberIds }, { 队长: 'member_12345678' });
});

test('Wave 4: pure-SMI content-fingerprint and streaming generationBaseIdentity preserve exact hashes and detect mutations', () => {
  const complex = {
    10: 'ten',
    2: 'two',
    escaped: 'line1\n"quoted"\\slash\t\u0007',
    emoji: '海克斯😀🔥强化',
    loneSurrogate: 'bad\ud800tail',
    nested: [undefined, null, true, false, 0, -0, 3.14159, NaN, Infinity, { z: 1, a: 2 }],
  };
  const legacyDigest = (() => {
    const json = canonicalJSON(complex);
    // Reference 64-bit FNV-1a via BigInt
    let h = 0xcbf29ce484222325n;
    for (let i = 0; i < json.length; i++) {
      const code = json.charCodeAt(i);
      if (code >= 0xd800 && code <= 0xdbff) {
        const next = json.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) i++;
      }
      h ^= BigInt(code);
      h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
    }
    return h.toString(16).padStart(16, '0');
  })();
  assert.equal(fingerprint(complex), legacyDigest);

  const clone = structuredClone(game);
  const hash1 = generationBaseIdentity(clone);
  assert.equal(hash1, 'd0bb4473e22de27b56132db1f83344696dcabef33b0cc5b1886e8ae7377c7fa7');
  // Non-identity timestamps & patchNotes must not alter generationBaseIdentity
  clone.checkedAt = '2099-01-01T00:00:00.000Z';
  clone.champions[0].mechanicSource.observedAt = '2099-01-01T00:00:00.000Z';
  assert.equal(generationBaseIdentity(clone), hash1);
  // In-place base mutation must immediately change generationBaseIdentity
  clone.champions[0].stats.hp += 1;
  assert.notEqual(generationBaseIdentity(clone), hash1);
});

test('Wave 4: PinnedRelayWebSocket bulk 32-bit XOR masking round-trips unmasks cleanly across odd sizes', async () => {
  const writtenFrames = [];
  const mockTls = Object.assign(new EventEmitter(), {
    writableLength: 0,
    write(buf) {
      if (typeof buf === 'string' && buf.startsWith('GET ')) {
        const key = /Sec-WebSocket-Key: ([^\r\n]+)/.exec(buf)[1];
        const accept = createHash('sha1').update(key + '258EAFA5-E914-4714-95AB-DC116535C18A').digest('base64');
        queueMicrotask(() => {
          this.emit('data', Buffer.from(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`));
        });
      } else if (Buffer.isBuffer(buf)) {
        writtenFrames.push(buf);
      }
      return true;
    },
    end() {},
    destroy() {},
  });

  const ws = new PinnedRelayWebSocket('wss://relay.example.com/room/654321', [{ address: '203.0.113.10', family: 4 }], (_opts, onConnect) => {
    queueMicrotask(onConnect);
    return mockTls;
  });
  await new Promise(r => setImmediate(r));

  for (const text of ['短消息', '中'.repeat(41) + '!', '海克斯'.repeat(2731) + 'tail7']) {
    ws.send(text);
    const frame = writtenFrames.at(-1);
    assert.equal(frame[0], 0x81);
    assert.equal((frame[1] & 0x80) !== 0, true);
    const code = frame[1] & 0x7f;
    const offset = code < 126 ? 2 : 4;
    const len = code < 126 ? code : frame.readUInt16BE(2);
    const mask = frame.subarray(offset, offset + 4);
    const unmasked = Buffer.alloc(len);
    for (let i = 0; i < len; i++) unmasked[i] = frame[offset + 4 + i] ^ mask[i & 3];
    assert.equal(unmasked.toString('utf8'), text);
  }
});

test('Wave 4: bgraToGray8 32-bit word path matches scalar formula on aligned, unaligned, and odd-width buffers', () => {
  for (const [w, h, offset] of [[1600, 380, 0], [19, 7, 0], [19, 7, 1], [1, 1, 0], [5, 3, 2]]) {
    const backing = Buffer.alloc(w * h * 4 + offset);
    for (let i = 0; i < backing.length; i++) backing[i] = (i * 73 + 19) & 255;
    const sub = backing.subarray(offset, offset + w * h * 4);
    const actual = bgraToGray8(sub, w, h);
    const expected = Buffer.alloc(w * h);
    for (let i = 0, p = 0; i < w * h; i++, p += 4) {
      expected[i] = (sub[p] * 29 + sub[p + 1] * 150 + sub[p + 2] * 77 + 128) >> 8;
    }
    assert.deepEqual(actual, expected);
  }
});

test('Wave 4: matchesRules flat-rule fast path matches evaluateHistoryFilter and detects in-place rule edits', () => {
  const sampleGame = {
    id: 1,
    created: 1761000000000,
    duration: 1800,
    queue: 420,
    gameType: 'MATCHED_GAME',
    mode: 'CLASSIC',
    map: 11,
    pve: false,
    completeTeams: true,
    self: {
      puuid: 'p1',
      name: 'Tester#CN1',
      team: 'TEAM-100',
      champion: 157,
      result: 'win',
      position: 'MIDDLE',
      kills: 10,
      deaths: 2,
      assists: 8,
      kda: 9,
      damage: 32000,
      gold: 15000,
      items: [3031, 3087, 3006, 0, 0, 0, 3340],
    },
    participants: [],
  };
  const advanced = {
    mode: 'all',
    rules: [
      { field: 'kills', operator: '>=', value: 8 },
      { field: 'item', operator: '=', value: 3031 },
      { field: 'matched', operator: '=', value: true },
    ],
    tree: null,
  };
  assert.equal(matchesRules(sampleGame, advanced), evaluateHistoryFilter(sampleGame, advanced).matched);
  assert.equal(filterMatches([sampleGame], { advanced }).length, 1);

  // Mutate rule in place -> cache must invalidate
  advanced.rules[0].value = 15;
  assert.equal(matchesRules(sampleGame, advanced), false);
  assert.equal(filterMatches([sampleGame], { advanced }).length, 0);
});

test('Wave 4: reference-focus exact attribute matcher and renderReferenceItemList preserve semantics', () => {
  const rendered = renderReferenceItemList(game, { query: '无尽', mode: 'rift', scope: 'shop', id: '3031' });
  const legacyHtml = referenceItemTiles(game, { query: '无尽', mode: 'rift', scope: 'shop', id: '3031' });
  assert.equal(rendered.html, legacyHtml);
  assert.ok(rendered.count >= 1);

  let focusedId = null;
  const makeBtn = (id, label, extraAttr = false) => ({
    textContent: label,
    attributes: [
      { name: 'data-action', value: 'reference-item' },
      { name: 'data-id', value: id },
      ...(extraAttr ? [{ name: 'data-extra', value: '1' }] : []),
    ],
    getAttribute(k) {
      return this.attributes.find(a => a.name === k)?.value ?? null;
    },
    focus() { focusedId = id; },
  });
  // First button has same label & data-id/data-action PLUS an extra data-extra attribute -> must NOT match
  const buttons = [makeBtn('3031-extra', '无尽之刃', true), makeBtn('3031', '无尽之刃', false)];
  const prevDoc = globalThis.document;
  globalThis.document = { activeElement: null, getElementById: () => null };
  try {
    const controller = createReferenceFocusController({
      app: {
        querySelector(sel) {
          if (sel === '.item-reference[data-item-reference-mode]') {
            return {
              dataset: { itemReferenceMode: 'rift', itemReferenceId: '3031' },
              querySelector: q => (q === '#item-reference-grid' ? { querySelectorAll: () => buttons } : null),
            };
          }
          return null;
        },
      },
      getState: () => ({
        windowLayout: { docked: false },
        route: 'reference',
        referenceKind: 'items',
        referenceItemMode: 'rift',
        referenceItem: '3031',
        data: game,
      }),
    });
    controller.restoreItemReferenceFocus({
      route: 'reference',
      mode: 'rift',
      selected: '3031',
      kind: 'button',
      area: 'list',
      region: 'list',
      label: '无尽之刃',
      attributes: [['data-action', 'reference-item'], ['data-id', '3031']],
    });
    assert.equal(focusedId, '3031');
  } finally {
    globalThis.document = prevDoc;
  }
});

test('Wave 4: room-actions handles roomLeave rejection gracefully and compositionMechanics symmetric cache resets on clear', async () => {
  let rendered = 0;
  const toasts = [];
  const roomState = { room: { mode: 'host' }, roomBusy: false, roomError: '' };
  const actions = createRoomActionHandler({
    state: roomState,
    api: { roomLeave: async () => { throw new Error('断开连接失败'); } },
    applyRoomSnapshot: () => {},
    render: () => { rendered++; },
    toast: msg => toasts.push(msg),
  });
  await actions.handleAction('room-leave', { dataset: {} });
  assert.deepEqual(toasts, ['断开连接失败']);
  assert.equal(roomState.roomError, '断开连接失败');
  assert.equal(rendered, 1);

  const pinHero = (id, sha256) => {
    const base = structuredClone(game.champions.find(c => c.id === id));
    base.mechanicSource.patch = '16.22';
    base.mechanicSource.version = '16.22.1';
    base.mechanicSource.dataDragonURL = 'https://ddragon.leagueoflegends.com/cdn/16.22.1/data/zh_CN/championFull.json';
    base.mechanicSource.character = {
      algorithm: 'canonical-json-sha256-v1',
      url: `https://raw.communitydragon.org/16.22/game/data/characters/${id.toLowerCase()}/${id.toLowerCase()}.bin.json`,
      sha256,
    };
    return base;
  };
  const byId = new Map([
    ['Poppy', pinHero('Poppy', 'b05a5e1a84242d49aff20c87430fed1cc06b081f6ae1b62103ae574e6dc2b508')],
    ['Anivia', pinHero('Anivia', 'c0a7fec988a4af4386b82c5eca35a7c895461a4c30f6af5bb772f199387eef79')],
  ]);
  const mech = createCompositionMechanics(byId, '16.22');
  const a = { champion: 'Poppy', role: 'top' };
  const b = { champion: 'Anivia', role: 'mid' };
  const fast1 = mech.match(a, b, false);
  const fast2 = mech.match(b, a, false);
  const detailed = mech.match(a, b, true);
  assert.ok(fast1);
  assert.equal(fast1, fast2, 'symmetric non-detail lookup must hit the 12-bit SMI array slot');
  assert.equal(fast1.relation.quality, detailed.relation.quality);
  assert.equal(fast1.relation.label, '造墙接撞墙晕眩');
  assert.ok(detailed.relation.evidence?.condition);
  mech.clear();
  assert.deepEqual(mech.match(a, b, false), fast1);
});
