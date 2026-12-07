import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {hexHudRendererFixture} from './fixtures/hex-hud-renderer.mjs';

const readSource = path => readFile(new URL('../src/' + path, import.meta.url), 'utf8');

const auditHudState = {
  gameId: '42', hero: 'Ahri', layoutVersion: 7, inventoryKnown: true,
  ownedAugments: [{id: 58, name: '强化一', rarity: 'kGold', tier: 'A'}],
  nextItem: {id: 3157, name: '初始装备'}
};

test('Hex HUD keeps remove and clear clickable when inventory changes during a press', async () => {
  for (const [selector, action] of [
    ['[data-remove-id]', ['remove', 58]],
    ['[data-action="clear"]', ['clear']]
  ]) {
    const f = await hexHudRendererFixture();
    f.render(auditHudState);
    const button = f.root.querySelector(selector);
    assert.ok(button?.isConnected);
    f.dispatch('pointerdown', button);
    f.render({...auditHudState, nextItem: {id: 3089, name: '更新装备'}});
    assert.equal(f.root.querySelector(selector), button);
    assert.ok(button.isConnected);
    assert.match(f.details(), /初始装备/);

    f.dispatch('pointerup', button);
    f.dispatch('click', button);
    f.flushTimers();
    assert.deepEqual(f.actions, [action]);
    assert.equal(f.root.querySelector(selector), button);
    assert.match(f.details(), /更新装备/);
  }
});

test('Hex HUD coalesces scroll events and sends regions only for changed bounds or layout revisions', async () => {
  const f = await hexHudRendererFixture();
  f.render(auditHudState);
  f.frame();
  assert.equal(f.reports.length, 1);
  assert.equal(f.reports[0][1].layoutVersion, 7);
  const scroll = f.root.querySelector('.hud-augs');
  const burst = () => {
    for (let i = 0; i < 20; i++) f.dispatch('scroll', scroll);
    assert.equal(f.frames.length, 1);
  };
  burst();
  f.frame();
  assert.equal(f.reports.length, 1);

  scroll.scrollTop = 6;
  burst();
  assert.equal(f.reports.length, 1);
  f.frame();
  assert.equal(f.reports.length, 2);
  assert.equal(f.reports[1][0].at(-1).y, 30);
  assert.equal(f.reports[1][0].at(-1).height, 20);
  burst();
  f.frame();
  assert.equal(f.reports.length, 2);

  f.render({...auditHudState, layoutVersion: 8});
  burst();
  f.frame();
  assert.equal(f.reports.length, 3);
  assert.equal(f.reports[2][1].layoutVersion, 8);
});

test('Hex scan displays percentage-point deltas and preserves the weak-card warning alongside reroll evidence', async () => {
  const {formatHexPoints} = await import('../src/core/hex-augment-tiers.mjs');
  let render;
  const root = {innerHTML: '', addEventListener() {}};
  const source = (await readSource('hex-scan.mjs')).replace(/^import .+\r?\n/gm, '');
  vm.runInNewContext(source, {
    document: {getElementById: () => root},
    window: {
      addEventListener() {},
      hexScan: {bootstrap: async () => null, onUpdate(fn) { render = fn; }}
    },
    e: auditHtmlEscape, formatHexPoints
  });
  const slots = [{id: 58}, {id: 59}, {id: 60}];
  const cards = slots.map(({id}) => ({
    id, name: '强化 ' + id, winRate: 55, delta: 5, games: 100, conflicts: ['机制冲突'], synergies: [], tier: 'C'
  }));
  const verdict = {
    cards, rerollSuggested: true,
    rerollAdvice: {shouldReroll: true, allConflict: true, evDelta: 1.5, upgradeChance: 0.83, poolSize: 6, label: '等权估算'}
  };
  render({slots, verdict});
  assert.match(root.innerHTML, /55\.0%.*\(\+5\.0 点\)/u);
  assert.match(root.innerHTML, /较英雄基准 \+5\.0 个百分点/u);
  assert.match(root.innerHTML, /三张均偏弱或冲突，建议刷新/u);
  assert.match(root.innerHTML, /同池刷新期望 \+1\.5 点 · 改善概率 83%/u);
  assert.match(root.innerHTML, /以避开冲突计 · 同池 6 项等权估算/u);

  render({slots: [...slots.slice(0, 2), {id: 61}], verdict});
  assert.match(root.innerHTML, /识别中…/u);
  assert.match(root.innerHTML, /三张均偏弱或冲突/u);
  assert.doesNotMatch(root.innerHTML, /同池刷新期望/u);
});

test('Hex augment rankings retain the visible-pick denominator with or without optional coverage details', async () => {
  const {asset, button} = await import('../src/ui.mjs');
  const source = (await readSource('hex-draft-view.mjs'))
    .replace(/^import .+\r?\n/gm, '')
    .replace(/^export function /gm, 'function ');
  const render = vm.runInNewContext(source + '\nhexAugmentRankingView', {
    hexAugmentStatistics: stats => stats, e: auditHtmlEscape, asset, button
  });
  const stats = {
    shareBasis: 'augment-pick-share', shareLabel: '全英雄选取份额', shareDenominator: 1250,
    source: 'Mayhem:Meta', sourceUrl: 'https://mayhemmeta.com', regionScope: '全球统计', patch: '16.23',
    attribution: 'Mayhem:Meta', rows: [{id: 58, name: '强化', games: 125, winRate: 0.55, holdingShare: 0.1}]
  };
  for (const metadata of [{coveredHeroCount: 7, refreshedAt: '2026-11-28T13:05:00Z'}, {}]) {
    const html = render({...stats, ...metadata});
    if (metadata.coveredHeroCount) {
      assert.match(html, /覆盖 7 位英雄 · 更新于 2026-11-28/u);
    } else {
      assert.doesNotMatch(html, /覆盖|更新于|undefined/u);
    }
    assert.match(html, /1,250 次选取为分母/u);
    assert.match(html, /全英雄选取份额 10\.00%/u);
    assert.match(html, /不代表出现概率或三选一选择率/u);
  }
});

test('same-route props preserve the connected composing input, and empty history tabs detach and restore the list', async () => {
  let templateCount = 0, mounts = 0, activeHost, latestProps;
  const input = {composing: true, focus() { doc.activeElement = input; }};
  const doc = {
    activeElement: null,
    createElement(tag) {
      if (tag === 'template') {
        templateCount++;
        const fragment = {
          querySelector(selector) {
            if (!fragment.html.includes(selector.slice(1, -1))) return null;
            return {replaceWith(host) { host.remove(); fragment.host = host; }};
          }
        };
        return {content: fragment, set innerHTML(html) { fragment.html = html; }};
      }
      const host = {
        isConnected: false, setAttribute() {}, contains: node => node === input,
        remove() {
          if (host.isConnected && doc.activeElement === input) {
            input.composing = false;
            doc.activeElement = null;
          }
          host.isConnected = false;
        }
      };
      return host;
    }
  };
  const root = {
    contains: node => Boolean(node && node === activeHost && node.isConnected),
    replaceChildren(fragment) { activeHost = fragment.host; activeHost.isConnected = true; },
    set innerHTML(_) { activeHost?.remove(); }
  };
  const source = (await readSource('vue/route-host.mjs')).replace(/^import .*;$/gm, '').replace('export function', 'function');
  const routes = vm.runInNewContext(source + '\ncreateVueRouteHost()', {
    document: doc, FavoriteList: {}, HistoryCards: {}, ChampionLibrary: {}, PatchNotes: {},
    createApp: () => ({mount() { mounts++; }, unmount() {}}),
    shallowRef: () => ({set value(props) { latestProps = props; }})
  });
  const render = (route, tab, empty = false) => routes.render(root,
    empty ? '<main>加载中</main>' : '<main><div data-vue-route="' + route + '"></div></main>',
    {route, props: {tab}});
  render('builds', 1);
  const library = activeHost;
  input.focus();
  assert.equal(render('builds', 2).reusedShell, true);
  assert.equal(templateCount, 1);
  assert.equal(doc.activeElement, input);
  assert.equal(input.composing, true);
  assert.equal(activeHost, library);
  assert.equal(latestProps.tab, 2);
  render('history', 3);
  const history = activeHost;
  assert.equal(render('history', 4, true).mounted, false);
  assert.equal(routes.update('history', {tab: 4}), false);
  render('history', 3);
  assert.equal(mounts, 2);
  assert.equal(activeHost, history);
  assert.equal(latestProps.tab, 3);
  assert.equal(render('draft', 0).mounted, false);
  assert.equal(routes.current, null);
});

test('narrow postgame score detail follows the focused or hovered row across the scrolled viewport', async () => {
  const handlers = new Map();
  const bounds = {top: 45, bottom: 350, left: 12, right: 600};
  const anchor = {top: 280, bottom: 310, right: 565};
  const viewport = {getBoundingClientRect: () => bounds, matches: selector => selector === '.postgame-content'};
  const styles = new Map();
  const box = {
    dataset: {}, style: {setProperty: (name, value) => styles.set(name, value)},
    closest: selector => selector === '.postgame-content' ? viewport : box,
    getBoundingClientRect: () => anchor
  };
  const root = {
    addEventListener: (name, fn) => handlers.set(name, fn),
    querySelectorAll: () => [box]
  };
  const source = (await readSource('postgame.mjs')).replace(/^import .*;$/m, '').replace('export function render', 'function render');
  vm.runInNewContext(source, {document: {getElementById: () => root}, window: {innerWidth: 620, addEventListener() {}}});
  handlers.get('pointerover')({target: box});
  assert.equal(box.dataset.detailSide, 'above');
  assert.equal(styles.get('--detail-height'), '227px');
  anchor.top = 65;
  anchor.bottom = 95;
  handlers.get('scroll')({target: viewport});
  assert.equal(box.dataset.detailSide, 'below');
  assert.equal(styles.get('--detail-height'), '247px');
  anchor.top = 245;
  anchor.bottom = 275;
  handlers.get('focusin')({target: box});
  assert.equal(box.dataset.detailSide, 'above');
  assert.equal(styles.get('--detail-height'), '192px');
});

test('an incremental update failure exposes a full download only on the explicit full-package action', async () => {
  const source = await readSource('app.mjs');
  const slice = (start, end) => {
    const from = source.indexOf(start), to = source.indexOf(end, from);
    assert.ok(from >= 0 && to > from);
    return source.slice(from, to);
  };
  const calls = [];
  let push;
  const context = vm.createContext({
    appUpdate: {phase: 'available'}, render() {}, toast() {}, route: 'settings',
    document: {}, patchAppUpdateProgress: () => false,
    api: {
      onAppUpdate: fn => { push = fn; },
      downloadAppUpdate: async (...args) => { calls.push(args); }
    }
  });
  vm.runInContext(slice('let updateMirrorSave=', 'async function stopAppUpdateDownload('), context);
  vm.runInContext(source.split('\n').find(line => line.startsWith(' api.onAppUpdate?.(')), context);
  vm.runInContext("async function click(action){if(false){} " +
    slice("else if(action==='app-update-download')", "else if(action==='app-update-cancel')") + "}", context);
  context.api.downloadAppUpdate = async (...args) => {
    calls.push(args);
    assert.equal(context.appUpdate.incrementalFailed, false);
    push({phase: 'error', incrementalFailed: true});
    throw Error('incremental verification failed');
  };
  await context.click('app-update-download');
  assert.deepEqual(calls, [[]]);
  assert.equal(context.appUpdate.incrementalFailed, true);
  context.api.downloadAppUpdate = async (...args) => { calls.push(args); };
  await context.click('app-update-download-full');
  assert.equal(context.appUpdate.incrementalFailed, false);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [[], [{forceFull: true}]]);
});

import {createSlots as createAuditDraftSlots,recommend as recommendAuditDraft} from '../src/core/recommend.mjs';
import {localPickEligibility as auditLocalEligibility,pickEligibilityContext as auditEligibilityContext} from '../src/core/pick-eligibility.mjs';
import {memberAdoption as auditMemberAdoption} from '../src/core/room-ballot.mjs';
import {roomBallotView as auditRoomBallotView} from '../src/room-ballot-view.mjs';
import {proposalKey as auditProposalKey} from '../src/core/room.mjs';
import {aggregateCombatStats as auditCombatStats,combatWindow as auditCombatWindow,duel as auditDuel,tradeEdge as auditTradeEdge,killThreshold as auditKillThreshold} from '../src/core/live-estimate.mjs';
import {jungleGuidance as auditJungleGuidance} from '../src/core/jungle-guidance.mjs';
import {jungleRouteMap as auditJungleMap,routeStepButton as auditJungleStep} from '../src/jungle-route-view.mjs';
import {holdRenderDuringPointer as auditPointerHold} from '../src/pointer-render.mjs';
import {guideRenderContext as auditGuideContext} from '../src/guide-render-context.mjs';
import {escape as auditHtmlEscape} from '../src/ui.mjs';

const auditAlgorithmData=JSON.parse(await readFile(new URL('../data/game.json',import.meta.url),'utf8'));
const auditHero=id=>auditAlgorithmData.champions.find(champion=>champion.id===id);

test('BP explains the exact filter that reaches zero using counts from the real candidate search',()=>{
 const champions=auditAlgorithmData.champions;
 const slots=createAuditDraftSlots().map(slot=>({...slot,party:slot.role==='mid'}));
 const session={gameId:'20',localPlayerCellId:1,myTeam:[{cellId:1,championId:0,assignedPosition:'MIDDLE'}],theirTeam:[],bans:[]};
 const now=Date.UTC(2026,9,21),ahri=auditHero('Ahri').key,lux=auditHero('Lux').key;
 function options(pickable,disabled,changes={}){
  const client={connected:true,phase:'ChampSelect',session,eligibility:{context:auditEligibilityContext(session),localPlayerCellId:1,receivedAt:new Date(now).toISOString(),pickable,disabled}};
  const {eligibleByRole,eligibilityStepsByRole}=auditLocalEligibility(client,slots,champions,{now,scope:'solo',soloRole:'mid'});
  return {slots,champions,scope:'solo',soloRole:'mid',eligibleByRole,eligibilityStepsByRole,limit:1,...changes};
 }
 const cases=[
  [options([],[]),/本机可选资格筛到 0 位/,[['本机可选资格',0]]],
  [options([ahri],[ahri]),/临时禁用筛到 0 位/,[['本机可选资格',1],['临时禁用',0]]],
  [options([ahri],[],{publicBans:['Ahri']}),/本局禁用筛到 0 位/,[['本局禁用',0]]],
  [options([ahri],[],{enemy:['Ahri']}),/公开已选筛到 0 位/,[['公开已选',0]]],
  [options([ahri],[],{poolMode:'only',pool:['Lux']}),/个人英雄池筛到 0 位/,[['个人英雄池',0]]],
  [options([ahri,lux],[],{publicBans:['Lux'],poolMode:'only',pool:['Ahri'],rolePools:{mid:{mode:'only',heroes:['Lux']}}}),/分路英雄池筛到 0 位/,[['本机可选资格',2],['本局禁用',1],['个人英雄池',1],['分路英雄池',0]]],
 ];
 for(const [input,message,expected] of cases){
  assert.throws(()=>recommendAuditDraft(input),error=>{
   assert.match(error.message,/中路没有可选英雄/);
   assert.match(error.message,message);
   for(const [label,remaining] of expected)assert.ok(error.candidateFilterSteps.some(step=>step.label===label&&step.remaining===remaining));
   return true;
  });
 }
 assert.equal(recommendAuditDraft(options([ahri],[]))[0].slots.find(slot=>slot.role==='mid').champion,'Ahri');
});

test('room adoption compares shared configurations and renders escaped, concrete changes',()=>{
 const config={champion:'Ashe',role:'bottom',mode:'rift',patch:'16.20',start:[1055],items:[3031,3085],boots:[3006],
  runes:{primaryStyleId:8000,subStyleId:8300,selectedPerkIds:[8005,8009,9104,8014,8304,8345,5005,5008,5001]},
  spells:['SummonerFlash','SummonerBarrier'],skills:'WQEW',priority:'WQE',first:'WQE'};
 const proposal={lineup:[{role:'bottom',champion:'Ashe'}],mode:'rift',configurations:[config]};
 const key=auditProposalKey(proposal),row={key,proposal};
 const share={ballot:{version:1,proposal,vote:key,accepted:{key,role:'bottom'}},pick:{champion:'Ashe',role:'bottom',mode:'rift'}};
 const member={nick:'<队友>',share};
 assert.equal(auditMemberAdoption(member,row).state,'pending-configuration');
 share.configurations=[{...config,spells:[...config.spells].reverse(),note:'Different description'}];
 assert.equal(auditMemberAdoption(member,row).state,'matched');
 share.configurations[0].runes={...config.runes,selectedPerkIds:[...config.runes.selectedPerkIds.slice(0,-1),5002]};
 assert.equal(auditMemberAdoption(member,row).configurationSummary,'符文已换、出装一致');
 const html=auditRoomBallotView({mode:'host',ballots:true,members:[member]},[],auditAlgorithmData.champions);
 assert.match(html,/<p class="ballot-adoption has-change"[^>]*>已采用 1 · &lt;队友&gt;：符文已换、出装一致<\/p>/);
 assert.doesNotMatch(html,/<队友>/);
 share.configurations=[{...config,spells:['SummonerFlash','SummonerHeal']}];
 assert.match(auditMemberAdoption(member,row).configurationSummary,/召唤师技能已换/);
});

test('duel evaluates one short and two full windows with the same totals and edge',()=>{
 const own=auditHero('Ashe'),enemy=auditHero('Ahri'),ownLevel=9,enemyLevel=11;
 const ranks={Q:3,W:4,E:1,R:1},enemyItems=[{id:'1029',count:1}],spellbook=auditAlgorithmData.spellbook;
 const ownAgg=auditCombatStats(own,ownLevel,[{id:'3153',count:1}],auditAlgorithmData);
 const enemyAgg=auditCombatStats(enemy,enemyLevel,enemyItems,auditAlgorithmData);
 const points=Object.values(ranks).reduce((sum,rank)=>sum+rank,0);
 const settings={skills:ranks,spellbook,defenderLevel:enemyLevel};
 const long=auditCombatWindow(own,enemy,ownLevel,ownAgg,enemyAgg,points,settings);
 const short=auditCombatWindow(own,enemy,ownLevel,ownAgg,enemyAgg,points,{...settings,windowSeconds:2});
 let ownHits=0,enemyArmorReads=0;
 const observedAgg={...ownAgg,get onHit(){ownHits++;return ownAgg.onHit;},get armor(){enemyArmorReads++;return ownAgg.armor;}};
 const result=auditDuel(own,ownLevel,observedAgg,ranks,enemy,enemyLevel,auditAlgorithmData,enemyItems,spellbook);
 assert.equal(ownHits,long.attacks+short.attacks,'Each own auto attack is evaluated during only its own window');
 assert.equal(enemyArmorReads,2,'Only one opposing window checks and reads our armor');
 assert.deepEqual(result,{
  enemy:{id:enemy.id,name:enemy.name,level:enemyLevel},approx:true,
  edge:auditTradeEdge(own,ownLevel,ownAgg,enemy,enemyLevel,enemyAgg,auditAlgorithmData,{mine:points,theirs:null},{mineSkills:ranks,spellbook}),
  killMine:long.total,killTheirs:auditKillThreshold(enemy,enemyLevel,enemyAgg,own,ownLevel,ownAgg,null,{spellbook}),
  mineSkillBasis:long.basis,mineWindow:long,mineShort:short,
 });
});

test('jungle HUD identifies the two highest-priority blockers and drops the hint once ready',async()=>{
 const notes={lane:'mid',at:80,pushed:true,follow:true,control:true,safe:true};
 const live={matched:true,mapId:11,queueId:420,teamSide:'blue',gameTime:180,skills:{Q:1,W:0,E:1,R:0},stats:{hp:650,maxHp:1000}};
 const make=(live,notes)=>auditJungleGuidance({champion:'Elise',role:'jungle',mode:'rift',patch:'16.20',live,notes});
 const jungle=make(live,notes);
 assert.deepEqual(jungle.gankGaps,['基础技能未学齐','上次抓人条件确认已过期']);
 assert.equal(jungle.ready,false);
 assert.deepEqual(make({...live,stats:{hp:200,maxHp:1000}},notes).gankGaps,['自身血量低于四成','基础技能未学齐']);
 const fresh=make({...live,skills:{...live.skills,W:1}},{...notes,at:180});
 assert.deepEqual(fresh.gankGaps,[]);
 assert.equal(fresh.ready,true);
 const root={innerHTML:'',addEventListener(){}};
 let update;
 const source=(await readFile(new URL('../src/jungle.mjs',import.meta.url),'utf8')).replace(/^import .*;\r?\n/gm,'');
 await vm.runInNewContext('(async()=>{' + source + '\n})()',{
  document:{getElementById:()=>root,addEventListener(){}},
  window:{jungleWidget:{bootstrap:async()=>({jungle,time:180}),onUpdate:handler=>{update=handler;}}},
  setTimeout,clearTimeout,holdRenderDuringPointer:auditPointerHold,guideRenderContext:auditGuideContext,
  e:auditHtmlEscape,jungleRouteMap:auditJungleMap,routeStepButton:auditJungleStep,
  applyPresentation:()=>{},windowResizeGrip:'',installWindowResize:()=>{},
 });
 assert.match(root.innerHTML,/<b>抓人条件待核对<\/b> · 基础技能未学齐、上次抓人条件确认已过期/);
 update({jungle:fresh,time:180});
 assert.match(root.innerHTML,/<b>中路可比较抓人机会<\/b>/);
 assert.doesNotMatch(root.innerHTML,/抓人条件待核对/);
});

async function auditHistoryPage(games, options = {}) {
 const {createHistoryController} = await import('../src/match-history-controller.mjs');
 const controller = createHistoryController({...options, request(op, params) {
  if (op === 'page') return Promise.resolve({handle: 'audit', games, start: params.start || 0, count: games.length, hasMore: false});
  if (op === 'profile') return Promise.resolve({});
  return options.request(op, params);
 }});
 const tab = await controller.open();
 return {controller, tab};
}

test('audit #10 collection clears explicit empty filters and reuses omitted filters', async () => {
 const games = [[22, 'BOTTOM'], [11, 'JUNGLE'], [22, 'TOP']].map(([champion, position], i) => ({
  id: i + 1, queue: 420, self: {champion, position},
 }));
 const {controller, tab} = await auditHistoryPage(games);
 await controller.collect({champion: 22, position: 'BOTTOM', scanFromStart: true});
 assert.deepEqual(controller.visible().map(g => g.id), [1]);
 await controller.collect({useFilters: true, scanFromStart: true});
 assert.deepEqual(tab.page.games.map(g => g.id), [1]);
 assert.deepEqual(tab.collectionResult, {scanned: 3, matched: 1, limit: 500});
 await controller.collect({champion: null, position: '', scanFromStart: true});
 assert.deepEqual(tab.filter, {excludePve: true});
 assert.deepEqual(controller.visible().map(g => g.id), [1, 2, 3]);
});

test('audit #15 a stale timeline rejection cannot modify the new page or source', async () => {
 for (const change of [{start: 20}, {source: 'sgp', start: 0}]) {
  const pending = Promise.withResolvers();
  let reads = 0;
  const {controller, tab} = await auditHistoryPage([{id: 1, queue: 420, self: {}}], {
   request(op) { assert.equal(op, 'timeline'); reads++; return pending.promise; },
  });
  const old = controller.loadAnalysisDetails();
  assert.equal(reads, 1);
  await controller.load(tab, change);
  pending.reject(Error('old timeline unavailable'));
  await old;
  assert.equal(tab.analysisError, '');
  assert.equal(tab.analysisLoading, false);
  assert.deepEqual(tab.timelines, {});
 }
});

test('audit analysis paints the first timeline immediately and batches a 20-game analysis', async () => {
 const games = Array.from({length: 20}, (_, i) => ({id: i + 1, queue: 420, self: {}}));
 const timelines = Object.fromEntries(games.map(({id}) => [id, {gold: id * 100}]));
 const analyze = (rows, {timelines}) => ({
  games: rows.length, samples: Object.keys(timelines).length,
  gold: rows.reduce((sum, {id}) => sum + (timelines[id]?.gold || 0), 0),
 });
 let current, reads = 0;
 const paints = [];
 const {controller, tab} = await auditHistoryPage(games, {
  analyze, onChange() { if (current) paints.push({...current.analysis}); },
  async request(op, {id}) {
   assert.equal(op, 'timeline');
   if (++reads === 2) assert.deepEqual(paints.at(-1), {games: 20, samples: 1, gold: 100});
   return {timeline: timelines[id]};
  },
 });
 current = tab;
 await controller.loadAnalysisDetails();
 assert.equal(reads, 20);
 assert.deepEqual(tab.timelines, timelines);
 assert.deepEqual(tab.analysis, analyze(games, {timelines}));
 assert.deepEqual(paints.at(-1), tab.analysis);
 assert.ok(paints.length <= 9, '20 reads should take at most nine redraws including loading states');
});

test('audit #14 repeated arena observations resolve an unknown teammate exactly once', async () => {
 const {createOngoingGameController} = await import('../src/ongoing-game-controller.mjs');
 let group;
 const roster = () => ({
  key: 'arena', session: 'arena-session', phase: 'in-game', gameId: 77, mode: 'CHERRY', queue: 1700,
  players: [
   {key: 'one', puuid: 'self-fixture', self: true, group: 3, team: 'TEAM-ALL'},
   {key: 'two', puuid: 'ally-fixture', group, team: 'TEAM-ALL'},
  ], teams: {'TEAM-ALL': ['one', 'two']},
 });
 const controller = createOngoingGameController({
  request: async op => op === 'roster' ? roster() : op === 'page' ? {games: [], hasMore: false} : {},
  analyze: () => null, teamAnalyze: () => null, infer: () => [],
 });
 await controller.refresh();
 assert.deepEqual(controller.state.met['ally-fixture'], {count: 1, ally: 0, enemy: 0, unknown: 1});
 group = 3;
 for (let i = 0; i < 2; i++) {
  await controller.refresh();
  assert.deepEqual(controller.state.met['ally-fixture'], {count: 1, ally: 1, enemy: 0, unknown: 0});
 }
});


test('audit #11 partial timeline coverage clears both dragon count and first timestamp', async () => {
 const {analyzeTimeline} = await import('../src/core/match-history/timeline-analysis.mjs');
 const {timelineAnalysisView} = await import('../src/match-history-timeline-view.mjs');
 const game = {map: 11, mode: 'CLASSIC', self: {id: 1, teamId: 100, position: 'MIDDLE'}, participants: []};
 const event = {type: 'ELITE_MONSTER_KILL', monster: 'DRAGON', timestamp: 540000, killerTeamId: 100};
 const timeline = {frames: [{timestamp: 0, eventsKnown: true}, {timestamp: 540000, eventsKnown: true}], events: [event]};
 assert.deepEqual(analyzeTimeline(game, timeline).objectives.dragon, {count: 1, first: 540});
 assert.match(timelineAnalysisView(game, timeline), /小龙<\/dt><dd>1 · 首次 9:00/);
 timeline.frames[0].eventsKnown = false;
 assert.deepEqual(analyzeTimeline(game, timeline).objectives.dragon, {count: null, first: null});
 const html = timelineAnalysisView(game, timeline);
 assert.match(html, /小龙<\/dt><dd>未读取<\/dd>/);
 assert.doesNotMatch(html, /未读取 · 首次/);
});

test('audit #18 the last replay status check stops the timer and repaints the manual check action', async () => {
 const {historyCardsView} = await import('../src/match-history-view.mjs');
 const game = {id: 1, queue: 420, self: {id: 1, result: 'win', champion: 22}, participants: [], teams: []};
 let tick, cleared = 0, checks = 0, changes = 0;
 const {controller, tab} = await auditHistoryPage([game], {
  async request(operation) {
   if (operation === 'detail') return {game};
   if (operation === 'timeline') return {timeline: {frames: [], events: []}};
   if (operation === 'replay-status') checks++;
   else assert.equal(operation, 'replay');
   return {state: 'downloading', progress: 27};
  },
  setTimer(fn) { tick = fn; return 7; },
  clearTimer(id) { assert.equal(id, 7); cleared++; },
  onChange() { changes++; },
 });
 await controller.detail(1, 'events');
 await controller.replay(1, 'download');
 for (let i = 0; i < 119; i++) await tick();
 assert.equal(cleared, 0);
 const data = {champions: [], items: {}, runes: [], spells: {}, augments: []};
 const card = () => historyCardsView(controller.state, data).items[0].html;
 assert.doesNotMatch(card(), /自动检查已暂停/);
 const before = changes;
 await tick();
 assert.equal(checks, 120);
 assert.equal(cleared, 1);
 assert.equal(changes, before + 1);
 assert.equal(tab.details[1].replay.pollingPaused, true);
 assert.match(card(), /自动检查已暂停，可点检查回放/);
 assert.match(card(), /data-replay="status"/);
 await tick();
 assert.equal(checks, 120);
});

