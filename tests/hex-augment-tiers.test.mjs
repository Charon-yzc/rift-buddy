import test from 'node:test';
import assert from 'node:assert/strict';
import game from '../data/game.json' with {type:'json'};
import hexBuilds from '../data/hex-builds.json' with {type:'json'};
import {parseHexAugmentStats} from '../services/hex-pool-sources.mjs';
import {validHexAugmentStats,mergeHexPoolEvidence} from '../src/core/hex-pool-evidence.mjs';
import {hexHeroAugmentTiers,hexAdaptiveCombos,evaluateHexOffers,buildHexOwnedEquipmentPlan,matchHexRadarOffers} from '../src/core/hex-augment-tiers.mjs';
import {hexChampionStatistics} from '../src/core/hex-champion-statistics.mjs';
import {hexAugmentStatistics} from '../src/core/hex-augment-statistics.mjs';
import {hexDraftView} from '../src/hex-draft-view.mjs';

const data={...game,hexBuilds:hexBuilds.entries};
const flight=node=>'<script>self.__next_f.push([1,'+JSON.stringify('1:'+JSON.stringify(node)+'\n')+'])</script>';

test('parseHexAugmentStats extracts bounded winRate/baselineWinRate/pickRate/rarity and rejects forged fields',()=>{
 const table={
  title:'All Augments',
  rows:[
   {id:1030,games:2200,win_rate:'57.05',baseline_win_rate:'53.27',pick_rate:'12.00',rarity:'Prismatic',withheld:false},
   {id:1048,games:5,win_rate:'100.00',baseline_win_rate:'53.20',pick_rate:'0.02',rarity:'Prismatic',withheld:true},
   {id:1004,games:800,win_rate:'48.10',baseline_win_rate:'53.20',pick_rate:'4.10',rarity:'Gold',withheld:false},
  ],
  extraFilter:{rows:[{id:1141,games:0,win_rate:'0',baseline_win_rate:'0',pick_rate:'0.00',rarity:'Gold'}]},
 };
 const html='<title>Ahri ARAM: Mayhem Build 16.23 — Test</title><link rel="canonical" href="https://mayhemmeta.com/champions/ahri">'+flight(table);
 const parsed=parseHexAugmentStats(html,{champion:'Ahri',patch:'16.23',slug:'ahri',clock:()=>Date.parse('2026-11-28T14:00:00Z')});
 assert.ok(parsed);
 assert.equal(parsed.rows.length,4);
 assert.deepEqual(parsed.rows[0],{id:1030,games:2200,winRate:57.05,baselineWinRate:53.27,pickRate:12,rarity:'Prismatic',withheld:false});
 assert.equal(parsed.rows[3].winRate,null);
 const tampered=structuredClone(parsed);tampered.rows[0].player='leak';
 assert.equal(validHexAugmentStats(tampered,'Ahri','16.23'),null);
 const merged=mergeHexPoolEvidence({champion:'Ahri',patch:'16.23'},{augmentStats:parsed});
 assert.deepEqual(merged.augmentStats,parsed);
});

test('hexHeroAugmentTiers works across future patches (16.22, 16.23+) with Bayesian smoothing and never locks to 16.21',()=>{
 const next=structuredClone(data);
 next.patch='16.23';next.version='16.23.1';
 next.sources={
  ...next.sources,
  items:'https://ddragon.leagueoflegends.com/cdn/16.23.1/data/zh_CN/item.json',
  augments:'https://raw.communitydragon.org/16.23/plugins/rcp-be-lol-game-data/global/zh_cn/v1/augment-lists.json',
  augmentDescriptions:'https://raw.communitydragon.org/16.23/game/maps/modespecificdata/kiwi.bin.json',
 };
 const ahriRef={...structuredClone(next.hexBuilds.Ahri),patch:'16.23',poolEvidence:undefined,augmentStats:{
  schema:1,champion:'Ahri',patch:'16.23',source:'Mayhem:Meta',sourceUrl:'https://mayhemmeta.com/champions/ahri?patch=16.23',fetchedAt:'2026-11-28T14:00:00.000Z',
  rows:[
   {id:1030,games:2200,winRate:57.05,baselineWinRate:53.27,pickRate:12,rarity:'Prismatic',withheld:false},
   {id:1048,games:5,winRate:100,baselineWinRate:53.2,pickRate:0.05,rarity:'Prismatic',withheld:false},
   {id:1004,games:900,winRate:47.5,baselineWinRate:53.2,pickRate:4.2,rarity:'Gold',withheld:false},
  ],
 }};
 next.hexBuilds={...next.hexBuilds,Ahri:ahriRef};
 const model=hexHeroAugmentTiers({data:next,hero:'Ahri'});
 assert.equal(model.mode,'winrate');
 assert.equal(model.byId.get(1030).tier,'S');
 assert.equal(model.byId.get(1030).delta,3.8);
 // Tiny 5-game 100% WR sample must stay low-sample ('—'), never S-tier!
 assert.equal(model.byId.get(1048).tier,'—');
 assert.equal(model.byId.get(1004).tier,'C');
 // Offline popularity fallback without augmentStats never fabricates winRate
 const withoutStats={...data,hexBuilds:{...data.hexBuilds,Ahri:{...data.hexBuilds.Ahri,augmentStats:undefined}}};
 const offline=hexHeroAugmentTiers({data:withoutStats,hero:'Ahri'});
 assert.equal(offline.mode,'popularity');
 assert.ok(offline.all.length>50);
 assert.equal(offline.all.every(r=>r.winRate===null&&r.delta===null),true);
});

test('hexAdaptiveCombos stays strictly current-patch by default and evaluateHexOffers pairs current-patch items + detects 1004 conflict',()=>{
 // Default excludes stale 16.21 routes when data is 16.22
 assert.deepEqual(hexAdaptiveCombos({data,hero:'Ahri'}),[]);
 // Explicit opt-in still works if needed
 assert.ok(hexAdaptiveCombos({data,hero:'Ahri',allowCrossPatch:true}).length>0);
 const verdict=evaluateHexOffers({data,hero:'Ahri',offers:[1156,1048,1011],owned:[1004]});
 const ultCard=verdict.cards.find(c=>c.id===1011);
 assert.ok(ultCard.conflicts.length>0);
 assert.notEqual(verdict.bestId,1011);
 // Signature Wooglet's Witchcap (1156) pairs current-patch Rabadon (3089) + Zhonya (3157)
 const capCard=verdict.cards.find(c=>c.id===1156);
 assert.ok(capCard.keyItems.some(i=>i.id===3089&&i.signature));
 assert.ok(capCard.keyItems.some(i=>i.id===3157&&i.signature));
 assert.deepEqual(verdict.ownedAugments.map(a=>a.id),[1004]);
});

test('partial offers keep card facts while deferring first choice and reroll',()=>{
 const one=evaluateHexOffers({data,hero:'Ahri',offers:[1156,'1156']});
 assert.equal(one.incompleteOffers,true);
 assert.equal(one.bestId,null);
 assert.equal(one.rerollSuggested,false);
 assert.equal(one.cards[0].recommended,false);
 assert.ok(one.cards[0].keyItems.some(item=>item.id===3089&&item.signature));
 assert.equal(one.summary,'仅识别到 1/3 张候选，请补全其余选项后再比较首选');

 const two=evaluateHexOffers({data,hero:'Ahri',offers:[1156,1011],owned:[1004]});
 assert.equal(two.incompleteOffers,true);
 assert.equal(two.bestId,null);
 assert.equal(two.rerollSuggested,false);
 assert.ok(two.cards.every(card=>!card.recommended));
 assert.equal(two.cards[1].tierLabel,'冲突');
 assert.match(two.summary,/冲突.*仅识别到 2\/3 张候选.*补全/u);

 const complete=evaluateHexOffers({data,hero:'Ahri',offers:[1156,1011,1048],owned:[1004]});
 assert.equal(complete.incompleteOffers,false);
 assert.ok(complete.bestId);
 assert.deepEqual(complete.cards.filter(card=>card.recommended).map(card=>card.id),[complete.bestId]);
});

const radarPlay={
 hero:'Ahri',title:'法师冷却路线',source:'bilibili',url:'https://www.bilibili.com/video/BV12vWG6gEY9',
 augmentIds:[1156,1068,1030],itemIds:[3089],evidenceTier:'stat-backed',
 summary:'本版本有其中一项强化的统计。 留好控制技能再进场。',
 stats:{kind:'augment',augmentId:1156,winRate:61.9,delta:7.7,pickRate:8.1,games:1200,source:'Mayhem:Meta'},
};

test('radar match prefers an owned partner with exact evidence and never changes the score',()=>{
 const single={...radarPlay,title:'单卡参考',augmentIds:[1156]};
 const otherHero={...radarPlay,hero:'Lux'};
 const radar={patch:data.patch,plays:[otherHero,single,radarPlay]};
 const current={...data,communityRadar:radar};
 const input={hero:'Ahri',offerId:1156};
 assert.equal(matchHexRadarOffers({data:current,...input,ownedIds:[1156]}).completesCombo,false);
 assert.equal(matchHexRadarOffers({data:{...current,communityRadar:{...radar,patch:'16.21'}},...input}),null);
 const match=matchHexRadarOffers({data:current,...input,ownedIds:[1068,1156]});
 assert.equal(match.title,radarPlay.title);
 assert.equal(match.completesCombo,true);
 assert.deepEqual(match.matchedOwnedIds,[1068]);
 assert.match(match.evidenceScope,/仅「.+」有当版统计（1,200 局），其余搭配为社区思路/u);
 const args={hero:'Ahri',offers:[1156],owned:[1068]};
 const card=evaluateHexOffers({data:current,...args}).cards[0];
 assert.equal(card.score,evaluateHexOffers({data,...args}).cards[0].score);
 assert.equal(card.radarMatch.title,radarPlay.title);
 assert.ok(card.synergies.includes('社区套路成型「法师冷却路线」'));

 const ultPlay={...radarPlay,augmentIds:[1011,1068],stats:null,evidenceTier:'community-trending'};
 const conflicting=evaluateHexOffers({
  data:{...data,communityRadar:{patch:data.patch,plays:[ultPlay]}},hero:'Ahri',offers:[1011],owned:[1068,1004],
 }).cards[0];
 assert.equal(conflicting.radarMatch.completesCombo,true);
 assert.equal(conflicting.tierLabel,'冲突');
 assert.ok(conflicting.synergies.every(note=>!note.includes('套路成型')));
});

test('item hints use exact first-item samples and keep core-build rates off individual items',()=>{
 const firstItems=[{id:4646,winRate:50.8,games:7858},{id:3089,winRate:53.5,games:920}];
 const coreBuilds=[{items:[4646,3157,3089],winRate:77,games:120}];
 const hexItemStats={patch:data.patch,champions:{Ahri:{firstItems,coreBuilds}}};
 const current={...data,hexItemStats,communityRadar:{patch:data.patch,plays:[radarPlay]}};
 const args={hero:'Ahri',offers:[1156],owned:[1068]};
 const card=evaluateHexOffers({data:current,...args}).cards[0];
 const cap=card.keyItems.find(item=>item.id===3089);
 assert.equal(cap.winRate,53.5);
 assert.equal(cap.games,920);
 assert.equal(card.keyItems.find(item=>item.id===3157).winRate,undefined);
 assert.equal(card.nextItemHint.id,3089);
 assert.equal(card.nextItemHint.winRate,53.5);

 const plan=buildHexOwnedEquipmentPlan({data:current,hero:'Ahri',owned:[1068,1156]});
 assert.equal(plan.nextItem.id,3089);
 assert.equal(plan.nextItem.games,920);
 assert.match(plan.nextItem.reason,/适配已选/u);
 assert.equal(plan.cue,'留好控制技能再进场。');

 const radarHint=evaluateHexOffers({data:current,hero:'Ahri',offers:[1068]}).cards[0].nextItemHint;
 assert.deepEqual(radarHint,{id:3089,name:current.items[3089].name,winRate:53.5,games:920,reason:'社区套路「法师冷却路线」装备参考'});
 const radarPlan=buildHexOwnedEquipmentPlan({data:current,hero:'Ahri',owned:[1068]});
 assert.deepEqual(radarPlan.nextItem,radarHint);

 const ultPlay={...radarPlay,augmentIds:[1068,1011],stats:null,evidenceTier:'community-trending'};
 const unsafeRadar={...current,communityRadar:{patch:data.patch,plays:[ultPlay]}};
 const unsafeOffer=evaluateHexOffers({data:unsafeRadar,hero:'Ahri',offers:[1068],owned:[1011,1004]}).cards[0];
 assert.equal(unsafeOffer.nextItemHint.id,4646);
 assert.ok(unsafeOffer.synergies.every(note=>!note.includes('套路成型')));
 const unsafePlan=buildHexOwnedEquipmentPlan({data:unsafeRadar,hero:'Ahri',owned:[1068,1004]});
 assert.equal(unsafePlan.nextItem.id,4646);
 assert.equal(unsafePlan.cue,null);

 const conflict=buildHexOwnedEquipmentPlan({data:current,hero:'Ahri',owned:[1004,1011,1068]});
 assert.match(conflict.cue,/冲突/u);

 const coreOnly={...current,hexItemStats:{...hexItemStats,champions:{Ahri:{firstItems:[],coreBuilds}}}};
 const coreHint=buildHexOwnedEquipmentPlan({data:coreOnly,hero:'Ahri',owned:[1156]}).nextItem;
 assert.equal(coreHint.id,3089);
 assert.equal(coreHint.winRate,null);
 assert.equal(coreHint.games,null);

 const stale={...current,hexItemStats:{...hexItemStats,patch:'16.21'},communityRadar:{...current.communityRadar,patch:'16.21'}};
 assert.equal(evaluateHexOffers({data:stale,...args}).cards[0].nextItemHint,null);
 const stalePlan=buildHexOwnedEquipmentPlan({data:stale,hero:'Ahri',owned:[1156]});
 assert.equal(stalePlan.nextItem,null);
 assert.equal(stalePlan.cue,null);
});

test('parseHexAugmentStats extracts real combos, evaluateHexOffers computes hero+global dual win rates, and buildHexOwnedEquipmentPlan adapts items',()=>{
 const table={
  title:'All Augments',
  rows:[
   {id:1156,games:1200,win_rate:'61.90',baseline_win_rate:'54.20',pick_rate:'8.10',rarity:'Prismatic',withheld:false},
   {id:1030,games:2200,win_rate:'57.05',baseline_win_rate:'53.27',pick_rate:'12.00',rarity:'Prismatic',withheld:false},
   {id:1068,games:1500,win_rate:'55.40',baseline_win_rate:'53.20',pick_rate:'9.50',rarity:'Gold',withheld:false},
   {id:1004,games:900,win_rate:'48.10',baseline_win_rate:'53.20',pick_rate:'4.10',rarity:'Gold',withheld:false},
  ],
  extraFilter:{rows:[]},
 };
 const comboHtml=`<section><h3>Best Combos</h3><table><tr><td><a href="/augments/1068">Recursion</a><a href="/augments/1156">Witchcap</a></td><td>0.50 %</td><td>72.53 % ( + 19.15 )</td></tr></table></section>`;
 const html='<title>Ahri ARAM: Mayhem Build 16.23 — Test</title><link rel="canonical" href="https://mayhemmeta.com/champions/ahri">'+flight(table)+comboHtml;
 const parsed=parseHexAugmentStats(html,{champion:'Ahri',patch:'16.23',slug:'ahri',clock:()=>Date.parse('2026-11-29T04:00:00Z')});
 assert.deepEqual(parsed.combos,[{a:1068,b:1156,winRate:72.53,delta:19.15,pickRate:0.5}]);
 const bad=structuredClone(parsed);bad.combos.push({a:1156,b:1068,winRate:70,delta:10,pickRate:0.5});
 assert.equal(validHexAugmentStats(bad,'Ahri','16.23'),null);

 const next=structuredClone(data);
 next.patch='16.23';next.version='16.23.1';
 next.sources={...next.sources,items:'https://ddragon.leagueoflegends.com/cdn/16.23.1/data/zh_CN/item.json',augments:'https://raw.communitydragon.org/16.23/plugins/rcp-be-lol-game-data/global/zh_cn/v1/augment-lists.json',augmentDescriptions:'https://raw.communitydragon.org/16.23/game/maps/modespecificdata/kiwi.bin.json'};
 const ahriRef={...structuredClone(next.hexBuilds.Ahri),patch:'16.23',poolEvidence:undefined,augmentStats:parsed};
 const luxCombo={schema:1,champion:'Lux',patch:'16.23',source:'Mayhem:Meta',sourceUrl:'https://mayhemmeta.com/champions/lux?patch=16.23',fetchedAt:'2026-11-29T04:00:00.000Z',rows:parsed.rows,combos:[{a:1030,b:1068,winRate:61.2,delta:8.1,pickRate:1.2}]};
 const luxRef={...structuredClone(next.hexBuilds.Lux),patch:'16.23',poolEvidence:undefined,augmentStats:luxCombo};
 next.hexBuilds={Ahri:ahriRef,Lux:luxRef};

 // Round 1 (no owned): comboStat must be null
 const round1=evaluateHexOffers({data:next,hero:'Ahri',offers:[1156,1030,1004],owned:[]});
 assert.equal(round1.cards[0].comboStat,null);

 // Round 2 (owned 1068): 1156 gets hero-specific comboStat; 1030 gets real cross-hero comboStat; 1004 stays null
 const round2=evaluateHexOffers({data:next,hero:'Ahri',offers:[1156,1030,1004],owned:[1068]});
 assert.equal(round2.cards[0].comboStat.scope,'hero');
 assert.equal(round2.cards[0].comboStat.winRate,72.53);
 assert.equal(round2.cards[0].comboStat.partnerId,1068);
 assert.equal(round2.cards[1].comboStat.scope,'global');
 assert.equal(round2.cards[1].comboStat.winRate,61.2);
 assert.equal(round2.cards[2].comboStat,null);

 const partial=evaluateHexOffers({data:next,hero:'Ahri',offers:[1156],owned:[1068]});
 assert.equal(partial.bestId,null);
 assert.equal(partial.cards[0].recommended,false);
 assert.equal(partial.cards[0].tier,'S');
 assert.equal(partial.cards[0].delta,7.7);
 assert.equal(partial.cards[0].games,1200);
 assert.equal(partial.cards[0].comboStat.winRate,72.53);

 // Top-right HUD owned equipment plan adapts to owned Wooglet's Witchcap (1156)
 const hudPlan=buildHexOwnedEquipmentPlan({data:next,hero:'Ahri',owned:[1068,1156]});
 assert.equal(hudPlan.ownedAugments.length,2);
 assert.ok(hudPlan.items.some(i=>i.id===3089&&i.signature));
 assert.ok(hudPlan.items.some(i=>i.id===3157&&i.signature));
 assert.ok(hudPlan.items.length>=4&&hudPlan.items.length<=6);

 // Live 16.23+ Mayhem:Meta augmentStats also power shared-bench champion win rates and global augment ranking
 const champStats=hexChampionStatistics(next);
 assert.ok(champStats);
 assert.equal(champStats.source,'Mayhem:Meta');
 assert.equal(champStats.patch,'16.23');
 assert.ok(champStats.rows.some(r=>r.hero==='Ahri'&&Math.abs(r.winRate-0.5345)<0.02));
 const augStats=hexAugmentStatistics(next);
 assert.ok(augStats);
 assert.equal(augStats.source,'Mayhem:Meta');
 assert.ok(augStats.rows.some(r=>r.id===1156&&Math.abs(r.winRate-0.619)<0.01));
 const key=id=>next.champions.find(c=>c.id===id).key;
 const draftHtml=hexDraftView({data:next,client:{connected:true,phase:'ChampSelect',mode:{id:'hex'},party:{members:[{cellId:0}]},session:{gameId:1,localPlayerCellId:0,myTeam:[{cellId:0,championId:key('Ahri')}],bench:{championIds:[key('Lux')]}}}});
 assert.doesNotMatch(draftHtml,/暂无当版胜率/);
 assert.match(draftHtml,/53\.\d%/);
});
