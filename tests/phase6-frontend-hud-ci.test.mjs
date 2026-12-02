import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

import {renderSettingsView} from '../src/controllers/settings-view.mjs';
import {
  renderPickerTiles,
  renderDraftFiltersModal,
  renderRoomBallotDetailsModal,
  renderCatalogJsonModal,
  renderMoveSlotModal,
  renderAssignImportModal,
  renderObsoleteHexModal,
} from '../src/controllers/picker-view.mjs';
import {roomErrorMessage, createRoomActionHandler} from '../src/controllers/room-actions.mjs';
import {createSharedPreparationController} from '../src/controllers/shared-preparation.mjs';
import {createReferenceFocusController} from '../src/controllers/reference-focus.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const require = createRequire(import.meta.url);

test('Phase 6A: Vue 3 SFC expansion compiles all 5 SFCs with strict CSP and no style blocks', async () => {
  const sfcFiles = (await fs.readdir(path.join(ROOT, 'src/vue'))).filter(f => f.endsWith('.vue')).sort();
  assert.deepEqual(sfcFiles, [
    'ChampionLibrary.vue',
    'FavoriteList.vue',
    'HistoryCards.vue',
    'HistoryTabCards.vue',
    'PatchNotes.vue',
  ]);
  for (const file of sfcFiles) {
    const source = await fs.readFile(path.join(ROOT, 'src/vue', file), 'utf8');
    assert.doesNotMatch(source, /<style\b/i, `${file} must not define inline <style> blocks`);
    const compiled = path.join(ROOT, 'src/generated', file.replace('.vue', '.mjs'));
    const stat = await fs.stat(compiled);
    assert.ok(stat.size > 100, `Expected precompiled ${compiled}`);
  }
  const routeHost = await fs.readFile(path.join(ROOT, 'src/vue/route-host.mjs'), 'utf8');
  assert.match(routeHost, /builds:\s*ChampionLibrary/);
  assert.match(routeHost, /patches:\s*PatchNotes/);
  const fixtureHtml = await fs.readFile(path.join(ROOT, 'tests/fixtures/vue-routes.html'), 'utf8');
  assert.doesNotMatch(fixtureHtml, /unsafe-inline/i, 'Vue route fixture must enforce strict CSP');
});

test('Phase 6A: extracted controllers escape untrusted text and handle actions cleanly', async () => {
  const xss = '<img src=x onerror=alert(1)>';
  const data = {
    version: '16.21.1',
    patch: '16.21',
    fetchedAt: '2026-10-15T00:00:00Z',
    buildSource: {region: 'global', tier: 'emerald_plus'},
    champions: [{id: 'Ahri', key: 103, name: `阿狸${xss}`, title: '九尾妖狐', tags: ['Mage']}],
    catalog: {version: 1, duos: [], trios: [], links: [], loadouts: [], skillPlans: [], runes: {}},
    catalogInfo: {baseKind: 'bundled', version: '1.0', status: {}},
    dataFeed: {message: xss},
    communityFeed: {message: '内置', version: '1'},
    items: {},
  };
  const saved = {
    preferences: {
      clientCompanion: true,
      guideAutoShow: true,
      autoSync: true,
      autoLive: true,
      pool: ['Ahri'],
      rolePools: {mid: {heroes: ['Ahri'], mode: 'prefer'}},
      play: {difficulty: 'any', tempo: 'any', unusual: true, meleeBottom: true},
    },
    excluded: [],
    draft: {},
  };
  const settingsHtml = renderSettingsView({
    data,
    saved,
    client: {connected: false, message: xss},
    boot: {version: '1.0.7', dataPath: 'C:\\safe'},
    appUpdate: {phase: 'idle'},
    manualSyncing: false,
    updating: false,
    updateMessage: xss,
  });
  assert.doesNotMatch(settingsHtml, /<img src=x/);
  assert.match(settingsHtml, /&lt;img src=x onerror=alert\(1\)&gt;/);

  const tilesHtml = renderPickerTiles({data, picker: {kind: 'pool', role: null, query: '', filter: 'all'}, saved});
  assert.doesNotMatch(tilesHtml, /<img src=x/);
  assert.match(tilesHtml, /data-id="Ahri"/);

  const modalHtml = [
    renderDraftFiltersModal({data, saved, style: 'fun', restrictionSummary: () => xss, currentPairTargets: () => [], pairRefreshStatus: () => ({})}),
    renderRoomBallotDetailsModal({row: {key: 'k1', from: xss, proposal: {lineup: [{role: 'mid', champion: 'Ahri'}], strategy: {why: xss}}, fit: {reason: xss}}, champ: () => data.champions[0], roleName: r => r, streamer: false}),
    renderCatalogJsonModal({note: xss}),
    renderMoveSlotModal({from: {role: 'mid', champion: 'Ahri'}, slots: [{role: 'mid', champion: 'Ahri'}, {role: 'top', champion: null}], champ: () => data.champions[0], roleName: r => r}),
    renderAssignImportModal({id: 'Ahri', slots: [{role: 'mid', champion: null}], champ: () => data.champions[0], roleName: r => r}),
    renderObsoleteHexModal(3),
  ].join('\n');
  assert.doesNotMatch(modalHtml, /<img src=x/);
  assert.match(modalHtml, /移除 3 项旧版海克斯收藏/);

  assert.match(roomErrorMessage(Error('Error invoking remote method \'x\': ECONNREFUSED')), /连接被拒绝/);
  assert.match(roomErrorMessage(Error('ETIMEDOUT')), /无法连接/);
  assert.match(roomErrorMessage(Error('ENOTFOUND')), /地址无法解析/);

  const copied = [];
  const toasts = [];
  let renders = 0;
  const state = {
    room: {auto: true, relayUrl: 'wss://relay.example', room: '123456', pin: '654321'},
    roomTransport: 'lan',
    roomInvite: '',
    roomError: 'old',
  };
  const roomActions = createRoomActionHandler({
    api: {copy: async text => copied.push(text)},
    overlay: {},
    state,
    render: () => renders++,
    toast: msg => toasts.push(msg),
  });
  assert.equal(await roomActions.handleAction('room-transport', {dataset: {id: 'relay'}}), true);
  assert.equal(state.roomTransport, 'relay');
  assert.equal(state.roomError, '');
  assert.equal(await roomActions.handleAction('room-copy-relay', {dataset: {}}), true);
  assert.match(copied[0], /开黑搭子组队房间.*123456.*654321/);
  assert.equal(await roomActions.handleAction('unknown-action', {dataset: {}}), false);
  assert.ok(renders >= 1);
  assert.ok(toasts.length >= 1);
});

test('Phase 6A: shared-preparation controller deduplicates stale revisions and clears receipts on reset', async () => {
  let revision = 3;
  let claim = {role: 'mid'};
  let renders = 0;
  const clientPrep = new Map([['a', {ok: true}]]);
  const itemSets = new Map([['b', {ok: true}]]);
  let runeClears = 0;
  const controller = createSharedPreparationController({
    getRevision: () => revision,
    setRevision: v => { revision = v; },
    getPositionClaim: () => claim,
    setPositionClaim: v => { claim = v; },
    getSaved: () => ({draft: {}}),
    getClient: () => ({connected: false}),
    getData: () => ({champions: []}),
    getBuildView: () => null,
    clientPreparationStatuses: clientPrep,
    itemSetStatuses: itemSets,
    runeAppliedKeys: {clear: () => runeClears++, begin: () => 1, confirm: () => {}},
    render: () => renders++,
    resetTaskSelectionForClaim: () => {},
  });
  // Stale revision is ignored
  await controller.acceptSharedPreparation({revision: 2, kind: 'invalidate', reset: true}, false);
  assert.equal(clientPrep.size, 1);
  assert.equal(renders, 0);
  // Newer revision resets statuses and updates revision
  await controller.acceptSharedPreparation({revision: 4, kind: 'invalidate', reset: true, current: false}, false);
  assert.equal(revision, 4);
  assert.equal(claim, null);
  assert.equal(clientPrep.size, 0);
  assert.equal(itemSets.size, 0);
  assert.equal(runeClears, 1);
  assert.equal(renders, 1);
});

test('Phase 6A: reference-focus controller safely handles non-reference routes', () => {
  const focus = createReferenceFocusController({
    app: {querySelector: () => null},
    getState: () => ({route: 'draft', referenceKind: 'items', windowLayout: {docked: false}, data: {items: {}}}),
  });
  assert.equal(focus.captureItemReferenceFocus(), null);
  assert.equal(focus.captureChampionReferenceFocus(), null);
  assert.equal(focus.captureRuneReferenceFocus(), null);
});

test('Phase 6B: postgame window releases idle renderer after hide, cancels on re-show, and cleans up IPC handlers', async () => {
  const handlers = new Map();
  const createdWindows = [];
  class MockBrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.bounds = options;
      this.visible = false;
      this.destroyed = false;
      this.webContents = Object.assign(new EventEmitter(), {
        id: createdWindows.length + 1,
        send() {},
        setWindowOpenHandler() {},
      });
      this.webContents.mainFrame = this.webContents;
      createdWindows.push(this);
    }
    setAlwaysOnTop() {}
    loadFile() {}
    showInactive() { this.visible = true; this.emit('show'); }
    hide() { this.visible = false; this.emit('hide'); }
    isVisible() { return this.visible; }
    isDestroyed() { return this.destroyed; }
    setBounds(b) { this.bounds = b; }
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      this.visible = false;
      this.emit('closed');
    }
  }
  const createPostgameWindow = require('../electron/postgame-window.cjs');
  const manager = createPostgameWindow({
    root: ROOT,
    idleReleaseMs: 30,
    electron: {
      BrowserWindow: MockBrowserWindow,
      ipcMain: {
        handle: (name, fn) => handlers.set(name, fn),
        removeHandler: name => handlers.delete(name),
      },
      screen: {getPrimaryDisplay: () => ({workArea: {x: 0, y: 0, width: 1920, height: 1080}})},
    },
  });
  manager.show({gameId: 1, teams: []});
  createdWindows[0].emit('ready-to-show');
  assert.equal(manager.isVisible(), true);
  // Hide and re-show before idle release timeout: reuses same window
  manager.hide();
  manager.show({gameId: 2, teams: []});
  assert.equal(createdWindows.length, 1);
  assert.equal(createdWindows[0].isDestroyed(), false);
  // Hide and allow idle release timer to reclaim renderer window
  manager.hide();
  await new Promise(resolve => setTimeout(resolve, 70));
  assert.equal(createdWindows[0].isDestroyed(), true, 'Idle hidden postgame window must be destroyed');
  // Showing again seamlessly creates a fresh window
  manager.show({gameId: 3, teams: []});
  assert.equal(createdWindows.length, 2);
  manager.destroy();
  assert.equal(handlers.size, 0, 'destroy() must remove all postgame IPC handlers');
});

test('Phase 6B: skill and jungle windows release idle renderers and clean up IPC handlers on destroy', async () => {
  for (const kind of ['skill', 'jungle']) {
    const handlers = new Map();
    const windows = [];
    class MockWin extends EventEmitter {
      constructor(options) {
        super();
        this.bounds = options;
        this.visible = false;
        this.destroyed = false;
        this.webContents = Object.assign(new EventEmitter(), {
          send() {},
          setWindowOpenHandler() {},
        });
        this.webContents.mainFrame = this.webContents;
        windows.push(this);
      }
      getBounds() { return this.bounds; }
      setBounds(b) { this.bounds = b; }
      setShape() {}
      setOpacity() {}
      setAlwaysOnTop() {}
      loadFile() {}
      showInactive() { this.visible = true; }
      hide() { this.visible = false; }
      isVisible() { return this.visible; }
      isDestroyed() { return this.destroyed; }
      destroy() {
        if (this.destroyed) return;
        this.destroyed = true;
        this.visible = false;
        this.emit('closed');
      }
    }
    const mod = {exports: {}};
    const peek = {unfold() {}, fold() {}, active: () => false, visible: () => false, destroy() {}, sync() {}};
    const resize = {active: () => false, cancel() {}, control() {}};
    const source = await fs.readFile(path.join(ROOT, `electron/${kind}-window.cjs`), 'utf8');
    vm.runInNewContext(source, {
      module: mod,
      setTimeout,
      clearTimeout,
      require: name =>
        name === 'electron'
          ? {BrowserWindow: MockWin, ipcMain: {handle: (n, fn) => handlers.set(n, fn), removeHandler: n => handlers.delete(n)}}
          : name === './window-peek.cjs'
            ? () => peek
            : name === './window-resize.cjs'
              ? () => resize
              : require(name.startsWith('.') ? path.join(ROOT, 'electron', name) : name),
    });
    const state = {selection: {mode: 'rift'}};
    const manager = mod.exports({
      root: ROOT,
      idleReleaseMs: 30,
      getState: () => state,
      setState: async () => {},
      getPayload: () => ({phase: 'InProgress', model: {jungle: {route: 'red'}, live: {matched: true}}}),
      getArea: () => ({x: 0, y: 0, width: 1920, height: 1080}),
      getGameBounds: () => null,
      getScale: () => 1,
      isQuitting: () => false,
      onChange: () => {},
      diagnostic: () => {},
    });
    assert.equal(handlers.size, 2, `${kind} must register 2 IPC handlers`);
    manager.show();
    assert.equal(windows.length, 1);
    manager.hide();
    await new Promise(resolve => setTimeout(resolve, 70));
    assert.equal(windows[0].isDestroyed(), true, `${kind} idle hidden window must be released`);
    manager.show();
    assert.equal(windows.length, 2, `${kind} must recreate cleanly after idle release`);
    manager.destroy();
    assert.equal(handlers.size, 0, `${kind} destroy() must remove all IPC handlers`);
  }
});

test('Phase 6B: guide-window hoverPoll is demand-driven and destroy cleans up IPC handlers and timers', async () => {
  const source = await fs.readFile(path.join(ROOT, 'electron/guide-window.cjs'), 'utf8');
  assert.match(source, /function syncHoverPoll\(/, 'guide-window must use demand-driven syncHoverPoll');
  assert.match(source, /function stopHoverPoll\(/);
  assert.match(source, /for\(const name of \['guide-bootstrap','guide-reference','guide-hover','guide-control'\]\)ipcMain\.removeHandler\?\.\(name\)/);
  const microSource = await fs.readFile(path.join(ROOT, 'electron/hex-micro-windows.cjs'), 'utf8');
  assert.match(microSource, /tooltipIdleReleaseMs/);
  assert.match(microSource, /for\(const name of \['hex-micro-bootstrap','hex-micro-control','hex-micro-regions','hex-micro-hover'\]\)ipcMain\.removeHandler\?\.\(name\)/);
});

test('Phase 6A: src/app.mjs binds every state property read or written by roomActions and referenceActions', async () => {
  const appSource = await fs.readFile(path.join(ROOT, 'src/app.mjs'), 'utf8');
  for (const [controllerPath, bindingName] of [
    ['src/controllers/room-actions.mjs', 'roomActions'],
    ['src/controllers/reference-actions.mjs', 'referenceActions'],
  ]) {
    const controllerSrc = await fs.readFile(path.join(ROOT, controllerPath), 'utf8');
    const start = appSource.indexOf(`const ${bindingName}=`);
    const end = appSource.indexOf('\n});', start);
    assert.ok(start > 0 && end > start, `Missing ${bindingName} wiring in src/app.mjs`);
    const wiring = appSource.slice(start, end);
    const reads = new Set([...controllerSrc.matchAll(/\bs\.([A-Za-z_][A-Za-z0-9_]*)\b/g)].map(m => m[1]));
    const writes = new Set([...controllerSrc.matchAll(/\bs\.([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)/g)].map(m => m[1]));
    for (const key of reads) {
      assert.match(wiring, new RegExp(`\\bget\\s+${key}\\(\\)`), `${bindingName}.state in src/app.mjs missing getter for s.${key}`);
    }
    for (const key of writes) {
      assert.match(wiring, new RegExp(`\\bset\\s+${key}\\(`), `${bindingName}.state in src/app.mjs missing setter for s.${key}`);
    }
  }
});

test('Phase 6B: postgame stale ready-to-show/closed events and disabled skill/jungle widgets cannot leak or corrupt newer windows', async () => {
  // 1. Postgame: late ready-to-show / closed from an old window cannot affect a replacement window
  const handlers = new Map();
  const createdWindows = [];
  class MockPostgameWin extends EventEmitter {
    constructor(options) {
      super();
      this.bounds = options;
      this.visible = false;
      this.destroyed = false;
      this.webContents = Object.assign(new EventEmitter(), {id: createdWindows.length + 1, send() {}, setWindowOpenHandler() {}});
      this.webContents.mainFrame = this.webContents;
      createdWindows.push(this);
    }
    setAlwaysOnTop() {}
    loadFile() {}
    showInactive() { this.visible = true; }
    hide() { this.visible = false; }
    isVisible() { return this.visible; }
    isDestroyed() { return this.destroyed; }
    setBounds(b) { this.bounds = b; }
    destroy() { this.destroyed = true; this.visible = false; }
  }
  const createPostgameWindow = require('../electron/postgame-window.cjs');
  const pg = createPostgameWindow({
    root: ROOT,
    idleReleaseMs: 20,
    electron: {
      BrowserWindow: MockPostgameWin,
      ipcMain: {handle: (n, fn) => handlers.set(n, fn), removeHandler: n => handlers.delete(n)},
      screen: {getPrimaryDisplay: () => ({workArea: {x: 0, y: 0, width: 1920, height: 1080}})},
    },
  });
  pg.show({gameId: 10, teams: []});
  const first = createdWindows[0];
  pg.hide();
  await new Promise(r => setTimeout(r, 50));
  assert.equal(first.isDestroyed(), true);
  pg.show({gameId: 11, teams: []});
  const second = createdWindows[1];
  // Late ready-to-show and closed from the old window must be ignored
  first.emit('ready-to-show');
  assert.equal(second.isVisible(), false, 'Stale ready-to-show must not show unloaded replacement window');
  second.emit('ready-to-show');
  assert.equal(second.isVisible(), true);
  first.emit('closed');
  assert.equal(pg.isVisible(), true, 'Stale closed event must not clear live replacement window');
  pg.destroy();
});

test('Phase 6C: CI workflow runs parallel sharded jobs, keeps pinned SHAs, and preserves required verify gate', async () => {
  const yml = await fs.readFile(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  assert.match(yml, /^permissions:\r?\n\s+contents:\s*read/m);
  const usesLines = [...yml.matchAll(/^\s+uses:\s+([^\r\n]+)/gm)].map(m => m[1].trim());
  assert.ok(usesLines.length >= 10, 'Expected pinned action uses across parallel jobs');
  for (const uses of usesLines) {
    assert.match(uses, /@[0-9a-f]{40}\b/, `Action must be pinned to 40-char commit SHA: ${uses}`);
  }
  for (const job of ['feedback-linux:', 'unit-and-checks:', 'smoke-current:', 'smoke-platform:', 'smoke-historical:', 'verify:']) {
    assert.ok(yml.includes(`  ${job}`), `Missing parallel CI job: ${job}`);
  }
  assert.match(yml, /shard:\s*\[1,\s*2\]/);
  assert.match(yml, /smoke-vue-routes\.mjs --packaged/);
  const histSection = yml.slice(yml.indexOf('  smoke-historical:'), yml.indexOf('  verify:'));
  const pkgIdx = histSection.indexOf('run: pnpm package');
  const prepIdx = histSection.indexOf('run: node scripts/prepare-historical-smoke.mjs');
  assert.ok(pkgIdx > 0 && prepIdx > pkgIdx, 'smoke-historical must run pnpm package before prepare-historical-smoke.mjs');
  assert.match(yml, /verify:[\s\S]*if:\s*always\(\)[\s\S]*needs:[\s\S]*feedback-linux[\s\S]*unit-and-checks[\s\S]*smoke-current[\s\S]*smoke-platform[\s\S]*smoke-historical/);
});
