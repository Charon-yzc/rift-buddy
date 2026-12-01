import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import game from '../data/game.json' with {type:'json'};
import {adaptEquipment} from '../src/core/adaptive-build.mjs';
import {getBuild} from '../src/core/builds.mjs';
import {verifyCommunityCandidate} from '../src/core/community-radar.mjs';
import {createCurrentGameTracker} from '../src/core/game-context.mjs';
import {buildHexOwnedEquipmentPlan, compatibleRadarPlay, evaluateHexOffers, hexHeroAugmentTiers} from '../src/core/hex-augment-tiers.mjs';
import {createHexAutoSession} from '../src/core/hex-auto-session.mjs';
import {createHexRoundStore} from '../src/core/hex-round.mjs';
import {objectiveRhythm} from '../src/core/live-rhythm.mjs';
import {matchesRules} from '../src/core/match-history/filters.mjs';
import {filterMatches, normalizeTimeline} from '../src/core/match-history/model.mjs';
import {analyzeTimeline} from '../src/core/match-history/timeline-analysis.mjs';
import {createPairStatisticsIndex, pairApiUrl, pairSourceUrl} from '../src/core/pair-statistics.mjs';
import {rolePlay} from '../src/core/role-plays.mjs';
import {rollbackUnacceptedState} from '../src/core/save-state.mjs';
import {guidePlacement} from '../src/core/window-placement.mjs';
import {rebaseWindowState} from '../src/core/window-state.mjs';

test('only a conflicting pick by the local cell breaks a locked pick across a roster gap', () => {
  const tracker = createCurrentGameTracker();
  const client = {connected:true, phase:'ChampSelect', mode:{id:'rift'}, game:{gameId:'17'}};
  const player = {cellId:1, championId:202, assignedPosition:'MIDDLE', pickState:'locked', spell1Id:4, spell2Id:12};
  const observe = (myTeam, actions) => tracker.observe({...client, session:{localPlayerCellId:1, myTeam, actions}}, game.champions);
  const pick = {type:'pick', actorCellId:1, championId:22};
  observe([player], []);
  observe([], [[{...pick, actorCellId:2}], [{...pick, type:'ban'}, {...pick, championId:202}]]);
  assert.equal(tracker.current(client, null, game.champions).id, 'Jhin');
  assert.equal(tracker.flashSlot(), 'd');
  observe([], [[], [pick]]);
  assert.equal(tracker.current(client, null, game.champions), null);
  assert.equal(tracker.flashSlot(), undefined);
});

const ultimateIds = [1011,1088,1112,1194,1211,1344,1349,1413,2118,2134];
const hex = {
  patch:'16.22', version:'16.22.1',
  sources:{
    augmentDescriptions:'https://raw.communitydragon.org/16.22/game/maps/modespecificdata/kiwi.bin.json',
    augments:'https://raw.communitydragon.org/16.22/plugins/rcp-be-lol-game-data/global/zh_cn/v1/augment-lists.json',
    items:'https://ddragon.leagueoflegends.com/cdn/16.22.1/data/zh_CN/item.json',
  },
  champions:[{id:'Ahri', name:'阿狸'}, {id:'Nami', name:'娜美'}],
  augments:[1004,1048,1058,...ultimateIds].map(id => ({id, key:'Augment'+id, name:String(id)}))
    .concat({id:3170, key:'GoH_PentakillAug_Q', name:'Q'}),
  items:{},
};

test('Back to Basics conflicts with all ten ultimate augments in offers and community evidence', () => {
  const candidate = {mode:'hex', source:'bilibili', hero:'Ahri', title:'Hex build',
    url:'https://www.bilibili.com/video/BV12vWG6gEY9', publishedAt:'2026-11-28T12:00:00Z'};
  const offers = ids => evaluateHexOffers({data:hex, hero:'Ahri', owned:[1004], offers:ids});
  const tiers = hexHeroAugmentTiers({data:hex, hero:'Ahri', owned:[1004]});
  for (const id of ultimateIds) {
    const {bestId, cards} = offers([id,1048,1058]);
    assert.ok(cards[0].conflicts.length, String(id));
    assert.equal(cards[0].recommended, false);
    assert.ok([1048,1058].includes(bestId));
    assert.equal(tiers.byId.get(id).tierLabel, '冲突');
    assert.equal(compatibleRadarPlay({evidenceTier:'community-trending',augmentIds:[id]}, [1004]), false);
    const radar = verifyCommunityCandidate({...candidate, augmentIds:[1004,id]}, hex, {now:Date.parse(candidate.publishedAt)});
    assert.equal(radar.evidenceTier, 'conflict-warning', String(id));
  }
  const allConflict = offers([1349,1413,2134]);
  assert.equal(allConflict.bestId, null);
  assert.equal(allConflict.rerollSuggested, true);
});

test('the Hex HUD fills its fifth and sixth slots from later item rows and boots', () => {
  const item = id => [id, {name:String(id), inStore:true, maps:{12:true}}];
  const data = {...hex, items:Object.fromEntries([1001,3100,3115,3089,3135,3157,3165].map(item)),
    hexBuilds:{Ahri:{patch:hex.patch, core:[{items:[3100,3115,3089]}], boots:[{items:[1001]}],
      later:[[{items:[9999,3100,3135], samples:30}], [{items:[3157,3165], samples:20}]]}}};
  const plan = buildHexOwnedEquipmentPlan({data, hero:'Ahri'});
  assert.deepEqual(plan.items.map(i => i.id), [3100,3115,3089,3135,3157,1001]);
  const withoutBoots = {...data, hexBuilds:{Ahri:{...data.hexBuilds.Ahri, boots:[]}}};
  const full = buildHexOwnedEquipmentPlan({data:withoutBoots, hero:'Ahri'});
  assert.deepEqual(full.items.map(i => i.id), [3100,3115,3089,3135,3157,3165]);
});

test('replacing Hex offers validates the whole hand and advances both revisions exactly once', () => {
  let tokens = 0;
  const store = createHexRoundStore({newToken:() => String(++tokens)});
  const manual = store.replaceOptions('Nami', [1004], hex);
  assert.equal(manual.revision, 1);
  assert.equal(manual.manual.revision, 1);
  assert.throws(() => store.replaceOptions('Ahri', [1048,3170], hex));
  assert.deepEqual(store.snapshot(), manual);
  assert.equal(tokens, 1);

  store.observe({connected:true, phase:'InProgress', mode:'hex', gameId:'42', hero:'Ahri'}, hex);
  store.change({...store.snapshot().live, operation:'own', id:1048}, hex);
  store.change({...store.snapshot().live, operation:'compare', id:1058}, hex);
  const before = store.snapshot();
  for (const bad of [[1004,9999], [1004,3170], [1004,'1058'], [1004,1048,1058,1011], null]) {
    assert.throws(() => store.replaceOptions('Ahri', bad, hex));
    assert.deepEqual(store.snapshot(), before);
  }
  assert.throws(() => store.replaceOptions('unknown', [1004], hex));
  assert.deepEqual(store.snapshot(), before);
  const next = store.replaceOptions('Ahri', [1349,1011,1349], hex);
  assert.deepEqual(next.live.options, [1349,1011]);
  assert.deepEqual(next.live.owned, [1048]);
  assert.equal(next.live.context, before.live.context);
  assert.equal(next.live.revision, before.live.revision + 1);
  assert.equal(next.revision, before.revision + 1);
  assert.deepEqual(next.manual, before.manual);
  assert.throws(() => store.change({...before.live, operation:'clear'}, hex));
  assert.deepEqual(store.replaceOptions('Ahri', [], hex).live.options, []);
});

test('reroll and pause each require a fresh card hover before a pick can be committed', () => {
  const slots = [1004,1048,1058].map(id => ({id}));
  const bounds = {x:0, y:0, width:1920, height:1080};
  for (const change of ['reroll','pause']) {
    const session = createHexAutoSession({autoCommitPick:true, closeConfirmFrames:1});
    session.onDetection({visible:true, slots, now:100});
    assert.equal(session.noteCursor({x:960,y:540}, bounds, 200), 1);
    if (change === 'reroll') {
      const updated = session.onDetection({visible:true, slots:[slots[0],{id:1349},slots[2]], now:300});
      assert.deepEqual(updated.changedSlots, [1]);
    } else {
      session.onDetection({visible:false, foreground:false, now:300});
      session.onDetection({visible:true, slots, now:400});
    }
    assert.equal(session.snapshot().lastCardSlot, null);
    assert.equal(session.snapshot().lastCardAt, 0);
    assert.deepEqual(session.onDetection({visible:false, now:500}), {action:'hide',reason:'closed'});
  }
});

test('an accepted game owns its roster while preferences and same-game manual positions rebase', () => {
  const base = {draft:{clientGameId:'41', slots:[{role:'mid', champion:'Ahri', clientCellId:1}]}, preferences:{theme:'dark'}};
  const local = structuredClone(base);
  local.preferences.theme = 'light';
  Object.assign(local.draft.slots[0], {champion:'Vex', manualPosition:true, clientCellId:3});
  local.draft.playerPosition = {role:'mid', cellId:3};
  const accepted = {draft:{clientGameId:'42', slots:[{role:'mid', champion:'Annie', clientCellId:1, party:true}]},
    preferences:{theme:'dark', clientCompanion:false}};
  const next = rebaseWindowState(base, local, accepted);
  assert.deepEqual(next.draft, accepted.draft);
  assert.deepEqual(next.preferences, {theme:'light', clientCompanion:false});
  const same = rebaseWindowState(base, local, {...accepted, draft:{...accepted.draft, clientGameId:'41'}});
  assert.deepEqual(same.draft.slots, [{...local.draft.slots[0], party:true}]);
  assert.deepEqual(same.draft.playerPosition, local.draft.playerPosition);
});

test('a rejected list save rolls back its own additions and removals alongside later edits', () => {
  const lists = ids => ({
    draft:{excluded:[...ids]}, excluded:[...ids],
    favorites:ids.map(id => ({id, title:id})),
    preparations:ids.map(comboId => ({id:'Ahri', role:'mid', mode:'rift', comboId})),
  });
  const before = lists(['restore','keep','later-removed']);
  const failed = lists(['keep','later-removed','rejected']);
  const current = lists(['keep','rejected','later-added']);
  current.favorites[0].title = 'later title';
  current.preparations[0].coreIndex = 2;
  const original = structuredClone(current);
  const next = rollbackUnacceptedState(before, failed, current);
  const expected = ['keep','later-added','restore'];
  assert.deepEqual(next.draft.excluded.toSorted(), expected);
  assert.deepEqual(next.excluded.toSorted(), expected);
  assert.deepEqual(next.favorites.map(f => f.id).sort(), expected);
  assert.deepEqual(next.preparations.map(p => p.comboId).sort(), expected);
  assert.equal(next.favorites.find(f => f.id === 'keep').title, 'later title');
  assert.equal(next.preparations.find(p => p.comboId === 'keep').coreIndex, 2);
  assert.deepEqual(current, original);
  const firstEdit = rollbackUnacceptedState({draft:{}}, {draft:{excluded:['Ahri']}}, {draft:{excluded:['Ahri','Zed']}});
  assert.deepEqual(firstEdit.draft.excluded, ['Zed']);
});

test('local date filters include midnight and stop at the next local midnight, including DST', t => {
  const priorTimezone = process.env.TZ;
  t.after(() => {
    if (priorTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = priorTimezone;
  });
  for (const [zone, day, start, end] of [
    ['Asia/Shanghai', '2026-12-01', '2026-11-30T16:00Z', '2026-12-01T16:00Z'],
    ['America/New_York', '2026-03-08', '2026-03-08T05:00Z', '2026-03-09T04:00Z'],
    ['America/New_York', '2026-11-01', '2026-11-01T04:00Z', '2026-11-02T05:00Z'],
  ]) {
    process.env.TZ = zone;
    const first = Date.parse(start), next = Date.parse(end);
    const times = [first-1, first, first+7*3600000, next-1, next, next+7*3600000, null];
    const games = times.map(created => ({created}));
    assert.deepEqual(filterMatches(games, {from:day, to:day}), games.slice(1,4), zone+' '+day);
    assert.deepEqual(filterMatches(games, {to:'2026-02-30'}), []);
    assert.deepEqual(filterMatches(games, {from:'invalid'}), []);
  }
});

test('an unattributed first dragon, unreported assists and missing objective timestamps stay unknown', () => {
  const self = {id:1, teamId:100};
  const match = {self, participants:[self]};
  const dragon = {type:'ELITE_MONSTER_KILL', monsterType:'DRAGON'};
  const timeline = normalizeTimeline({frames:[{events:[
    {...dragon, killerTeamId:0, timestamp:1000},
    {...dragon, killerTeamId:0, killerId:1, timestamp:2000},
    {...dragon, killerId:1, timestamp:3000, assistingParticipantIds:[]},
    {...dragon, killerId:1, timestamp:4000, assistingParticipantIds:[2]},
    {...dragon, killerId:1, timestamp:5000, assistingParticipantIds:[null]},
    {...dragon, monsterType:'BARON_NASHOR', killerTeamId:100, timestamp:null},
    {...dragon, monsterType:'BARON_NASHOR', killerTeamId:100, timestamp:9000},
  ]}]});
  const result = analyzeTimeline(match, timeline);
  assert.equal(result.firstDragon, null);
  assert.equal(result.unresolved, 1);
  assert.equal(result.soloDragons, 1);
  assert.deepEqual(result.objectives.dragon, {count:4, first:2});
  assert.deepEqual(result.objectives.baron, {count:2, first:null});
  const rawEvent = {type:'ELITE_MONSTER_KILL', monster:'DRAGON', killerId:1};
  const single = analyzeTimeline(match, {frames:[], events:[rawEvent]});
  assert.equal(single.firstDragon, true);
  assert.equal(single.soloDragons, 0);
  assert.deepEqual(single.objectives.dragon, {count:1, first:null});
  const laterUndated = normalizeTimeline({frames:[
    {timestamp:10000, events:[{...dragon, killerTeamId:100, timestamp:9000}]},
    {timestamp:20000, events:[{...dragon, killerTeamId:200}]},
  ]});
  assert.equal(analyzeTimeline(match, laterUndated).firstDragon, true);
});

test('unknown kill times leave early jungle deaths unknown and exclude undated ganks and samples', () => {
  const laner = {id: 1, team: 'blue', position: 'MIDDLE'};
  const jungler = {id: 6, team: 'red', position: 'JUNGLE'};
  const game = {map: 11, mode: 'CLASSIC', self: laner, participants: [laner, jungler]};
  const position = {x: 2200, y: 11000};
  const kill = {type: 'CHAMPION_KILL', killerId: 6, victimId: 1, assistingParticipantIds: [], position};
  const frame = (timestamp, events) => ({timestamp, events, participantFrames: {6: {participantId: 6, position}}});
  const timed = frame(840000, [
    {...kill, timestamp: 840000}, {...kill, timestamp: 900000}, {...kill, timestamp: 900001},
    {...kill, victimId: 2, timestamp: null},
  ]);
  assert.equal(analyzeTimeline(game, normalizeTimeline({frames: [timed]})).earlyJungleDeaths, 2);
  const timeline = normalizeTimeline({frames: [frame(null, [{...kill, timestamp: null}]), timed, frame(840001, [])]});
  assert.equal(analyzeTimeline(game, timeline).earlyJungleDeaths, null);
  const {jungle} = analyzeTimeline({...game, self: jungler}, timeline);
  assert.deepEqual(jungle.ganks.map(event => event.timestamp), [840000]);
  assert.deepEqual(jungle.positions.map(sample => sample.minute), [14]);
  assert.equal(jungle.weights.top, 6);
});

test('history filters spend the operation budget only on undecided branches and participants', () => {
  const participants = Array.from({length:30}, (_,i) => ({kills:i === 0 ? 7 : 1}));
  const match = {queue:420, completeTeams:true, self:participants[0], participants};
  const rule = (field,value) => ({field, operator:'=', value});
  const scope = (scope,child) => ({type:'scope', scope, child});
  const and = (...children) => ({type:'and', children});
  const or = (...children) => ({type:'or', children});
  const not = child => ({type:'not', child});
  const heavy = scope('everyone', scope('everyone', scope('everyone', {field:'kills', operator:'>=', value:0})));
  const matches = tree => matchesRules(match, {tree});
  const yes = rule('queue',420), no = rule('queue',450), unknown = rule('vision',0);
  assert.equal(matchesRules({...match, participants:participants.slice(0,2)}, {tree:heavy}), true);
  assert.equal(matches(heavy), false, 'the undecided full scan still hits the cap');
  assert.equal(matches(or(yes,heavy)), true);
  assert.equal(matches(not(and(no,heavy))), true);
  assert.equal(matches(scope('anyone', or(rule('kills',7),heavy))), true);
  assert.equal(matches(not(scope('everyone', and(rule('kills',1),heavy)))), true);
  assert.equal(matches(or(unknown,yes)), true);
  assert.equal(matches(not(and(unknown,no))), true);
  assert.equal(matches(not(or(unknown,no))), false);
  assert.equal(matches(not(and(unknown,yes))), false);
});

test('historical pair evidence is displayed without diluting either current-patch score', () => {
  const source = {region:'global',tier:'emerald_plus'};
  const a = {champion:'Ashe',role:'bottom'}, b = {champion:'Nami',role:'support'}, c = {champion:'Ahri',role:'mid'};
  const snapshot = (patch, member, ally, wins) => ({
    schema:1, source:'OP.GG', ...source, patch, entries:[{
      ...member, fetchedAt:'2026-11-28T12:00:00Z', rawSha256:'a'.repeat(64),
      url:pairApiUrl(game.champions.find(hero => hero.id === member.champion).key, member.role, source, patch),
      sourceUrl:pairSourceUrl(member.champion, member.role, source, patch),
      pairs:[{...ally, games:500, wins}],
    }],
  });
  const index = createPairStatisticsIndex({snapshots:[snapshot('16.22',a,b,300),snapshot('16.21',b,c,200)]},
    game.champions, {source,patch:'16.22'});
  assert.equal(index.scoreForMembers([a,b]), 2);
  assert.equal(index.scoreForMembers([a,b,c]), 2);
  const evidence = index.forMembers([a,b,c]);
  assert.equal(evidence.bonus, 2);
  assert.deepEqual(evidence.pairs.map(p => p.current), [true,false]);
  assert.equal(evidence.mixed, true);
  assert.equal(index.forMembers([b,c]).bonus, 0);
});

test('Nami keeps five items when magic damage and burst call for the same Locket', () => {
  const nami = game.champions.find(champion => champion.id === 'Nami');
  const build = conditions => getBuild(nami, 'support', game, {conditions});
  const baseIds = build([]).items.map(item => item.id);
  const both = build(['ap','burst']);
  const ids = both.items.map(item => item.id);
  assert.equal(ids.length, 5);
  assert.deepEqual(ids.filter(id => !baseIds.includes(id)), [3190]);
  assert.deepEqual(ids, build(['ap']).items.map(item => item.id));
  assert.ok(both.adjustments.some(a => a.title === '容易被秒'));
  const oneLaterItem = adaptEquipment({champion:'Nami', key:'enchanter', support:true, data:game,
    items:[4005,3504,3107], boots:3158, late:[3222], conditions:['ap','burst']});
  assert.deepEqual(oneLaterItem.sequence, [4005,3504,3158,3190,3222]);
});

test('Tahm Kench has one support entry and exposes the reviewed ally-rescue guidance', async () => {
  const source = await readFile(new URL('../src/core/role-plays.mjs', import.meta.url), 'utf8');
  const support = source.match(/export const SUPPORT_PLAYS\s*=\s*\{([\s\S]*?)^\};/m);
  assert.ok(support);
  assert.equal([...support[1].matchAll(/^\s*['"]?TahmKench['"]?\s*:/gm)].length, 1);
  const notes = rolePlay('TahmKench','support');
  assert.match(notes.opening, /R 未学会时不能承诺吞队友/);
  assert.match(notes.later, /与契约搭档约好谁先用 R/);
});

test('a collapsed guide uses 220 DIPs for both saved and recovered placements', () => {
  const area = {x:0,y:0,width:1280,height:720};
  const saved = {x:50,y:40,width:400,height:600};
  assert.deepEqual(guidePlacement(saved,area,area,{collapsed:true}), {...saved,height:220});
  assert.equal(guidePlacement(null,area,area,{collapsed:true,recover:true}).height, 220);
  assert.equal(guidePlacement(saved,{...area,height:180},null,{collapsed:true}).height, 180);
});

test('a recorded Voidgrub kill names the recent event and retires only the grub countdown', () => {
  const rhythm = events => objectiveRhythm({patch:'16.20', live:{
    matched:true, mapId:11, queueId:420, gameTime:510, objectives:{available:true,historyComplete:true,events},
  }});
  assert.ok(rhythm([]).rows.some(row => row.id === 'grubs'));
  const observed = rhythm([{kind:'HordeKill', time:500}]);
  assert.equal(observed.recent[0].label, '虚空巢虫');
  assert.ok(!observed.rows.some(row => row.id === 'grubs'));
  assert.ok(observed.rows.some(row => row.id === 'herald'));
  assert.equal(rhythm([{kind:'HeraldKill', time:500}]).recent[0].label, '峡谷先锋');
});
