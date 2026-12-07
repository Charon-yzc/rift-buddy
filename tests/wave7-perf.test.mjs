import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';

import { reuseUnchangedData, reuseUnchangedJSON } from '../src/core/content-fingerprint.mjs';
import { createSlots, recommend } from '../src/core/recommend.mjs';
import { buildRoleEvidence } from '../src/core/builds.mjs';
import { mechanicSourceInput } from '../src/core/mechanic-source.mjs';
import { fieldHash, fieldIdentity } from '../src/core/augment-counter-basis.mjs';
import { riotStringHash, stringTableLookup } from '../services/riot-stringtable.mjs';
import { buildAugmentDescriptions } from '../services/augments.mjs';
import { enrichItemDescriptions, enrichItemModeDescriptions } from '../services/item-descriptions.mjs';
import { validSnapshot } from '../services/data.mjs';
import {
  privateHistoryState,
  privateHistoryTab,
  privateHistoryGame,
  matchHistoryToolsView,
} from '../src/match-history-tools-view.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

function createMicroRaceFixture({ tooltipIdleReleaseMs = 30 } = {}) {
  const file = path.join(ROOT, 'electron/hex-micro-windows.cjs');
  const nativeRequire = createRequire(file);
  const handlers = {};
  const windows = [];
  let active = true;
  let cursor = { x: -500, y: -500 };
  let state = { selection: { id: 'LeeSin', mode: 'rift' } };
  const area = { x: 0, y: 0, width: 1920, height: 1080 };
  const pendingMeasures = [];
  let delayTooltipExec = false;

  const value = {
    phase: 'InProgress',
    referenceRevision: 1,
    presentation: { theme: 'hextech', textScale: 1 },
    model: {
      mode: 'rift',
      matchId: 'g-700',
      champion: { id: 'LeeSin', name: '盲僧' },
      selection: { id: 'LeeSin', role: 'jungle', mode: 'rift' },
      equipment: {
        available: true,
        difference: 1250,
        ally: {
          value: 1500,
          players: [
            { id: 'LeeSin', name: '盲僧', self: true, known: true, value: 300 },
            { id: 'Ahri', name: '阿狸', known: true, value: 300 },
          ],
        },
        enemy: {
          value: 250,
          players: [
            { id: 'LeeSin', name: '盲僧', known: true, value: 50 },
            { id: 'Jhin', name: '烬', known: true, value: 200 },
          ],
        },
      },
    },
  };

  class MockWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.bounds = {
        x: options.x ?? 0,
        y: options.y ?? 0,
        width: options.width ?? 240,
        height: options.height ?? 96,
      };
      this.visible = Boolean(options.show);
      this.destroyed = false;
      this.ignore = false;
      this.loads = [];
      this.tooltipTitle = '';
      this.tooltipText = '';
      this.scripts = [];
      this.webContents = Object.assign(new EventEmitter(), {
        mainFrame: {},
        send: () => {},
        setWindowOpenHandler: () => {},
        executeJavaScript: async code => {
          if (this.destroyed) throw new TypeError('Object has been destroyed');
          this.scripts.push(code);
          const apply = () => {
            if (this.destroyed) throw new TypeError('Object has been destroyed');
            const titleMatch = code.match(/querySelector\('b'\)\.textContent = (".*?");/);
            const textMatch = code.match(/querySelector\('p'\)\.textContent = (".*?");/);
            if (titleMatch) this.tooltipTitle = JSON.parse(titleMatch[1]);
            if (textMatch) this.tooltipText = JSON.parse(textMatch[1]);
            return 72;
          };
          if (!delayTooltipExec) return apply();
          const gate = Promise.withResolvers();
          pendingMeasures.push(() => gate.resolve(apply()));
          return gate.promise;
        },
      });
      windows.push(this);
    }
    getBounds() {
      if (this.destroyed) throw new TypeError('Object has been destroyed');
      return { ...this.bounds };
    }
    setBounds(next) {
      if (this.destroyed) throw new TypeError('Object has been destroyed');
      this.bounds = { ...next };
    }
    isDestroyed() {
      return this.destroyed;
    }
    isVisible() {
      if (this.destroyed) throw new TypeError('Object has been destroyed');
      return this.visible;
    }
    showInactive() {
      if (this.destroyed) throw new TypeError('Object has been destroyed');
      this.visible = true;
      this.emit('show');
    }
    hide() {
      if (this.destroyed) throw new TypeError('Object has been destroyed');
      this.visible = false;
      this.emit('hide');
    }
    setAlwaysOnTop() {}
    setIgnoreMouseEvents(v) {
      this.ignore = v;
    }
    async loadFile(target) {
      this.loads.push(target);
    }
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      this.visible = false;
      this.emit('closed');
    }
  }

  const electron = {
    BrowserWindow: MockWindow,
    ipcMain: {
      handle: (name, fn) => {
        handlers[name] = fn;
      },
      removeHandler: name => {
        delete handlers[name];
      },
    },
    screen: {
      getCursorScreenPoint: () => cursor,
    },
  };

  const peek = () => ({
    active: () => false,
    visible: () => false,
    unfold() {},
    fold() {},
    sync() {},
    destroy() {},
  });

  const mod = { exports: {} };
  vm.runInNewContext(nativeRequire('node:fs').readFileSync(file, 'utf8'), {
    module: mod,
    require: name =>
      name === 'electron'
        ? electron
        : name === './window-peek.cjs'
          ? peek
          : nativeRequire(name),
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  });

  const micro = mod.exports({
    root: ROOT,
    getState: () => state,
    setState: async next => {
      state = next;
    },
    getPayload: () => value,
    getArea: () => area,
    getGameBounds: () => null,
    getScale: () => 1,
    isActive: () => active,
    isQuitting: () => false,
    onHide() {},
    onChange() {},
    diagnostic() {},
    getPreferences: () => ({ guideEconomy: true }),
    tooltipIdleReleaseMs,
  });

  const call = (kind, channel, ...args) => {
    const win = windows.find(w =>
      w.options.webPreferences?.additionalArguments?.includes('--rift-hex-window=' + kind)
    );
    return handlers[channel](
      { sender: win.webContents, senderFrame: win.webContents.mainFrame },
      kind,
      ...args
    );
  };

  return {
    micro,
    windows,
    value,
    call,
    pendingMeasures,
    setDelayExec: v => {
      delayTooltipExec = v;
    },
    setCursor: pt => {
      cursor = pt;
    },
  };
}

test('Wave 7: hex-micro tooltip serializes concurrent ally->enemy->ally hovers and never destroys tooltip while parent window is visible', async () => {
  const f = createMicroRaceFixture({ tooltipIdleReleaseMs: 30 });
  try {
    f.micro.show();
    const economy = f.windows[0];
    economy.emit('ready-to-show');
    const { context } = f.call('economy', 'hex-micro-bootstrap');

    // 1. Open ally LeeSin tooltip (300 金)
    assert.equal(
      await f.call('economy', 'hex-micro-hover', {
        side: 'ally',
        index: 0,
        id: 'LeeSin',
        context,
        rect: { x: 8, y: 12, width: 22, height: 22 },
      }),
      true
    );
    const tip = f.windows[1];
    assert.equal(tip.isVisible(), true);
    assert.match(tip.tooltipText, /300 金/);

    // 2. Overlap enemy (50 金) and ally (300 金) hovers concurrently with delayed executeJavaScript + live publish()
    let hideEvents = 0;
    tip.on('hide', () => hideEvents++);
    f.setDelayExec(true);

    const enemyHover = f.call('economy', 'hex-micro-hover', {
      side: 'enemy',
      index: 0,
      id: 'LeeSin',
      context,
      rect: { x: 8, y: 40, width: 22, height: 22 },
    });
    const allyHover = f.call('economy', 'hex-micro-hover', {
      side: 'ally',
      index: 0,
      id: 'LeeSin',
      context,
      rect: { x: 8, y: 12, width: 22, height: 22 },
    });
    // Live poll updates another player's inventory while hover transition is in flight
    f.value.model.equipment.enemy.players[1].value = 550;
    f.micro.publish();

    await new Promise(r => setTimeout(r, 10));
    while (f.pendingMeasures.length) {
      f.pendingMeasures.shift()();
      await new Promise(r => setTimeout(r, 5));
    }
    f.setDelayExec(false);

    assert.equal(await enemyHover, false, 'Superseded enemy hover must resolve false without painting stale text');
    assert.equal(await allyHover, true, 'Latest ally hover must resolve true');
    assert.equal(hideEvents, 0, 'Same-window target switch must not prematurely hide tooltip');
    assert.equal(tip.isDestroyed(), false);
    assert.equal(tip.isVisible(), true);
    assert.match(tip.tooltipText, /300 金/);

    // 3. Pointer exits tooltip (hover null) while economy micro window stays visible beyond tooltipIdleReleaseMs
    await f.call('economy', 'hex-micro-hover', null);
    assert.equal(tip.isVisible(), false);
    await new Promise(r => setTimeout(r, 80));
    assert.equal(
      tip.isDestroyed(),
      false,
      'Tooltip shell must not be destroyed mid-match while parent micro window remains visible'
    );

    // 4. Once micro windows hide, idle tooltip IS released after tooltipIdleReleaseMs
    f.micro.hide();
    await new Promise(r => setTimeout(r, 80));
    assert.equal(tip.isDestroyed(), true, 'Idle tooltip must release after micro windows hide');
  } finally {
    f.micro.destroy();
  }
});

test('Wave 7: hex-micro renderer recovers from a single-frame transient null hit-test without extra IPC on empty background', async () => {
  const { guideRenderContext } = await import('../src/guide-render-context.mjs');
  const { holdRenderDuringPointer } = await import('../src/pointer-render.mjs');
  const views = await import('../src/hex-micro-view.mjs');
  const source = (await fs.readFile(path.join(ROOT, 'src/hex-micro.mjs'), 'utf8')).replace(
    /^import .*;\r?\n/gm,
    ''
  );

  const frames = [];
  const hovers = [];
  let onPointer = null;
  let hit = null;
  const line = { setAttribute() {} };
  const root = {
    dataset: {},
    className: '',
    contains: () => true,
    addEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    set innerHTML(_v) {},
  };
  const document = {
    body: {},
    documentElement: { dataset: {}, style: { setProperty() {} } },
    getElementById: () => root,
    addEventListener() {},
    querySelector: () => line,
    querySelectorAll: () => [],
    elementFromPoint: () => hit,
  };
  const initial = {
    active: true,
    kind: 'economy',
    context: 'ctx-1',
    session: 's-1',
    view: 1,
    layout: 'full',
    equipment: {
      available: true,
      ally: { value: 300, players: [{ id: 'LeeSin', name: '盲僧', known: true, value: 300 }] },
      enemy: { value: 50, players: [{ id: 'LeeSin', name: '盲僧', known: true, value: 50 }] },
      difference: 250,
    },
  };
  const api = {
    bootstrap: async () => initial,
    onUpdate() {},
    onMeasure() {},
    onPointer: fn => {
      onPointer = fn;
    },
    hover: async input => {
      hovers.push(input);
      return Boolean(input);
    },
    regions: async () => true,
  };
  await vm.runInNewContext(`(async()=>{${source}\n})()`, {
    window: { hexMicro: api },
    document,
    innerHeight: 120,
    innerWidth: 260,
    requestAnimationFrame: fn => frames.push(fn),
    ResizeObserver: class {
      observe() {}
    },
    setTimeout,
    clearTimeout,
    ...views,
    guideRenderContext,
    holdRenderDuringPointer,
    e: String,
    applyPresentation() {},
  });
  for (const fn of frames.splice(0)) fn();
  hovers.length = 0;

  // Case A: Genuine empty background inside window sends hover(null) once and stops after 1 silent rAF check
  hit = null;
  onPointer({ x: 4, y: 4 });
  await new Promise(r => setImmediate(r));
  assert.equal(hovers.length, 1);
  assert.equal(hovers[0], null);
  assert.equal(frames.length, 1);
  for (const fn of frames.splice(0)) fn();
  await new Promise(r => setImmediate(r));
  assert.equal(hovers.length, 1, 'Empty background must not send duplicate hover(null) IPC');
  assert.equal(frames.length, 0);

  // Case B: Transient null hit-test on frame 1 when moving onto ally icon recovers automatically on frame 2
  const allyRow = { classList: { contains: k => k === 'ally' } };
  const allyIcon = {
    closest: sel => (sel.includes('[data-micro-id]') ? allyIcon : sel === '.ally,.enemy' ? allyRow : null),
    getBoundingClientRect: () => ({ left: 8, top: 10, right: 28, bottom: 30 }),
  };
  allyIcon.parentElement = { children: [allyIcon] };

  hit = null;
  onPointer({ x: 15, y: 18 });
  await new Promise(r => setImmediate(r));
  assert.equal(frames.length, 1);
  // Layout settles before rAF fires
  hit = allyIcon;
  for (const fn of frames.splice(0)) fn();
  await new Promise(r => setImmediate(r));
  assert.equal(hovers.at(-1)?.side, 'ally');
  assert.equal(hovers.at(-1)?.id, 'LeeSin');
  assert.equal(frames.length, 0);
});

test('Wave 7: flat-tape reuseUnchangedData preserves key order, re-entrancy, Object.prototype pollution fallback, and cold recommend snapshot isolation', async () => {
  const cache = new WeakMap();
  const owner = {};
  let runs = 0;

  // 1. Re-entrant reuseUnchangedData during calculate() exercises scratchBusy fallback cleanly
  const innerCache = new WeakMap();
  const innerOwner = {};
  const outerVal = { a: [1, -0, NaN, { k: 'v' }], b: { x: 1, y: 2 } };
  const res1 = reuseUnchangedData(cache, owner, outerVal, () => {
    runs++;
    const inner = reuseUnchangedData(innerCache, innerOwner, { nested: [10, 20] }, () => 'inner-ok');
    return `outer-${runs}-${inner}`;
  });
  assert.equal(res1, 'outer-1-inner-ok');
  assert.equal(
    reuseUnchangedData(cache, owner, { a: [1, -0, NaN, { k: 'v' }], b: { x: 1, y: 2 } }, () => ++runs),
    'outer-1-inner-ok'
  );

  // 2. Key order difference ({x, y} vs {y, x}) must miss cache
  assert.equal(
    reuseUnchangedData(cache, owner, { a: [1, -0, NaN, { k: 'v' }], b: { y: 2, x: 1 } }, () => `reordered-${++runs}`),
    'reordered-2'
  );

  // 3. Temporary enumerable property on Object.prototype must not confuse sameData
  Object.prototype.__wave7TestEnum = 1;
  try {
    assert.equal(
      reuseUnchangedData(cache, owner, { a: [1, -0, NaN, { k: 'v' }], b: { y: 2, x: 1 } }, () => `polluted-${++runs}`),
      'reordered-2'
    );
    assert.equal(
      reuseUnchangedData(cache, owner, { a: [1, +0, NaN, { k: 'v' }], b: { y: 2, x: 1 } }, () => `pluszero-${++runs}`),
      'pluszero-3'
    );
  } finally {
    delete Object.prototype.__wave7TestEnum;
  }

  // 4. Cold-start recommend() on fresh champions clone uses publicScoreSnapshot AND detaches delivered rows (49199168 invariant)
  const game = JSON.parse(await fs.readFile(path.join(ROOT, 'data/game.json'), 'utf8'));
  const builds = JSON.parse(await fs.readFile(path.join(ROOT, 'data/builds.json'), 'utf8')).entries;
  const pairStatistics = JSON.parse(await fs.readFile(path.join(ROOT, 'data/pair-statistics.json'), 'utf8'));
  const sourceRoles = buildRoleEvidence({ ...game, builds });
  const freshChampions = structuredClone(game.champions);
  const slots = createSlots().map(s => ({ ...s, party: ['mid', 'bottom', 'support'].includes(s.role) }));

  const first = recommend({
    slots,
    champions: freshChampions,
    builds,
    sourceRoles,
    pairStatistics,
    patch: game.patch,
    scope: 'party',
    style: 'fun',
    limit: 4,
  });
  const expectedTopId = first[0].id;
  const expectedTopScore = first[0].score;
  // Mutate delivered candidate row in place
  first[0].score = -999;
  first[0].slots[2].champion = 'MutatedHero';
  if (first[0].compositionFit) first[0].compositionFit.score = 0;

  const second = recommend({
    slots,
    champions: freshChampions,
    builds,
    sourceRoles,
    pairStatistics,
    patch: game.patch,
    scope: 'party',
    style: 'fun',
    limit: 4,
  });
  assert.equal(second[0].id, expectedTopId);
  assert.equal(second[0].score, expectedTopScore);
  assert.notEqual(second[0].slots[2].champion, 'MutatedHero');

  // 5. mechanicSourceInput preserves exact 262,144-byte JSON.stringify boundary even with escaped quotes
  const baseChamp = structuredClone(game.champions[0]);
  assert.ok(mechanicSourceInput(baseChamp, game.patch));
  const overChamp = structuredClone(baseChamp);
  // 140,000 quotes serialize to 280,000 escaped bytes (> 262,144) despite raw length < 262,144
  overChamp.mechanicSource.passive = { ...overChamp.mechanicSource.passive, description: '"'.repeat(140000) };
  assert.equal(mechanicSourceInput(overChamp, game.patch), null);
});

test('Wave 7: privateHistoryTab & privateHistoryGame match privateHistoryState aliases 1-to-1 and invalidate on in-place player/filter edits', () => {
  const makeState = () => ({
    streamer: true,
    current: 'tab-1',
    query: 'SecretAlpha#KR1',
    searchResults: [{ puuid: 'p-search', name: 'SearchOnly#KR1', riotId: 'SearchOnly#KR1' }],
    tabs: [
      {
        id: 'tab-1',
        query: 'SecretAlpha#KR1',
        masteryQuery: 'LeeSin',
        analysisError: 'SecretAlpha#KR1 timeout',
        filter: {
          advanced: {
            rules: [{ field: 'player', op: 'eq', value: 'FilterOnly#KR1' }],
          },
        },
        page: {
          player: { puuid: 'p-1', name: 'SecretAlpha#KR1', riotId: 'SecretAlpha#KR1', privacy: 'PUBLIC' },
          games: [
            {
              id: 501,
              self: { puuid: 'p-1', name: 'SecretAlpha#KR1', riotId: 'SecretAlpha#KR1' },
              participants: [
                { puuid: 'p-1', name: 'SecretAlpha#KR1', riotId: 'SecretAlpha#KR1', publicStats: { kills: 8, deaths: 1 } },
                { puuid: 'p-2', name: 'PartnerBeta#KR2', riotId: 'PartnerBeta#KR2', publicStats: { kills: 2, deaths: 4 } },
              ],
              headline: 'SecretAlpha 配合 PartnerBeta 获胜',
            },
          ],
        },
        details: {
          501: {
            game: {
              id: 501,
              self: { puuid: 'p-1', name: 'SecretAlpha#KR1', riotId: 'SecretAlpha#KR1' },
              participants: [
                { puuid: 'p-1', name: 'SecretAlpha#KR1', riotId: 'SecretAlpha#KR1', publicStats: { kills: 8, deaths: 1 } },
                { puuid: 'p-2', name: 'PartnerBeta#KR2', riotId: 'PartnerBeta#KR2', publicStats: { kills: 2, deaths: 4 } },
              ],
              headline: '详情：SecretAlpha 与 PartnerBeta 及 SearchOnly',
            },
          },
        },
        profile: { notice: 'SecretAlpha profile note', ranked: [], mastery: [] },
        challenges: { title: 'PartnerBeta title', challenges: [] },
      },
      {
        id: 'tab-2',
        page: {
          player: { puuid: 'p-3', name: 'ThirdGamma#KR3', riotId: 'ThirdGamma#KR3', privacy: 'PRIVATE' },
          games: [],
        },
        details: {},
      },
    ],
  });

  const state = makeState();
  const snapshotBefore = JSON.stringify(state);
  const full = privateHistoryState(state);
  const singleTab = privateHistoryTab(state, 'tab-1');
  const singleGame = privateHistoryGame(state, 501, 'tab-1');

  assert.deepEqual(singleTab, full.tabs[0]);
  assert.deepEqual(singleGame, full.tabs[0].details[501].game);
  for (const secret of ['SecretAlpha', 'PartnerBeta', 'SearchOnly', 'ThirdGamma', 'FilterOnly']) {
    assert.doesNotMatch(JSON.stringify(full), new RegExp(secret));
    assert.doesNotMatch(JSON.stringify(singleTab), new RegExp(secret));
    assert.doesNotMatch(JSON.stringify(singleGame), new RegExp(secret));
  }
  assert.equal(JSON.stringify(state), snapshotBefore, 'Input state must never be mutated');

  // Mutate a player name in place on the existing object reference -> session spine must detect & mask the new name!
  state.tabs[0].page.games[0].participants[1].name = 'BrandNewSecret#999';
  state.tabs[0].page.games[0].participants[1].riotId = 'BrandNewSecret#999';
  state.tabs[0].details[501].game.participants[1].name = 'BrandNewSecret#999';
  state.tabs[0].details[501].game.participants[1].riotId = 'BrandNewSecret#999';
  state.tabs[0].details[501].game.headline = 'BrandNewSecret carry';

  const afterEditGame = privateHistoryGame(state, 501, 'tab-1');
  const afterEditFull = privateHistoryState(state);
  assert.doesNotMatch(JSON.stringify(afterEditGame), /BrandNewSecret/);
  assert.deepEqual(afterEditGame, afterEditFull.tabs[0].details[501].game);

  const toolsHtml = matchHistoryToolsView(state.tabs[0], { streamer: true, note: 'SecretAlpha', masteryQuery: 'SecretAlpha' });
  assert.doesNotMatch(toolsHtml, /SecretAlpha|BrandNewSecret/);
});

test('Wave 7: fieldHash/fieldIdentity, stringTableLookup, augments, item-descriptions, and validSnapshot preserve exact semantics', async () => {
  assert.equal(fieldHash('SpinDamageAmp_Ult'), '{90a024ae}');
  assert.equal(fieldIdentity('{90A024AE}'), '{90a024ae}');
  assert.equal(fieldIdentity('SpinDamageAmp_Ult'), '{90a024ae}');
  // Surrogate pair parity with code-point iteration
  const emojiName = 'Test🔥Field';
  let legacyH = 2166136261;
  for (const c of emojiName.toLowerCase()) legacyH = Math.imul(legacyH ^ c.charCodeAt(0), 16777619);
  assert.equal(fieldHash(emojiName), `{${(legacyH >>> 0).toString(16).padStart(8, '0')}}`);

  const hashedKey = riotStringHash('kiwi_test_entry');
  const lookupA = stringTableLookup({ [hashedKey]: '表A文本', plain_key: '直接文本A' });
  const lookupB = stringTableLookup({ [hashedKey]: '表B文本' });
  assert.equal(lookupA('KIWI_TEST_ENTRY'), '表A文本');
  assert.equal(lookupA('PLAIN_KEY'), '直接文本A');
  assert.equal(lookupB('kiwi_test_entry'), '表B文本');
  assert.equal(lookupB('plain_key'), undefined);

  const augOut = buildAugmentDescriptions(
    [{ id: 9001, key: 'Wave7Aug' }],
    {
      aug: { __type: 'AugmentData', AugmentNameId: 'Wave7Aug', RootSpell: 'sp', DescriptionTra: 'desc_k', AugmentTooltipTra: 'tip_k' },
      sp: {
        mSpell: {
          DataValues: [{ name: 'Base', values: [20] }],
          mSpellCalculations: {
            [fieldHash('Dmg')]: {
              __type: 'GameCalculation',
              mFormulaParts: [{ __type: 'NamedDataValueCalculationPart', mDataValue: 'Base' }],
            },
          },
        },
      },
    },
    { desc_k: '造成 @Dmg@ 伤害', tip_k: '{{ desc_k }}（累计 @f1@）' }
  );
  assert.equal(augOut[0].description, '造成 20 伤害');
  assert.equal(augOut[0].descriptionStatus, 'complete');
  assert.equal(augOut[0].tooltip.status, 'partial');

  const rawItems = { '1001': { id: 1001, name: '速度之靴', gold: {}, maps: {}, tags: [] } };
  const itemBin = {
    'Items/1001': {
      __type: 'ItemData',
      itemID: 1001,
      mFlatMovementSpeedMod: 25,
      mItemDataClient: { mDescription: 'item_1001_desc' },
      DataValuesModeOverride: {
        Kiwi: { __type: 'ItemDataValues', DataValues: [{ __type: 'ItemDataValue', mName: 'FlatMovementSpeedMod', mValue: 35 }] },
      },
    },
  };
  const itemStrings = { entries: { item_1001_desc: '+@FlatMovementSpeedMod@ 移动速度' } };
  const baseItems = enrichItemDescriptions(rawItems, itemBin, itemStrings, '16.23');
  assert.equal(baseItems['1001'].tooltip.description, '+25 移动速度');
  const modeItems = enrichItemModeDescriptions(baseItems, itemBin, itemStrings, '16.23');
  assert.equal(modeItems['1001'].modeTooltips.hex.description, '+35 移动速度');
  assert.equal(modeItems['1001'].modeTooltips.hex.status, 'complete');

  const game = JSON.parse(await fs.readFile(path.join(ROOT, 'data/game.json'), 'utf8'));
  assert.equal(validSnapshot(game), true);
  const dupGame = { ...game, champions: [...game.champions, game.champions[0]] };
  assert.equal(validSnapshot(dupGame), false);
});
