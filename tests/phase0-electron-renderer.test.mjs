import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {EventEmitter} from 'node:events';
import vm from 'node:vm';
import {escape as escapeHtml,button,gameDescription} from '../src/ui.mjs';
import {ongoingGameView} from '../src/ongoing-game-view.mjs';
import {ongoingTooltipView} from '../src/ongoing-game-hover.mjs';
import {matchHistoryToolsView,privateHistoryState} from '../src/match-history-tools-view.mjs';
import {createHistoryController} from '../src/match-history-controller.mjs';
import {roomPanel,roomConfigurationDialog,roomMissingConfigurationDialog,roomPreparationFileDialog} from '../src/room-view.mjs';
import {roomBallotView} from '../src/room-ballot-view.mjs';
import {proposalKey} from '../src/core/room.mjs';
import {holdRenderDuringPointer} from '../src/pointer-render.mjs';
import {loadoutSelector,runeSelector,skillSelector} from '../src/build-options-view.mjs';
import {companionPlanView,companionView} from '../src/companion-view.mjs';
import {getBuild} from '../src/core/builds.mjs';
import {createSlots} from '../src/core/recommend.mjs';
import {THEMES,themeVariables} from '../src/core/themes.mjs';
import {computeHexHudBounds} from '../src/core/hex-hud-layout.mjs';

const require = createRequire(import.meta.url);
const source = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
function section(code, start, end) {
  const from = code.indexOf(start);
  const to = code.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to >= 0, `Expected source boundaries ${start} and ${end}`);
  return code.slice(from, to);
}

// MAIN PROCESS TESTS

const mainProcessSource = source('electron/main.cjs');
const mainProcessTurn = () => new Promise(resolve => setImmediate(resolve));

test('main native dialogs prefer the visible invoking window and safely fall back', () => {
  const {createDialogHelpers} = require('../electron/kernel/ipc-guard.cjs');
  const calls = [], options = {title: 'Mock file picker'};
  const dialog = {
    showOpenDialog: (...args) => calls.push(['open', ...args]),
    showSaveDialog: (...args) => calls.push(['save', ...args])
  };
  const visible = () => ({isDestroyed: () => false, isVisible: () => true});
  const main = visible(), companion = visible();
  const hidden = {isDestroyed: () => false, isVisible: () => false};
  const destroyed = {isDestroyed: () => true, isVisible: () => assert.fail('queried a destroyed window')};
  let win = main;
  const {openDialog, saveDialog} = createDialogHelpers({dialog, getMainWindow: () => win});
  openDialog(options, companion);
  saveDialog(options, hidden);
  win = hidden;
  openDialog(options, destroyed);
  win = destroyed;
  saveDialog(options);
  win = null;
  openDialog(options, companion);
  assert.deepEqual(calls, [['open', companion, options], ['save', main, options], ['open', options], ['save', options], ['open', companion, options]]);
  assert.equal((mainProcessSource.match(/dialog\.show(?:Open|Save)Dialog\(/g) || []).length, 0, 'main.cjs delegates all native dialogs through electron/kernel/ipc-guard.cjs');
});

test('main scan IPC accepts only a picker-selected file and diagnostic or stale results leave round options intact', async () => {
  const {createHexRoundStore} = await import('../src/core/hex-round.mjs');
  const {publicClientGameId} = await import('../src/core/draft.mjs');
  const data = {
    patch: '16.21', version: '16.21.1',
    sources: {augmentDescriptions: 'https://raw.communitydragon.org/16.21/game/maps/modespecificdata/kiwi.bin.json'},
    champions: [{id: 'Ashe'}], augments: [1002, 1047, 1048].map(id => ({id}))
  };
  const active = {connected: true, phase: 'InProgress', mode: 'hex', gameId: '100', hero: 'Ashe'};
  const hexRounds = createHexRoundStore({newToken: () => 'test-round'});
  hexRounds.observe(active, data);
  hexRounds.replaceOptions('Ashe', [1002], data);
  const before = hexRounds.snapshot();
  const scans = [], publications = [], handlers = new Map(), window = {};
  let scanner, dialogResult = {canceled: false, filePaths: ['mock-selected.png']}, ids = [1047, 1048];
  let publishedRounds = 0, guideSyncs = 0;
  const context = vm.createContext({
    hexRounds, data, publicClientGameId, latestClient: {...active, game: {gameId: '100'}}, getPresentation: () => ({}),
    root: '.', diagnostic() {},
    resolveActiveHexHero: () => 'Ashe', isQuitting: () => false,
    publishHexRound: () => { publishedRounds++; },
    syncHexGuide: async () => { guideSyncs++; },
    publishWindows: (channel, result) => publications.push([channel, result]),
    openDialog: async (_options, parent) => { assert.equal(parent, window); return dialogResult; },
    require: name => settings => {
      assert.equal(name, './hex-card-scanner.cjs');
      scanner = settings;
      return {
        async scan(options) {
          scans.push(options);
          const result = {hero: options.hero, diagnosticOnly: options.diagnosticOnly, gameId: '100', slots: ids.map(id => ({id}))};
          settings.onResult(result);
          return result;
        }
      };
    },
    guard: (name, handler, withContext) => handlers.set(name, (...args) => handler(...args, ...(withContext ? [{window}] : [])))
  });
  const scan = section(mainProcessSource, ' const syncScannedHexOffers=', " guide=require('./guide-window.cjs')");
  const scanIpc = section(mainProcessSource, " hexScanner=require('./hex-card-scanner.cjs')", ' diagnostic(`loaded data');
  vm.runInContext('let hexScanner;\n' + scan + scanIpc, context);

  const diagnose = handlers.get('hex-scan-file');
  await diagnose({hero: 'Ashe', imagePath: 'mock-unselected.png', diagnosticOnly: false});
  assert.equal(scans[0].imagePath, 'mock-selected.png');
  assert.equal(scans[0].diagnosticOnly, true);
  assert.deepEqual(hexRounds.snapshot(), before);
  assert.equal(publishedRounds, 0);
  assert.equal(publications[0][0], 'hex-scan-result');
  dialogResult = {canceled: true, filePaths: []};
  assert.equal(await diagnose({hero: 'Ashe'}), null);
  assert.equal(scans.length, 1);

  scanner.onResult({hero: 'Ashe', gameId: '99', slots: [{id: 1047}]});
  assert.deepEqual(hexRounds.snapshot(), before);
  const capture = handlers.get('hex-scan');
  await capture({hero: 'Ashe', imagePath: 'mock-unselected.png', diagnosticOnly: true, show: false});
  assert.equal(scans[1].imagePath, null);
  assert.equal(scans[1].diagnosticOnly, false);
  assert.equal(scans[1].show, false);
  const accepted = hexRounds.snapshot();
  assert.deepEqual(accepted.live.options, ids);
  assert.equal(accepted.revision, before.revision + 1, 'Both offers committed in one revision');
  assert.equal(accepted.live.context, before.live.context);
  assert.deepEqual([publishedRounds, guideSyncs], [1, 1]);
  ids = [1047, 799999];
  await capture({hero: 'Ashe'});
  assert.deepEqual(hexRounds.snapshot(), accepted, 'One invalid offer cannot partially replace the round');
  assert.deepEqual([publishedRounds, guideSyncs], [1, 1]);
});

test('main saves the HUD position in both guide states and republishes changes to the scan position', async () => {
  const guideCore = await import('../src/core/guide.mjs');
  const {defaultState, validateState} = await import('../services/storage.mjs');
  const selection = {id: 'Ashe', role: 'bottom', mode: 'hex'};
  const economy = {x: 18, y: 54}, routes = {x: 200, y: 16}, offset = {x: -30, y: 310};
  const state = defaultState();
  state.guide = {...guideCore.selectGuide(null, {id: 'Lux', role: 'mid', mode: 'rift'}), hexWindows: {economy}};
  const liveGuide = {...guideCore.selectGuide(null, selection), liveOnly: true, hexWindows: {routes}, completedItems: ['3006']};
  let setup, scanner, moves = 0, resets = 0;
  const context = vm.createContext({
    root: '.', guideCore, state, liveOnlyGuide: liveGuide, data: {champions: [{id: 'Ashe'}], buildSource: state.preferences.buildSource},
    actualGuideSelection: () => null, resolveActiveHexHero: () => 'Ashe', normalizeBuildSource: value => value,
    storage: {saveState: async (_root, snapshot) => validateState(snapshot)}, storeRoot: '.', saveTask: Promise.resolve(),
    structuredClone, stateRevision: 0, publishWindows() {}, roomUsagePublisher: null, postgameLifecycle: null,
    getGuideModel() {}, getGuideReferenceRevision() {}, resetHexGuideRound() {}, setPresentation() {}, getPresentation() {}, diagnostic() {},
    require: name => options => {
      if (name === './guide-window.cjs') { setup = options; return {}; }
      assert.equal(name, './hex-card-scanner.cjs');
      scanner = options;
      return {publishPresentation() { moves++; }, resetHudPlacement: recover => { resets++; return recover(); }};
    }
  });
  vm.runInContext(section(mainProcessSource, 'let synchronizeSavedState=', 'app.setName(') +
    section(mainProcessSource, ' const guideFeatureSignature=', ' const {createPairStatisticsCache}') +
    section(mainProcessSource, ' const withHudOffset=', " guard('hex-scan',"), context);

  assert.equal(scanner.getScanPosition(), 'bottom');
  await scanner.onSaveHudOffset(offset);
  assert.deepEqual(structuredClone(context.state.guide.hexWindows), {economy, hud: offset});
  assert.equal(context.state.guide.selection.id, 'Lux');
  assert.deepEqual(structuredClone(setup.getState().hexWindows), {routes, hud: offset});
  assert.deepEqual(scanner.getHudOffset(), offset);
  assert.equal(moves, 0);
  await context.saveCurrentState(current => ({...current, preferences: {...current.preferences, guideHexScanPosition: 'top'}}));
  assert.equal(scanner.getScanPosition(), 'top');
  assert.equal(moves, 1);

  const result = await setup.resetHexHudPlacement(async () => {
    const live = setup.getState();
    await setup.setState({...live, hexWindows: undefined}, live);
    return 'recovered';
  });
  assert.equal(result, 'recovered');
  assert.equal(resets, 1);
  assert.equal(scanner.getHudOffset(), null);
  assert.deepEqual(structuredClone(context.state.guide.hexWindows), {economy});
  context.state.guide = null;
  await scanner.onSaveHudOffset(offset);
  assert.deepEqual(structuredClone(context.state.guide.hexWindows), {hud: offset});
  assert.equal(context.state.guide.selection.id, selection.id);
  assert.deepEqual(context.state.guide.completedItems, []);

  context.liveOnlyGuide = context.state.guide = null;
  let resetAll;
  context.guard = (_name, handler) => { resetAll = handler; };
  context.mainPeek = {active: () => false};
  context.companion = {reset: async () => {}, layout: () => ({})};
  vm.runInContext(section(mainProcessSource, " guard('window-layout-control',", " guard('recover-guide',"), context);
  await resetAll('reset-all', {surface: 'main'});
  assert.equal(resets, 2, 'Reset All cancels a first drag even before a guide has been saved');
});

test('fresh Hex scanner context reaches OCR while guide projection is waiting on a save', async () => {
  const pending = Promise.withResolvers(), scannerUpdates = [];
  let projecting = false, revision = 0, selectedHero = 'Ashe';
  const client = (gameId, hero) => ({connected: true, phase: 'InProgress', mode: {id: 'hex'}, game: {gameId}, hero});
  const context = vm.createContext({
    latestClient: client('100', 'Ashe'), state: {}, data: {champions: []}, observedWindows: {game: {foreground: true}},
    latestLive: {available: true, champion: 'Ashe', mode: 'hex'},
    observedGuideLive: {available: true, champion: 'Ashe', mode: 'hex'},
    hexScanner: {setContext: value => scannerUpdates.push(value)},
    publicClientGameId: value => value.game.gameId,
    currentGame: {
      observe: value => { selectedHero = value.hero; },
      current: (_client, live) => ({id: live?.champion || selectedHero, mode: 'hex'})
    },
    hexRounds: {snapshot: () => ({revision}), observe: () => { revision++; }},
    publishHexRound() {}, syncHexGuide: () => { projecting = true; return pending.promise; },
    clientPlaying: () => true, readClientStatus: async () => client('101', 'Lux')
  });
  const scanner = section(mainProcessSource, ' const activeHexLive=', ' const resolveActiveHexHero=') +
    section(mainProcessSource, ' const syncHexScannerContext=', ' const syncScannedHexOffers=');
  const observer = section(mainProcessSource, ' const observeHexRound=', ' const reconcileKnownGuide=');
  const firstStatusRead = section(mainProcessSource, 'const previousClient=latestClient,previousPhase=', '   // Reading public client data');
  const {observe, read} = vm.runInContext(scanner + observer + '({observe:observeHexRound,read:async()=>{' + firstStatusRead + '}})', context);
  const projection = observe();
  assert.equal(scannerUpdates.at(-1).hero, 'Ashe');
  assert.equal(projecting, true);
  await read();
  assert.equal(context.latestLive, null);
  assert.equal(scannerUpdates.at(-1).hero, 'Lux');
  assert.equal(scannerUpdates.at(-1).gameId, '101');
  const liveUpdate = observe();
  assert.equal(scannerUpdates.at(-1).gameId, '101');
  pending.resolve();
  await Promise.all([projection, liveUpdate]);
});

test('all six optional main feeds share the idle gate and flush after primary activation', async () => {
  const {createOptionalFeedCoordinator} = require('../electron/kernel/optional-feeds.cjs');
  const factoryNames = ['createHexRankingsCache', 'createHexItemsFeedSync', 'createCommunityRadarFeedSync',
    'createPairsFeedSync', 'createAbilitiesFeedSync', 'createExtraBuildsFeedSync'];
  const gates = [], events = [];
  const primary = Promise.withResolvers();
  const state = {feedIdle: false, updating: false, applyingRunes: false, importingItemSet: false, mutating: false};
  const canActivateOptionalFeed = () => state.feedIdle && !state.updating && !state.applyingRunes && !state.importingItemSet && !state.mutating;
  const factories = Object.fromEntries(factoryNames.map(name => [name, ({canActivate}) => {
    gates.push(canActivate);
    return {flushPending: async () => { if (canActivate()) events.push(name); }};
  }]));
  const {dataFeed} = createOptionalFeedCoordinator({
    dataRoot: 'mock-profile/data',
    getData: () => ({}),
    canActivate: canActivateOptionalFeed,
    publishData() {},
    factories,
    generation: {activate: () => { events.push('generation'); return primary.promise; }, hasAccepted: () => false, summary: () => ({phase: 'idle'})},
    legacyFeed: {activate: () => events.push('legacy')},
    communityFeed: {activate: () => events.push('community')},
  });
  assert.equal(gates.length, 6);
  assert.ok(gates.every(gate => gate === canActivateOptionalFeed));
  assert.equal(canActivateOptionalFeed(), false);
  state.feedIdle = true;
  for (const busy of ['updating', 'applyingRunes', 'importingItemSet', 'mutating']) {
    state[busy] = true;
    assert.equal(canActivateOptionalFeed(), false, busy);
    state[busy] = false;
  }
  const activation = dataFeed.activate();
  assert.deepEqual(events, ['generation']);
  primary.resolve(false);
  await activation;
  assert.deepEqual(events.slice(0, 3), ['generation', 'legacy', 'community']);
  assert.deepEqual(new Set(events.slice(3)), new Set(factoryNames));
  assert.match(source('electron/main.cjs'), /const canActivateOptionalFeed=\(\)=>observeSignedFeedPhase\.current\(\)\&\&!updating&&!applyingRunes&&!importingItemSet&&!catalogStore\.isMutating\(\);/);
});

test('cancel preselection supersedes stage requests awaiting status or the save queue', async () => {
  for (const stageWaitingOn of ['status', 'save queue']) {
    const blocked = Promise.withResolvers(), requests = new Map();
    const context = vm.createContext({
      structuredClone, storeRoot: 'mock-profile', storage: {saveState: async () => {}},
      saveTask: stageWaitingOn === 'save queue' ? blocked.promise : Promise.resolve(),
      state: {preferences: {}, draft: {slots: [], preselection: {role: 'mid', champion: 'Ashe'}}},
      stateRevision: 0, selectionWriteRevision: 0, data: {champions: [{id: 'Lux'}]},
      latestClient: {connected: true, phase: 'Lobby'},
      validatePregameIntent: value => value, normalizeBuildSource: value => value, noteWindowSource() {},
      status: async () => { if (stageWaitingOn === 'status') await blocked.promise; },
      pregamePhase: phase => phase === 'Lobby', stagedPartyIdentity: () => 'current-party',
      synchronizeSavedState() {}, observeRoomPreferences() {}, publishWindows() {},
      guard: (name, handler) => requests.set(name, handler)
    });
    const save = section(mainProcessSource, 'function saveCurrentState(', "app.setName(");
    const guards = section(mainProcessSource, " guard('stage-selection',", " guard('authorize-client',");
    vm.runInContext('let stagedSelectionParty, stagedSourceBinding;\n' + save + guards, context);
    const cancel = requests.get('cancel-preselection');
    if (stageWaitingOn === 'status') await cancel({champion: 'Other'});
    assert.equal(context.state.draft.preselection.champion, 'Ashe');
    const stage = requests.get('stage-selection')({role: 'mid', champion: 'Lux'}, {sender: {}});
    const rejected = assert.rejects(stage, /选人或组队已变化/);
    await mainProcessTurn();
    const cancelling = cancel({champion: 'Ashe'});
    blocked.resolve();
    await Promise.all([rejected, cancelling]);
    assert.equal(context.state.draft.preselection.champion, null);
    assert.equal(context.state.draft.preselection.role, 'mid');
  }
});

test('a rejected lobby change preserves the saved preselection and both of its bindings', async () => {
  const requests = new Map(), firstWindow = {}, secondWindow = {};
  let party = 'lobby-a', failWrite = false;
  const context = vm.createContext({
    structuredClone, storeRoot: 'mock-profile', saveTask: Promise.resolve(),
    storage: {async saveState() { if (failWrite) throw Error('fixture write failed'); }},
    state: {preferences: {}, draft: {slots: []}}, stateRevision: 0, selectionWriteRevision: 0,
    stagedSelectionParty: '', stagedSourceBinding: null, latestClient: {connected: true, phase: 'Lobby'},
    data: {champions: [{id: 'Ashe'}, {id: 'Lux'}]}, pregamePhase: phase => phase === 'Lobby',
    stagedPartyIdentity: () => party, validatePregameIntent: value => value, normalizeBuildSource: value => value,
    noteWindowSource: sender => sender, sourceBindingCurrent: () => true, status: async () => {},
    partyRangeCount: () => 2, partyRangeMode: () => 'auto', reconcilePartyRange: slots => slots, validPartyCount: () => false,
    synchronizeSavedState() {}, observeRoomPreferences() {}, publishWindows() {},
    guard: (name, handler) => requests.set(name, handler),
  });
  vm.runInContext(section(mainProcessSource, 'function saveCurrentState(', 'app.setName(') +
    section(mainProcessSource, " guard('stage-selection',", " guard('cancel-preselection',"), context);
  const stage = requests.get('stage-selection');
  await stage({role: 'bottom', champion: 'Ashe'}, {sender: firstWindow});
  party = 'lobby-b';
  for (const failure of ['validation', 'storage']) {
    failWrite = failure === 'storage';
    const intent = {role: 'mid', champion: 'Lux', ...(failWrite ? {} : {catalogChoiceToken: 'obsolete'})};
    await assert.rejects(stage(intent, {sender: secondWindow}), failWrite ? /fixture write failed/ : /预选组合已变化/);
    assert.equal(context.state.draft.preselection.champion, 'Ashe');
    assert.equal(context.stagedSelectionParty, 'lobby-a');
    assert.equal(context.stagedSourceBinding, firstWindow);
  }
  failWrite = false;
  await stage({role: 'mid', champion: 'Lux'}, {sender: secondWindow});
  assert.equal(context.state.draft.preselection.champion, 'Lux');
  assert.equal(context.stagedSelectionParty, 'lobby-b');
  assert.equal(context.stagedSourceBinding, secondWindow);
});

test('room sessions guard same-room rejoins and strip renderer binding metadata', async () => {
  const {autoRoomDecision, decorateAutoRoom, AUTO_ROOM_PHASES} = await import('../src/core/room-auto.mjs');
  const ballotRules = await import('../src/core/room.mjs');
  const proposal = {lineup: [{role: 'mid', champion: 'Ahri'}], mode: 'rift'};
  const accepted = {key: proposalKey(proposal), role: 'mid'};
  const handlers = new Map(), published = [], updates = [];
  let room = {mode: 'idle', members: []}, loadingBallotRules;
  const snapshot = () => structuredClone(room);
  const createRoomService = ({onUpdate}) => {
    const enter = async (mode, id = '123456') => {
      room = {mode, room: id, link: 'connected', ballots: true, adoptions: true,
        members: [{nick: 'Peer', share: {ballot: {version: 1, proposal, vote: null}}}]};
      onUpdate(snapshot());
      return snapshot();
    };
    return {host: () => enter('host'), join: () => enter('client'), relay: value => enter('client', value.room),
      snapshot, leave: () => { room = {mode: 'idle', members: []}; onUpdate(snapshot()); }, clearBallot() {}};
  };
  const {createRequire} = await import('node:module');
  const {createRoomCoordinator} = createRequire(import.meta.url)('../electron/kernel/room-coordinator.cjs');
  const state = {preferences: {roomNick: 'Mock', roomAuto: false}};
  let latestClient = null;
  const coordinator = createRoomCoordinator({
    guard: (name, handler) => handlers.set(name, handler),
    createRoomService,
    sanitizeNick: value => value ?? '',
    initialRelayUrl: () => 'mock-relay',
    deriveAutoRoom: async key => ({code: key.endsWith('one') ? '123456' : '654321', pin: '000001'}),
    autoRoomNick: ({savedNick}) => savedNick,
    autoRoomDecision,
    decorateAutoRoom,
    autoRoomPhases: AUTO_ROOM_PHASES,
    autoRetryMs: 60000,
    loadBallotRules: () => loadingBallotRules?.promise || Promise.resolve(ballotRules),
    getState: () => state,
    getLatestClient: () => latestClient,
    getSaveTask: () => Promise.resolve(),
    saveCurrentState: async () => {},
    refreshStatus: async () => latestClient,
    getRoomUsagePublisher: () => ({publish: value => { published.push(value); return snapshot(); }, sync() {}}),
    publishRoomUpdate: value => updates.push(value),
  });
  const host = await handlers.get('room-host')('Mock'), publish = handlers.get('room-publish'), leave = handlers.get('room-leave');
  leave();
  const joined = await handlers.get('room-join')({}, 'Mock');
  assert.equal(joined.room, host.room);
  assert.ok(joined.sessionGen > host.sessionGen);
  assert.throws(() => publish({sessionGen: host.sessionGen}), /房间已切换/);
  assert.throws(() => publish({sessionGen: joined.sessionGen, roomId: '654321'}), /房间已切换/);
  assert.equal(published.length, 0);
  publish({sessionGen: joined.sessionGen, roomId: joined.room, lineup: []});
  assert.deepEqual(Object.keys(published[0]), ['lineup']);
  const ballot = handlers.get('room-ballot');
  const confirm = ({room, sessionGen}) => ballot({version: 1, accepted, roomId: room, sessionGen});
  await assert.rejects(confirm(host), /房间.*已变化/);
  await assert.rejects(confirm({...joined, room: '654321'}), /房间.*已变化/);
  loadingBallotRules = Promise.withResolvers();
  const pending = confirm(joined);
  leave();
  const rejoined = await handlers.get('room-join')({}, 'Mock');
  assert.equal(rejoined.room, joined.room);
  assert.ok(rejoined.sessionGen > joined.sessionGen);
  loadingBallotRules.resolve(ballotRules);
  await assert.rejects(pending, /房间.*已变化/);
  assert.equal(published.length, 1);
  for (const args of [{roomId: rejoined.room, sessionGen: rejoined.sessionGen}, {}]) {
    await ballot({version: 1, accepted, ...args});
    const shared = structuredClone(published.at(-1));
    assert.deepEqual(shared.ballot.accepted, accepted);
    for (const payload of [shared, shared.ballot, shared.ballot.accepted]) {
      assert.ok(!Object.hasOwn(payload, 'roomId') && !Object.hasOwn(payload, 'sessionGen'));
    }
  }
  leave();
  const relay = await handlers.get('room-relay')({room: rejoined.room}, 'Mock');
  assert.ok(relay.sessionGen > rejoined.sessionGen);
  leave();
  state.preferences.roomAuto = true;
  latestClient = {connected: true, phase: 'Lobby', party: {key: 'party-one', lobbyCount: 2}};
  await coordinator.queueRoomAuto();
  const firstAuto = updates.at(-1);
  assert.ok(firstAuto.auto && firstAuto.sessionGen > relay.sessionGen);
  latestClient.party.key = 'party-two';
  await coordinator.queueRoomAuto();
  const nextAuto = updates.at(-1);
  assert.equal(nextAuto.room, '654321');
  assert.ok(nextAuto.sessionGen > firstAuto.sessionGen);
  assert.throws(() => publish({sessionGen: firstAuto.sessionGen}), /房间已切换/);
  state.preferences.roomAuto = false;
  coordinator.closeAutoRoomIfRevoked();
  assert.throws(() => publish({sessionGen: nextAuto.sessionGen}), /房间已切换/);
});

test('forced live polls serialize after shared work and guide opening catches live read errors', async () => {
  const requests = [], handlers = new Map(), diagnostics = [];
  const latestClient = {connected: true, phase: 'InProgress', game: {gameId: '100'}};
  const context = vm.createContext({
    latestClient, publicClientGameId: client => client.game.gameId, liveTask: null,
    observedGuideActive: false, gameWindowRevision: 0, latestLive: null, data: {champions: []},
    state: {preferences: {autoLive: true}}, guideRevision: 1,
    clientPlaying: () => true,
    guide: {show: () => ({}), isVisible: () => true, needsAutoShow: () => false, publish() {}},
    liveService: {liveSnapshot: () => {
      const gate = Promise.withResolvers();
      requests.push(gate);
      return gate.promise;
    }},
    syncLiveOnlyGuide() {}, observeHexRound: async () => {}, prepareCurrentGuide: async () => false,
    reconcileKnownGuide: () => ({changed: false}), diagnostic: message => diagnostics.push(message),
    guard: (name, handler) => handlers.set(name, handler)
  });
  const poll = vm.runInContext(section(mainProcessSource, ' const pollLive=', ' const observeGameWindow=') + 'pollLive', context);
  const first = poll(true), second = poll(true), third = poll(true), shared = poll();
  assert.equal(requests.length, 1);
  requests[0].resolve({available: false});
  await first;
  await shared;
  assert.equal(requests.length, 2);
  requests[1].resolve({available: false});
  await second;
  assert.equal(requests.length, 3);
  requests[2].resolve({available: false});
  await third;
  assert.equal(context.liveTask, null);

  vm.runInContext(section(mainProcessSource, " guard('open-guide',", " guard('update-guide',"), context);
  await handlers.get('open-guide')();
  assert.equal(requests.length, 4);
  requests[3].reject(Error('mock live read failed'));
  await mainProcessTurn();
  assert.deepEqual(diagnostics, ['open-guide live refresh failed']);
});

test('committed preference changes refresh the open postgame privacy view only on streamer toggles', async () => {
  const observed = [];
  const context = vm.createContext({
    state: {preferences: {ongoing: {streamer: false}}}, data: {}, latestLive: null,
    normalizeBuildSource: value => value, guide: null, roomUsagePublisher: null, postgameLifecycle: null,
    structuredClone, stateRevision: 0, saveTask: Promise.resolve(), storeRoot: 'mock-profile',
    storage: {saveState: async () => {}}, observeRoomPreferences() {}, publishWindows() {},
    synchronizeSavedState: null, postgame: {refreshPrivacy: () => observed.push(context.state.preferences.ongoing.streamer)}
  });
  const save = section(mainProcessSource, 'function saveCurrentState(', "app.setName(");
  const synchronize = section(mainProcessSource, ' const guideFeatureSignature=', ' const {createPairStatisticsCache}');
  const saveCurrentState = vm.runInContext(save + synchronize + 'saveCurrentState', context);
  await saveCurrentState(state => { state.preferences.ongoing.streamer = true; return state; });
  await saveCurrentState(state => state);
  await saveCurrentState(state => { state.preferences.ongoing.streamer = false; return state; });
  assert.deepEqual(observed, [true, false]);
  assert.match(mainProcessSource, /isStreamer:\(\)=>state\.preferences\?\.ongoing\?\.streamer===true/);
});

// WINDOWS TESTS

test('Wave 2 public events attribute Voidgrub kills and retire their countdown', async () => {
  const {sanitizePublicEvents} = await import('../services/live-events.mjs');
  const {OBJECTIVE_RULES, objectiveRhythm} = await import('../src/core/live-rhythm.mjs');
  const own = {riotId: 'test-ally', team: 'ORDER'};
  const enemy = {riotId: 'test-enemy', team: 'CHAOS'};
  const start = {EventID: 0, EventName: 'GameStart', EventTime: 0};
  const kills = [own, enemy].map(({riotId}, index) => ({
    EventID: index + 1, EventName: 'HordeKill', EventTime: 500 + index,
    KillerName: riotId, DragonType: 'Fire'
  }));
  const rhythm = events => objectiveRhythm({
    live: {matched: true, gameTime: 550, mapId: 11, queueId: 420, objectives: sanitizePublicEvents({Events: events}, [own, enemy], own, 550)},
    patch: OBJECTIVE_RULES.patch
  });
  assert.deepEqual(sanitizePublicEvents({Events: [start, ...kills]}, [own, enemy], own, 550), {
    available: true, historyComplete: true,
    events: [{id: 0, kind: 'GameStart', time: 0}, {id: 1, kind: 'HordeKill', time: 500, side: 'ally'}, {id: 2, kind: 'HordeKill', time: 501, side: 'enemy'}]
  });
  assert.ok(rhythm([start]).rows.some(row => row.id === 'grubs'));
  const after = rhythm([start, ...kills]);
  assert.ok(!after.rows.some(row => row.id === 'grubs'));
  assert.deepEqual(after.recent.map(row => [row.label, row.side]), [['虚空巢虫', 'enemy'], ['虚空巢虫', 'ally']]);
});

test('Wave 2 preload unsubscribes the exact preselection listener and forwards an optional expected champion', async () => {
  const calls = [], received = [];
  const ipcRenderer = Object.assign(new EventEmitter(), {invoke: async (...args) => calls.push(args)});
  let buddy;
  vm.runInNewContext(source('electron/preload.cjs'), {require: () => ({
    ipcRenderer, contextBridge: {exposeInMainWorld: (_name, value) => { buddy = value; }}
  })});
  const unsubscribe = buddy.onPreselection(value => received.push(value));
  const retained = buddy.onPreselection(() => {});
  ipcRenderer.emit('preselection-status', {}, 'staged');
  assert.equal(typeof unsubscribe, 'function');
  unsubscribe();
  assert.equal(ipcRenderer.listenerCount('preselection-status'), 1);
  ipcRenderer.emit('preselection-status', {}, 'canceled');
  assert.deepEqual(received, ['staged']);
  retained();
  await buddy.cancelPreselection();
  await buddy.cancelPreselection({champion: 'Ashe'});
  assert.deepEqual(calls, [['cancel-preselection'], ['cancel-preselection', {champion: 'Ashe'}]]);
});

function wave2WindowHarness({scaleFactor = 1, contentBoundsDelta = 0, emitBoundsMove = false} = {}) {
  const windows = [], handlers = new Map(), removed = [];
  const area = {x: 0, y: 0, width: 1280, height: 720};
  let cursor = {x: 0, y: 0};
  class Window extends EventEmitter {
    constructor({x, y, width, height, focusable}) {
      super();
      this.bounds = {x, y, width, height};
      this.focusable = focusable;
      this.visible = this.destroyed = false;
      this.messages = [];
      this.webContents = Object.assign(new EventEmitter(), {
        mainFrame: {}, setWindowOpenHandler() {}, getZoomFactor: () => 1,
        send: (channel, payload) => {
          this.messages.push({channel, payload});
          this.webContents.emit('sent', channel, payload);
        }
      });
      windows.push(this);
    }
    loadFile(path) { this.path = path; }
    setBounds(bounds) {
      const moved = this.bounds.x !== bounds.x || this.bounds.y !== bounds.y;
      this.bounds = bounds;
      if (emitBoundsMove && moved) this.emit('move');
    }
    getBounds() { return {...this.bounds}; }
    getContentBounds() {
      const {x, y, width, height} = this.bounds;
      return {x, y, width: width + contentBoundsDelta, height: height + contentBoundsDelta};
    }
    setOpacity() {}
    setAlwaysOnTop() {}
    setMinimumSize() {}
    isDestroyed() { return this.destroyed; }
    isVisible() { return this.visible; }
    isMinimized() { return false; }
    isFocused() { return false; }
    isFocusable() { return this.focusable; }
    setFocusable(focusable) { this.focusable = focusable; }
    setIgnoreMouseEvents(ignored) { this.ignored = ignored; }
    showInactive() { this.visible = true; this.emit('show'); }
    hide() { this.visible = false; this.emit('hide'); }
    destroy() { this.visible = false; this.destroyed = true; this.emit('closed'); }
  }
  const display = {id: 'display', bounds: area, workArea: area, scaleFactor};
  const screen = Object.assign(new EventEmitter(), {
    getPrimaryDisplay: () => display, getDisplayMatching: () => display,
    getCursorScreenPoint: () => cursor
  });
  const ipcMain = {
    handle(name, handler) { assert.ok(!handlers.has(name)); handlers.set(name, handler); },
    removeHandler(name) { removed.push(name); handlers.delete(name); }
  };
  const sender = win => ({sender: win.webContents, senderFrame: win.webContents.mainFrame});
  return {windows, handlers, removed, area, cursor: p => { cursor = p; }, sender,
    call: (win, channel, ...args) => handlers.get(channel)(sender(win), ...args),
    electron: {BrowserWindow: Window, ipcMain, screen}};
}

function wave2HexHarness(getPresentation, windowOptions, {realHudLayout = false, ...scannerOptions} = {}) {
  const fixture = wave2WindowHarness(windowOptions);
  const timers = new Map(), results = [], fileReads = [], picks = [];
  let recognizeLines = async () => [];
  let owned = [57], captures = 0, pointerPoll;
  const slots = [{id: 57, ocrScore: 1}, {id: 58, ocrScore: 1}, {id: 59, ocrScore: 1}];
  const image = (width = 1280, height = 720) => ({
    getSize: () => ({width, height}), isEmpty: () => false,
    crop: ({width, height}) => image(width, height),
    resize: ({width, height}) => image(width, height), toPNG: () => null, toBitmap: () => null
  });
  Object.assign(fixture.electron, {
    nativeImage: {createFromPath: path => { fileReads.push(path); return image(); }},
    desktopCapturer: {getSources: async () => { captures++; return [{display_id: 'display', thumbnail: image()}]; }}
  });
  const dependencies = {
    'hex-card-matcher.mjs': {
      loadAugmentTemplates: async () => [],
      quickDetectHexCards: () => ({visible: true}),
      detectAugmentOffersFromOcrLines: () => ({visible: true, slots, geometry: null}),
      computeBandSignature: () => 'changed', bandSignatureChanged: () => true
    },
    'hex-card-ocr.mjs': {createPersistentOcrWorker: () => ({recognizeLines: () => recognizeLines()})},
    'hex-augment-tiers.mjs': {
      evaluateHexOffers: ({offers}) => ({cards: offers.map(id => ({id}))}),
      buildHexOwnedEquipmentPlan: ({hero, owned}) => ({hero: {id: hero}, ownedAugments: owned.map(id => ({id})), items: []})
    },
    'hex-auto-session.mjs': {createHexAutoSession: () => ({
      reset() {}, snapshot: () => ({phase: 'selecting'}), onDetection: () => ({action: 'show'})
    })},
    'hex-hud-layout.mjs': {computeHexHudBounds: realHudLayout ? computeHexHudBounds : () => ({x: 0, y: 0, width: 300, height: 200})},
    'hex-overlay.mjs': {hexOverlayState: result => result}
  };
  const module = {exports: {}};
  const sandbox = {
    module, require: name => name === 'electron' ? fixture.electron : require(name),
    importTestDependency: async specifier => dependencies[specifier.split('/').at(-1)],
    setTimeout: (fn, delay) => { const token = {}; timers.set(token, {fn, delay}); return token; },
    clearTimeout: token => timers.delete(token),
    setInterval: fn => { pointerPoll = fn; return {}; },
    clearInterval: () => { pointerPoll = undefined; }
  };
  const scannerCode = source('electron/hex-card-scanner.cjs')
    .replaceAll('import(', 'importTestDependency(')
    .replace(' function destroy(){', ' globalThis.testOverlay = {showOverlay, refreshScanOwned, dropDependencies: () => { depsCache = null; }};\n function destroy(){');
  vm.runInNewContext(scannerCode, sandbox);
  const scanner = module.exports({
    root: process.cwd(), getData: () => ({version: 'test', champions: [], augments: []}),
    getHero: () => 'Ashe', getOwned: () => owned, getGameBounds: () => fixture.area, getPresentation,
    isQuitting: () => false, onResult: result => results.push(result), onPick: (...args) => picks.push(args),
    ...scannerOptions
  });
  return {...fixture, scanner, results, fileReads, picks, testOverlay: sandbox.testOverlay,
    pollPointer: () => pointerPoll(),
    captures: () => captures, setOwned: value => { owned = value; }, setRecognition: fn => { recognizeLines = fn; },
    countTimers: delay => [...timers.values()].filter(timer => timer.delay === delay).length,
    tick: delay => {
      const entry = [...timers].findLast(([, timer]) => delay === undefined || timer.delay === delay);
      assert.ok(entry, `Expected timer with delay ${delay}`);
      const [token, {fn}] = entry;
      timers.delete(token);
      return fn();
    }};
}

test('Wave 2 Hex scanner guards IPC owners, tolerates cold dependencies and removes all ten handlers', async () => {
  const f = wave2HexHarness();
  const active = {active: true, foreground: true, hero: 'Ashe', gameId: '321'};
  try {
    assert.equal(f.handlers.get('hex-scan-bootstrap')({}), null);
    f.scanner.setContext(active);
    await f.scanner.syncHud();
    const hud = f.windows.find(win => win.path.endsWith('hex-hud.html'));
    assert.equal(f.call(hud, 'hex-hud-bootstrap').hero.id, 'Ashe');
    const result = await f.scanner.scan({imagePath: 'selected-screenshot.png'});
    const win = f.windows.find(win => win.path.endsWith('hex-scan.html'));
    assert.deepEqual(f.fileReads, ['selected-screenshot.png']);
    assert.equal(result.diagnosticOnly, true);
    assert.equal(result.gameId, '321');
    const initialView=f.call(win,'hex-scan-bootstrap');
    assert.equal(initialView.offerRevision,result.offerRevision);
    assert.equal(initialView.verdict,result.verdict);
    assert.ok(Number.isSafeInteger(initialView.layoutVersion));
    assert.equal(Object.hasOwn(result,'layoutVersion'),false);
    assert.equal(f.call(win, 'hex-scan-override'), result);
    assert.equal(f.call(win, 'hex-hud-bootstrap'), null);
    for (const channel of ['hex-scan-bootstrap', 'hex-scan-close', 'hex-scan-rescan', 'hex-scan-override']) {
      const handler = f.handlers.get(channel), denied = channel.endsWith('close') ? false : null;
      assert.equal(handler(f.sender(hud)), denied);
      assert.equal(handler({sender: win.webContents, senderFrame: {}}), denied);
    }
    f.testOverlay.dropDependencies();
    assert.equal(f.call(win, 'hex-scan-bootstrap'), null);
    assert.doesNotThrow(() => win.emit('ready-to-show'));
    assert.doesNotThrow(() => f.testOverlay.showOverlay(result));
    assert.ok(!win.messages.some(row => row.channel === 'hex-scan-update'));
    await f.scanner.scan({imagePath: 'selected-screenshot.png'});
    assert.equal(win.isVisible(), true);
    assert.equal(await f.call(win, 'hex-scan-pick', 58), false);
    assert.equal(f.call(win, 'hex-scan-rescan'), null);
    assert.deepEqual(f.picks, []);
    assert.equal(f.captures(), 0);
    assert.equal(f.call(win, 'hex-scan-close'), true);
    assert.equal(win.isVisible(), false);
    await f.scanner.scan();
    const liveWin = f.windows.at(-1);
    liveWin.emit('ready-to-show');
    const rescanned = await f.call(liveWin, 'hex-scan-rescan');
    assert.equal(rescanned.diagnosticOnly, false);
    f.testOverlay.dropDependencies();
    f.setOwned([58]);
    assert.doesNotThrow(() => f.testOverlay.refreshScanOwned('Ashe'));
  } finally {
    f.scanner.destroy();
  }
  assert.deepEqual(f.removed.toSorted(), [
    'hex-scan-bootstrap', 'hex-hud-bootstrap', 'hex-scan-close', 'hex-scan-rescan', 'hex-scan-regions',
    'hex-hud-regions', 'hex-scan-pick', 'hex-hud-remove', 'hex-hud-clear', 'hex-scan-override'
  ].toSorted());
  assert.equal(f.handlers.size, 0);
  assert.ok(f.windows.every(win => win.isDestroyed()));
});

test('Hex scanner and owned HUD carry presentation at bootstrap, ready, live update and reopen', async () => {
  let presentation = {theme: 'hextech', textScale: 1};
  const f = wave2HexHarness(() => presentation);
  try {
    f.scanner.setContext({active: true, foreground: true, hero: 'Ashe', gameId: '321'});
    await f.scanner.syncHud();
    const result = await f.scanner.scan({imagePath: 'selected-screenshot.png'});
    const windows = ['hud', 'scan'].map(kind => [kind, f.windows.find(win => win.path.endsWith(`hex-${kind}.html`))]);
    for (const [kind, window] of windows) {
      assert.deepEqual(f.call(window, `hex-${kind}-bootstrap`).presentation, presentation);
    }
    f.testOverlay.showOverlay(result,{normCentersX:[.2,.5,.8],normTitleY:.52},{manual:true});
    const scan = windows[1][1],initialScanBounds=scan.getBounds();
    presentation = {theme: 'daylight', textScale: 1.25};
    f.scanner.publishPresentation();
    for (const [, window] of windows) {
      window.emit('ready-to-show');
      assert.deepEqual(window.messages.at(-1).payload.presentation, presentation);
    }
    assert.ok(scan.getBounds().height>initialScanBounds.height,'Scan fits the new size before showing');
    assert.equal(scan.getBounds().y+scan.getBounds().height,initialScanBounds.y+initialScanBounds.height,'The game card anchor stays fixed');
    const hud=windows[0][1],{width,height}=hud.getContentBounds();
    const oldHudView={width,height,layoutVersion:f.call(hud,'hex-hud-bootstrap').layoutVersion};
    const hudButton={x:12,y:30,width:25,height:25};
    f.cursor({x:hud.getBounds().x+15,y:hud.getBounds().y+32});
    assert.equal(f.call(hud,'hex-hud-regions',[hudButton],oldHudView),true);
    assert.equal(hud.ignored,false);
    presentation = {theme: 'deep-gold', textScale: 1.1};
    f.scanner.publishPresentation();
    assert.equal(hud.ignored,true);
    assert.equal(f.call(hud,'hex-hud-regions',[hudButton],oldHudView),false);
    for (const [kind, window] of windows) {
      assert.equal(window.messages.at(-1).channel, `hex-${kind}-update`);
      assert.deepEqual(window.messages.at(-1).payload.presentation, presentation);
    }
    assert.equal(Object.hasOwn(result, 'presentation'), false);
    f.scanner.hide();
    presentation = {theme: 'daylight', textScale: 1.25};
    f.scanner.publishPresentation();
    await f.scanner.syncHud();
    await f.scanner.scan({imagePath: 'selected-screenshot.png'});
    for (const [, window] of windows) assert.deepEqual(window.messages.at(-1).payload.presentation, presentation);
  } finally {
    f.scanner.destroy();
  }
});

test('Wave 2 Hex overlays reject delayed diagnostic IPC after a live scan with the same card', async () => {
  const f = wave2HexHarness();
  f.setOwned([]);
  f.scanner.setContext({active: true, foreground: true, hero: 'Ashe', gameId: '321'});
  try {
    const screenshot = await f.scanner.scan({imagePath: 'selected-screenshot.png'});
    const diagnostic = f.windows.at(-1);
    diagnostic.emit('ready-to-show');
    assert.equal(diagnostic.isVisible(), true);
    await f.scanner.scan({imagePath: 'another-selected-screenshot.png'});
    assert.equal(f.windows.at(-1), diagnostic);
    assert.equal(f.call(diagnostic, 'hex-scan-close'), true);
    assert.equal(f.call(diagnostic, 'hex-scan-rescan'), null);
    assert.equal(f.captures(), 0);
    await f.tick();
    const live = f.windows.at(-1);
    assert.notEqual(live.webContents, diagnostic.webContents);
    assert.equal(diagnostic.isDestroyed(), true);
    live.emit('ready-to-show');
    const activeResult = f.call(live, 'hex-scan-bootstrap');
    assert.equal(activeResult.diagnosticOnly, false);
    assert.ok(activeResult.verdict.cards.some(card => card.id === 58));
    assert.ok(screenshot.verdict.cards.some(card => card.id === 58));
    assert.equal(await f.call(diagnostic, 'hex-scan-pick', 58), false);
    assert.equal(f.call(diagnostic, 'hex-scan-rescan'), null);
    assert.equal(f.call(diagnostic, 'hex-scan-close'), false);
    diagnostic.emit('close', {preventDefault: () => assert.fail('retired window handled close')});
    diagnostic.emit('closed');
    assert.equal(live.isVisible(), true);
    assert.deepEqual(f.picks, []);
    assert.equal(await f.call(live, 'hex-scan-pick', 58, activeResult.layoutVersion), true);
    assert.deepEqual(f.picks, [[58, 'Ashe']]);

    await f.scanner.scan({imagePath: 'new-selected-screenshot.png'});
    const unreadyDiagnostic = f.windows.at(-1);
    assert.equal(live.isDestroyed(), true);
    await f.scanner.scan();
    const replacement = f.windows.at(-1);
    assert.notEqual(replacement.webContents, unreadyDiagnostic.webContents);
    unreadyDiagnostic.emit('ready-to-show');
    unreadyDiagnostic.emit('closed');
    assert.equal(replacement.isVisible(), false);
    assert.equal(replacement.messages.length, 0);
    replacement.emit('ready-to-show');
    assert.equal(replacement.isVisible(), true);
    assert.equal(f.call(replacement, 'hex-scan-bootstrap').diagnosticOnly, false);
  } finally {
    f.scanner.destroy();
  }
});

test('Hex scan sizes to the rendered cards while only validated pick buttons intercept the game', async () => {
  const f = wave2HexHarness();
  f.setOwned([]);
  f.scanner.setContext({active: true, foreground: true, hero: 'Ashe', gameId: '321'});
  try {
    const result=await f.scanner.scan();
    f.testOverlay.showOverlay(result,{normCentersX:[.2,.5,.8],normTitleY:.52},{manual:true});
    const win=f.windows.at(-1);
    win.emit('ready-to-show');
    const initial=win.getBounds();
    const {layoutVersion}=f.call(win,'hex-scan-bootstrap');
    const view={height:206,width:initial.width,scale:1,offerRevision:result.offerRevision,layoutVersion};
    const button={x:16,y:95,width:60,height:24};
    const report=(rows,measurement=view)=>f.call(win,'hex-scan-regions',rows,measurement);
    assert.equal(report([button],{...view,offerRevision:view.offerRevision-1}),false);
    assert.equal(report([button],{...view,width:initial.width-5}),false);
    assert.equal(report([button]),true);
    const fitted=win.getBounds();
    assert.equal(fitted.height,206);
    assert.equal(fitted.y+fitted.height,initial.y+initial.height);
    const at=(x,y)=>f.cursor({x:fitted.x+x,y:fitted.y+y});
    at(button.x+1,button.y+1);
    assert.equal(report([button]),true);
    assert.equal(win.ignored,false);
    at(button.x+button.width+1,button.y+1);
    report([button]);
    assert.equal(win.ignored,true);
    at(button.x+1,button.y+1);
    report([{...button,width:300,height:100}]);
    assert.equal(win.ignored,true);
    report([{...button,x:fitted.width-12}]);
    assert.equal(win.ignored,true);
  } finally {
    f.scanner.destroy();
  }
});

test('Hex scan defaults below the cards and switches an open window between bottom and top', async () => {
  const game = {x: -1830, y: 40, width: 1600, height: 1000};
  let position;
  const f = wave2HexHarness(undefined, undefined, {getGameBounds: () => game, getScanPosition: () => position});
  Object.assign(f.area, {x: -1920, y: 30, width: 1920, height: 1020});
  f.setOwned([]);
  f.scanner.setContext({active: true, foreground: true, hero: 'Ashe', gameId: '321'});
  try {
    const result = await f.scanner.scan();
    const scan = f.windows.at(-1);
    scan.emit('ready-to-show');
    const fallback = scan.getBounds();
    assert.equal(fallback.x + fallback.width / 2, game.x + game.width / 2);
    assert.equal(fallback.y + fallback.height, game.y + game.height - 6);
    assert.ok(fallback.y >= game.y + game.height * .82);

    const geometry = {normCentersX: [.24, .48, .72], normTitleY: .41};
    f.testOverlay.showOverlay(result, geometry, {manual: true});
    const aligned = scan.getBounds();
    assert.deepEqual([1, 3, 5].map(n => aligned.x + aligned.width * n / 6),
      geometry.normCentersX.map(center => game.x + game.width * center));
    const bottomView = f.call(scan, 'hex-scan-bootstrap');
    assert.equal(f.call(scan, 'hex-scan-regions', [], {layoutVersion: bottomView.layoutVersion,
      offerRevision: bottomView.offerRevision, width: aligned.width, scale: 1, height: 164}), true);
    const bottom = scan.getBounds();
    assert.equal(bottom.height, 164);
    assert.equal(bottom.y + bottom.height, game.y + game.height - 6);

    position = 'top';
    f.scanner.publishPresentation();
    const top = scan.getBounds();
    assert.equal(top.y + top.height, Math.round(game.y + (geometry.normTitleY - .17) * game.height));
    assert.deepEqual(top, {...bottom, y: top.y});
    const topView = f.call(scan, 'hex-scan-bootstrap');
    assert.notEqual(topView.layoutVersion, bottomView.layoutVersion);
    assert.equal(topView.offerRevision, bottomView.offerRevision);

    game.height = 1060;
    position = 'bottom';
    f.scanner.publishPresentation();
    const clamped = scan.getBounds();
    assert.equal(clamped.y + clamped.height, f.area.y + f.area.height - 6);
    assert.deepEqual(clamped, {...bottom, y: clamped.y});
    assert.equal(scan.isVisible(), true);
    assert.deepEqual(f.windows, [scan]);
  } finally {
    f.scanner.destroy();
  }
});

test('fractional Windows DPI keeps all three Hex scan pick buttons reachable after resizing', async () => {
  const f = wave2HexHarness(undefined, {scaleFactor: 1.75, contentBoundsDelta: 4});
  Object.assign(f.area, {width: 1920, height: 1080});
  f.setOwned([]);
  f.scanner.setContext({active: true, foreground: true, hero: 'Ashe', gameId: '321'});
  try {
    const result = await f.scanner.scan({show: false});
    f.testOverlay.showOverlay(result, {normCentersX: [.375, .5, .625], normTitleY: .55}, {manual: true});
    const win = f.windows.at(-1);
    win.emit('ready-to-show');
    const initial = win.getBounds(), content = win.getContentBounds();
    assert.deepEqual([initial.width, initial.height], [720, 173]);
    assert.deepEqual([content.width, content.height], [724, 177]);
    const {offerRevision, layoutVersion} = f.call(win, 'hex-scan-bootstrap');
    const view = {width: content.width, height: 229.625, scale: 1, offerRevision, layoutVersion};
    // The rightmost DOM rectangle rounds one DIP past the native edge.
    const buttons = [142, 382, content.width - 62].map(x => ({x, y: 180.25, width: 63, height: 30.5}));
    assert.ok(buttons.every(button => button.y > content.height));
    const report = (rows, measurement = view) => f.call(win, 'hex-scan-regions', rows, measurement);
    assert.equal(report(buttons, {...view, width: content.width - 5}), false);
    assert.equal(report(buttons, {...view, height: Infinity}), false);
    assert.equal(report([...buttons, buttons[0]]), false);
    assert.equal(f.handlers.get('hex-scan-regions')({sender: win.webContents, senderFrame: {}}, buttons, view), false);
    assert.equal(report(buttons), true);
    const fitted = win.getBounds();
    assert.equal(fitted.height, Math.ceil(view.height));
    assert.equal(fitted.y + fitted.height, initial.y + initial.height);

    const at = (x, y) => {
      f.cursor({x: fitted.x + x, y: fitted.y + y});
      f.pollPointer();
    };
    for (const [index, button] of buttons.entries()) {
      at(button.x - 1, button.y + 1);
      assert.equal(win.ignored, true);
      at(button.x + 1, button.y + 1);
      assert.equal(win.ignored, false, `Pick button ${index + 1} intercepts the mouse`);
      assert.equal(await f.call(win, 'hex-scan-pick', result.verdict.cards[index].id, layoutVersion), true);
    }
    assert.deepEqual(f.picks, [[57, 'Ashe'], [58, 'Ashe'], [59, 'Ashe']]);

    const lastButton = buttons.at(-1);
    assert.equal(report([{...lastButton, height: 34.5}]), true);
    assert.equal(win.ignored, true, 'An oversized button does not intercept the mouse');
    assert.equal(report(buttons, {...view, width: content.width - 4}), true);
    assert.equal(win.ignored, false, 'The renderer may report four fewer DIPs than the native bounds');
    at(content.width, lastButton.y + 1);
    assert.equal(win.ignored, true, 'Rounding never makes a point outside the native window clickable');
  } finally {
    f.scanner.destroy();
  }
});

test('fractional Windows DPI keeps Hex HUD remove and clear regions usable for the current layout', async () => {
  const f = wave2HexHarness(undefined, {scaleFactor: 1.75});
  f.scanner.setContext({active: true, foreground: true, hero: 'Ashe', gameId: '321'});
  try {
    await f.scanner.syncHud();
    const hud = f.windows.at(-1);
    hud.emit('ready-to-show');
    const {x, y, width, height} = hud.getContentBounds();
    const {layoutVersion} = f.call(hud, 'hex-hud-bootstrap');
    const clear = {x: 245, y: 10, width: 42, height: 24};
    const remove = {x: 260, y: 45, width: 24, height: 24};
    const report = view => f.call(hud, 'hex-hud-regions', [clear, remove], view);
    const at = control => {
      f.cursor({x: x + control.x + 1, y: y + control.y + 1});
      f.pollPointer();
    };
    const view = {width: width - 3, height: height + 2, layoutVersion};
    assert.equal(report({...view, width: width - 100}), false);
    assert.equal(report({...view, height: height + 100}), false);
    for (const delta of [1, 2, 3]) {
      assert.equal(report({...view, width: width - delta, height: height + delta}), true);
    }
    at(clear);
    assert.equal(hud.ignored, false);
    at({x: 100, y: 20});
    assert.equal(hud.ignored, true);
    at(remove);
    assert.equal(hud.ignored, false);

    f.scanner.publishPresentation();
    const currentLayout = f.call(hud, 'hex-hud-bootstrap').layoutVersion;
    assert.notEqual(currentLayout, layoutVersion);
    assert.equal(report(view), false);
    assert.equal(hud.ignored, true);
    assert.equal(report({...view, layoutVersion: currentLayout}), true);
    assert.equal(hud.ignored, false);
  } finally {
    f.scanner.destroy();
  }
});

test('Hex HUD renderer reports the draggable header while decorative body clicks pass through', async () => {
  const f = wave2HexHarness(undefined, undefined, {realHudLayout: true});
  f.scanner.setContext({active: true, foreground: true, hero: 'Ashe', gameId: '321'});
  try {
    await f.scanner.syncHud();
    const hud = f.windows.at(-1);
    hud.emit('ready-to-show');
    const {x, y, width, height} = hud.getContentBounds();
    const element = (x, y, width, height, removable = false) => ({
      getBoundingClientRect: () => ({x, y, width, height, top: y, bottom: y + height}),
      hasAttribute: name => removable && name === 'data-remove-id'
    });
    const header = element(0, 0, width, 28);
    const clear = element(width - 45, 3, 42, 23);
    const remove = element(width - 34, 34, 25, 25, true);
    const list = Object.assign(element(0, 28, width, height - 28), {scrollHeight: height - 28, clientHeight: height - 28});
    const controls = {'.hud-head': header, '[data-action="clear"]': clear, '[data-remove-id]': remove};
    const sections = {'.hud-augs': list, '.hud-count': {}, '.hud-aug-list': {insertBefore() {}}, '.hud-details': {}};
    const root = {innerHTML: '', addEventListener() {}, querySelector: selector => sections[selector],
      querySelectorAll: selectors => selectors.split(',').map(selector => controls[selector.trim()]).filter(Boolean)};
    const reports = [];
    const hexHud = {onUpdate() {}, bootstrap: async () => f.call(hud, 'hex-hud-bootstrap'),
      regions: async (rows, view) => reports.push({rows, accepted: f.call(hud, 'hex-hud-regions', rows, view)})};
    vm.runInNewContext(source('src/hex-hud.mjs').replace(/^import .*$/gm, ''), {
      window: {hexHud, innerWidth: width, innerHeight: height, addEventListener() {}},
      document: {getElementById: () => root, addEventListener() {},
        createElement: () => ({children: [{}, {}, {}, {setAttribute() {}}]})},
      requestAnimationFrame: queueMicrotask, holdRenderDuringPointer: () => ({invalidate() {}, defer: () => false}),
      e: escapeHtml
    });
    await mainProcessTurn();
    assert.match(root.innerHTML, /class="hud-head-title" title="按住顶部可拖动位置，重置布局可恢复默认"/);
    const css = source('src/hex-hud.css');
    assert.match(css, /\.hud-head\s*\{[^}]*-webkit-app-region:\s*drag\b/);
    assert.match(css, /\.hud-head \.hud-control\s*\{[^}]*-webkit-app-region:\s*no-drag\b/);
    assert.equal(reports.length, 1);
    assert.equal(reports[0].accepted, true);
    assert.deepEqual([...reports[0].rows].map(row => ({...row})), [
      {x: 0, y: 0, width, height: 28}, {x: width - 34, y: 34, width: 25, height: 25},
      {x: width - 45, y: 3, width: 42, height: 23}
    ]);
    const hover = (left, top) => { f.cursor({x: x + left, y: y + top}); f.pollPointer(); };
    hover(10, 10);
    assert.equal(hud.ignored, false);
    hover(10, 40);
    assert.equal(hud.ignored, true);
    hover(width - 25, 41);
    assert.equal(hud.ignored, false);
  } finally {
    f.scanner.destroy();
  }
});

test('Hex HUD persists the debounced drag and cancels pending moves on reset and close', async () => {
  const game = {x: -1790, y: 55, width: 1590, height: 940};
  const saves = [];
  let offset;
  const f = wave2HexHarness(undefined, {emitBoundsMove: true}, {
    realHudLayout: true, getGameBounds: () => game, getHudOffset: () => offset,
    onSaveHudOffset: async next => { offset = next; saves.push(next); }
  });
  Object.assign(f.area, {x: -1920, y: 25, width: 1920, height: 1020});
  f.scanner.setContext({active: true, foreground: true, hero: 'Ashe', gameId: '321'});
  try {
    await f.scanner.syncHud();
    const hud = f.windows.at(-1);
    hud.emit('ready-to-show');
    const defaults = hud.getBounds();
    offset = {x: 100, y: 120};
    f.scanner.publishPresentation();
    const placed = hud.getBounds();
    assert.deepEqual(placed, {...defaults, x: game.x + 100, y: game.y + 120});
    assert.equal(f.countTimers(350), 0, 'Programmatic move events do not save placement');
    hud.setBounds({...placed, x: placed.x + 2, y: placed.y - 2});
    assert.equal(f.countTimers(350), 0, 'A delayed move within 2 DIP is also ignored');

    const dragged = {...placed, x: game.x + 370, y: game.y + 450};
    hud.setBounds({...dragged, x: dragged.x - 40});
    hud.setBounds(dragged);
    assert.equal(f.countTimers(350), 1);
    assert.deepEqual(saves, []);
    await f.scanner.syncHud();
    assert.deepEqual(hud.getBounds(), dragged);
    await f.tick(350);
    assert.deepEqual(saves, [{x: 370, y: 450}]);
    assert.deepEqual(hud.getBounds(), dragged);

    hud.setBounds({...dragged, x: dragged.x + 40});
    assert.equal(f.countTimers(350), 1);
    await f.scanner.resetHudPlacement(() => { offset = null; });
    assert.deepEqual(hud.getBounds(), defaults);
    assert.equal(f.countTimers(350), 0);
    assert.equal(saves.length, 1);

    hud.setBounds(dragged);
    assert.equal(f.countTimers(350), 1);
    hud.destroy();
    assert.equal(f.countTimers(350), 0);
    await f.scanner.syncHud();
    const reopened = f.windows.at(-1);
    reopened.emit('ready-to-show');
    reopened.setBounds(dragged);
    assert.equal(f.countTimers(350), 1);
  } finally {
    f.scanner.destroy();
  }
  assert.equal(f.countTimers(350), 0);
  assert.equal(saves.length, 1);
});

test('Hex HUD layout recovery clears its offset after an in-flight move save', async () => {
  const saveStarted = Promise.withResolvers();
  const finishSave = Promise.withResolvers();
  let offset;
  const f = wave2HexHarness(undefined, {emitBoundsMove: true}, {
    realHudLayout: true, getHudOffset: () => offset,
    onSaveHudOffset: async next => { saveStarted.resolve(); await finishSave.promise; offset = next; }
  });
  f.scanner.setContext({active: true, foreground: true, hero: 'Ashe', gameId: '321'});
  try {
    await f.scanner.syncHud();
    const hud = f.windows.at(-1);
    hud.emit('ready-to-show');
    const defaults = hud.getBounds();
    const dragged = {...defaults, x: 340, y: 420};
    hud.setBounds(dragged);
    const pending = f.tick(350);
    await saveStarted.promise;
    await f.scanner.syncHud();
    assert.deepEqual(hud.getBounds(), dragged);
    hud.destroy();
    await f.scanner.syncHud();
    const reopened = f.windows.at(-1);
    reopened.emit('ready-to-show');
    const recovered = f.scanner.resetHudPlacement(() => {
      assert.deepEqual(offset, {x: dragged.x, y: dragged.y});
      offset = null;
      return 'recovered';
    });
    assert.equal(offset, undefined);
    finishSave.resolve();
    await pending;
    assert.equal(await recovered, 'recovered');
    assert.deepEqual(reopened.getBounds(), defaults);
    assert.equal(f.countTimers(350), 0);
    assert.equal(offset, null);
  } finally {
    finishSave.resolve();
    f.scanner.destroy();
  }
});

test('same-offer inventory and zoom changes retire earlier Hex pick geometry before repaint', async () => {
  let presentation={theme:'hextech',textScale:1};
  const f=wave2HexHarness(()=>presentation);
  f.setOwned([]);
  f.scanner.setContext({active:true,foreground:true,hero:'Ashe',gameId:'321'});
  try {
    await f.scanner.scan();
    const win=f.windows.at(-1);
    win.emit('ready-to-show');
    const snapshot=()=>f.call(win,'hex-scan-bootstrap');
    const button={x:16,y:35,width:60,height:24};
    const report=(view,scale=presentation.textScale)=>{
      const {x,y,width}=win.getBounds();
      f.cursor({x:x+button.x+1,y:y+button.y+1});
      return f.call(win,'hex-scan-regions',[button],{width,height:130,scale,offerRevision:view.offerRevision,layoutVersion:view.layoutVersion});
    };
    const before=snapshot();
    assert.equal(report(before),true);
    assert.equal(report(before),true);
    assert.equal(win.ignored,false);
    f.scanner.publishPresentation();
    f.testOverlay.refreshScanOwned('Ashe');
    assert.equal(snapshot().layoutVersion,before.layoutVersion);
    assert.equal(win.ignored,false,'Repeated state keeps a currently reported button actionable');

    f.setOwned([57]);
    f.testOverlay.refreshScanOwned('Ashe');
    const refresh=snapshot();
    assert.equal(refresh.offerRevision,before.offerRevision);
    assert.notEqual(refresh.layoutVersion,before.layoutVersion);
    assert.equal(win.messages.at(-1).payload.layoutVersion,refresh.layoutVersion);
    assert.equal(win.ignored,true,'Retire the hit region before sending a same-offer refresh');
    assert.equal(report(before),false);
    assert.equal(await f.call(win,'hex-scan-pick',58,before.layoutVersion),false);
    assert.equal(report(refresh),true);
    // A height measurement can move the window with the same local rectangle.
    assert.equal(report(refresh),true);
    assert.equal(win.ignored,false);

    presentation={theme:'daylight',textScale:1.25};
    f.scanner.publishPresentation();
    const zoom=snapshot();
    assert.equal(zoom.offerRevision,refresh.offerRevision);
    assert.notEqual(zoom.layoutVersion,refresh.layoutVersion);
    assert.equal(win.ignored,true);
    assert.equal(report(refresh),false,'Matching the new scale does not grant the old layout');
    assert.equal(await f.call(win,'hex-scan-pick',58,refresh.layoutVersion),false);
    assert.equal(report(zoom,1),false,'A fresh layout also requires its current scale');
    assert.equal(report(zoom),true);
    assert.equal(report(zoom),true);
    assert.equal(win.ignored,false);
    assert.equal(await f.call(win,'hex-scan-pick',58,zoom.layoutVersion),true);
    assert.deepEqual(f.picks,[[58,'Ashe']]);
  } finally {
    f.scanner.destroy();
  }
});

test('the Hex scan overlay shows complete evidence and offers a pick only for live recognized cards', async t => {
  const {hexOverlayState} = await import('../src/hex-overlay.mjs');
  let render,click;
  const reports=[],picks=[];
  const root = {innerHTML:'',addEventListener(_event,fn){click=fn;},querySelectorAll:()=>[]};
  const api = {bootstrap:async()=>null,onUpdate(fn){render=fn;},regions:async(...args)=>reports.push(args),pick:async(...args)=>picks.push(args)};
  globalThis.window = {hexScan: api, addEventListener() {}};
  globalThis.document = {getElementById: () => root};
  t.after(() => { delete globalThis.window; delete globalThis.document; });
  await import('../src/hex-scan.mjs');
  const card = {id: 58, name:'完整强化名称', tier:'S', winRate:57.8, games:412, recommended:true, conflicts:[], synergies:[]};
  const conflict={...card,id:1004,name:'回归基本功',recommended:false,conflicts:['回归基本功会禁用终极技能']};
  const scan = {offerRevision:3,layoutVersion:41,slots:[{id:58},{id:1004}],verdict:{cards:[card,conflict],source:'Mayhem:Meta',patch:'16.20',rerollSuggested:true}};
  const diagnostic = hexOverlayState({...scan, diagnosticOnly: true});
  assert.equal(diagnostic.diagnosticOnly, true);
  render(diagnostic);
  assert.match(root.innerHTML, /scan-card/);
  assert.doesNotMatch(root.innerHTML, /data-pick-id|class="scan-pick"/);
  const live = hexOverlayState(scan);
  assert.equal(live.diagnosticOnly, false);
  render(live);
  assert.match(root.innerHTML, /class="scan-pick" data-pick-id="58" data-layout-version="41"/);
  assert.equal(reports.at(-1)[1].layoutVersion,41);
  click({target:{closest:()=>({dataset:{pickId:'58',layoutVersion:'41'}})}});
  assert.deepEqual(picks,[[58,41]]);
  for(const label of ['完整强化名称','S 首选','单选胜率','组合协同','412 局 · Mayhem:Meta · 16.20','C 冲突','禁用大招 R','建议跳过','三张均偏弱或冲突'])assert.ok(root.innerHTML.includes(label),label);
  assert.equal(hexOverlayState(null), null);
});

test('Wave 2 Hex auto scans discard delayed recognition on a game or hero change', async () => {
  const active = {active: true, foreground: true, hero: 'Ashe', gameId: '321'};
  for (const context of [{...active, gameId: '322'}, {...active, hero: 'Jinx'}]) {
    const f = wave2HexHarness();
    const started = Promise.withResolvers(), response = Promise.withResolvers();
    try {
      f.setRecognition(() => { started.resolve(); return response.promise; });
      f.scanner.setContext(active);
      const pending = f.tick();
      await started.promise;
      f.scanner.setContext(context);
      response.resolve([]);
      await pending;
      assert.deepEqual(f.results, []);
      assert.ok(!f.windows.some(win => win.path.endsWith('hex-scan.html')));
      await f.tick();
      assert.equal(f.results.length, 1);
      assert.equal(f.results[0].diagnosticOnly, false);
      assert.equal(f.results[0].gameId, context.gameId);
      assert.equal(f.results[0].hero, context.hero);
    } finally {
      response.resolve([]);
      f.scanner.destroy();
    }
  }
});

test('Wave 2 guide pointer polls replace an overdue ticket and reject late acknowledgments', async () => {
  const f = wave2WindowHarness(), module = {exports: {}}, intervals = [];
  const nativeRequire = createRequire(new URL('../electron/guide-window.cjs', import.meta.url));
  const noWindow = () => new Proxy({}, {get: () => () => false});
  const state = {selection: {id: 'Ashe', mode: 'rift'}, match: {gameId: '1'}, clickThrough: true};
  let now = 1000;
  vm.runInNewContext(source('electron/guide-window.cjs'), {
    module, process, Date: class extends Date { static now() { return now; } },
    setTimeout, clearTimeout, clearInterval() {},
    setInterval: (fn, delay) => { intervals.push({fn, delay}); return {unref() {}}; },
    require: name => name === 'electron' ? f.electron : name.startsWith('./') ? noWindow : nativeRequire(name)
  });
  const guide = module.exports({
    root: process.cwd(), getState: () => state, getModel: () => ({}),
    getPreferences: () => ({guideAutoShow: false}), isQuitting: () => false, diagnostic() {}
  });
  try {
    guide.setInteractionHotkey(true);
    guide.show();
    const win = guide.window();
    win.emit('ready-to-show');
    await guide.phase('InProgress', true);
    const {x, y} = win.getBounds();
    f.cursor({x: x + 10, y: y + 10});
    const {fn: poll} = intervals.find(row => row.delay === 120);
    const tickets = () => win.messages.filter(row => row.channel === 'guide-pointer').map(row => row.payload.id);
    poll();
    now += 500;
    poll();
    assert.equal(tickets().length, 1);
    now++;
    poll();
    const [old, current] = tickets();
    assert.ok(current > old);
    assert.equal(f.call(win, 'guide-hover', true, old), false);
    assert.equal(win.ignored, true);
    assert.equal(f.call(win, 'guide-hover', true, current), true);
    assert.equal(win.ignored, false);
  } finally {
    guide.destroy();
  }
});

test('Wave 2 guide renderer preserves the guide-mode class on every render', async () => {
  const root = {dataset: {}, querySelector: () => null, querySelectorAll: () => [], contains: () => false};
  const document = {body: {}, getElementById: () => root, addEventListener() {}};
  const renderCode = source('src/guide.mjs').replace(/^import .+\r?\n/gm, '');
  let update;
  await vm.runInNewContext(`(async () => {${renderCode}\n})()`, {
    document, window: {guide: {bootstrap: async () => ({}), onUpdate: fn => { update = fn; }}},
    guideRenderContext: () => '', applyPresentation() {}, renderGuide: () => '', windowResizeGrip: '',
    installWindowResize() {}, holdRenderDuringPointer: () => ({invalidate() {}, defer: () => false}),
    createGameTooltips: () => ({close() {}, repaint: (_root, render) => render()})
  });
  assert.equal(document.body.className, 'guide-mode compact');
  document.body.className = 'compact';
  update({});
  assert.equal(document.body.className, 'guide-mode compact');
});

test('Wave 2 postgame projects player privacy at update and bootstrap while preserving review', async () => {
  const f = wave2WindowHarness(), opened = [], dismissed = [];
  const createPostgameWindow = require('../electron/postgame-window.cjs');
  let streamer = false, rejectActions = false;
  const manager = createPostgameWindow({
    root: process.cwd(), electron: f.electron, isStreamer: () => streamer,
    onOpenHistory: id => opened.push(id), onDismiss: id => dismissed.push(id)
  });
  const player = (summonerName, isSelf = false) => ({summonerName, isSelf, puuid: 'private-id', summonerId: 123});
  const report = {gameId: 188671, gameDuration: 1500, queueName: '单排', isWin: true, teams: [
    {teamId: 100, isWin: true, players: [player('self-raw', true), player('ally-raw')]},
    {teamId: 200, isWin: false, players: [player('enemy-raw')]}
  ]};
  try {
    manager.show(report);
    const win = f.windows[0], rootListeners = new Map(), windowListeners = new Map();
    const root = {innerHTML: '', addEventListener: (name, fn) => rootListeners.set(name, fn)};
    const lateBootstrap = Promise.withResolvers();
    let onUpdate, onReset, rejectedCloses = 0;
    const api = {
      bootstrap: () => lateBootstrap.promise,
      onUpdate: fn => { onUpdate = fn; }, onReset: fn => { onReset = fn; },
      close: async () => { rejectedCloses++; throw Error('closed renderer'); },
      openHistory: async id => {
        if (rejectActions) throw Error('review changed');
        return f.call(win, 'postgame-open-history', id);
      }
    };
    vm.runInNewContext(source('src/postgame.mjs')
      .replace("import {applyPresentation} from './presentation-view.mjs';", '')
      .replace('export function render', 'function render'), {
      document: {getElementById: () => root},
      window: {postGame: api, addEventListener: (name, fn) => windowListeners.set(name, fn)}
    });
    win.webContents.on('sent', (channel, payload) => {
      if (channel === 'postgame-update') onUpdate(payload);
      if (channel === 'postgame-reset') onReset();
    });
    const members = projection => projection.teams.flatMap(team => team.players);
    const bootBeforeToggle = f.call(win, 'postgame-bootstrap');
    win.emit('ready-to-show');
    for (const projection of [bootBeforeToggle, win.messages.at(-1).payload]) {
      assert.ok(members(projection).every(p => !Object.hasOwn(p, 'puuid') && !Object.hasOwn(p, 'summonerId')));
    }
    assert.match(root.innerHTML, /你 \(self-raw\)/);
    assert.match(root.innerHTML, /对局 #188671/);
    streamer = true;
    manager.refreshPrivacy();
    const maskedBoot = f.call(win, 'postgame-bootstrap');
    assert.equal(maskedBoot.streamer, true);
    assert.equal(maskedBoot.displayGameId, '');
    assert.deepEqual(members(maskedBoot).map(p => p.summonerName), ['你', '玩家 2', '玩家 3']);
    lateBootstrap.resolve(bootBeforeToggle);
    await Promise.resolve();
    assert.match(root.innerHTML, /单排 · 25:00 · 隐私展示/);
    assert.match(root.innerHTML, /title="你">你<\/span>/);
    assert.match(root.innerHTML, /玩家 2/);
    assert.match(root.innerHTML, /玩家 3/);
    assert.doesNotMatch(root.innerHTML.replace('data-game-id="188671"', ''), /188671|self-raw|ally-raw|enemy-raw/);
    streamer = false;
    manager.refreshPrivacy();
    assert.match(root.innerHTML, /self-raw/);
    assert.match(root.innerHTML, /enemy-raw/);
    assert.match(root.innerHTML, /对局 #188671/);
    assert.equal(report.teams[0].players[0].puuid, 'private-id');
    streamer = true;
    manager.refreshPrivacy();
    const [, gameId] = root.innerHTML.match(/data-action="review" data-game-id="(\d+)"/);
    const click = (action, gameId) => rootListeners.get('click')({target: {closest: () => ({dataset: {action, gameId}})}});
    rejectActions = true;
    await click('review', gameId);
    await click('close');
    windowListeners.get('keydown')({key: 'Escape'});
    rejectActions = false;
    assert.throws(() => f.call(win, 'postgame-open-history', '222'), /对局已变化/);
    await click('review', gameId);
    assert.deepEqual(opened, [report.gameId]);
    assert.deepEqual(dismissed, [report.gameId]);
    assert.equal(rejectedCloses, 2);
    assert.match(root.innerHTML, /正在计算对局表现与参考…/);
    await new Promise(resolve => setImmediate(resolve));
  } finally {
    manager.destroy();
  }
});

// APP RENDERER TESTS

import {button as appTestButton, escape as appTestEscape} from '../src/ui.mjs';
import {readOnlyConfigurationMarkup as appTestReadOnly} from '../src/companion-view.mjs';
import {moveChampion as appTestMoveChampion, moveDisplayedChampion as appTestMoveDisplayed} from '../src/core/draft.mjs';
import {rebaseWindowState as appTestRebase} from '../src/core/window-state.mjs';
import {rollbackUnacceptedState as appTestRollback} from '../src/core/save-state.mjs';
import {roomPanel as appTestRoomPanel} from '../src/room-view.mjs';
import {privateHistoryState as appTestPrivateHistory} from '../src/match-history-tools-view.mjs';

const appRendererSource = source('src/app.mjs');
const appRendererSlice = (start, end) => section(appRendererSource, start, end);
const appTestNoop = () => {};
const appTestEmptyMarkup = () => '';

test('renderer room shares stay bound to their original room session', async () => {
  for (const [roomId, reject] of [['room-b', false], ['room-a', false], ['room-a', true]]) {
    const oldRoom = {mode: 'joined', room: 'room-a', sessionGen: 1};
    const newRoom = {mode: 'joined', room: roomId, sessionGen: 2};
    const stale = Promise.withResolvers();
    const sent = [], warnings = [];
    let scheduled = 0;
    const context = vm.createContext({
      room: oldRoom, roomShareRoom: oldRoom.room, roomShareSig: '', roomShareWarned: false,
      data: null, roomQuietTimer: null, roomAutoQuiet: false,
      roomSharePayload: () => ({lineup: []}),
      api: {roomPublish(share) {
        sent.push(structuredClone(share));
        return sent.length === 1 ? stale.promise : Promise.resolve(newRoom);
      }},
      scheduleRoomPublish() { scheduled++; },
      toast(message) { warnings.push(message); },
    });
    vm.runInContext(
      appRendererSlice('async function publishRoomShare({force=false}={}){', 'function scheduleRoomPublish(){') +
      appRendererSlice('function applyRoomSnapshot(snapshot){', 'function rememberPreparation('),
      context,
    );
    const pending = context.publishRoomShare();
    context.applyRoomSnapshot(newRoom);
    assert.equal(scheduled, 1, 'A replacement session needs the unchanged share');
    assert.equal(await context.publishRoomShare(), true);
    if (reject) stale.reject(Error('old room disconnected'));
    else stale.resolve(oldRoom);
    assert.equal(await pending, false);
    assert.equal(context.room, newRoom);
    assert.equal(await context.publishRoomShare(), true);
    assert.deepEqual(sent, [{lineup: [], sessionGen: 1}, {lineup: [], sessionGen: 2}]);
    assert.deepEqual(warnings, []);
  }
});

test('the renderer sends the clicked preselection champion after pending saves', async () => {
  const saving = Promise.withResolvers();
  let expected;
  const context = vm.createContext({
    client: {connected: true}, saved: {draft: {preselection: {champion: 'Ashe'}}}, pregameIntentRevision: 0,
    saveChain: saving.promise, api: {async cancelPreselection(value) { expected = structuredClone(value); }},
    closeOverlay: appTestNoop, render: appTestNoop, queueCompanionRecommendation: appTestNoop, companionPreview: null,
  });
  vm.runInContext(appRendererSlice('async function cancelPregameHero(){', 'let pregameIntentRevision='), context);
  const pending = context.cancelPregameHero();
  context.saved.draft.preselection.champion = 'Lux';
  saving.resolve();
  await pending;
  assert.deepEqual(expected, {champion: 'Ashe'});
});

test('cancel invalidates a renderer preselection waiting for sync, a previous request, or a save', async () => {
  for (const boundary of ['sync', 'previous', 'save']) {
    const gate = Promise.withResolvers(), saving = Promise.withResolvers(), staged = [], canceled = [];
    const context = vm.createContext({
      client: {connected: true, phase: 'Lobby'}, saved: {draft: {preselection: {role: 'mid', champion: 'Ashe'}}},
      pendingBuildSourceEpoch: null, buildSourceEpoch: 0, stateRevision: 0, data: {},
      overlay: {firstElementChild: null}, route: 'draft', windowLayout: {}, companionTab: 'plan', companionPreview: null,
      rankedDraftPolicy: () => ({}), pregameLobbyContext: () => 'lobby', pregameHeroRoleChange: () => null,
      sync: () => boundary === 'sync' ? gate.promise : Promise.resolve(), saveChain: Promise.resolve(),
      api: {
        async stageSelection({champion}) { staged.push(champion); if (champion === 'Sona') await gate.promise; },
        async cancelPreselection({champion}) { canceled.push(champion); },
      },
      closeOverlay() {}, render() {}, queueCompanionRecommendation() {},
    });
    vm.runInContext(appRendererSlice('async function cancelPregameHero(){', 'function setCompanionRole('), context);
    let previous;
    if (boundary === 'previous') {
      previous = context.stagePregameIntent({champion: 'Sona'});
      await mainProcessTurn();
      assert.deepEqual(staged, ['Sona']);
    }
    context.saveChain = saving.promise;
    const pending = context.stagePregameIntent({champion: 'Lux'});
    await mainProcessTurn();
    const revision = vm.runInContext('pregameIntentRevision', context);
    const cancel = context.cancelPregameHero();
    assert.equal(vm.runInContext('pregameIntentRevision', context), revision + 1, boundary);
    gate.resolve();
    saving.resolve();
    await Promise.all([previous, pending, cancel]);
    assert.deepEqual(canceled, ['Ashe'], boundary);
    assert.deepEqual(staged, boundary === 'previous' ? ['Sona'] : [], boundary);
  }
});

test('room workspace forwards the current history privacy setting', () => {
  const context = vm.createContext({
    api: {roomStatus: true}, history: {state: {streamer: false}}, room: null,
    roomBallotView: (room, slots, champions, {streamer}) => `ballot:${streamer};`,
    publicDraftContext: () => [], roomPanel: ({streamer}) => `panel:${streamer}`,
    data: {champions: []}, client: {}, scope: 'party', taskOwnRole: appTestEmptyMarkup, currentParty: appTestNoop,
    includePublicPreselection: () => false, roomTransport: 'lan', roomNickname: appTestEmptyMarkup,
    roomRelayUrl: '', roomRelayRoom: '', roomBusy: false, roomScanning: false, roomScanResults: [],
    roomError: '', roomInvite: '', roomPin: '', roomAddresses: [], champ: appTestNoop,
    roomPreparationFile: null, preparationFileBusy: false, saved: {preferences: {}}, roomAutoQuiet: false,
  });
  vm.runInContext(appRendererSlice('function roomPanelHTML(){', 'function roomOwnPreparation(){'), context);
  assert.equal(context.roomPanelHTML(), 'ballot:false;panel:false');
  context.history.state.streamer = true;
  assert.equal(context.roomPanelHTML(), 'ballot:true;panel:true');
});

function appTestPrivacyWindow(route) {
  const {context} = appTestPrivateBoard();
  const player = 'ExamplePlayer#TEST';
  const query = {id: 'history-query', value: player};
  const rendered = [];
  const history = {state: {
    streamer: false, query: player, current: 1,
    tabs: [{id: 1, page: {player: {name: player, puuid: 'mock-player'}}, filter: {}}],
  }};
  let searchesUpdated = 0;
  const overlay = {roomDialog: null, querySelector: () => overlay.roomDialog};
  const listeners = new Map(), document = {
    activeElement: query,
    addEventListener(type, handler) {
      if(!listeners.has(type))listeners.set(type, []);
      listeners.get(type).push(handler);
    },
  };
  Object.assign(context, {
    route, history, document, overlay, app: {contains: el => el?.isConnected === true, querySelectorAll: () => []},
    windowLayout: {docked: false}, appSelectionContext: () => 'fixture', renderedSelectContext: 'fixture',
    activeAppSelect: null, pendingAppRender: false, currentMatchupSelect: () => true,
    holdRenderDuringPointer,
    closeOverlay() { overlay.roomDialog = null; },
    ongoing: {
      state: {settings: {streamer: false}, notes: {}},
      async configure(change) { Object.assign(this.state.settings, change); },
    },
    paint() {
      rendered.push(route === 'room' ? context.roomPanelHTML() : context.matchHistoryView(history.state, {}));
    },
    historyTooltips: {close: appTestNoop}, ongoingTooltips: {close: appTestNoop},
    presentHistorySearchResults() { searchesUpdated++; },
    externalState: null, externalStateTimer: null, pendingSaves: new Set(),
    candidatePreparing: false, buildSourceLocked: false, pendingBuildSourceEpoch: null,
    clearTimeout: appTestNoop, setTimeout: appTestNoop,
    api: {roomStatus: true}, room: {mode: 'host', room: '482913', pin: '432187', members: [], port: 47833},
    roomBallotView: appTestEmptyMarkup, publicDraftContext: () => [], roomPanel: appTestRoomPanel,
    currentParty: appTestNoop, includePublicPreselection: () => false, roomTransport: 'lan',
    roomNickname: () => 'Host', roomRelayUrl: '', roomRelayRoom: '', roomBusy: false,
    roomScanning: false, roomScanResults: [], roomError: '', roomInvite: '', roomPin: '',
    roomAddresses: [], champ: appTestNoop, roomPreparationFile: null, preparationFileBusy: false, roomAutoQuiet: false,
    privateHistoryState: state => appTestPrivateHistory(structuredClone(state)),
    championUsage: null, window: {innerWidth: 1200},
    baseHistoryView: value => '<p>' + appTestEscape(value.tabs[0].page.player.name) + '</p>',
    matchHistoryToolsView: appTestEmptyMarkup, ongoingGameAnalysisView: appTestEmptyMarkup,
    advancedHistoryFilters: appTestEmptyMarkup, privateHistoryFilterTab: tab => tab,
  });
  context.saved.preferences.ongoing = {streamer: false};
  context.savedBase = structuredClone(context.saved);
  vm.runInContext(
    appRendererSlice('function syncStreamerPreference(){', "let ongoingObservedPhase='Offline';") +
    appRendererSlice('function drainExternalState(){', 'let dataReady=false;') +
    appRendererSlice('function roomPanelHTML(){', 'function roomOwnPreparation(){') +
    appRendererSlice('function matchHistoryView(state,data){', "window.matchMedia('(max-width: 1050px)')") +
    appRendererSlice('const renderInteraction=','const buildRenderInteraction=') +
    appRendererSlice('function render(){',' const poolTab=') +
    appRendererSlice(' if(dragPick){pendingDragRender=true;return;}',' const itemReferenceFocus=') + 'paint();}\n',
    context,
  );
  return {context, query, rendered, player, get searchesUpdated() { return searchesUpdated; },
    emit(type, target) { for(const handler of listeners.get(type)||[])handler({type, target, button: 0}); }};
}

test('an external privacy update masks and restores the already-open room and history windows', () => {
  const roomWindow = appTestPrivacyWindow('room'), historyWindow = appTestPrivacyWindow('history');
  const roomMarkup = () => roomWindow.rendered.at(-1), historyMarkup = () => historyWindow.rendered.at(-1);
  for (const window of [roomWindow, historyWindow]) window.context.render();
  assert.match(roomMarkup(), /口令 432187/);
  assert.ok(historyMarkup().includes(historyWindow.player));
  roomWindow.context.overlay.roomDialog = {heading: 'FriendPlayer#TAG 的配置'};
  for (const streamer of [true, false]) {
    const revision = streamer ? 2 : 3;
    for (const {context} of [roomWindow, historyWindow]) {
      const state = structuredClone(context.savedBase);
      state.preferences.ongoing.streamer = streamer;
      context.externalState = {state, revision};
      context.drainExternalState();
      assert.equal(context.stateRevision, revision);
      assert.equal(context.ongoing.state.settings.streamer, streamer);
    }
    assert.equal(roomMarkup().includes('432187'), !streamer);
    assert.equal(roomMarkup().includes('••••••'), streamer);
    assert.equal(roomWindow.context.overlay.roomDialog, null);
    assert.equal(historyMarkup().includes(historyWindow.player), !streamer);
    assert.equal(historyMarkup().includes('玩家 1'), streamer);
    assert.equal(historyWindow.query.value, streamer ? '' : historyWindow.player);
  }
  assert.equal(historyWindow.searchesUpdated, 2);
  assert.equal(historyWindow.context.history.state.query, historyWindow.player);
});

test('an external streamer activation masks a painted room during a pointer or IME render hold', () => {
  for(const [hold, selector] of [['ballot pointer','[data-action="room-vote"]'], ['restored draft pointer','button[data-action]'], ['IME composition','input[type=text]']]){
    const {context, rendered, player, emit} = appTestPrivacyWindow('room');
    context.room = {mode: 'idle'};
    context.roomNickname = () => player;
    context.roomInvite = '192.0.2.42:47833#482913/432187';
    const control = {isConnected: true, restoredChangeDraft: hold === 'restored draft pointer',
      closest: value => value.includes(selector) ? control : null, addEventListener() {}, removeEventListener() {}};
    context.document.activeElement = control;
    context.render();
    assert.ok(rendered.at(-1).includes(player));
    emit(hold === 'IME composition' ? 'compositionstart' : 'pointerdown', control);
    context.render();
    assert.equal(rendered.length, 1, hold);
    for(const [streamer, revision] of [[true, 2], [false, 3]]){
      const state = structuredClone(context.savedBase);
      state.preferences.ongoing.streamer = streamer;
      context.externalState = {state, revision};
      context.drainExternalState();
      assert.equal(rendered.length, revision, hold);
      assert.equal(rendered.at(-1).includes(player), !streamer, hold);
      assert.equal(/id="room-invite"[^>]*type="password"/.test(rendered.at(-1)), streamer, hold);
    }
  }
});

test('streamer activation hides mounted room surfaces while another interaction defers their replacement', () => {
  for(const deferred of ['dragPick','activeAppSelect']){
    const {context, rendered} = appTestPrivacyWindow('room');
    context.render();
    const surfaces = ['.room-panel','.room-ballot-board','.ballot-adoption[title]'].map(selector=>({selector, hidden: false}));
    context.app.querySelectorAll = selectors => surfaces.filter(surface=>selectors.split(',').includes(surface.selector));
    const held = {isConnected: true};
    context[deferred] = held;
    const state = structuredClone(context.savedBase);
    state.preferences.ongoing.streamer = true;
    context.externalState = {state, revision: 2};
    context.drainExternalState();
    assert.equal(rendered.length, 1, deferred);
    assert.ok(surfaces.every(surface=>surface.hidden), deferred);
    assert.equal(context[deferred], held);
    context[deferred] = null;
    context.render();
    assert.match(rendered.at(-1), /口令 ••••••/);
  }
});

test('privacy initializes before the first paint and an older save response preserves the local toggle', async () => {
  const {context, rendered} = appTestPrivacyWindow('room');
  context.saved.preferences.ongoing.streamer = true;
  vm.runInContext(appRendererSlice(
    'history.state.streamer=saved.preferences.ongoing?.streamer===true;',
    'acceptHexRound(boot.hexRound);',
  ), context);
  context.render();
  assert.match(rendered.at(-1), /口令 ••••••/);
  context.saved.preferences.ongoing.count = 50;
  context.ongoing.state.settings.count = 20;
  const olderSave = structuredClone(context.saved);
  let persisted;
  context.persist = async () => { persisted = structuredClone(context.saved); };
  await context.setStreamerPreference(false);
  assert.equal(persisted.preferences.ongoing.streamer, false);
  assert.equal(persisted.preferences.ongoing.count, 50);
  assert.match(rendered.at(-1), /口令 432187/);
  context.acceptSavedState(olderSave, 2, olderSave);
  assert.equal(context.saved.preferences.ongoing.streamer, false);
  assert.equal(context.history.state.streamer, false);
  assert.match(rendered.at(-1), /口令 432187/);
});

test('history slot interpolation preserves literal dollar sequences in names and notes', () => {
  const note = "record $$, $' and $<example>";
  const nameMarkup = '<p>name $$ and $\' inside text</p>';
  const layout = '<div data-history-slot="sidebar-controls"></div><div data-history-slot="advanced-filters"></div>' +
    '<div data-history-slot="sidebar-extra"></div><aside class="history-summary"><summary>页内筛选</summary></aside><footer>tail</footer>';
  const state = {current: 1, tabs: [{id: 1, page: {player: {puuid: 'own'}}, filter: {queue: 420}}]};
  const context = vm.createContext({
    privateHistoryState: structuredClone, championUsage: null, saved: {preferences: {}}, window: {innerWidth: 900},
    baseHistoryView: () => layout, historyNavigationView: () => nameMarkup,
    matchHistoryToolsView: (_tab, {note}) => '<p>' + appTestEscape(note) + '</p>',
    ongoing: {state: {notes: {own: note}}}, ongoingGameAnalysisView: appTestEmptyMarkup,
    advancedHistoryFilters: () => '<p>literal $& in filter text</p>',
  });
  vm.runInContext(appRendererSlice('function matchHistoryView(state,data){', "window.matchMedia('(max-width: 1050px)')"), context);
  const markup = context.matchHistoryView(state, {});
  assert.ok(markup.includes(nameMarkup));
  assert.ok(markup.includes('<p>' + appTestEscape(note) + '</p>'));
  assert.ok(markup.includes('<p>literal $& in filter text</p>'));
  assert.match(markup, /<summary>页内筛选 · 已设置条件<\/summary>/);
  assert.equal(markup.match(/<footer>tail<\/footer>/g)?.length, 1);
  assert.doesNotMatch(markup, /data-history-slot=/);
});

test('build drawer escapes display data and applies read-only markup before its single paint', () => {
  const sample = label => '<mark class="literal">' + label + '</mark>';
  const id = 'Ashe" title="literal hero';
  const build = {
    champion: id, role: 'bottom', mode: 'hex', title: sample('build title'), source: sample('source'),
    adjustments: [{title: sample('adjustment'), text: 'details'}], selectedCoreIndex: 0,
    start: [], granted: [], early: [], missing: [],
    runePage: {primaryStyleId: 1, subStyleId: 2, selectedPerkIds: [10]},
  };
  for (const readOnly of [false, true]) {
    const writes = [];
    const context = vm.createContext({
      buildView: {id, role: build.role, mode: build.mode, conditions: []}, buildReturn: null,
      buildRenderInteraction: {defer: () => false}, configurationReadOnly: () => readOnly,
      activeOverlaySelect: null, pendingBuildRender: false, renderedBuildContext: null,
      overlay: {set innerHTML(value) { writes.push(value); }},
      champ: () => ({id, name: 'Ashe', title: 'Archer'}), getBuild: () => build,
      client: {}, slots: [], saved: {preferences: {}, favorites: []},
      ROLES: [{id: 'bottom', name: 'Bottom'}],
      data: {version: sample('version'), runes: [{id: 1, name: sample('rune tree'), slots: []}]},
      preserveOverlay: () => appTestNoop, refreshingBuilds: new Map(), buildErrors: new Map(),
      itemSetStatuses: new Map(), runeAppliedKeys: new Set(), e: appTestEscape, button: appTestButton,
      boot: {desktop: true}, guideSelection: null,
      buildSelection: () => ({id, role: build.role, mode: build.mode}),
      buildKey: () => 'key', buildSelectionContext: appTestEmptyMarkup, gameDescription: appTestEmptyMarkup,
      preparationEquipment: () => [], savedBuild: () => false, readOnlyConfigurationMarkup: appTestReadOnly,
      ...Object.fromEntries(
        ('taskOwnRole maybeRefreshBuild rememberPreparation syncPreparedGuide roleName portrait rankedCurveLink ' +
          'sourceOpponentNotice loadoutSelector clientControls preparationSummary currentPlayerSelection runeApplicationKey ' +
          'gearSelector coreRouteChoices bottomQuestPlanControl laterItemSelector itemSetControls runeSelector asset ' +
          'runeTargetNotice skillSelector summonerSelector comboSourceLinks foldConfigurationSections reflectRunePending'
        ).split(' ').map(name => [name, appTestEmptyMarkup]),
      ),
    });
    vm.runInContext(appRendererSlice('function renderBuild(){', 'function showResult('), context);
    context.renderBuild();
    assert.equal(writes.length, 1);
    const [markup] = writes;
    for (const label of ['build title', 'version', 'source', 'adjustment', 'rune tree']) {
      assert.ok(markup.includes(appTestEscape(sample(label))), label);
    }
    assert.ok(markup.includes('data-id="' + appTestEscape(id) + '"'));
    assert.match(markup, /<h4><\/h4>/, 'A missing rune tree may still render the other tree');
    assert.doesNotMatch(markup, /<mark\b/);
    assert.match(markup, /<select[^>]*id="build-role"[^>]* disabled>/);
    assert.equal(/data-action="copy-build"[^>]*aria-disabled="true"/.test(markup), readOnly);
  }
});

test('role pools escape both registered display names and fallback hero IDs', () => {
  const overlay = {};
  const name = '<mark>custom hero</mark>', missing = '<strong>missing hero</strong>';
  const context = vm.createContext({
    overlay, closeOverlay: appTestNoop, e: appTestEscape, button: appTestButton,
    ROLES: [{id: 'top', name: 'Top'}], saved: {preferences: {rolePools: {top: {mode: 'only', heroes: ['known', missing]}}}},
    champ: id => id === 'known' ? {name} : undefined,
  });
  vm.runInContext(appRendererSlice('function rolePoolsDialog(){', 'function showAugment('), context);
  context.rolePoolsDialog();
  assert.ok(overlay.innerHTML.includes([name, missing].map(appTestEscape).join('、')));
  assert.doesNotMatch(overlay.innerHTML, /<(mark|strong)\b/);
});

test('renderer sync releases both busy flags when setup or final rendering throws', async () => {
  for (const failure of ['first input', 'final input', 'first render', 'final render']) {
    let reads = 0, paints = 0;
    const error = Error(failure);
    const context = vm.createContext({
      lastSyncStarted: 0, syncing: false, manualSyncing: false, lastRenderedClient: '',
      client: {phase: 'Offline', connected: false}, clientRenderIdentity: () => 'offline',
      matchupContext: appTestEmptyMarkup, recommendationKey: JSON.stringify,
      recommendationInput() {
        if (++reads === (failure === 'first input' ? 1 : failure === 'final input' ? 2 : -1)) throw error;
        return [];
      },
      render() {
        if (++paints === (failure === 'first render' ? 1 : failure === 'final render' ? 2 : -1)) throw error;
      },
      saveChain: Promise.resolve(), api: {async client() { return {phase: 'Offline', connected: false}; }},
      history: {observeClient: appTestNoop}, ongoing: {observeClient: appTestNoop}, championUsage: null,
      route: 'draft', positionClaim: null, matchupTargets: new Map(), lastMatchupSession: '',
      publicClientGameId: () => null, lastClientRead: null, saved: {draft: {}, preferences: {}},
      slots: [], style: 'fun', scope: 'party', soloRole: '',
      reconcileClientDraft: () => ({changed: false}), enemy: [], clientBans: [], unassigned: [],
      runeAppliedKeys: {observe: () => false}, dragPick: null, buildView: null,
      prefetchRankedDraft: async () => {},
      ...Object.fromEntries(
        'drainExternalState scheduleRoomPublish toast refreshClientClock queueCompanionRecommendation'
          .split(' ').map(name => [name, appTestNoop]),
      ),
    });
    vm.runInContext(appRendererSlice('let sharedClient=null;', 'function reflectRunePending('), context);
    await assert.rejects(context.performSync(true, true), value => value === error);
    assert.equal(context.syncing, false);
    assert.equal(context.manualSyncing, false);
    await context.performSync(true, true);
    assert.equal(context.syncing, false);
    assert.equal(context.manualSyncing, false);
  }
});

function appTestPrivateBoard() {
  const starting = [
    {role: 'mid', champion: 'Lux', party: true, locked: true},
    {role: 'bottom', champion: 'Ashe', party: true, locked: true},
  ];
  const key = (role, hero) => 'rift-buddy-bp-private-' + role + '-' + hero;
  const flags = new Map([[key('mid', 'Lux'), '1'], [key('bottom', 'Ashe'), '1']]);
  const slots = structuredClone(starting), saved = {preferences: {}, draft: {slots}, preparations: []};
  const listeners = new Map();
  let invalidated = 0;
  const context = vm.createContext({
    localStorage: {getItem: id => flags.get(id) ?? null, setItem: (id, value) => flags.set(id, value), removeItem: id => flags.delete(id)},
    structuredClone, slots, saved, savedBase: structuredClone(saved), stateRevision: 1,
    activeCreativePlan: null, roomStrategySnapshot: null, buildView: null, guideSelection: null, guideSyncPending: 0,
    guideSyncBase: null, lastGuideSyncKey: '', companionPreview: null, pendingIntentPreparation: null,
    preparations: {restore: appTestNoop, snapshot: () => []}, recommendationKey: JSON.stringify, recommendationInput: () => [],
    rebaseWindowState: appTestRebase, rollbackUnacceptedState: appTestRollback, normalizeBuildSource: value => value,
    buildSourceLocked: true, restoringSave: false, dataState: {selectSource: appTestNoop}, results: [], offset: 0,
    client: {connected: false}, data: {champions: []}, roomOwnRole: () => 'mid', scope: 'party', style: 'fun',
    ROLES: starting.map(({role}) => ({id: role})), moveChampion: appTestMoveChampion, moveDisplayedChampion: appTestMoveDisplayed,
    publicDraftContext: () => context.slots, rankedDraftPolicy: () => ({ranked: false}),
    shareFromSlots: lineup => ({lineup}), captureRoomConfigurations: () => [], captureRoomStrategy: appTestNoop,
    document: {addEventListener: (name, handler) => listeners.set(name, handler)},
    dragPick: null, draggedAt: 0, pendingDragRender: false,
    publicClientGameId: () => null, clientPreparing: false, runeApplying: false, itemSetPending: null,
    taskOwnRole: () => 'mid', currentPlayerSelection: () => ({id: 'Lux'}), movePartyMark: values => values,
    unassignedPublicPicks: () => [], unassigned: [], validPartyCount: () => false,
    invalidate() {
      invalidated++;
      assert.ok(context.roomSharePayload().lineup.every(slot => slot.champion === null));
    },
    ...Object.fromEntries(
      ('afterPositionChange closeOverlay render toast automaticCreativePlan markResultStale cancelRecommendation')
        .split(' ').map(name => [name, appTestNoop]),
    ),
  });
  vm.runInContext(
    appRendererSlice('const bpPrivateSlotKey=', 'function bpSubstituteContext(') +
    appRendererSlice('function roomSharePayload(){', 'async function confirmRoomAdoption(') +
    appRendererSlice('function setCompanionRole(role){', 'function changeConfigurationRole(') +
    appRendererSlice('function finishDrag(){', 'function configurationEventSelection(') +
    appRendererSlice('function acceptSavedState(', 'function drainExternalState(') +
    appRendererSlice('function restoreRejectedSave(', 'function persist(') +
    "function moveConfirm(el){const action='move-confirm';if(false){}" +
    appRendererSlice("else if(action==='move-confirm'){", "else if(action==='style')") + '}',
    context,
  );
  return {starting, flags, key, context, listeners, get invalidated() { return invalidated; }};
}

test('the position action, move dialog and drag swaps keep both BP substitutes private before publishing', () => {
  for (const surface of ['role', 'dialog', 'drag']) {
    const fixture = appTestPrivateBoard();
    const {starting, flags, key, context, listeners} = fixture;
    if (surface === 'role') context.setCompanionRole('bottom');
    if (surface === 'dialog') context.moveConfirm({dataset: {from: 'mid', role: 'bottom'}});
    if (surface === 'drag') {
      const target = {dataset: {dropRole: 'bottom'}};
      context.dragPick = {
        kind: 'slot', role: 'mid', champion: 'Lux', game: null,
        targets: [{role: 'bottom', champion: 'Ashe'}],
      };
      listeners.get('drop')({target: {closest: () => target}, preventDefault() {}});
    }
    assert.equal(fixture.invalidated, 1, surface);
    assert.equal(context.slots.find(slot => slot.role === 'bottom').champion, 'Lux', surface);
    assert.equal(context.slots.find(slot => slot.role === 'mid').champion, 'Ashe', surface);
    assert.equal(flags.get(key('bottom', 'Lux')), '1');
    assert.equal(flags.get(key('mid', 'Ashe')), '1');
    assert.equal(flags.has(key('mid', 'Lux')), false);
    assert.equal(flags.has(key('bottom', 'Ashe')), false);
    assert.deepEqual(context.roomSharePayload().lineup.map(slot => slot.champion), [null, null]);
    context.slots = starting;
    assert.deepEqual(context.roomSharePayload().lineup.map(slot => slot.champion), [null, null],
      'An older window must also keep the substitutes private while the persisted swap is in flight');
  }
});

test('an accepted external swap moves private keys and a rejected local swap restores them', () => {
  const {context, key, flags, starting} = appTestPrivateBoard();
  const initial = structuredClone(context.saved);
  context.moveConfirm({dataset: {from: 'mid', role: 'bottom'}});
  const swapped = {...initial, draft: {...initial.draft, slots: structuredClone(context.slots)}};
  context.saved = structuredClone(swapped);
  context.restoreRejectedSave(initial, swapped);
  assert.deepEqual(structuredClone(context.slots), starting);
  assert.equal(flags.get(key('mid', 'Lux')), '1');
  assert.equal(flags.get(key('bottom', 'Ashe')), '1');
  context.acceptSavedState(swapped, 2);
  assert.equal(flags.get(key('bottom', 'Lux')), '1');
  assert.equal(flags.get(key('mid', 'Ashe')), '1');
  assert.deepEqual(context.roomSharePayload().lineup.map(slot => slot.champion), [null, null]);
  const removed = structuredClone(swapped);
  removed.draft.slots.find(slot => slot.champion === 'Lux').champion = null;
  context.acceptSavedState(removed, 3);
  assert.equal(flags.has(key('bottom', 'Lux')), false);
  assert.equal(flags.get(key('mid', 'Ashe')), '1');
});

test('only the active candidate and build-skill handlers remain', () => {
  const build = appRendererSlice("else if(action==='build'){", "else if(action==='build-partner'");
  assert.equal(build.match(/el\.hasAttribute\('data-result-index'\)/g)?.length, 1);
  assert.match(build, /await prepareCandidate\(el\);return;/);
  assert.doesNotMatch(appRendererSource, /if\(el\.id==='build-skill'\)/);
  const skill = appRendererSlice("const input=event.target;if(!input.hasAttribute('data-skill-index')", '},true);');
  assert.match(skill, /input\.id!=='build-skill'\)return;event\.stopImmediatePropagation\(\)/);
});

// VIEW AND CONTROLLER TESTS

test('draft library escapes imported member roles, champions and combination IDs in both lists',()=>{
  const value='local-"<&',encoded=escapeHtml(value);
  const row={id:value,name:'样本',members:[{champion:value,role:value}],tags:[],steps:[],style:'balanced'};
  const code=section(source('src/draft-library-view.mjs'),'export function combinationRows(','export function combinationDialog(');
  const render=vm.runInNewContext(code.replace('export function','function')+'\ncombinationRows',{
    DUOS:[row],TRIOS:[row],ROLES:[],STYLES:{balanced:{name:'常规'}},e:escapeHtml,button,portrait:()=>'',
    comboMembers:r=>r.members,comboLoadout:()=>'default',communitySources:()=>[],comboSources:()=>[],comboSourceLinks:()=>'',
    duoPlay:()=>null,duoPlayView:()=>''
  });
  for(const kind of ['duos','trios']){
    const html=render({champions:[]},{kind,style:'all'},[]);
    assert.ok(html.includes('data-id="'+encoded+'" data-role="'+encoded+'" data-combo="'+encoded+'"'));
    assert.ok(html.includes('data-action="catalog-edit-entry" data-id="'+encoded+'"'));
    assert.doesNotMatch(html,/local-"<&/);
  }
});

test('companion escapes the root tab attribute and the visible level-by-level skill order',()=>{
  const data=JSON.parse(source('data/game.json')),tab='panel"<&';
  const shell=companionView({data,client:{connected:false},slots:createSlots(),unassigned:[],scope:'party',style:'fun',tab,results:[]});
  assert.ok(shell.includes('data-tab="'+escapeHtml(tab)+'"'));
  const selection={id:'Ashe',role:'bottom',mode:'rift',conditions:[],coreIndex:0};
  const build=getBuild(data.champions.find(h=>h.id===selection.id),selection.role,data,selection);
  const plan=companionPlanView(data,{selection,build:{...build,skillOrder:'<&'}});
  assert.match(plan,/<p title="逐级加点">1级 &lt; · 2级 &amp;<\/p>/);
});

test('cached build source labels, patches, regions and tiers are escaped at the HTML boundary',()=>{
  const value='sample"<&',alternative={patch:value,region:value,tier:value},encoded=escapeHtml(value);
  const code=source('src/build-source-view.mjs').split('export function buildSourceControls(')[1];
  const render=vm.runInNewContext('(function('+code.trim()+')',{
    normalizeBuildSource:()=>({}),selectedBuildReference:()=>null,buildSourceLabel:()=>value,
    cachedBuildAlternatives:()=>[alternative],buildSourceSelectors:()=>'',button,e:escapeHtml,sourceLocked:false
  });
  const html=render({patch:'sample'},{champion:'sample',role:'mid'});
  assert.ok(html.includes('改用 '+encoded+' · '+encoded));
  assert.ok(html.includes('data-cache-region="'+encoded+'" data-cache-tier="'+encoded+'"'));
});

test('Hex configuration escapes evidence captions and handles missing or malformed collection dates',()=>{
  const code=source('src/hex-configuration-view.mjs').replace(/^import .*;\r?$/gm,'').replace('export function','function');
  const evidence={source:'样本"<&',sourceUrl:'https://example.invalid/'};
  const render=vm.runInNewContext(code+'\nhexConfigurationView',{
    e:escapeHtml,button,hexHeroPool:()=>({rows:[],evidence}),isCurrentHexData:()=>true,
    hexPlayerRoutes:()=>[],hexItemSynergies:()=>[],hexPairedMicroRoutes:()=>[],hexManualAugments:()=>[]
  });
  const args={data:{patch:'sample',augments:[]},hero:{id:'sample'},round:{context:'test',revision:1}};
  assert.ok(render(args).includes('有选取记录 · '+escapeHtml(evidence.source)));
  assert.match(render(args),/采集 "/);
  evidence.fetchedAt='1"<&567890-rest';
  assert.ok(render(args).includes('采集 '+escapeHtml(evidence.fetchedAt.slice(0,10))+'"'));
});

test('active reference controls use palette colors with at least 4.5:1 contrast for every theme',()=>{
  const css=source('src/reference.css'),rules=css.match(/[^{}]*\.item-reference-tile\.active[^{}]*\{[^}]+\}/g);
  assert.equal(rules?.length,1);
  for(const selector of ['.item-reference-tile.active','.rune-reference-icon.active','.rune-reference-shard.active'])assert.ok(rules[0].includes(selector));
  assert.match(rules[0],/background:var\(--rb-tint[,)]/);
  assert.match(rules[0],/color:var\(--rb-ink[,)]/);
  const luminance=hex=>hex.slice(1).match(/../g).reduce((sum,channel,index)=>{
    const v=parseInt(channel,16)/255;
    return sum+[.2126,.7152,.0722][index]*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  },0);
  assert.deepEqual(new Set(THEMES.map(t=>t.scheme)),new Set(['dark','light']));
  for(const {id} of THEMES){
    const vars=themeVariables(id),background=luminance(vars['--rb-tint']);
    for(const key of ['--rb-ink','--rb-muted']){
      const foreground=luminance(vars[key]);
      assert.ok((Math.max(foreground,background)+.05)/(Math.min(foreground,background)+.05)>=4.5,id+' '+key);
    }
  }
});

test('game descriptions preserve numerical inequalities and strip game markup',()=>{
  assert.equal(gameDescription('HP < 30% and > 10% <br><b>ok</b>'),'HP < 30% and > 10% \nok');
  assert.equal(gameDescription('<game:stat level="2">@Power@</game:stat>'),'〔动态数值〕');
});

test('ongoing player cards and hover panels use the same positive numeric and legacy lane counts',()=>{
  const player={key:'p',team:'TEAM-100',name:'样本',position:'TOP',spells:[]};
  const analysis={count:5,summary:{avgKda:2.5},winLoss:{all:{count:5,wins:3,losses:2,winRate:.6}}};
  const state={roster:{phase:'champ-select',players:[player]},players:{p:{analysis}},settings:{}};
  const data={champions:[],spells:{}};
  const tip=kind=>ongoingTooltipView(state,{dataset:{ongoingTip:kind,tipPlayer:'p'}},data);
  for(const positions of [{MIDDLE:2,TOP:8},{MIDDLE:{count:2},TOP:{count:8}}]){
    analysis.positions={...positions,UTILITY:0,BOTTOM:Infinity};
    assert.match(ongoingGameView(state,data),/title="历史 上路 8 局"[\s\S]*title="历史 中路 2 局"/);
    assert.match(tip('position'),/历史 上路<\/dt><dd>8 局[\s\S]*历史 中路<\/dt><dd>2 局/);
    assert.doesNotMatch(tip('position'),/历史 (辅助|下路)/);
  }
  assert.match(tip('winrate'),/60%/);
  assert.match(tip('kda'),/2\.5/);
  for(const count of [0,-1]){
    analysis.count=count;
    assert.match(tip('winrate'),/没有可用/);
    assert.match(tip('kda'),/没有可用/);
  }
  analysis.count=5;analysis.winLoss.all.count=-1;
  assert.match(tip('winrate'),/没有可用/);
});

test('private history redacts names in free text while preserving enums, filter operands and action identifiers',()=>{
  const players=['win','TOP','loss','auto'].map((name,i)=>({name,puuid:'sample-'+i}));
  const game={result:'win',position:'TOP',self:players[0],participants:players};
  const original={streamer:true,searchResults:players,tabs:[{
    page:{player:players[0],games:[game]},options:{source:'auto'},filter:{advanced:{rules:[{field:'position',value:'TOP'}]}},
    details:{a:{game}},summary:{title:'TOP vs win',text:'loss auto',arbitrary:'win, TOP',description:'auto'},
    aliases:{summonerName:'win',riotId:'TOP',gameName:'loss',tagLine:'auto'},
    enums:{lane:'TOP',side:'win',team:'win',mode:'auto',role:'TOP',queue:'auto',source:'auto',type:'loss',
      category:'TOP',level:'TOP',tier:'TOP',privacy:'auto',action:'win',field:'TOP',op:'auto',status:'loss',kind:'win'}
  }]};
  const tab=privateHistoryState(original).tabs[0];
  assert.equal(tab.page.games[0].result,'win');
  assert.equal(tab.page.games[0].position,'TOP');
  assert.equal(tab.options.source,'auto');
  assert.equal(tab.filter.advanced.rules[0].value,'TOP');
  assert.deepEqual(tab.enums,original.tabs[0].enums);
  assert.deepEqual(tab.summary,{title:'玩家 2 vs 玩家 1',text:'玩家 3 玩家 4',arbitrary:'玩家 1, 玩家 2',description:'玩家 4'});
  assert.deepEqual(Object.values(tab.aliases),['玩家 1','玩家 2','玩家 3','玩家 4']);
  assert.equal(original.tabs[0].page.player.name,'win');
});

test('challenge ranks are private on stream and the official documentation uses the Electron link action',()=>{
  const tab={filter:{},challenges:{challenges:[{position:731,playersInLevel:900}]}};
  for(const streamer of [false,true]){
    const html=matchHistoryToolsView(tab,{streamer});
    assert.match(html,/data-action="link"[^>]*data-url="https:\/\/developer\.riotgames\.com\/apis#lol-challenges-v1\/GET_getChallengePercentiles"[^>]*>[\s\S]*?官方字段说明<\/button>/);
    assert.doesNotMatch(html,/<a\b[^>]*target="_blank"/);
    if(streamer){assert.match(html,/已上榜/);assert.doesNotMatch(html,/731/);}
    else assert.match(html,/排名 731/);
  }
});

async function replayControllerFixture(){
  const timers=new Map(),actions=[],statuses=[];
  let nextTimer=0,delayedPage=null;
  const games=[{id:1},{id:2}];
  const controller=createHistoryController({
    request:async(op,{id})=>{
      if(op==='page'){const gate=delayedPage;delayedPage=null;if(gate)await gate.promise;return {games,handle:'sample-page'};}
      if(op==='detail')return {game:games.find(g=>g.id===id)};
      if(op==='profile'||op==='timeline')return {};
      const gate=Promise.withResolvers();
      if(op==='replay')actions.push({id,...gate});
      else if(op==='replay-status')statuses.push({id,...gate});
      else assert.fail(op);
      return gate.promise;
    },
    setTimer:callback=>{const id=nextTimer++;timers.set(id,callback);return id;},
    clearTimer:id=>assert.ok(timers.delete(id),'each active timer is cancelled exactly once')
  });
  const tab=await controller.open();
  for(const {id} of games)await controller.detail(id);
  assert.equal(actions.length,0);
  return {controller,tab,timers,actions,statuses,holdNextPage(){return delayedPage=Promise.withResolvers();}};
}

test('concurrent replays poll each game independently and discard superseded actions and status replies',async()=>{
  const {controller,tab,timers,actions,statuses}=await replayControllerFixture();
  const first=controller.replay(1,'download'),second=controller.replay(2,'download'),newFirst=controller.replay(1,'download');
  actions[1].resolve({state:'downloading'});await second;
  actions[2].resolve({state:'checking'});await newFirst;
  actions[0].resolve({state:'watch'});await first;
  assert.equal(timers.size,2);
  assert.equal(tab.details[1].replay.state,'checking');
  const [tick2,tick1]=timers.values(),status2=tick2(),status1=tick1();
  assert.deepEqual(statuses.map(s=>s.id),[2,1]);
  statuses[0].resolve({state:'watch'});await status2;
  assert.deepEqual([...timers.values()],[tick1]);
  const replaced=controller.replay(1,'download');
  assert.equal(timers.size,0);
  actions.at(-1).resolve({state:'downloading'});await replaced;
  statuses[1].reject(Error('old status'));await status1;
  assert.equal(tab.details[1].replay.state,'downloading');
  assert.equal(tab.details[1].error,'');
  assert.equal(timers.size,1);
  controller.clear();assert.equal(timers.size,0);
});

test('reloading, closing and clearing a tab cancel all replay timers and pending actions',async()=>{
  for(const change of ['load','close','clear']){
    const {controller,tab,timers,actions,statuses}=await replayControllerFixture();
    const reads=[controller.replay(1,'download'),controller.replay(2,'download')];
    for(const action of actions)action.resolve({state:'checking'});
    await Promise.all(reads);assert.equal(timers.size,2);
    const pendingStatus=[...timers.values()][0](),pendingAction=controller.replay(2,'watch');
    if(change==='load')await controller.load(tab);
    else if(change==='close')controller.close(tab.id);
    else controller.clear();
    assert.equal(timers.size,0);
    statuses[0].resolve({state:'checking'});actions.at(-1).resolve({state:'downloading'});
    await Promise.all([pendingStatus,pendingAction]);assert.equal(timers.size,0);
  }
});

test('a replay clicked on the previous page while reload is pending cannot outlive the replaced details',async()=>{
  const {controller,tab,timers,actions,holdNextPage}=await replayControllerFixture();
  const oldDetail=tab.details[1],page=holdNextPage(),loading=controller.load(tab);
  const first=controller.replay(1,'download'),second=controller.replay(2,'download');
  actions[1].resolve({state:'checking'});await second;assert.equal(timers.size,1);
  page.resolve();await loading;
  assert.equal(timers.size,0);assert.equal(oldDetail.loading,false);
  actions[0].resolve({state:'checking'});await first;
  assert.equal(timers.size,0);assert.equal(oldDetail.replay,undefined);
});

test('room PINs are masked in entry fields, active LAN text and relay invite tooltips',()=>{
  assert.match(roomPanel({room:null,transport:'lan',pin:'907351'}),/id="room-pin"[^>]*type="password"/);
  for(const transport of ['lan','relay']){
    const room={mode:'host',room:'182645',pin:'907351',members:[],transport,auto:transport==='relay'};
    assert.match(roomPanel({room}),/907351/);
    const privateRoom=roomPanel({room,streamer:true});
    assert.doesNotMatch(privateRoom,/907351/);assert.match(privateRoom,/••••••/);
  }
  const data={champions:[],runes:[],items:{},spells:{}};
  const config={champion:'sample',role:'mid',mode:'rift',start:[],items:[],boots:[],spells:[],skills:'<&'};
  assert.match(roomConfigurationDialog(config,data,'队友'),/1级 <b>&lt;<\/b>[\s\S]*2级 <b>&amp;<\/b>/);
});

test('streamer mode masks pasted LAN invitations and nickname fields before joining',()=>{
  const invite='192.0.2.42:47833#182645/907351', nick='Manual#TAG', detectedNick='Detected#TAG';
  const options={room:null,transport:'lan',invite,nick,detectedNick};
  const regular=roomPanel(options);
  assert.match(regular,/id="room-invite" value="192\.0\.2\.42:47833#182645\/907351"/);
  assert.doesNotMatch(regular,/id="room-invite"[^>]*type="password"/);
  assert.match(regular,/id="room-nick" value="Detected#TAG"/);
  assert.match(roomPanel({...options,detectedNick:''}),/id="room-nick" value="Manual#TAG"/);
  for(const detected of ['',detectedNick]){
    const masked=roomPanel({...options,detectedNick:detected,streamer:true});
    assert.match(masked,/id="room-invite"[^>]*type="password"/);
    assert.match(masked,/id="room-nick" value="玩家"[^>]*readonly/);
    assert.doesNotMatch(masked,/Manual#TAG|Detected#TAG/);
  }
});

test('streamer room members, proposals, voters, adopters and setup dialogs use masked names',()=>{
  const self='HostPlayer#TAG', peer='FriendPlayer#TAG', voter='VoterPlayer#TAG';
  const proposal={lineup:[{role:'mid',champion:'Ahri'}],mode:'rift'}, key=proposalKey(proposal);
  const room={mode:'host',room:'182645',pin:'907351',ballots:true,adoptions:true,members:[
    {self:true,nick:self,share:{ballot:{version:1,proposal,vote:null}}},
    {nick:peer,share:{ballot:{version:1,proposal,vote:null}}},
    {nick:voter,share:{ballot:{version:1,vote:key,accepted:{key,role:'mid'}}}},
  ]};
  const regularPanel=roomPanel({room}), maskedPanel=roomPanel({room,streamer:true});
  const regularBoard=roomBallotView(room,[],[]), maskedBoard=roomBallotView(room,[],[],{streamer:true});
  assert.match(regularPanel,/<b title="FriendPlayer#TAG">FriendPlayer#TAG<\/b>/);
  assert.match(regularBoard,/aria-label="提议者：FriendPlayer#TAG、HostPlayer#TAG"/);
  assert.match(regularBoard,/title="VoterPlayer#TAG · 投票/);
  assert.match(regularBoard,/title="VoterPlayer#TAG：已采用，待预选"/);
  assert.doesNotMatch(maskedPanel+maskedBoard,/HostPlayer#TAG|FriendPlayer#TAG|VoterPlayer#TAG/);
  assert.match(maskedPanel,/<b title="我">我<\/b>/);
  assert.match(maskedPanel,/<b title="队友 2">队友 2<\/b>/);
  assert.match(maskedBoard,/aria-label="提议者：队友 2、我"/);
  assert.match(maskedBoard,/title="队友 3 · 投票/);
  assert.match(maskedBoard,/title="队友 3：已采用，待预选"/);
  assert.match(maskedBoard,/title="队友 2、我提议，查看阵容详情"/);
  assert.match(maskedBoard,new RegExp(`data-proposal-key="${key}"`));

  const data={champions:[],runes:[],items:{},spells:{}}, champ=()=>undefined;
  for(const tab of ['recommend','rankings']){
    const props={data,client:{connected:false},slots:createSlots(),unassigned:[],scope:'party',style:'fun',tab,results:[],room};
    assert.match(companionView(props),/FriendPlayer#TAG/);
    const masked=companionView({...props,preferences:{ongoing:{streamer:true}}});
    assert.doesNotMatch(masked,/HostPlayer#TAG|FriendPlayer#TAG|VoterPlayer#TAG/);
    assert.match(masked,/aria-label="提议者：队友 2、我"/);
  }
  const config={champion:'Ahri',role:'mid',mode:'rift',start:[],items:[],boots:[],spells:[]};
  const file={from:peer,at:0,mode:'rift',configurations:[config]};
  for(const [render,heading] of [
    [streamer=>roomConfigurationDialog(config,data,peer,null,{streamer}),/队友的配置/],
    [streamer=>roomMissingConfigurationDialog({id:'Ahri',role:'mid',mode:'rift',nick:peer,champ,streamer}),/未收到队友的配置/],
    [streamer=>roomPreparationFileDialog(file,champ,{streamer}),/准备文件 · 队友/],
  ]){
    assert.match(render(false),/FriendPlayer#TAG/);
    const masked=render(true);
    assert.doesNotMatch(masked,/FriendPlayer#TAG/);
    assert.match(masked,heading);
  }
});

import {createRoomActionHandler} from '../src/controllers/room-actions.mjs';
function roomAdoptionFixture(kind,{publishReply,confirmationReply}={}){
  const saving=Promise.withResolvers(), published=Promise.withResolvers(), confirmed=Promise.withResolvers();
  const writes=[], saves=[];
  const proposal={lineup:[{role:'mid',champion:'Ahri'}],mode:'rift',configurations:[]};
  const row={key:'friend-key',from:'甲',proposal}, share={...proposal,at:1};
  const origin={mode:'client',room:'182645',sessionGen:1,adoptions:true,members:[{nick:'甲',share}]};
  const context=vm.createContext({
    room:origin,roomShareSig:'',roomShareWarned:false,roomSharePayload:()=>({lineup:proposal.lineup}),
    api:{
      roomPublish(value){writes.push(['share',value.sessionGen]);published.resolve();return publishReply?.promise||Promise.resolve(origin);},
      roomBallot(value){writes.push(['accepted',value.accepted.key,value.roomId,value.sessionGen]);confirmed.resolve();return confirmationReply?.promise||Promise.resolve(origin);},
    },
    applyRoomSnapshot(snapshot){context.room=snapshot;}, persist(options){saves.push(structuredClone(options));return saving.promise;},
    roomBallotBoard:()=>[row], publicDraftContext:()=>[], data:{champions:[]}, client:{connected:false}, scope:'party',
    taskOwnRole:()=>'mid', currentParty:appTestNoop, includePublicPreselection:()=>false, roomLineupIdentity:()=>'origin-share',
    preservePlayerPosition:appTestNoop, slots:[], unassigned:[], soloRole:'mid', saved:{draft:{}},
    localPickEligibility:()=>({}), clientSyncOptions:()=>({}),
    adoptRoomLineup:()=>({slots:proposal.lineup,unassigned:[],creativePlan:null,configurations:[],conflicts:[],configurationErrors:[],loadedMembers:1}),
    activeCreativePlan:null,lastTaskSelection:null,draftComparing:true,creativePlanNotice:'',cancelRecommendation:appTestNoop,
    results:[],offset:0,companionPreview:null,companionTab:'room',closeOverlay:appTestNoop,lastAdoptedRoomShare:'',companionScroll:new Map(),
    render:appTestNoop,toast:appTestNoop,preparations:{remember:appTestNoop},
  });
  vm.runInContext(appRendererSlice('async function confirmRoomAdoption(', 'function scheduleRoomPublish(){'),context);
  const roomActions=createRoomActionHandler({
    api:context.api,overlay:{},state:context,preparations:context.preparations,companionScroll:context.companionScroll,
    roomBallotBoard:context.roomBallotBoard,adoptRoomLineup:context.adoptRoomLineup,
    roomLineupIdentity:context.roomLineupIdentity,localPickEligibility:context.localPickEligibility,
    publicDraftContext:context.publicDraftContext,taskOwnRole:context.taskOwnRole,currentParty:context.currentParty,
    includePublicPreselection:context.includePublicPreselection,preservePlayerPosition:context.preservePlayerPosition,
    clientSyncOptions:context.clientSyncOptions,cancelRecommendation:context.cancelRecommendation,
    persist:context.persist,publishRoomShare:opts=>context.publishRoomShare(opts),
    confirmRoomAdoption:(cur,adopted)=>context.confirmRoomAdoption(cur,adopted),
    closeOverlay:context.closeOverlay,render:context.render,toast:context.toast,
    champ:()=>null,roleName:r=>r,
  });
  const adoption=roomActions.handleAction(`room-adopt-${kind}`,{dataset:{key:row.key,member:row.from,share:'origin-share'}});
  return {adoption,saving,published,confirmed,context,origin,writes,saves};
}

test('adoption saves locally and skips publication when the room or generation changes during the save',async()=>{
  for(const kind of ['lineup','ballot'])for(const replacement of ['other-room','same-code','same-session']){
    const {adoption,saving,context,origin,writes,saves}=roomAdoptionFixture(kind);
    if(replacement==='other-room')context.room={...origin,room:'280315',sessionGen:2};
    if(replacement==='same-code')context.room={...origin,sessionGen:2};
    saving.resolve();await adoption;
    assert.equal(context.slots[0].champion,'Ahri');
    assert.deepEqual(writes,replacement==='same-session'?(kind==='ballot'?[['share',1],['accepted','friend-key',origin.room,1]]:[['share',1]]):[],`${kind}, ${replacement}`);
    assert.deepEqual(saves,[{throwOnError:true,publishRoom:false}]);
  }
});

test('ballot adoption keeps a replacement room when publication or confirmation returns late',async()=>{
  for(const delayed of ['publishReply','confirmationReply']){
    const reply=Promise.withResolvers();
    const {adoption,saving,published,confirmed,context,origin,writes}=roomAdoptionFixture('ballot',{[delayed]:reply});
    saving.resolve();await (delayed==='publishReply'?published:confirmed).promise;
    const replacement={...origin,sessionGen:2};
    context.room=replacement;
    reply.resolve(origin);await adoption;
    assert.equal(context.room,replacement);
    assert.deepEqual(writes,delayed==='publishReply'?[['share',1]]:[['share',1],['accepted','friend-key',origin.room,1]]);
  }
});

test('build options escape partner, loadout, rune and skill IDs and skill-order text',()=>{
  const value='sample"<&',encoded=escapeHtml(value),data={champions:[],runes:[]};
  const member={champion:value,role:value},option={id:value,name:'测试',order:'QWE',page:{selectedPerkIds:[1]}};
  const build={mode:'rift',selectionWarnings:[],combo:{members:[member]},loadoutOptions:[option],runeOptions:[option],skillChoices:[option],selectedSkill:option,skillOrder:'<&'};
  const loadout=loadoutSelector(build,data),runes=runeSelector(build,data),skills=skillSelector(build);
  assert.ok(loadout.includes('data-id="'+encoded+'" data-role="'+encoded+'"'));
  assert.ok(loadout.includes('data-action="build-loadout" data-id="'+encoded+'"'));
  assert.ok(runes.includes('data-action="build-rune" data-id="'+encoded+'"'));
  assert.ok(skills.includes('value="'+encoded+'"'));
  assert.match(skills,/class="skill-sequence"[\s\S]*<b>&lt;<\/b>[\s\S]*<b>&amp;<\/b>/);
});
