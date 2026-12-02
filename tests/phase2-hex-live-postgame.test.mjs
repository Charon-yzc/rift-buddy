import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
import {isDeepStrictEqual} from 'node:util';
import vm from 'node:vm';
import {gzipSync} from 'node:zlib';
import game from '../data/game.json' with {type: 'json'};
import {communityRadarFeedRelease, decodeCommunityRadarAsset} from '../services/community-radar-feed.mjs';
import {createLcuEventSubscriber} from '../services/lcu-events.mjs';
import {publishCommunityRadarFeed} from '../services/community-radar-publish.mjs';
import {feedHash} from '../services/data-feed.mjs';
import {sanitizePublicEvents} from '../services/live-events.mjs';
import {createPostGameLifecycle} from '../services/post-game-lifecycle.mjs';
import {parsePostGameReport} from '../services/post-game.mjs';
import {buildCommunityRadar, getRadarEvidenceAugmentIds, validateCommunityRadar} from '../src/core/community-radar.mjs';
import {publicClientGameId} from '../src/core/draft.mjs';
import {buildHexOwnedEquipmentPlan, evaluateHexOffers} from '../src/core/hex-augment-tiers.mjs';
import {createHexAutoSession} from '../src/core/hex-auto-session.mjs';
import {currentHexAugmentStatistics} from '../src/core/hex-current-statistics.mjs';
import {computeHexHudBounds} from '../src/core/hex-hud-layout.mjs';
import {OBJECTIVE_RULES, objectiveRhythm} from '../src/core/live-rhythm.mjs';
import {hexOverlayState} from '../src/hex-overlay.mjs';
import {hexAugmentRankingView} from '../src/hex-draft-view.mjs';
import {escape as escapeHtml} from '../src/ui.mjs';
import {mockRawEog} from './fixtures/post-game.mjs';

const settlementOwner = {own: {puuid: 'own-puuid-123'}};

const mainSource = await fs.readFile(new URL('../electron/main.cjs', import.meta.url), 'utf8');
function mainSection(start, end) {
  const from = mainSource.indexOf(start), to = mainSource.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `Expected main-process section starting at ${start}`);
  return mainSource.slice(from, to);
}

test('main keeps status polling responsive and binds pushes only to the connected direct client', async () => {
  const client = {connected: true, phase: 'Lobby'}, transport = {};
  const auth = {port: 12345, password: 'fixture-only'};
  const reads = [], bindings = [], authGate = Promise.withResolvers();
  let elevated = false, onPush, fallback;
  const ctx = vm.createContext({
    latestClient: client, state: {preferences: {autoSync: true}}, quitting: false,
    helper: {active: () => elevated, transportCurrent: token => token === transport,
      statusWithTransport: async () => ({client, transport})},
    lcu: {discoverClient: () => authGate.promise},
    createLcuEventSubscriber: ({onEvent}) => {
      onPush = onEvent;
      return {sync: value => bindings.push(value), disconnect: () => bindings.push(null)};
    },
    status: async (force = false) => reads.push(force),
    setInterval: (callback, ms) => { assert.equal(ms, 1000); fallback = callback; },
  });
  const read = vm.runInContext(mainSection(' const directClientEventsEnabled=', ' const {canSetGameDisplay,') +
    mainSection(' lcuEvents=createLcuEventSubscriber(', ' liveTimer=setInterval(') + 'readClientStatus', ctx);

  assert.equal(await read(), client);
  assert.deepEqual(bindings, []);
  elevated = true;
  await read();
  authGate.resolve(auth);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(bindings, [null]);
  onPush();
  assert.deepEqual(reads, []);

  elevated = false;
  await read();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(bindings.at(-1) === auth);
  onPush();
  fallback();
  assert.deepEqual(reads, [true, false]);
  client.connected = false;
  await read();
  onPush();
  assert.equal(bindings.at(-1), null);
  ctx.state.preferences.autoSync = false;
  fallback();
  assert.deepEqual(reads, [true, false]);
});

test('main refreshes the Hex HUD on inventory changes even with the guide closed', async () => {
  let scannerOptions, next;
  const updates = [];
  const ctx = vm.createContext({
    root: '.', diagnostic() {}, data: {champions: []}, state: {preferences: {autoLive: true}},
    latestLive: null, liveTask: null, latestClient: {phase: 'InProgress', connected: true, mode: {id: 'hex'}},
    observedGuideActive: false, gameWindowRevision: 0, publicClientGameId: () => '100',
    guide: {isVisible: () => false, needsAutoShow: () => false, publish() {}},
    resolveActiveHexHero: () => 'Ahri', clientPlaying: () => true, liveService: {liveSnapshot: async () => next},
    syncLiveOnlyGuide() {}, observeHexRound: async () => {}, prepareCurrentGuide: async () => false,
    reconcileKnownGuide: () => ({changed: false}), isDeepStrictEqual,
    require: () => options => {
      scannerOptions = options;
      return {syncHud: async () => updates.push(options.getLiveInventory('Ahri'))};
    },
  });
  ctx.getPresentation = () => ctx.state.preferences.presentation;
  const poll = vm.runInContext(mainSection(' const activeHexLive=', ' const resolveActiveHexHero=') +
    mainSection(" hexScanner=require('./hex-card-scanner.cjs')", " guard('hex-scan',") +
    mainSection(' const pollLive=', ' const observeGameWindow=') + 'pollLive', ctx);
  next = {available: true, champion: 'Ahri', mode: 'hex', inventory: [{id: '3089', count: 1}]};
  await poll();
  assert.equal(updates.length, 1);
  assert.equal(updates[0].inventory, next.inventory);
  assert.equal(updates[0].inventoryKnown, true);
  assert.equal(scannerOptions.getLiveInventory('Lux'), null);
  next = {...structuredClone(next), gold: 100};
  await poll();
  assert.equal(updates.length, 1);
  next = {...next, inventory: []};
  await poll();
  next = {...next, inventoryKnown: false};
  await poll();
  assert.deepEqual(updates.map(row => row.inventoryKnown), [true, true, false]);
  next = {...next, mode: 'rift', inventoryKnown: true};
  await poll();
  assert.equal(updates.length, 3);
});

test('window-observed Hex inventories refresh a hidden guide’s HUD and take over after LCU disconnects', async t => {
  let scannerOptions, next, shows = 0, visible = false;
  const updates = [], scannerContexts = [];
  const client = {connected: false, phase: 'Offline'};
  const selection = {id: 'Ahri', role: '', mode: 'hex'};
  const ctx = vm.createContext({
    root: '.', diagnostic() {}, data: {champions: []}, state: {preferences: {autoLive: true}},
    latestLive: null, latestClient: client, liveTask: null, observedGuideLive: null, observedGuideActive: false,
    observedGuideEnded: false, gameWindowRevision: 0, liveOnlyGuide: null, observedWindows: {game: {foreground: true}},
    publicClientGameId, clientPlaying: () => ctx.latestClient.connected && ctx.latestClient.phase === 'InProgress',
    confirmedGameExit: () => false, hasGameWindow: () => true, actualGuideSelection: () => null,
    currentGame: {current: () => null, observe() {}}, readClientStatus: async () => ({...client, connected: false, phase: 'Offline'}),
    hexRounds: {snapshot: () => ({})}, isDeepStrictEqual,
    liveWindowGame: {current: () => selection}, liveMatchesGuide: live => live.champion === selection.id,
    guideCore: {guideIdentity: row => row.id, selectGuide: (_previous, row) => ({selection: row})},
    liveService: {liveSnapshot: async () => next},
    require: () => options => {
      scannerOptions = options;
      return {setContext: value => scannerContexts.push(value), syncHud: async () => updates.push(options.getLiveInventory())};
    },
  });
  const module = {exports: {}};
  const guideFile = new URL('../electron/guide-window.cjs', import.meta.url);
  const nativeRequire = createRequire(guideFile);
  const quiet = new Proxy({}, {get: () => () => false});
  const micro = {
    publish() {}, show() { visible = true; shows++; }, hide() { visible = false; }, destroy() {},
    requested: () => visible, visible: () => visible
  };
  vm.runInNewContext(await fs.readFile(guideFile, 'utf8'), {
    module, process, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
    require: name => {
      if (name === 'electron') return {ipcMain: {handle() {}}, screen: {on() {}, removeListener() {}}};
      if (name === './hex-micro-windows.cjs') return () => micro;
      return name.startsWith('./') ? () => quiet : nativeRequire(name);
    }
  });
  ctx.guide = module.exports({
    root: '.', getState: () => ctx.liveOnlyGuide, getModel: () => ({mode: 'hex'}), getGameId: () => null,
    currentSelection: () => ctx.liveOnlyGuide?.selection, prepareCurrent: async () => true,
    getPreferences: () => ctx.state.preferences, isQuitting: () => false, diagnostic() {}
  });
  t.after(() => ctx.guide.destroy());
  const firstStatusRead = mainSection('const previousClient=latestClient,previousPhase=', '   // Reading public client data');
  ctx.getPresentation = () => ctx.state.preferences.presentation;
  const {poll, readStatus} = vm.runInContext(mainSection(' const activeHexLive=', ' const addHexOwnedAugment=') +
    mainSection(' const observeGuidePhase=', ' const {createOpponentFocusTracker}') +
    mainSection(' const syncHexScannerContext=', ' const syncScannedHexOffers=') +
    mainSection(" hexScanner=require('./hex-card-scanner.cjs')", " guard('hex-scan',") +
    mainSection(' const pollLive=', ' const observeGameWindow=') +
    '({poll:pollLive,readStatus:async()=>{' + firstStatusRead + '}})', ctx);
  next = {available: true, champion: 'Ahri', mode: 'hex', inventory: [{id: '3089', count: 1}]};
  await poll();
  assert.equal(scannerContexts.at(-1).active, true);
  assert.equal(scannerContexts.at(-1).hero, 'Ahri');
  assert.equal(updates[0].inventory, next.inventory);
  assert.equal(scannerOptions.getLiveInventory('Lux'), null);
  assert.equal(ctx.observedGuideActive, true);
  assert.equal(ctx.guide.isVisible(), true);
  ctx.guide.toggle();
  assert.equal(ctx.guide.isVisible(), false);
  next = {...structuredClone(next), gold: 200};
  await poll();
  assert.equal(updates.length, 1);
  next = {...next, inventory: [{id: '3089', count: 1}, {id: '3157', count: 1}]};
  await poll();
  assert.equal(updates[1].inventory, next.inventory);
  assert.equal(ctx.guide.isVisible(), false);
  assert.equal(shows, 1);
  next = {...next, inventoryKnown: false};
  await poll();
  assert.deepEqual(updates.map(row => row.inventoryKnown), [true, true, false]);
  Object.assign(client, {connected: true, phase: 'InProgress', game: {gameId: '100'}});
  assert.equal(scannerOptions.getLiveInventory('Ahri'), null);
  ctx.latestLive = {...next, inventory: [{id: '3157', count: 1}], inventoryKnown: true};
  assert.equal(scannerOptions.getLiveInventory().inventory, ctx.latestLive.inventory);
  ctx.latestClient = {...client, connected: false, phase: 'Offline'};
  assert.equal(scannerOptions.getLiveInventory().inventory, next.inventory);
  ctx.latestClient = client;
  await readStatus();
  assert.equal(ctx.latestLive, null);
  assert.equal(scannerOptions.getLiveInventory().inventory, next.inventory);
  ctx.state.preferences.autoLive = false;
  assert.equal(scannerOptions.getLiveInventory('Ahri'), null);
});

test('window-observed map-12 game clears observedGuideLive and deactivates Hex scanner on game exit even when guide was inactive', async () => {
  const scannerContexts = [];
  const client = {connected: false, phase: 'Offline', mode: null};
  const ctx = vm.createContext({
    state: {preferences: {autoLive: true, guideAutoShow: true}},
    data: {champions: [{id: 'Ahri'}]},
    latestClient: client, latestLive: null,
    observedGuideLive: null, observedGuideActive: false, observedGuideEnded: false,
    liveOnlyGuide: null, liveTask: null,
    observedWindows: {game: {foreground: true}},
    gameWindowAt: Date.now(), gameWindowRevision: 0, gameWindowLostAt: 0,
    OBSERVATION_MAX_AGE_MS: 8000,
    hasGameWindow: () => ctx.gameWindowAt > 0,
    confirmedGameExit: () => false,
    clientPlaying: () => false,
    publicClientGameId: () => null,
    actualGuideSelection: () => null,
    currentGame: {current: () => null},
    hexRounds: {snapshot: () => ({live: null, manual: null})},
    guide: {isVisible: () => false, needsAutoShow: () => false, publish() {}, hide() {}, phase: async () => {}},
    observeGuidePhase: async () => {},
    syncLiveOnlyGuide: () => false,
    liveService: {
      liveSnapshot: async () => ({
        available: true, champion: 'Ahri', mode: null, mapId: 12,
        inventory: [{id: '3089', count: 1}], inventoryKnown: true,
      }),
    },
    hexScanner: {setContext: value => scannerContexts.push(value), syncHud: async () => {}},
    diagnostic() {},
    isDeepStrictEqual,
  });
  const {poll, observeWindow, activeLive} = vm.runInContext(
    mainSection(' const activeHexLive=', ' const addHexOwnedAugment=') +
    mainSection(' const syncHexScannerContext=', ' const syncScannedHexOffers=') +
    mainSection(' const pollLive=', " guard('client-status',") +
    '({poll:pollLive,observeWindow:observeGameWindow,activeLive:activeHexLive})',
    ctx
  );
  await poll();
  assert.equal(ctx.observedGuideActive, false);
  assert.equal(activeLive()?.champion, 'Ahri');
  assert.equal(scannerContexts.at(-1).active, true);
  assert.equal(scannerContexts.at(-1).hero, 'Ahri');

  ctx.observedWindows = {game: null};
  observeWindow(false, true);
  assert.equal(ctx.observedGuideLive, null);
  assert.equal(activeLive(), null);
  assert.equal(scannerContexts.at(-1).active, false);
  assert.equal(scannerContexts.at(-1).hero, null);
});

function abyssSettlement(gameMode = 'ARAM', queueId = 450) {
  return {...structuredClone(mockRawEog), gameMode, queueId, mapId: 12};
}

function assertDisplayedBreakdown({breakdown, score, championId}) {
  const cents = Object.values(breakdown).reduce((sum, points) => sum + Math.round(Number(points.toFixed(2)) * 100), 0);
  assert.equal(cents, Math.round(Number(score.toFixed(1)) * 100), `champion ${championId}`);
}

test('all ten Rift and ARAM score tooltips reconcile to the displayed score in hundredths', () => {
  for (const raw of [mockRawEog, abyssSettlement()]) {
    const players = parsePostGameReport(raw, settlementOwner).teams.flatMap(team => team.players);
    assert.equal(players.length, 10);
    players.forEach(assertDisplayedBreakdown);
  }
});

test('ARAM and Mayhem settle with missing vision and display turret totals', async () => {
  const root = {innerHTML: '', addEventListener() {}};
  const window = {addEventListener() {}};
  const rendererPath = new URL('../src/postgame.mjs', import.meta.url);
  const renderer = (await fs.readFile(rendererPath, 'utf8'))
    .replace("import {applyPresentation} from './presentation-view.mjs';", '')
    .replace('export function render', 'function render');
  const context = vm.createContext({document: {getElementById: () => root}, window});
  vm.runInContext(renderer, context);

  for (const [gameMode, queueId] of [['ARAM', 450], ['KIWI', 2400]]) {
    const raw = abyssSettlement(gameMode, queueId);
    for (const team of raw.teams) {
      for (const player of team.players) delete player.stats.VISION_SCORE;
    }
    raw.teams[1].players[4].stats.VISION_SCORE = 500;
    raw.teams[0].players[4].wasAfk = true;

    const report = parsePostGameReport(raw, settlementOwner);
    assert.ok(report, gameMode);
    assert.equal(report.gameMode, gameMode);
    assert.equal(report.queueId, queueId);
    assert.deepEqual(report.teams.map(team => team.players.length), [5, 5]);
    assert.equal(report.teams[0].players[0].visionScore, 0);
    assert.equal(report.teams[1].players[4].visionScore, 500);
    const afkPlayer = report.teams[0].players[4];
    assert.equal(afkPlayer.score, 3);
    assert.ok(afkPlayer.breakdown.离开对局调整 < 0);
    assert.deepEqual(afkPlayer.badges, []);
    for (const player of report.teams.flatMap(team => team.players)) {
      assert.ok(player.score >= 3 && player.score <= 16);
      assert.equal(player.score, Number(player.score.toFixed(1)));
      assert.equal(player.breakdown.视野, 0);
      assertDisplayedBreakdown(player);
      assert.ok(!player.badges.includes('vision-king'));
    }

    context.report = report;
    vm.runInContext('render(report)', context);
    assert.match(root.innerHTML, /<span class="team-objectives">推塔 9<\/span>/);
    assert.match(root.innerHTML, /<span class="team-objectives">推塔 3<\/span>/);
    assert.doesNotMatch(root.innerHTML, /小龙|大龙/);
  }
});

test('ARAM economy rewards gold share and ignores lane CS', () => {
  const raw = abyssSettlement();
  const stats = raw.teams[0].players[1].stats;
  const scoreAlly = () => parsePostGameReport(raw, settlementOwner).teams[0].players[1];
  const original = scoreAlly();
  stats.MINIONS_KILLED = 0;
  const withoutCs = scoreAlly();
  assert.equal(withoutCs.breakdown.发育, original.breakdown.发育);
  assert.equal(withoutCs.score, original.score);
  stats.GOLD_EARNED += 7000;
  const higherGoldShare = scoreAlly();
  assert.ok(higherGoldShare.breakdown.发育 > original.breakdown.发育);
  assert.ok(higherGoldShare.score > original.score);
});

test('ARAM score breakdowns include the lower and upper bounds', () => {
  const raw = abyssSettlement();
  Object.assign(raw.teams[0].players[0].stats, {
    CHAMPIONS_KILLED: 40,
    NUM_DEATHS: 0,
    ASSISTS: 20,
    TOTAL_DAMAGE_DEALT_TO_CHAMPIONS: 70_000,
    TOTAL_DAMAGE_TAKEN: 110_000,
    GOLD_EARNED: 50_000,
    TOTAL_HEAL: 4_000,
    TIME_CCING_OTHERS: 60,
    DAMAGE_DEALT_TO_TURRETS: 20_000
  });
  Object.assign(raw.teams[1].players[4].stats, {
    CHAMPIONS_KILLED: 0,
    NUM_DEATHS: 40,
    ASSISTS: 0,
    TOTAL_DAMAGE_DEALT_TO_CHAMPIONS: 0,
    TOTAL_DAMAGE_TAKEN: 0,
    GOLD_EARNED: 0
  });
  const report = parsePostGameReport(raw, settlementOwner);
  const ceiling = report.teams[0].players[0];
  const floor = report.teams[1].players[4];
  assert.equal(ceiling.score, 16);
  assert.equal(ceiling.breakdown.参团, 3);
  assert.equal(ceiling.breakdown.治疗控制, 1.4);
  assert.equal(floor.score, 3);
  assert.equal(floor.breakdown.死亡, -1.8);
  for (const player of [ceiling, floor]) {
    assertDisplayedBreakdown(player);
  }
});

test('post-game review rejects mismatched mode, queue and map combinations', () => {
  for (const raw of [
    {...abyssSettlement('CLASSIC', 450), mapId: 11},
    abyssSettlement('ARAM', 2400),
    abyssSettlement('KIWI', 450),
    {...abyssSettlement(), mapId: 11},
    {...abyssSettlement('KIWI', 2400), gameLength: 299}
  ]) {
    assert.equal(parsePostGameReport(raw, settlementOwner), null);
  }
  const rift = structuredClone(mockRawEog);
  delete rift.teams[0].players[0].stats.VISION_SCORE;
  assert.equal(parsePostGameReport(rift, settlementOwner), null);
});

test('settlement rejects contradictory gameflow metadata and accepts the confirmed Mayhem mode alias', () => {
  const raw = abyssSettlement('KIWI', 2400);
  const game = {gameId: raw.gameId, gameMode: 'ARAM', mapId: '12', queueId: '2400'};
  const report = overrides => parsePostGameReport(raw, {...settlementOwner, game: {...game, ...overrides}});
  assert.equal(report().gameMode, 'KIWI');
  assert.equal(report({modeConflict: true}), null);
  assert.equal(report({mapId: 11}), null);
  assert.equal(report({gameMode: 'CLASSIC'}), null);
  assert.equal(report({queueId: 450}), null);
});

test('a pending settlement never consumes a match with contradictory same-game metadata', async () => {
  const {gameId, gameMode, queueId} = mockRawEog;
  const game = {gameId, gameMode, queueId, mapId: 11};
  const report = parsePostGameReport(mockRawEog, settlementOwner);
  assert.ok(report);
  for (const {captured, changed, observeConflict} of [
    {captured: game, changed: {modeConflict: true}, observeConflict: true},
    {captured: game, changed: {modeConflict: true}},
    {captured: game, changed: {queueId: 440}},
    {captured: {gameId, mapId: 11}, changed: {mapId: 12}},
    {captured: {gameId}, changed: {mapId: 12}},
    {captured: {gameId}, changed: {queueId: 450}},
    {captured: {gameId}, changed: {gameMode: 'ARAM'}}
  ]) {
    let time = 0, reads = 0, hides = 0;
    const shown = [], pending = Promise.withResolvers();
    const client = {connected: true, phase: 'EndOfGame', gameId, account: 'own', transport: {}, game: captured};
    const lifecycle = createPostGameLifecycle({
      current: () => client, now: () => time,
      read: () => ++reads === 1 ? pending.promise : Promise.resolve(report),
      show: value => shown.push(value), hide: () => { hides++; }
    });
    const first = lifecycle.observe();
    await Promise.resolve();
    assert.equal(reads, 1);
    client.game = {...captured, ...changed};
    if (observeConflict) {
      assert.equal(lifecycle.observe(), first);
      assert.equal(hides, 2);
    }
    pending.resolve(report);
    await first;
    assert.deepEqual(shown, []);

    client.game = game;
    time += 1500;
    await lifecycle.observe();
    assert.equal(reads, 2);
    assert.deepEqual(shown, [report]);
    client.game = {...game, modeConflict: true};
    const before = hides;
    await lifecycle.observe();
    assert.equal(hides, before + 1);
    assert.equal(reads, 2);
    lifecycle.dispose();
  }
});

test('Rift score breakdowns reconcile the clamp and one-decimal score with a separate AFK adjustment', () => {
  const raw = structuredClone(mockRawEog);
  Object.assign(raw.teams[0].players[0].stats, {
    CHAMPIONS_KILLED: 40, NUM_DEATHS: 0, ASSISTS: 20, TOTAL_DAMAGE_DEALT_TO_CHAMPIONS: 70_000,
    TOTAL_DAMAGE_TAKEN: 110_000, GOLD_EARNED: 50_000, MINIONS_KILLED: 350, VISION_SCORE: 100,
    DAMAGE_DEALT_TO_TURRETS: 20_000
  });
  raw.teams[0].players[4].wasAfk = true;
  const players = parsePostGameReport(raw, settlementOwner).teams.flatMap(team => team.players);
  assert.equal(players[0].score, 16);
  assert.ok(players[0].breakdown.区间与舍入调整 < -0.05);
  assert.equal(players[4].score, 3);
  assert.ok(players[4].breakdown.离开对局调整 < 0);
  assert.equal(Object.hasOwn(players[4].breakdown, '区间与舍入调整'), false);
  assert.ok(players.some(({breakdown}) => Math.abs(breakdown.区间与舍入调整) > 0 && Math.abs(breakdown.区间与舍入调整) < 0.05));
  players.forEach(assertDisplayedBreakdown);
});

const hexPatch = '16.23';
const hexVersion = hexPatch + '.1';
const hexFetchedAt = '2026-11-28T14:00:00.000Z';
const hexStat = (id, delta, games = 1000, rarity = 'Gold') => ({
  id, rarity, games, withheld: false, winRate: 50 + delta, baselineWinRate: 50, pickRate: 5
});

function hexFixture(rows, combos) {
  const items = Object.fromEntries([1001, 3089, 3135, 3157, 4646, 9000].map(id => [
    id, {name: 'Item ' + id, inStore: true, maps: {12: true}}
  ]));
  items[1001].tags = ['Boots'];
  items[9000].specialRecipe = 3089;
  const ref = {
    schema: 1, mode: 'hex', champion: 'Ahri', patch: hexPatch, region: 'global', tier: 'all',
    sourceUrl: 'https://op.gg/lol/modes/aram-mayhem/ahri/build', fetchedAt: hexFetchedAt,
    summoners: null, priority: null, augmentIds: [20001], start: [],
    core: [{items: [4646, 3089, 3157], samples: 100}],
    boots: [{items: [1001], samples: 100}], later: [[{items: [3135], samples: 100}]]
  };
  if (rows) {
    ref.augmentStats = {
      schema: 1, champion: 'Ahri', patch: hexPatch, source: 'Mayhem:Meta',
      sourceUrl: 'https://mayhemmeta.com/champions/ahri?patch=' + hexPatch, fetchedAt: hexFetchedAt,
      rows, ...(combos ? {combos} : {})
    };
  }
  return {
    patch: hexPatch, version: hexVersion, champions: [{id: 'Ahri', name: '阿狸'}], items,
    sources: {
      items: 'https://ddragon.leagueoflegends.com/cdn/' + hexVersion + '/data/zh_CN/item.json',
      augments: 'https://raw.communitydragon.org/' + hexPatch + '/plugins/rcp-be-lol-game-data/global/zh_cn/v1/augment-lists.json',
      augmentDescriptions: 'https://raw.communitydragon.org/' + hexPatch + '/game/maps/modespecificdata/kiwi.bin.json'
    },
    augments: [{id: 1156, key: 'Augment1156', name: '巫师帽', rarity: 'kPrismatic'}, ...(rows || []).map(({id, rarity}) => ({
      id, key: 'Augment' + id, name: 'Augment ' + id, rarity: 'k' + rarity
    }))],
    communityHexRoutes: {routes: []},
    hexBuilds: {Ahri: ref},
    hexItemStats: {patch: hexPatch, champions: {Ahri: {
      firstItems: [{id: 3089, winRate: 54.5, games: 200}, {id: 4646, winRate: 52, games: 100}],
      coreBuilds: [{items: [3089, 3157, 4646], winRate: 60, games: 100}]
    }}}
  };
}

test('Hex equipment skips confirmed inventory, including an upgraded recipe item', () => {
  const data = hexFixture();
  const plan = options => buildHexOwnedEquipmentPlan({data, hero: 'Ahri', owned: [1156], ...options});
  const hint = options => evaluateHexOffers({data, hero: 'Ahri', offers: [1156], ...options}).cards[0].nextItemHint;
  const firstItem = {id: 3089, name: 'Item 3089', winRate: 54.5, games: 200};
  const firstPlan = plan();
  assert.equal(firstPlan.inventoryKnown, false);
  assert.deepEqual(firstPlan.nextItem, {...firstItem, reason: '适配已选【巫师帽】'});
  assert.deepEqual(hint(), {...firstItem, reason: '适配【巫师帽】'});
  assert.ok(firstPlan.items.every(item => !Object.hasOwn(item, 'owned')));

  const liveInventory = [{id: '9000', count: 1}, {id: 3157, count: 0}, null];
  const knownPlan = plan({liveInventory});
  assert.equal(knownPlan.inventoryKnown, true);
  assert.deepEqual(knownPlan.items.map(({id, owned}) => [id, owned]), [
    [3089, true], [3157, false], [4646, false], [3135, false], [1001, false]
  ]);
  assert.equal(knownPlan.boot.owned, false);
  assert.equal(knownPlan.nextItem.id, 3157);
  assert.equal(hint({liveInventory}).id, 3157);
  assert.deepEqual(plan({liveInventory, inventoryKnown: false}), firstPlan);
  assert.deepEqual(hint({liveInventory, inventoryKnown: false}), hint());

  const held = (...ids) => ids.map(id => ({id, count: 1}));
  assert.equal(plan({liveInventory: held(9000, 3157, 4646)}).nextItem.id, 3135);
  assert.equal(plan({liveInventory: held(9000, 3157, 4646, 3135)}).nextItem.id, 1001);
  const fullPlan = plan({liveInventory: held(9000, 3157, 4646, 3135, 1001)});
  assert.equal(fullPlan.nextItem, null);
  assert.ok(fullPlan.items.every(item => item.owned));
  assert.equal(fullPlan.boot.owned, true);
  assert.equal(hint({liveInventory: held(9000, 3157, 4646, 1001)}), null);

  // A community item outside the displayed build can still be an unmeasured reference.
  data.items[7000] = {name: 'Community item', inStore: true, maps: {12: true}};
  data.communityRadar = {patch: hexPatch, plays: [{hero: 'Ahri', title: '社区搭配', augmentIds: [1156],
    itemIds: [7000], evidenceTier: 'community-trending', stats: null}]};
  const live = {liveInventory: held(9000, 3157, 4646, 3135)};
  const expected = {id: 7000, name: 'Community item', winRate: null, games: null, reason: '社区套路「社区搭配」装备参考'};
  assert.deepEqual(plan(live).nextItem, expected);
  assert.deepEqual(hint(live), expected);
  assert.equal(plan({liveInventory: [...live.liveInventory, ...held(7000)]}).nextItem.id, 1001);
});

test('Hex reroll advice uses a bounded same-rarity pool and preserves the existing verdict', () => {
  const offers = [20001, 20002, 20003];
  const owned = [20010];
  const poolRows = [-1, 0, 1, 2, 3, 4].map((delta, index) => hexStat(20004 + index, delta));
  const excludedRows = [
    hexStat(20010, 40), hexStat(20011, 40, 39), hexStat(20012, 40, 1000, 'Silver'),
    {...hexStat(20013, 40), withheld: true}
  ];
  const tail = [hexStat(20002, -2), hexStat(20003, -3), ...poolRows, ...excludedRows];
  const verdictFor = (rows, options) => evaluateHexOffers({
    data: hexFixture(rows), hero: 'Ahri', offers, owned, ...options
  });

  const strong = verdictFor([hexStat(20001, 5), ...tail], {round: 4});
  assert.equal(strong.bestId, 20001);
  assert.equal(strong.rerollSuggested, false);
  const {label, ...advice} = strong.rerollAdvice;
  assert.deepEqual(advice, {
    effectiveRound: 4, poolRarity: 'kGold', poolSize: 6, poolMeanDelta: 1.5,
    upgradeChance: 0, evDelta: -3.5, shouldReroll: false
  });
  assert.match(label, /第4轮同池均差 \+1\.5%，重随提升概率 0%/u);

  const weakRows = [hexStat(20001, -1), ...tail];
  const weak = verdictFor(weakRows, {round: 5});
  assert.equal(weak.bestId, 20001);
  assert.equal(weak.rerollSuggested, false);
  assert.equal(weak.rerollAdvice.effectiveRound, 2);
  assert.equal(weak.rerollAdvice.upgradeChance, 0.83);
  assert.equal(weak.rerollAdvice.evDelta, 2.5);
  assert.equal(weak.rerollAdvice.shouldReroll, true);
  const adviceWithPoolDeltas = deltas => verdictFor([
    ...weakRows.slice(0, 3), ...deltas.map((delta, index) => hexStat(poolRows[index].id, delta)), ...excludedRows
  ]).rerollAdvice;
  const lowEv = adviceWithPoolDeltas([-1, -1, 0, 0, 1, 1]);
  assert.equal(lowEv.upgradeChance, 0.67);
  assert.equal(lowEv.evDelta, 1);
  assert.equal(lowEv.shouldReroll, false);
  const lowChance = adviceWithPoolDeltas([-1, -1, -1, 3, 3, 3]);
  assert.equal(lowChance.upgradeChance, 0.5);
  assert.equal(lowChance.evDelta, 2);
  assert.equal(lowChance.shouldReroll, false);

  const noDelta = {...hexStat(20001, 0, 0), winRate: null, baselineWinRate: null};
  assert.equal(verdictFor([noDelta, ...tail]).rerollAdvice, null);
  assert.equal(verdictFor(weakRows.filter(row => row.id !== 20004)).rerollAdvice, null);
  assert.equal(verdictFor(weakRows, {offers: [20001, 20002, 20012]}).rerollAdvice, null);
  assert.equal(verdictFor(weakRows, {offers: [20001, 20002]}).rerollAdvice, null);
  const unclassified = hexFixture(weakRows);
  unclassified.augments.push({id: 20020, key: 'unclassified', name: 'Unclassified augment'});
  assert.equal(evaluateHexOffers({data: unclassified, hero: 'Ahri', offers: [20001, 20002, 20020], owned}).rerollAdvice, null);
  const popularity = verdictFor(undefined);
  assert.equal(popularity.mode, 'popularity');
  assert.equal(popularity.rerollAdvice, null);

  const conflictOffers = [1349, 1413, 2134];
  const conflict = verdictFor([...poolRows, ...conflictOffers.map(id => hexStat(id, 5)), hexStat(1004, 0)], {
    offers: conflictOffers, owned: [1004]
  });
  assert.equal(conflict.bestId, null);
  assert.equal(conflict.rerollSuggested, true);
  assert.equal(conflict.rerollAdvice.poolSize, 6);
  assert.equal(conflict.rerollAdvice.upgradeChance, 1);
  assert.equal(conflict.rerollAdvice.evDelta, 1.5);
  assert.equal(conflict.rerollAdvice.shouldReroll, true);
});

test('Hex radar keeps the strict v1 stats shape and verifies optional v2 pairs against the measured combo', async () => {
  const pair = {a: 20001, b: 20002, winRate: 57, delta: 5, pickRate: 4};
  const rows = [hexStat(20001, 2), hexStat(20002, 1), hexStat(20003, -2)];
  const otherPair = {a: 20001, b: 20003, winRate: 51, delta: 1, pickRate: 6};
  const data = hexFixture(rows, [pair, otherPair]);
  const options = {
    data, publishedAt: hexFetchedAt, now: Date.parse(hexFetchedAt), candidates: [{
      mode: 'hex', source: 'bilibili', hero: 'Ahri', title: 'Hex build',
      url: 'https://www.bilibili.com/video/BV12vWG6gEY9', publishedAt: hexFetchedAt,
      augmentIds: [20003, 20002, 20001]
    }]
  };
  const communityPlay = radar => radar.plays.find(play => play.source === 'bilibili');
  const v1 = buildCommunityRadar(options);
  assert.equal(v1.schema, 1);
  assert.equal(validateCommunityRadar(v1, data), v1);
  assert.equal(v1.plays.length, 2);
  for (const {stats} of v1.plays) assert.deepEqual(stats, {
    source: 'Mayhem:Meta', kind: 'combo', winRate: 57, delta: 5, pickRate: 4, games: null
  });
  const invalidV1 = structuredClone(v1);
  communityPlay(invalidV1).stats.augmentIds = [20001, 20002];
  assert.throws(() => validateCommunityRadar(invalidV1, data), /Invalid community radar play/u);

  const v2 = buildCommunityRadar(options, {schema: 2});
  assert.equal(v2.schema, 2);
  assert.equal(validateCommunityRadar(v2, data), v2);
  for (const play of v2.plays) assert.deepEqual(play.stats.augmentIds, [20001, 20002]);
  const indexed = communityPlay(v2);
  const ambiguous = hexFixture(rows, [pair, {...pair, b: 20003}]);
  assert.deepEqual(getRadarEvidenceAugmentIds(indexed, ambiguous), [20001, 20002]);
  assert.deepEqual(getRadarEvidenceAugmentIds(indexed, {}), [20001, 20002]);

  const optionalPair = {...v1, schema: 2};
  assert.equal(validateCommunityRadar(optionalPair, data), optionalPair);
  const unindexed = communityPlay(v1);
  assert.deepEqual(getRadarEvidenceAugmentIds(unindexed, data), [20001, 20002]);
  assert.deepEqual(getRadarEvidenceAugmentIds(unindexed, ambiguous), []);
  assert.deepEqual(getRadarEvidenceAugmentIds(unindexed, {}), []);

  for (const ids of [[20002, 20001], [20001, 20001], [20001, 20004], [20001, 20003], [20002, 20003]]) {
    const malformed = structuredClone(v2);
    communityPlay(malformed).stats.augmentIds = ids;
    assert.throws(() => validateCommunityRadar(malformed, data), /Invalid community radar play/u);
  }
  for (const field of ['winRate', 'delta', 'pickRate']) {
    const mismatched = structuredClone(v2);
    communityPlay(mismatched).stats[field] += 0.01;
    assert.throws(() => validateCommunityRadar(mismatched, data), /Invalid community radar play/u);
  }
  assert.equal(validateCommunityRadar(v2, {...data, hexBuilds: {}}), v2);
  await assert.rejects(publishCommunityRadarFeed({radar: v2, data}), /v1 feed requires a schema 1 payload/u);
  for (const radar of [v1, v2]) {
    const raw = Buffer.from(JSON.stringify(radar)), asset = gzipSync(raw), sha256 = feedHash(asset);
    const manifest = {
      schema: 1, kind: 'community-radar', patch: radar.patch, publishedAt: radar.publishedAt,
      sequence: radar.sequence, playsCount: radar.plays.length, sourceCounts: radar.sourceCounts,
      file: {file: sha256 + '.json.gz', sha256, bytes: asset.length, rawSha256: feedHash(raw), rawBytes: raw.length}
    };
    manifest.release = communityRadarFeedRelease(manifest);
    if (radar === v1) assert.deepEqual(await decodeCommunityRadarAsset(asset, manifest, data), v1);
    else await assert.rejects(decodeCommunityRadarAsset(asset, manifest, data), /asset does not match manifest/u);
  }
});

test('Hex augment shares expose the bundled holdings and live pick denominators', () => {
  const bundled = currentHexAugmentStatistics(game);
  assert.equal(bundled.shareBasis, 'player-appearance');
  assert.equal(bundled.shareLabel, '对局结算持有占比');
  assert.equal(bundled.rows[0].holdingShare, bundled.rows[0].games / (bundled.validMatches * 10));

  const liveData = hexFixture([hexStat(20001, 2, 75), hexStat(20002, -2, 225)]);
  const live = currentHexAugmentStatistics(liveData);
  assert.equal(live.shareBasis, 'augment-pick-share');
  assert.equal(live.shareLabel, '全英雄选取份额');
  assert.equal(live.validMatches, null);
  assert.deepEqual(live.rows.map(({id, holdingShare}) => [id, holdingShare]), [[20001, 0.25], [20002, 0.75]]);
  assert.match(hexAugmentRankingView(liveData), /全英雄选取份额 25\.00%/);
  assert.match(hexAugmentRankingView(game), /对局结算持有占比/);
});

test('Turret and Atakhan kills reach Rift recent events with only sanitized team attribution', () => {
  const ally = {team: 'ORDER', riotId: 'private-ally#MOCK'};
  const enemy = {team: 'CHAOS', summonerName: 'private-enemy'};
  const start = {EventID: 0, EventName: 'GameStart', EventTime: 0};
  const raw = {Events: [start,
    {EventID: 1, EventName: 'TurretKilled', EventTime: 530, KillerName: ally.riotId, TurretKilled: 'Turret_T2_C_01_A'},
    {EventID: 2, EventName: 'AtakhanKill', EventTime: 560, KillerName: enemy.summonerName, Assisters: [ally.riotId]},
    {EventID: 3, EventName: 'TurretKilled', EventTime: 590, KillerName: 'private-unknown'},
    {EventID: 4, EventName: 'ChampionKill', EventTime: 600, KillerName: ally.riotId, VictimName: enemy.summonerName}
  ]};
  const objectives = sanitizePublicEvents(raw, [ally, enemy], ally, 625);
  assert.deepEqual(objectives, {available: true, historyComplete: true, events: [
    {id: 0, kind: 'GameStart', time: 0},
    {id: 1, kind: 'TurretKilled', time: 530, side: 'ally'},
    {id: 2, kind: 'AtakhanKill', time: 560, side: 'enemy'},
    {id: 3, kind: 'TurretKilled', time: 590, side: null},
  ]});
  const rhythm = feed => objectiveRhythm({
    patch: OBJECTIVE_RULES.patch,
    live: {matched: true, mapId: 11, queueId: 420, gameTime: 625, objectives: feed}
  });
  const {rows, recent} = rhythm(objectives);
  assert.deepEqual(recent.map(({label, side}) => [label, side]), [
    ['防御塔', null], ['厄塔汗', 'enemy'], ['防御塔', 'ally']
  ]);
  const startOnly = sanitizePublicEvents({Events: [start]}, [ally, enemy], ally, 625);
  assert.deepEqual(rows, rhythm(startOnly).rows);
  assert.doesNotMatch(JSON.stringify(recent), /private-|KillerName|Assisters|Turret_T2/);
});

const lcuTopics = [
  ['OnJsonApiEvent_lol-gameflow_v1_gameflow-phase', '/lol-gameflow/v1/gameflow-phase'],
  ['OnJsonApiEvent_lol-champ-select_v1_session', '/lol-champ-select/v1/session'],
  ['OnJsonApiEvent_lol-lobby_v2_lobby', '/lol-lobby/v2/lobby'],
];
const wampFrame = ([topic, uri], {eventType = 'Update', data = {privateName: 'mock-private-player'}} = {}) => (
  JSON.stringify([8, topic, {uri, eventType, data}])
);

function lcuSubscriberFixture(t) {
  const sockets = [], events = [], states = [], diagnostics = [];
  const subscriber = createLcuEventSubscriber({
    onEvent: event => events.push(event),
    onStateChange: state => states.push(state),
    diagnostic: message => diagnostics.push(message),
    webSocketFactory(url, settings) {
      const socket = Object.assign(new EventEmitter(), {
        url, settings, sent: [], closeCount: 0,
        send(frame) { this.sent.push(JSON.parse(frame)); },
        close() {
          this.closeCount++;
          this.emit('close');
        },
      });
      sockets.push(socket);
      return socket;
    },
  });
  t.after(() => subscriber.disconnect());
  return {subscriber, sockets, events, states, diagnostics};
}

test('LCU WAMP subscribes to three loopback topics and debounces bounded, sanitized events', t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {subscriber, sockets, events, states} = lcuSubscriberFixture(t);
  const auth = {port: 23450, password: 'mock-only-password', host: 'example.invalid'};
  subscriber.sync(auth);
  subscriber.sync({...auth});
  assert.equal(sockets.length, 1);
  const [socket] = sockets;
  assert.equal(socket.url, 'wss://127.0.0.1:23450/');
  assert.equal(socket.settings.headers.Authorization, `Basic ${Buffer.from(`riot:${auth.password}`).toString('base64')}`);
  assert.equal(socket.settings.rejectUnauthorized, false);
  assert.equal(socket.settings.followRedirects, false);
  assert.equal(socket.settings.maxPayload, 512 * 1024);
  assert.equal(subscriber.isConnected(), false);
  socket.emit('open');
  assert.equal(subscriber.isConnected(), true);
  assert.deepEqual(states, [true]);
  assert.deepEqual(socket.sent, lcuTopics.map(([topic]) => [5, topic]));

  const phaseEvent = wampFrame(lcuTopics[0]);
  const maxBytes = 512 * 1024;
  socket.emit('message', Buffer.from(phaseEvent.padEnd(maxBytes, ' ')));
  t.mock.timers.tick(40);
  assert.deepEqual(events, [{topic: lcuTopics[0][0], uri: lcuTopics[0][1], eventType: 'Update'}]);

  const badFrames = [
    '{', 'null', '[5, "ignored", {}]', '[8, "unknown", {}]',
    wampFrame([lcuTopics[0][0], '/private/unsafe']),
    wampFrame(lcuTopics[0], {eventType: 'private-unknown'}),
    wampFrame(lcuTopics[0], {data: '装'.repeat(maxBytes / 2)}),
    Buffer.from(phaseEvent.padEnd(maxBytes + 1, ' ')),
  ];
  for (const frame of badFrames) socket.emit('message', frame);
  socket.emit('message', Buffer.from(phaseEvent), true);
  t.mock.timers.tick(40);
  assert.equal(events.length, 1);

  socket.emit('message', wampFrame(lcuTopics[1], {eventType: 'Create'}));
  t.mock.timers.tick(10);
  socket.emit('message', wampFrame(lcuTopics[2], {eventType: 'Delete'}));
  t.mock.timers.tick(30);
  assert.equal(events.length, 1);
  t.mock.timers.tick(10);
  assert.deepEqual(events[1], {topic: lcuTopics[2][0], uri: lcuTopics[2][1], eventType: 'Delete'});
  assert.doesNotMatch(JSON.stringify(events), /mock-private-player|privateName/);
});

test('LCU WAMP retries quietly, rotates authentication and cancels stale socket events', t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {subscriber, sockets, events, states, diagnostics} = lcuSubscriberFixture(t);
  const auth = {port: 23450, password: 'fake-initial-credential'};
  subscriber.sync({...auth, port: '23450@outside.invalid'});
  assert.equal(sockets.length, 0);
  subscriber.sync(auth);
  sockets[0].emit('error', Error(`synthetic ${auth.password} ${sockets[0].settings.headers.Authorization}`));
  subscriber.sync(auth);
  t.mock.timers.tick(999);
  assert.equal(sockets.length, 1);
  t.mock.timers.tick(1);
  assert.equal(sockets.length, 2);
  sockets[1].emit('error', Error('synthetic connection refused'));
  t.mock.timers.tick(1999);
  assert.equal(sockets.length, 2);
  t.mock.timers.tick(1);
  assert.equal(sockets.length, 3);
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(states, []);

  const oldSocket = sockets[2];
  oldSocket.emit('open');
  oldSocket.emit('message', wampFrame(lcuTopics[0]));
  const rotated = {...auth, password: 'fake-rotated-credential'};
  subscriber.sync(rotated);
  assert.equal(sockets.length, 4);
  assert.equal(oldSocket.closeCount, 1);
  assert.equal(subscriber.isConnected(), false);
  assert.notEqual(sockets[3].settings.headers.Authorization, oldSocket.settings.headers.Authorization);
  sockets[3].emit('open');
  oldSocket.emit('message', wampFrame(lcuTopics[0]));
  oldSocket.emit('error', Error('synthetic late socket error'));
  t.mock.timers.tick(40);
  assert.deepEqual(events, []);
  assert.equal(subscriber.isConnected(), true);

  subscriber.sync({...rotated, port: 23451});
  assert.equal(sockets.length, 5);
  assert.equal(sockets[3].closeCount, 1);
  const currentSocket = sockets[4];
  assert.equal(currentSocket.url, 'wss://127.0.0.1:23451/');
  currentSocket.emit('open');
  currentSocket.emit('close');
  assert.equal(subscriber.isConnected(), false);
  subscriber.disconnect();
  t.mock.timers.tick(30_000);
  assert.equal(sockets.length, 5);
  assert.deepEqual(states, [true, false, true, false, true, false]);

  subscriber.sync(rotated);
  sockets[5].emit('open');
  sockets[5].emit('message', wampFrame(lcuTopics[0]));
  subscriber.sync(null);
  t.mock.timers.tick(40);
  assert.equal(sockets[5].closeCount, 1);
  assert.equal(subscriber.isConnected(), false);
  assert.deepEqual(events, []);
  assert.deepEqual(diagnostics, []);
});

async function hexScannerFixture(t) {
  const windows = [], handlers = new Map(), results = [], diagnostics = [];
  const area = {x: 0, y: 0, width: 1280, height: 720};
  const display = {id: 'display', bounds: area, workArea: area, scaleFactor: 1};
  const data = hexFixture([0, 1, 2, 12].map((delta, i) => hexStat(20001 + i, delta)));
  for (const augment of data.augments) augment.key ??= 'FixtureAugment' + augment.id;
  data.augments.push({id: 20005, key: 'FixtureAugment20005', name: 'Disabled augment', rarity: 'kGold', catalogEnabled: false});
  let inventory = {inventory: [{id: 9000, count: 1}], inventoryKnown: true};

  class MockWindow extends EventEmitter {
    constructor({x,y,width,height}) {
      super();
      this.bounds={x,y,width,height};
      this.messages = [];
      this.visible = this.destroyed = false;
      this.webContents = Object.assign(new EventEmitter(), {
        mainFrame: {},
        setWindowOpenHandler() {},
        send: (channel, payload) => this.messages.push({channel, payload})
      });
      windows.push(this);
    }
    loadFile(path) { this.path = path; }
    setBounds(bounds) { this.bounds={...bounds}; }
    getBounds() { return {...this.bounds}; }
    getContentBounds() { return this.getBounds(); }
    setAlwaysOnTop() {}
    setIgnoreMouseEvents() {}
    isDestroyed() { return this.destroyed; }
    isVisible() { return this.visible; }
    showInactive() { this.visible = true; this.emit('show'); }
    hide() { this.visible = false; this.emit('hide'); }
    destroy() { this.destroyed = true; this.visible = false; this.emit('closed'); }
  }

  const image = (width = area.width, height = area.height) => ({
    getSize: () => ({width, height}), isEmpty: () => false,
    crop: size => image(size.width, size.height),
    resize: size => image(size.width, size.height ?? height), toPNG: () => null, toBitmap: () => null
  });
  const electron = {
    BrowserWindow: MockWindow,
    ipcMain: {
      handle: (channel, handler) => handlers.set(channel, handler),
      removeHandler: channel => handlers.delete(channel)
    },
    screen: {getDisplayMatching: () => display, getPrimaryDisplay: () => display},
    nativeImage: {createFromPath: () => image()},
    desktopCapturer: {getSources: async () => [{display_id: display.id, thumbnail: image()}]}
  };
  const dependencies = {
    '../services/hex-card-matcher.mjs': {
      loadAugmentTemplates: async () => [],
      quickDetectHexCards: () => ({visible: true}),
      detectAugmentOffersFromOcrLines: () => ({
        visible: true, geometry: null,
        slots: [20001, 20002, 20003].map((id, slot) => ({slot, id, name: 'Augment ' + id, ocrScore: 1}))
      })
    },
    '../services/hex-card-ocr.mjs': {createPersistentOcrWorker: () => ({recognizeLines: async () => []})},
    '../src/core/hex-augment-tiers.mjs': {buildHexOwnedEquipmentPlan, evaluateHexOffers},
    '../src/core/hex-auto-session.mjs': {createHexAutoSession},
    '../src/core/hex-hud-layout.mjs': {computeHexHudBounds},
    '../src/hex-overlay.mjs': {hexOverlayState}
  };
  const module = {exports: {}};
  const scannerUrl = new URL('../electron/hex-card-scanner.cjs', import.meta.url);
  const require = createRequire(scannerUrl);
  const code = (await fs.readFile(scannerUrl, 'utf8')).replaceAll('import(', 'importDependency(');
  vm.runInNewContext(code, {
    module, require: name => name === 'electron' ? electron : require(name),
    importDependency: async name => dependencies[name],
    setTimeout: () => ({}), clearTimeout() {}, setInterval: () => ({}), clearInterval() {}
  });
  const scanner = module.exports({
    root: process.cwd(), getData: () => data, getHero: () => 'Ahri', getOwned: () => [1156],
    getLiveInventory: () => inventory, getGameBounds: () => area, isQuitting: () => false,
    onResult: result => results.push(result), diagnostic: message => diagnostics.push(message)
  });
  t.after(() => scanner.destroy());
  scanner.setContext({active: true, foreground: true, hero: 'Ahri', gameId: '321'});
  await scanner.syncHud();

  const sender = win => ({sender: win.webContents, senderFrame: win.webContents.mainFrame});
  return {
    scanner, results, diagnostics, handlers, sender,
    hud: windows.find(win => win.path.endsWith('hex-hud.html')),
    overlay: () => windows.findLast(win => win.path.endsWith('hex-scan.html')),
    setInventory(value) { inventory = value; },
    call: (win, channel, ...args) => handlers.get(channel)(sender(win), ...args)
  };
}

test('Hex scan overrides validate the sender and catalog, recompute the verdict and publish live corrections', async t => {
  const f = await hexScannerFixture(t);
  const initial = await f.scanner.scan();
  assert.equal(initial.error, undefined);
  assert.ok(Number.isSafeInteger(initial.offerRevision));
  const overlay = f.overlay();
  overlay.emit('ready-to-show');
  const correct = (win, ...args) => f.call(win, 'hex-scan-override', ...args);
  const correction = {slot: 0, id: 20004, offerRevision: initial.offerRevision};
  assert.equal(correct(overlay), initial);
  assert.equal(correct(overlay, {slot: 0, id: 20004}), null);
  assert.equal(correct(f.hud, correction), null);
  const subframe = {...f.sender(overlay), senderFrame: {}};
  assert.equal(f.handlers.get('hex-scan-override')(subframe, correction), null);
  assert.equal(correct(overlay, null), null);
  for (const invalid of [{...correction, slot: 3}, {...correction, slot: 0.5},
    {...correction, id: '20004'}, {...correction, id: 20005}, {...correction, id: 99999}]) {
    assert.equal(correct(overlay, invalid), null);
  }
  assert.equal(overlay.messages.length, 1);
  assert.deepEqual(f.results, [initial]);

  const oldLayout=overlay.messages.at(-1).payload.layoutVersion;
  const updated = correct(overlay, correction);
  assert.ok(updated, 'an enabled catalog entry can correct a detected slot');
  assert.deepEqual({...updated.slots[0]}, {slot: 0, id: 20004, name: 'Augment 20004', confidence: 1, manualOverride: true});
  assert.deepEqual(Array.from(updated.slots, slot => slot.id), [20004, 20002, 20003]);
  assert.equal(initial.slots[0].id, 20001);
  assert.deepEqual([...updated.changedSlots], [0]);
  assert.deepEqual(Array.from(updated.verdict.cards, card => card.id), [20004, 20002, 20003]);
  assert.equal(updated.verdict.bestId, 20004);
  assert.equal(updated.verdict.cards[0].nextItemHint.id, 4646);
  assert.equal(correct(overlay), updated);
  assert.equal(f.results.at(-1), updated);
  assert.equal(f.results.length, 2);
  assert.equal(overlay.messages.at(-1).channel, 'hex-scan-update');
  assert.equal(overlay.messages.at(-1).payload.verdict.bestId, 20004);
  assert.equal(overlay.messages.at(-1).payload.offerRevision, initial.offerRevision);
  const correctedLayout=overlay.messages.at(-1).payload.layoutVersion;
  assert.notEqual(correctedLayout,oldLayout);
  assert.equal(f.call(overlay,'hex-scan-bootstrap').layoutVersion,correctedLayout);
  assert.equal(f.call(overlay,'hex-scan-regions',[],{offerRevision:initial.offerRevision,layoutVersion:oldLayout,scale:1}),false);
  assert.equal(await f.call(overlay,'hex-scan-pick',20002,oldLayout),false,'A still-offered card cannot act through old correction geometry');

  const next = await f.scanner.scan();
  assert.equal(f.overlay(), overlay);
  assert.equal(next.offerRevision, initial.offerRevision + 1);
  const messageCount = overlay.messages.length;
  assert.equal(correct(overlay, correction), null);
  assert.equal(overlay.messages.length, messageCount);
  assert.equal(f.results.at(-1), next);
  assert.equal(correct(overlay), next);
  assert.ok(correct(overlay, {...correction, offerRevision: next.offerRevision}).slots[0].manualOverride);

  const screenshot = await f.scanner.scan({imagePath: 'mock-screenshot.png'});
  assert.equal(screenshot.diagnosticOnly, true);
  const diagnosticOverlay = f.overlay();
  diagnosticOverlay.emit('ready-to-show');
  const resultCount = f.results.length;
  const diagnosticCorrection = {...correction, offerRevision: screenshot.offerRevision};
  assert.equal(correct(overlay, diagnosticCorrection), null);
  assert.ok(correct(diagnosticOverlay, diagnosticCorrection).slots[0].manualOverride);
  assert.equal(diagnosticOverlay.messages.at(-1).channel, 'hex-scan-update');
  assert.equal(diagnosticOverlay.messages.at(-1).payload.diagnosticOnly, true);
  assert.equal(f.results.length, resultCount);
  assert.deepEqual(f.diagnostics, []);
});

test('Hex HUD and scan hints refresh on inventory changes and label unconfirmed inventory as a first item reference', async t => {
  const f = await hexScannerFixture(t);
  const {hud, scanner} = f;
  hud.emit('ready-to-show');
  const initial = await scanner.scan();
  assert.equal(initial.error, undefined);
  const overlay = f.overlay();
  overlay.emit('ready-to-show');
  const getHud = () => f.call(hud, 'hex-hud-bootstrap');
  const initialHud = getHud();
  assert.equal(initialHud.inventoryKnown, true);
  assert.equal(initialHud.nextItem.id, 3157);
  assert.equal(initial.verdict.cards[0].nextItemHint.id, 4646);

  f.setInventory([]);
  await scanner.syncHud();
  const emptyBagHud = getHud();
  assert.equal(emptyBagHud.inventoryKnown, true);
  assert.equal(emptyBagHud.nextItem.id, 3089);
  assert.equal(overlay.messages.length, 2);
  assert.equal(overlay.messages.at(-1).channel, 'hex-scan-update');
  assert.equal(overlay.messages.at(-1).payload.verdict.cards[0].nextItemHint.id, 3089);

  f.setInventory({inventory: [{id: 9000, count: 1}], inventoryKnown: false});
  await scanner.syncHud();
  const unknownHud = getHud();
  assert.equal(unknownHud.inventoryKnown, false);
  assert.equal(unknownHud.nextItem.id, 3089);
  const messageCounts = [hud.messages.length, overlay.messages.length];
  f.setInventory(null);
  await scanner.syncHud();
  assert.deepEqual([hud.messages.length, overlay.messages.length], messageCounts);

  let render;
  const augments = {scrollTop: 0, getBoundingClientRect: () => ({})};
  const root = {innerHTML: '', querySelector: () => augments, querySelectorAll: () => [], addEventListener() {}};
  const hexHud = {bootstrap: async () => null, onUpdate: handler => { render = handler; }, regions: async () => {}};
  const renderer = await fs.readFile(new URL('../src/hex-hud.mjs', import.meta.url), 'utf8');
  vm.runInNewContext(renderer.replace(/^import .+\r?\n/gm, ''), {
    e: escapeHtml, applyPresentation() {}, document: {getElementById: () => root}, window: {hexHud, addEventListener() {}}
  });
  await Promise.resolve();
  render(emptyBagHud);
  assert.match(root.innerHTML, /<span>下一件推荐<\/span>/);
  render(unknownHud);
  assert.match(root.innerHTML, /<span>首件参考<\/span>/);
  assert.doesNotMatch(root.innerHTML, /下一件推荐/);
  assert.deepEqual(f.diagnostics, []);
});
