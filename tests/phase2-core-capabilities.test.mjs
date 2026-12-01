import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {
  parsePatch, isValidPatch, comparePatch, isAtLeastPatch, isSeason2026CritPatch, evaluatePatchCompatibility,
} from '../src/core/patch-compatibility.mjs';
import {validPatchNotes, preferredPatchNotes} from '../src/core/patch-notes.mjs';
import {aggregateCombatStats} from '../src/core/live-estimate.mjs';
import {COMBAT_PATCH} from '../src/core/combat-models.mjs';
import {evaluateHexOffers} from '../src/core/hex-augment-tiers.mjs';
import {purchasePlan, purchaseAction, liveGuideStatus} from '../src/core/purchase.mjs';
import {compileHistoryFilter, evaluateHistoryFilter, matchesRules, validateHistoryFilterTree} from '../src/core/match-history/filters.mjs';
import {createHistoryController} from '../src/match-history-controller.mjs';
import {matchupPlan} from '../src/core/matchup-plans.mjs';
import {rolePlay} from '../src/core/role-plays.mjs';

test('patches accept exactly two numeric components and compare them numerically', () => {
  for (const [text, parts] of [['0.0', [0, 0]], ['01.09', [1, 9]], ['99.99', [99, 99]]]) {
    assert.deepEqual(parsePatch(text), parts);
    assert.equal(isValidPatch(text), true);
  }
  for (const value of [null, undefined, 16.22, ['16.22'], '', ' 16.22', '16.22\n', '16.22.1', '-1.2', '1.', '.9', '100.1', '1.123']) {
    assert.equal(parsePatch(value), null);
    assert.equal(isValidPatch(value), false);
    assert.equal(comparePatch(value, '16.22'), null);
    assert.equal(comparePatch('16.22', value), null);
    assert.equal(isAtLeastPatch('16.22', value), false);
    assert.equal(isAtLeastPatch(value, '16.22'), false);
  }
  assert.ok(comparePatch('16.9', '16.10') < 0);
  assert.ok(comparePatch('17.0', '16.99') > 0);
  assert.equal(comparePatch('01.09', '1.9'), 0);
  assert.equal(isAtLeastPatch('16.20', '16.20'), true);
  for (const patch of ['16.1', '16.19', '16.20', '16.22', '16.23', '17.1']) assert.equal(isSeason2026CritPatch(patch), true);
  for (const patch of ['15.24', '16.0', '16.22.1']) assert.equal(isSeason2026CritPatch(patch), false);
});

test('structural usability and the exact editorial review version are independent', () => {
  const check = (patch, structuralOk, reviewedPatch = '16.20') =>
    evaluatePatchCompatibility({patch, reviewedPatch, structuralOk});
  assert.deepEqual(check('16.20'), {usable:true, reviewed:true, reviewStale:false, reviewLabel:'已按当前版本复核'});
  assert.deepEqual(check('16.20', false), {usable:false, reviewed:true, reviewStale:false, reviewLabel:'已按当前版本复核'});
  assert.deepEqual(check('16.22'), {usable:true, reviewed:false, reviewStale:true, reviewLabel:'沿用 16.20 机制参考（当前 16.22 待复核）'});
  for (const result of [check('16.19'), check('16.22', false), check('16.22', true, 'invalid')]) {
    assert.equal(result.usable, false);
    assert.equal(result.reviewed, false);
    assert.equal(result.reviewStale, true);
    assert.match(result.reviewLabel, /待复核/);
    assert.doesNotMatch(result.reviewLabel, /沿用/);
  }
  assert.equal(check('16.02', true, '16.2').reviewed, false);
  assert.deepEqual(check('16.22.1'), {usable:false, reviewed:false, reviewStale:false, reviewLabel:'资料版本无效'});
});

test('patch notes accept both exact Riot article paths for the matching official patch', () => {
  const news = 'https://www.leagueoflegends.com/en-us/news/game-updates/';
  const short = news + 'patch-26-1-notes/';
  const valid = (sourceURL, patch = '16.1', officialPatch = '26.1') => validPatchNotes({
    schema:1, scope:'summoners-rift',
    patches:[{patch, officialPatch, sourceURL, mode:'rift', publishedAt:'2026-01-07', champions:[], items:[], systems:[]}],
  }, {patch:'16.10', champions:[]});
  assert.equal(valid(short), true);
  assert.equal(valid(news + 'league-of-legends-patch-26-1-notes/'), true);
  for (const url of [short + '?query=1', short + '#section', short.replace('www.', 'user@www.'),
    short.replace('https:', 'http:'), short.replace('www.', 'notes.'), news + 'patch-26-2-notes/']) {
    assert.equal(valid(url), false, url);
  }
  assert.equal(valid(short, '16.2'), false);
  assert.equal(valid(news + 'patch-26-11-notes/', '16.11', '26.11'), false);
});

test('16.1 introduces the season crit base with separate Ashe and Infinity Edge modifiers', async () => {
  const fixture = JSON.parse(await fs.readFile(new URL('./fixtures/crit-base-16.21.json', import.meta.url)));
  const crit = (id, version, items = []) => aggregateCombatStats(
    fixture.champions.find(champion => champion.id === id), 11, items, {...fixture, version},
  ).critDamage;
  assert.equal(COMBAT_PATCH, '16.20');
  for (const version of ['16.1.1', '16.19.1', '16.22.1', '16.23.1', '17.1.1']) {
    assert.equal(crit('Jinx', version), 2);
    assert.equal(crit('Jinx', version, [{id:'3031', count:1}]), 2.3);
    assert.equal(crit('Ashe', version), 1);
  }
  assert.equal(crit('Jinx', '15.24.1'), 1.75);
});

test('zero-padded patch aliases are duplicates and inherit annotations on merge', () => {
  const data = {patch:'16.22', champions:[]};
  const padded = {
    patch:'16.01', officialPatch:'26.1', mode:'rift', publishedAt:'2026-01-07',
    sourceURL:'https://www.leagueoflegends.com/en-us/news/game-updates/patch-26-1-notes/',
    champions:[], items:[], systems:[]
  };
  const regionalNotes = [{text:'国服补充', sourceURL:'https://lol.qq.com/gicp/news/410/37101296.html'}];
  const canonical = {...padded, patch:'16.1', regionalNotes};
  const notes = (...patches) => ({schema:1, scope:'summoners-rift', patches});
  assert.equal(validPatchNotes(notes(padded), data), true);
  assert.equal(validPatchNotes(notes(canonical), data), true);
  assert.equal(validPatchNotes(notes(padded, canonical), data), false);
  assert.deepEqual(preferredPatchNotes(data, notes(padded), notes(canonical)).patches, [{...padded, regionalNotes}]);
});

test('Hex reroll estimates include unseen conflict draws and apply thresholds at full precision', () => {
  const patch = '16.23', version = '16.23.1', fetchedAt = '2026-11-28T14:00:00.000Z';
  const sources = {
    items:'https://ddragon.leagueoflegends.com/cdn/16.23.1/data/zh_CN/item.json',
    augments:'https://raw.communitydragon.org/16.23/plugins/rcp-be-lol-game-data/global/zh_cn/v1/augment-lists.json',
    augmentDescriptions:'https://raw.communitydragon.org/16.23/game/maps/modespecificdata/kiwi.bin.json'
  };
  const items = Object.fromEntries([3001,3002,3003].map(id => [id, {name:String(id), maps:{12:true}, inStore:true}]));
  const advice = (offers, pool, owned = []) => {
    const rows = [...offers, ...pool].map(([id, delta]) => ({
      id, games:1000, rarity:'Gold', withheld:false, winRate:50 + delta, baselineWinRate:50, pickRate:5
    }));
    const augments = rows.map(({id}) => ({id, name:String(id), key:'fixture-' + id, rarity:'kGold'}));
    const augmentStats = {schema:1, champion:'Ahri', patch, source:'Mayhem:Meta', rows, fetchedAt,
      sourceUrl:'https://mayhemmeta.com/champions/ahri?patch=16.23'};
    const ref = {schema:1, champion:'Ahri', mode:'hex', patch, region:'global', tier:'all', fetchedAt, augmentStats,
      sourceUrl:'https://op.gg/lol/modes/aram-mayhem/ahri/build', core:[{items:[3001,3002,3003], samples:100}],
      boots:[], start:[], later:[], augmentIds:[], summoners:null, priority:null};
    const data = {patch, version, sources, items, augments, champions:[{id:'Ahri'}], hexBuilds:{Ahri:ref}};
    return evaluateHexOffers({data, hero:'Ahri', owned, offers:offers.map(([id]) => id)}).rerollAdvice;
  };
  const candidates = deltas => deltas.map((delta, i) => [21001 + i, delta]);
  const current = delta => [[20001,delta], [20002,-2], [20003,-3]];
  const allConflicts = advice([[1349,5], [1413,5], [2134,5]], [...candidates(Array(6).fill(2)), [1011,40]], [1004]);
  assert.equal(allConflicts.poolSize, 7);
  assert.equal(allConflicts.upgradeChance, 0.86);
  assert.equal(allConflicts.evDelta, 1.7);
  assert.equal(allConflicts.shouldReroll, true);

  const belowEv = advice(current(-1), candidates(Array(6).fill(0.49)));
  assert.equal(belowEv.evDelta, 1.5);
  assert.equal(belowEv.upgradeChance, 1);
  assert.equal(belowEv.shouldReroll, false);

  const belowChance = advice(current(-1), candidates([...Array(11).fill(2), ...Array(6).fill(-1)]));
  assert.equal(belowChance.evDelta, 1.9);
  assert.equal(belowChance.upgradeChance, 0.65);
  assert.equal(belowChance.shouldReroll, false);
  assert.equal(advice(current(-0.01), candidates(Array(6).fill(2))).shouldReroll, true);
});

test('shop choices use the starting bag for each target and the route spends each ingredient once', () => {
  const target = {id:'target', name:'Route target'};
  const items = {
    1036:{name:'Long Sword', gold:{total:350}}, 2022:{name:'Glowing Mote', gold:{total:250}},
    1029:{name:'Cloth Armor', gold:{total:300}},
    3133:{name:"Caulfield's Warhammer", gold:{total:1050}, from:['1036','2022','1036']},
    target:{name:target.name, gold:{total:2000}, from:['1036','3133']},
  };
  const inventory = Array.from({length:6}, (_, slot) => ({id:slot === 0 ? '1036' : '1029', count:1, slot}));
  const [first, second] = purchasePlan([target, target], items, inventory, 700);
  const choiceCost = (plan, id) => plan.choices.find(choice => choice.id === id).cost;
  assert.deepEqual([first.owned, first.credit, first.remaining, first.shortfall], [false, 350, 1650, 950]);
  assert.deepEqual(first.components.map(({id, count}) => [id, count]), [['1036', 2], ['2022', 1]]);
  assert.equal(choiceCost(first, target.id), 1650);
  assert.equal(choiceCost(first, '3133'), 700);
  assert.equal(choiceCost(first, '1036'), 350);
  const action = purchaseAction(first, target, 700, inventory);
  assert.deepEqual([action.kind, action.id, action.cost], ['component', '3133', 700]);
  assert.deepEqual([second.credit, second.remaining, choiceCost(second, '3133')], [0, 2000, 1050]);
  assert.equal(purchaseAction(second, target, 2000, inventory).kind, 'space');
});

test('live snapshots accept five seconds of forward skew and twelve seconds of age', () => {
  const now = 1_000_000;
  const selection = {id:'Jinx', mode:'rift'};
  const matched = offset => liveGuideStatus({available:true, at:now + offset, champion:'Jinx', mode:'rift', mapId:11}, selection, now).matched;
  for (const offset of [-12000, 0, 1, 5000]) assert.equal(matched(offset), true);
  for (const offset of [-12001, 5001]) assert.equal(matched(offset), false);
});

test('invalid recipe edges cannot spend owned gear or make a malformed child purchase cheaper', () => {
  const items = Object.fromEntries(Array.from({length:14}, (_, index) => [
    String(index), {gold:{total:300}, from:index < 13 ? [String(index + 1)] : ['0']}
  ]));
  items.parent = {gold:{total:600}, from:['malformed']};
  items.malformed = {gold:{total:300}, from:'X'};
  items.X = {gold:{total:100}};
  const route = ['0','13','parent','X'].map(id => ({id}));
  const plans = purchasePlan(route, items, [{id:'13', count:1}, {id:'X', count:1}]);
  assert.equal(plans[0].credit, 0);
  assert.equal(plans[1].owned, true);
  assert.equal(plans[2].credit, 0);
  assert.equal(plans[2].choices.find(choice => choice.id === 'malformed').cost, 300);
  assert.equal(plans[3].owned, true);
});

test('compiled history filters freeze validated values and agree with raw filters', () => {
  const raw = {mode:'any', rules:[{field:'queue', operator:'=', value:'420'}], tree:{type:'and', children:[
    {field:'kills', operator:'>=', value:3}, {type:'not', child:{field:'deaths', operator:'>', value:2}},
  ]}};
  const compiled = compileHistoryFilter(raw);
  assert.equal(compiled.valid, true);
  assert.equal(compileHistoryFilter(compiled), compiled);
  for (const node of [compiled, compiled.rules, compiled.rules[0], compiled.tree, compiled.tree.children, compiled.tree.children[1].child]) {
    assert.ok(Object.isFrozen(node));
  }
  const win = {queue:420, self:{kills:4, deaths:1}};
  for (const [game, matched, unknown] of [[win, true, false], [{...win, queue:450}, false, false], [{queue:420, self:{kills:4}}, false, true]]) {
    for (const filter of [raw, compiled]) {
      assert.deepEqual(evaluateHistoryFilter(game, filter), {matched, unknown, budgetExceeded:false});
      assert.equal(matchesRules(game, filter), matched);
    }
  }
  raw.tree.children[0].value = 99;
  assert.equal(matchesRules(win, raw), false);
  assert.equal(matchesRules(win, compiled), true);
  const invalid = compileHistoryFilter({tree:{field:['kills'], operator:'=', value:4}});
  assert.equal(invalid.valid, false);
  assert.deepEqual(evaluateHistoryFilter(win, invalid), {matched:false, unknown:false, budgetExceeded:false});
});

test('rule arrays use own indexed elements and ignore overridden array methods', () => {
  const rule = {field:'kills', operator:'>', value:0};
  const overrides = array => Object.defineProperties(array, {
    map:{get(){ assert.fail('read caller-provided map'); }},
    [Symbol.iterator]:{get(){ assert.fail('read caller-provided iterator'); }}
  });
  const tree = {type:'and', children:overrides([rule])};
  assert.deepEqual(validateHistoryFilterTree(tree), {type:'and', children:[rule]});
  const compiled = compileHistoryFilter({rules:overrides([rule]), tree});
  assert.equal(compiled.valid, true);
  assert.equal(matchesRules({self:{kills:1}}, compiled), true);

  const sparse = new Array(2);
  sparse[0] = rule;
  Object.setPrototypeOf(sparse, [null, rule]);
  assert.throws(() => validateHistoryFilterTree({type:'and', children:sparse}));
  assert.equal(compileHistoryFilter({rules:sparse}).valid, false);
});

test('incomplete teams can refute all and satisfy any while missing players keep other results unknown', () => {
  const [self, ally, unknown] = [{kills:3, team:'TEAM-100'}, {kills:0, team:'TEAM-100'}, {team:'TEAM-100'}];
  const game = {self, participants:[self, unknown, ally], completeTeams:false};
  const rule = {field:'kills', operator:'>', value:0};
  const check = (tree, snapshot = game) => evaluateHistoryFilter(snapshot, {tree});
  const pass = {matched:true, unknown:false, budgetExceeded:false};
  const fail = {matched:false, unknown:false, budgetExceeded:false};
  const unresolved = {matched:false, unknown:true, budgetExceeded:false};
  const not = child => ({type:'not', child});
  const everyone = {...rule, scope:'everyone'};
  const allAllies = {type:'scope', scope:'allies', quantifier:'all', child:rule};
  for (const filter of [everyone, allAllies]) {
    assert.deepEqual(check(filter), fail);
    assert.deepEqual(check(not(filter)), pass);
    for (const participants of [[self], [self, unknown]]) {
      assert.deepEqual(check(filter, {...game, participants}), unresolved);
      assert.deepEqual(check(not(filter), {...game, participants}), unresolved);
    }
  }
  assert.deepEqual(check({...rule, scope:'allies'}), pass);
  assert.deepEqual(check({...rule, scope:'allies', value:3}), unresolved);
  assert.deepEqual(check({...rule, quantifier:'all'}), pass);
});

test('the last budgeted operation succeeds, exhaustion propagates through NOT, and OR short-circuits', () => {
  const everyone = child => ({type:'scope', scope:'everyone', child});
  const participants = Array.from({length:10}, () => ({kills:1}));
  const game = {queue:420, participants, self:participants[0], completeTeams:true};
  const heavy = everyone(everyone(everyone({field:'kills', operator:'=', value:1})));
  const yes = {field:'queue', operator:'=', value:420};
  const no = {...yes, value:450};
  // Each nested scope visits 1 + 10 + 100 + 1000 nodes, so nine scans leave one visit.
  const rules = Array(9).fill(heavy);
  const evaluate = advanced => evaluateHistoryFilter(game, compileHistoryFilter(advanced));
  const pass = {matched:true, unknown:false, budgetExceeded:false};
  const overflow = {matched:false, unknown:false, budgetExceeded:true};
  assert.deepEqual(evaluate({rules, tree:yes}), pass);
  assert.deepEqual(evaluate({rules, tree:{type:'not', child:no}}), overflow);
  const expensive = {type:'and', children:Array.from({length:10}, () => structuredClone(heavy))};
  assert.deepEqual(evaluate({tree:expensive}), overflow);
  assert.deepEqual(evaluate({tree:{type:'not', child:expensive}}), overflow);
  assert.deepEqual(evaluate({tree:{type:'or', children:[yes, expensive]}}), pass);
  assert.deepEqual(evaluate({tree:{type:'and', children:[no, expensive]}}), {matched:false, unknown:false, budgetExceeded:false});
});

test('the controller validates the active filter once across 500 visible games', async () => {
  const games = Array.from({length:500}, (_, id) => ({id, queue:id % 2 ? 420 : 450}));
  const controller = createHistoryController({request:async op => op === 'page' ? {games, count:games.length} : {}});
  await controller.open();
  let treeReads = 0;
  controller.filter('advanced', {get tree() {
    treeReads++;
    return {field:'queue', operator:'=', value:420};
  }});
  assert.equal(controller.visible().length, 250);
  assert.equal(treeReads, 1);
});

test('paginated collection preserves a rejected compiled filter', async () => {
  const page = {games:[{id:1, queue:420}], count:1, start:0, hasMore:false};
  const controller = createHistoryController({request:async op => op === 'page' ? page : {}});
  await controller.open();
  controller.filter('advanced', compileHistoryFilter({tree:{field:'unknown-field', operator:'=', value:1}}));
  assert.equal(controller.visible().length, 0);
  await controller.collect({useFilters:true, scanFromStart:true, expectedCount:1});
  assert.deepEqual(controller.current().collectionResult, {scanned:1, matched:0, limit:500});
});

test('Nautilus keeps his own follow-up while both duo members see the Samira condition', async () => {
  const data = JSON.parse(await fs.readFile(new URL('../data/game.json', import.meta.url)));
  const plan = (champion, role, members, stage) => matchupPlan({data, champion, role, enemyId:'Janna', combo:{members}, stage});
  for (const stage of ['key', 'later']) {
    const support = plan('Nautilus', 'support', [{champion:'Samira'}], stage);
    const carry = plan('Samira', 'bottom', [{champion:'Nautilus'}], stage);
    assert.equal(support.sequence[2], rolePlay('Nautilus', 'support', stage).action);
    assert.match(support.teamCondition, /莎弥拉.*W 不能阻止风女 R/);
    assert.ok(support.fight.includes(support.teamCondition));
    assert.equal(carry.sequence[2], carry.teamCondition);
    assert.equal(carry.teamCondition, support.teamCondition);
  }
});

test('Naafiri bottom and jungle describe W pack empowerment and the targeted post-rework R dash', () => {
  // Riot 25.06 removed interception when Hounds' Pursuit moved to R.
  for (const role of ['bottom', 'jungle']) {
    const {opening, key} = rolePlay('Naafiri', role);
    assert.match(opening, /W.*不可被选取.*召唤额外猎犬.*攻击力/);
    assert.match(key, /R.*锁定.*敌方英雄突进/);
    assert.match(key, /其他敌方英雄无法用身体挡住这次突进/);
  }
});

test('importing spell enrichment performs no I/O and its formula sums all matching terms per rank', async t => {
  const noIo = () => assert.fail('Importing the formula helper ran enrichment');
  const read = t.mock.method(fs, 'readFile', noIo);
  const fetch = t.mock.method(globalThis, 'fetch', noIo);
  const {extractFormulaFromCalc} = await import('../scripts/enrich-spells.mjs');
  assert.equal(read.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 0);

  const flat = {__type:'NumberCalculationPart', mNumber:5};
  const base = {__type:'NamedDataValueCalculationPart', mDataValue:'BaseDamage'};
  const ap = {__type:'StatByCoefficientCalculationPart', mCoefficient:0.2};
  const moreAp = {__type:'StatByNamedDataValueCalculationPart', mDataValue:'APRatio'};
  const options = {damageType:'magic'};
  for (const flats of [[flat, base], [base, flat]]) {
    const calc = {mFormulaParts:[...flats, ap, moreAp]};
    const formula = extractFormulaFromCalc(calc, {BaseDamage:[10], APRatio:[0.3]}, 1, options);
    assert.equal(formula.partial, false);
    assert.deepEqual(formula.base, [15]);
    assert.deepEqual(formula.ratios, [{stat:'ap', coeff:0.5, formula:'total'}]);
  }
  const bonus = {...ap, mStatFormula:1, mCoefficient:0.1};
  const ranks = extractFormulaFromCalc({mFormulaParts:[flat, base, ap, moreAp, bonus]},
    {BaseDamage:[10, 20], APRatio:[0.3, 0.45]}, 2, options);
  assert.deepEqual(ranks.base, [15, 25]);
  assert.deepEqual(ranks.ratios, [{stat:'ap', coeff:[0.5, 0.65], formula:'total'}, {stat:'ap', coeff:0.1, formula:'bonus'}]);
  assert.equal(ranks.partial, false);

  const tiny = {...ap, mCoefficient:0.00004};
  const precise = extractFormulaFromCalc({mFormulaParts:[flat, tiny, moreAp]},
    {APRatio:[0.00004, 0.00014]}, 2, options);
  assert.deepEqual(precise.ratios, [{stat:'ap', coeff:[0.0001, 0.0002], formula:'total'}]);
  const nonFinite = extractFormulaFromCalc({mFormulaParts:[flat, ap, {...ap, mCoefficient:Infinity}]}, {}, 1, options);
  assert.deepEqual(nonFinite.ratios, [{stat:'ap', coeff:0.2, formula:'total'}]);
  assert.equal(nonFinite.partial, true);
});
