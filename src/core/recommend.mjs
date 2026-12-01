import {reviewedCatalogLinks} from './catalog-link-review.mjs';
import {catalogChoiceMatches,catalogPlanCurrent} from './catalog-choice.mjs';
import { ROLES, DUOS, TRIOS, CROSS_SYNERGIES,RULES_PATCH,RULES_VERSION,RULE_CATALOG,profile,conventionalRole } from './rules.mjs';
import {draftTargets,scopeSlots,effectiveDraftScope,CLIENT_POSITION_ROLES} from './draft.mjs';
import {recommendationDraft,clientRecommendationDraft,lockedOwnSlot,confirmedPlayerPick} from './draft-intents.mjs';
import {validPartyCount,reconcilePartyRange} from './party-range.mjs';
import {clientContextDraft,publicAllyIds} from './client-context-draft.mjs';
export {clearClientPicks} from './draft.mjs';
import {comboLoadout,loadoutOptions,LOADOUTS,RUNE_PLANS,SKILL_PLANS} from './loadouts.mjs';
import {generateCreativeTrios} from './creative-trios.mjs';
import {creativePlanMatches,creativeMemberCombo,validateCreativePlan,creativePlanId,resultCooperation} from './creative-plan.mjs';
import {createRankedMatchupIndex} from './ranked-statistics.mjs';
import {createPartyCounterplay} from './party-counterplay.mjs';
import {createCooperationGraph,cooperationPlan} from './cooperation.mjs';
import {reviewedCatalogEntry} from './mechanic-review.mjs';
import {createPairStatisticsIndex} from './pair-statistics.mjs';
import {compositionFit} from './composition-fit.mjs';
import {reuseUnchangedData} from './content-fingerprint.mjs';
import {sameBuildSource} from './build-source.mjs';
import {comboMembers,comboKey} from './combo-members.mjs';
import {discoveryLineups,seededFraction} from './recommendation-diversity.mjs';
import {canonicalFamiliarity,roleFamiliarityWeights,familiarityLineups,familiarityWinner} from './recommendation-familiarity.mjs';
import {roomChampionUsageWeights} from './champion-usage.mjs';
import {canonicalRoomFamiliarity} from './room-familiarity.mjs';
import {recommendationFit,meetsRecommendationFit} from './recommendation-policy.mjs';
import {applicableCommunityCombinations,communityLineups,communityRecommendation,communityFitException} from './recommendation-community.mjs';
import {strategyTraits,strategySummary,summarizeEnemyTraits,opponentFit,threatNotes,describeCurve,describeForgiveness,controlChainLabel} from './strategy.mjs';

export function createSlots() {
 return ROLES.map(r=>({role:r.id, champion:null, locked:false, party:['mid','bottom','support'].includes(r.id)}));
}
// A lobby identifies the group before champion-select supplies player cells.
// Only its provisional recommendation range changes; no player or lane is bound.
export function applyLobbyPartyRange(slots,party){
 const next=structuredClone(slots);
 if(!['lobby','known'].includes(party?.status))return next;
 const members=Array.isArray(party.members)?party.members:[],count=Math.min(next.length,Math.max(members.length,Number.isInteger(party.lobbyCount)?party.lobbyCount:0));
 if(!count)return next;
 const used=new Set(next.filter(s=>s.partyManual&&s.party).map(s=>s.role)),claimed=new Set(),limit=Math.max(count,used.size);
 const available=slot=>slot&&!claimed.has(slot.role)&&!(slot.partyManual&&!slot.party);
 for(const member of [...members].sort((a,b)=>Number(b.local===true)-Number(a.local===true))){
  const preferred=[member.firstPosition,member.secondPosition].map(value=>CLIENT_POSITION_ROLES[String(value||'').toUpperCase()]).filter(Boolean);
  const target=preferred.map(role=>next.find(s=>s.role===role)).find(s=>available(s)&&(used.has(s.role)||used.size<limit));
  if(target){used.add(target.role);claimed.add(target.role);}
 }
 // Prefer empty positions for the remaining provisional range. Existing local
 // heroes and manual positions stay intact even when the board is already full.
 const fallback=[...next].sort((a,b)=>Number(!!a.champion||a.manualPosition||Number.isInteger(a.clientCellId))-Number(!!b.champion||b.manualPosition||Number.isInteger(b.clientCellId)));
 for(const slot of fallback)if(used.size<limit&&available(slot)){used.add(slot.role);claimed.add(slot.role);}
 return next.map(slot=>slot.partyManual?slot:{...slot,party:used.has(slot.role)});
}
export function validateSlots(slots, champions) {
 if(!Array.isArray(slots)||slots.length!==5||slots.some(s=>!s||typeof s!=='object')) throw new Error('阵容位置格式不正确');
 if(new Set(slots.map(s=>s.role)).size!==5||slots.some(s=>!ROLES.some(r=>r.id===s.role))) throw new Error('请为五个位置各保留一个槽位');
 const ids=slots.map(s=>s.champion).filter(Boolean);
 if(new Set(ids).size!==ids.length)throw new Error('同一英雄不能出现在我方两个位置');
 const available=new Set(champions.map(c=>c.id));
 if(ids.some(id=>!available.has(id)))throw new Error('所选英雄已不在当前资料中，请重新选择');
}
export function analyzeTeam(slots, champions, context,scoreOnly=false,catalogMatches=null) {
 return teamAnalysis(slots,champions,context,scoreOnly,catalogMatches);
}
const TEAM_TRAITS=['frontline','engage','peel','sustain','poke','aoe'];
const NO_COMBOS=[];
function averageDifficulty(members){
 return members.length?members.reduce((sum,{p})=>sum+(Number.isFinite(p.difficulty)?p.difficulty:5),0)/members.length:null;
}
function teamAnalysis(slots,champions,context,scoreOnly,catalogMatches,compact=false){
 if(context?.mandatoryOwn&&!slots.some(slot=>slot.champion===context.mandatoryOwn.champion))slots=[...slots,context.mandatoryOwn];
 const byId=context?.byId||new Map(champions.map(c=>[c.id,c]));
 let analyzed=slots;
 if(context?.publicAllies&&(!Array.isArray(context.publicAllies)||context.publicAllies.length)){
  const represented=new Set(slots.map(s=>s.champion));
  const knownAllies=[...new Set(context.publicAllies)].filter(id=>byId.has(id)&&!represented.has(id));
  analyzed=[...slots,...knownAllies.map(champion=>({champion,role:'',party:false,positionUnknown:true}))];
 }
 const reviewPatch=context&&Object.hasOwn(context,'catalogReviewPatch')?context.catalogReviewPatch:context?.patch;
 const catalog=catalogMatches||matchingCombos(slots,context?.comboCache,undefined,context?.comboIndex);
 const combos=catalog.length?catalog.filter(c=>reviewedCatalogEntry(c,context?.catalogStatus,reviewPatch)):catalog;
 const selected=context?.catalogSelectionId?combos.find(combo=>combo.id===context.catalogSelectionId):null;
 if(context?.catalogSelectionId&&!selected)throw Error('组合来源与当前阵容不一致，请重新推荐');
 const members=[],baseMembers=compact&&!combos.length?context.baseMembers:null;
 for(const s of analyzed){
  const key=s.champion+':'+s.role,cached=baseMembers?.get(key);
  if(cached){members.push(cached);continue;}
  const c=byId.get(s.champion);if(c===undefined&&!byId.has(s.champion))continue;
  const profiles=context?.profiles;
  let base=profiles?.get(key);
  if(base===undefined&&!profiles?.has(key)){base=profile(c,s.role);profiles?.set(key,base);}
  const combo=!combos.length||s.positionUnknown?null:selected&&comboLoadout(selected,c,s.role)!==null?selected:memberCombo(combos,c.id,s.role);
  const loadoutId=combo?comboLoadout(combo,c,s.role):null;
  const cacheKey=loadoutId?c.id+':'+s.role+':'+loadoutId:null;
  let loadout;
  if(cacheKey){
   if(context?.comboLoadouts?.has(cacheKey))loadout=context.comboLoadouts.get(cacheKey);
   else {
    loadout=context?.loadouts?context.loadouts.find(l=>l.champions.includes(c.id)&&l.roles.includes(s.role)&&l.id===loadoutId):
     loadoutOptions(c,s.role,'rift').find(l=>l.id===loadoutId);
    context?.comboLoadouts?.set(cacheKey,loadout);
   }
  }
  const p=loadout?.damage?{...base,damage:loadout.damage,damageWeights:loadout.damage==='ap'?{ad:0.1,ap:0.9}:loadout.damage==='ad'?{ad:0.9,ap:0.1}:{ad:0.5,ap:0.5}}:base;
  const member=compact?{champion:s.champion,role:s.role,c,p}:{...s,c,p,catalogLoadoutId:loadoutId};
  baseMembers?.set(key,member);members.push(member);
 }
 const avgDifficulty=!compact||context.averageDifficulty?averageDifficulty(members):null;
 // Multi-member scalar fit reads individual profiles. Summed traits only
 // contribute when scoring one lane or an explicit tempo preference.
 if(compact&&members.length!==1&&!context.tempoRequested)return {members,avgDifficulty};
 const traits={frontline:0,engage:0,peel:0,sustain:0,poke:0,aoe:0,ad:0,ap:0};
 for(const {p,role} of members){
  for(const k of TEAM_TRAITS)if(p[k])traits[k]++;
  const weight=role==='support'?.25:p.build==='tank'?.45:1;
  traits.ad+=p.damageWeights.ad*weight;traits.ap+=p.damageWeights.ap*weight;
 }
 // Scalar search scoring reads these same profiled members in compositionFit;
 // building a second control-edge list here only repeats every pair lookup.
 if(scoreOnly)return {members,traits,avgDifficulty};
 const graph=context?.cooperationGraph||createCooperationGraph(champions),controlEdges=[];
 for(let i=0;i<members.length;i++)for(let j=i+1;j<members.length;j++){const edge=graph.edge(members[i],members[j]);if(edge)controlEdges.push(edge);}
 // Only displayed analyses need warnings and descriptive control labels.
 const control=controlChainLabel(traits,controlEdges),warnings=[];
 if(members.length>=3){
  if(!traits.frontline)warnings.push('前排偏少，避免直接接正面团战');
  if(!traits.engage)warnings.push(control==='有条件控制接力'?'先手依赖具体技能条件，成立后再接力，不当作稳定随时可开':'先手偏少，需要消耗、视野或抓失误来开局');
  if(!traits.peel)warnings.push('保护偏少，后排要保留自保手段');
  if(traits.ap<.4)warnings.push('法术伤害偏少，留意对方的护甲装备');
  if(traits.ad<.4)warnings.push('物理伤害偏少，留意对方的魔抗装备');
  if(!traits.sustain)warnings.push('持续输出偏少，注意技能打完后的撤退');
 }
 const labels={frontline:'前排',engage:'开团',peel:'保护',sustain:'持续输出',poke:'消耗',aoe:'范围伤害'};
 const balancedDamage=traits.ad>=.75&&traits.ap>=.75;
 return {members,traits,warnings,known:members.length,
  strengths:Object.entries(labels).filter(([k])=>traits[k]>0).map(([,v])=>v),
  missing:Object.entries(labels).filter(([k])=>!traits[k]).map(([,v])=>v),
  threats:threatNotes({traits},context?.enemyTraits),
  curve:describeCurve(traits,members),forgiveness:describeForgiveness(traits,balancedDamage),
  control,avgDifficulty,
  damageMix:!traits.ad&&!traits.ap?'none':balancedDamage?'mixed':traits.ad>=traits.ap?'ad':'ap'};
}
export function findTrio(slots){
 // Catalog trios have unique member sets, so subset lookup is equivalent to
 // the old linear scan and returns the same single match.
 const filled=slots.filter(s=>s.champion).map(s=>`${s.role}:${s.champion}`);
 if(filled.length<3)return undefined;
 const {trioByMembers,trioOrder}=comboIndex();
 let best=null;
 for(let i=0;i<filled.length;i++)for(let j=i+1;j<filled.length;j++)for(let k=j+1;k<filled.length;k++){
  const t=trioByMembers.get([filled[i],filled[j],filled[k]].sort().join('|'));
  if(t&&(best===null||trioOrder.get(t)<trioOrder.get(best)))best=t;
 }
 return best??undefined;
}
export function automaticCreativePlan(plan,status,patch){
 if(!plan)return plan;
 const catalog={duos:DUOS,trios:TRIOS,loadouts:LOADOUTS,runes:RUNE_PLANS,skillPlans:SKILL_PLANS};
 return catalogPlanCurrent(plan,catalog,status,patch)?plan:null;
}
export function currentCombo(slots,champion,role,status={},comboCache=null,creativePlan=null,{allowPending=false,patch:requestedPatch,catalogChoice=null}={}){
 if(catalogChoice&&!requestedPatch)return null;
 const selected=catalogChoice&&[...TRIOS,...DUOS].find(c=>c.id===catalogChoice.id);
 if(selected&&requestedPatch&&status?.[selected.id]&&reviewedCatalogEntry(selected,status,requestedPatch)&&catalogChoiceMatches(catalogChoice,selected,slots)&&(!champion||comboLoadout(selected,{id:champion},role)!==null))return selected;
 const usablePlan=allowPending?creativePlan:automaticCreativePlan(creativePlan,status,requestedPatch);
 if(creativePlanMatches(usablePlan,slots)){const own=champion||usablePlan.members[0].champion,position=role||usablePlan.members[0].role,creative=creativeMemberCombo(usablePlan,own,position);if(creative)return creative;}
 const matches=matchingCombos(slots,comboCache).filter(c=>allowPending?!status?.[c.id]?.invalid||status?.[c.id]?.optionalCompatible===true:reviewedCatalogEntry(c,status,requestedPatch));
 return memberCombo(matches,champion,role);
}
function memberCombo(matches,champion,role){
 if(!champion)return matches[0]||null;
 const relevant=matches.filter(c=>comboLoadout(c,{id:champion},role)!==null);
 return relevant.find(c=>comboLoadout(c,{id:champion},role)!=='default')||relevant[0]||null;
}
function matchingCombos(slots,comboCache=null,slotSignature,index){
 const sig=comboCache?(slotSignature??signature(slots)):'';
 let matches=comboCache?.get(sig);
 if(!matches){
  // Resolve all member loadout bindings and scoring anchors once per team,
  // rather than enumerating identical pairs/triples separately for each hero.
  const filled=slots.filter(s=>s.champion).map(s=>`${s.role}:${s.champion}`).sort();
  const {trioByMembers,trioOrder,duoByMembers,duoOrder}=index||comboIndex(),trios=[],duos=[];
  for(let i=0;i<filled.length;i++)for(let j=i+1;j<filled.length;j++){
   const pair=filled[i]+'|'+filled[j],duo=duoByMembers.get(pair);if(duo)duos.push(duo);
   for(let k=j+1;k<filled.length;k++){const trio=trioByMembers.get(pair+'|'+filled[k]);if(trio)trios.push(trio);}
  }
  matches=[...trios.sort((a,b)=>trioOrder.get(a)-trioOrder.get(b)),...duos.sort((a,b)=>duoOrder.get(a)-duoOrder.get(b))];
  if(comboCache)rememberSearchValue(comboCache,sig,matches,2048);
 }
 return matches;
}
export function comboContextKnown(slots,champion,role,previousComboId,previousCreativePlan=null){
 // Missing teammates are unknown, not evidence that an existing combo broke.
 if(!slots.some(s=>s.role===role&&s.champion===champion))return false;
 const previous=previousCreativePlan&&previousComboId&&previousCreativePlan.id===previousComboId?validateCreativePlan(previousCreativePlan):[...TRIOS,...DUOS].find(c=>c.id===previousComboId);
 if(previous){
  const members=previous.members||[{role:'bottom',champion:previous.carry},{role:'support',champion:previous.support}];
  if(members.some(m=>slots.some(s=>s.role===m.role&&s.champion&&s.champion!==m.champion)))return true;
  return members.every(m=>slots.some(s=>s.role===m.role&&s.champion===m.champion));
 }
 return ['bottom','support'].includes(role)?['bottom','support'].every(r=>slots.some(s=>s.role===r&&s.champion)):slots.every(s=>s.champion);
}
const fitCatalogIndexes=new WeakMap();
export function selectedCatalogCombo(slots,id,status,patch){
 return id?matchingCombos(slots,null,undefined,fitCatalogIndexes.get(status)).find(combo=>combo.id===id&&reviewedCatalogEntry(combo,status,patch))||null:null;
}
const SINGLE_ROLE_WEIGHTS={top:{frontline:4,sustain:4,engage:2,peel:1,poke:2,aoe:1},jungle:{frontline:2,sustain:2,engage:4,peel:2,poke:1,aoe:2},
  mid:{frontline:1,sustain:3,engage:2,peel:1,poke:3,aoe:2},bottom:{frontline:0,sustain:5,engage:1,peel:1,poke:2,aoe:2},support:{frontline:3,sustain:0,engage:4,peel:5,poke:2,aoe:1}};
// Search explores far more teams than it displays. Memoize scalar scores only;
// retaining every team's analysis and play instructions grows the worker heap
// by hundreds of MB in a wide draft. Eviction changes work, never scoring.
function rememberSearchValue(cache,key,value,limit){
 if(!cache.has(key)&&cache.size>=limit)cache.delete(cache.keys().next().value);
 cache.set(key,value);
}
// Keep detached public evidence and mechanism scores separate from drafts.
const publicScoreSnapshots=new WeakMap();
const compositionScoreTables=new WeakMap();
function championProjection({id,key,name,tags,info,stats,combatStatsSource,mechanics,mechanicSource}){
 return {id,key,name,tags,info,stats,combatStatsSource,mechanics,mechanicSource};
}
function projectChampions(champions,snapshot){
 const saved=snapshot?.champions;
 if(!saved){
  const projection=champions.map(championProjection);
  if(snapshot)snapshot.champions=projection;
  return projection;
 }
 if(snapshot.workerOwned)return saved;
 // Uncaptured evidence can still refer to an older, replaced source object.
 // Refresh those references from the contents validated for this search.
 for(let i=0;i<saved.length;i++)if(!snapshot.captured.has(saved[i])){
  Object.assign(saved[i],championProjection(champions[i]));
 }
 return saved;
}
function newPublicScoreSnapshot(champions,workerOwned=false){
 return {champions,workerOwned,captured:new Set(),profileTables:new WeakMap(),scoringGraphs:new WeakMap(),fitGraphs:new WeakMap()};
}
function publicScoreSnapshot(owner,projection){
 return reuseUnchangedData(publicScoreSnapshots,owner,owner,()=>newPublicScoreSnapshot(projection),()=>null);
}
function publicProfiles(champions,snapshot){
 return snapshot?reuseUnchangedData(snapshot.profileTables,champions,ROLES,()=>new Map()):new Map();
}
function publicCooperationGraph(champions,links,currentPatch,cache){
 if(!cache)return createCooperationGraph(champions,{links,currentPatch});
 // A retained graph contains public roles, relationships and spell proofs.
 // Separate fit and scoring contexts can use different reviewed link sets.
 return reuseUnchangedData(cache,champions,{links,currentPatch,rulesPatch:RULES_PATCH,rulesVersion:RULES_VERSION,roles:ROLES},
  ()=>createCooperationGraph(champions,{links,currentPatch,cacheLimit:4096}));
}
function scalarCompositionScore(analysis,context){
 const scores=context.compositionScores;
 let key='';
 if(scores){
  for(const member of analysis.members){
   if(member.compositionKey===undefined){
    const {ad,ap}=member.p.damageWeights;
    if(typeof member.champion!=='string'||typeof member.role!=='string'||!Number.isFinite(ad)||!Number.isFinite(ap)){
     return compositionFit(analysis,context.cooperationGraph,{details:false}).rawScore;
    }
    const tuple=JSON.stringify([member.champion,member.role,ad,ap]);
    member.compositionKey=tuple.length+':'+tuple;
   }
   key+=member.compositionKey;
  }
  const prior=scores.get(key);
  if(prior!==undefined)return prior;
 }
 const score=compositionFit(analysis,context.cooperationGraph,{details:false}).rawScore;
 if(scores)rememberSearchValue(scores,key,score,8192);
 return score;
}
function publicGradeKey(slots,style,requestedIds,championOrder){
 let key=style;
 for(const {role,champion} of slots)if(champion){
  key+=':'+role+':'+championOrder.get(champion)+(requestedIds.includes(champion)?'+':'-');
 }
 return key;
}
function grade(slots, champions, style, requestedIds=[],roleWeights={},context,scoreOnly=false) {
 slots=scopeSlots(slots,context?.scope);
 const slotSignature=scoreOnly&&context?.scoreCache?signature(slots):undefined;
 const cacheKey=slotSignature===undefined?null:slotSignature+'|'+[...requestedIds].sort().join(',');
 if(cacheKey&&context.scoreCache.has(cacheKey))return context.scoreCache.get(cacheKey);
 const needsCombos=!scoreOnly||slots.some(slot=>context.damageLoadoutMembers.get(slot.role)?.has(slot.champion));
 const publicGrades=scoreOnly&&!needsCombos?context.publicGrades:null;
 const publicKey=publicGrades?publicGradeKey(slots,style,requestedIds,context.championOrder):null;
 if(publicKey){
  const prior=publicGrades.get(publicKey);
  if(prior!==undefined)return prior;
 }
 const catalog=needsCombos?matchingCombos(slots,context?.comboCache,slotSignature,context?.comboIndex):NO_COMBOS;
 const a=teamAnalysis(slots,champions,context,scoreOnly,catalog,scoreOnly),t=a.traits;
 // One known player cannot cover an entire team. Use lane responsibilities
 // rather than rewarding a lone champion for being tank, initiator and peel
 // simultaneously. Source position frequency and player preferences remain
 // separate signals below; these weights are curated, not win probabilities.
 const ownWeights=a.members.length===1?SINGLE_ROLE_WEIGHTS[a.members[0].role]:null;
 const composition=scoreOnly?null:compositionFit(a,context.cooperationGraph);
 let score=ownWeights?20+Object.entries(ownWeights).reduce((sum,[key,weight])=>sum+Math.min(t[key],1)*weight,0):
  scoreOnly?scalarCompositionScore(a,context):composition.rawScore;
 const fit=!scoreOnly||context?.enemyTraits?.count?opponentFit(a,context?.enemyTraits):null;
 const ranked=context?.rankedMatchup?a.members.map(member=>context.rankedMatchup(member.champion,member.role)).filter(Boolean):null;
 const rankedAdjustment=ranked?.length?ranked.reduce((sum,row)=>sum+row.adjustment,0)/ranked.length:0;
 score+=(fit?.adjustment??0)+rankedAdjustment;
 if(a.members.length>=3&&style==='balanced'&&Number.isFinite(a.avgDifficulty))score-=Math.max(0,a.avgDifficulty-6)*2;
 const scope=context?.scope;
 const party=scope==='bot'&&scoreOnly?null:slots.filter(s=>s.party);
 const tempo=context?.play?.tempo;
 // Four/five-person pair tables are display evidence and have no score bonus.
 const pairMembers=scope==='bot'?slots:party;
 const pairEvidence=scope==='solo'||scoreOnly?null:context?.pairStatistics?.forMembers(pairMembers);
 score+=(scope==='solo'?0:scoreOnly?(context?.hasPairStatistics?context.pairStatistics.scoreForMembers(pairMembers):0):pairEvidence?.bonus)||0;
 if(tempo&&tempo!=='any')score+=Math.min(strategyTraits(a,null)[tempo]||0,8);
 for(const m of a.members){
  if(!requestedIds.includes(m.champion))continue;
  if(context?.poolMode==='prefer'&&context.pool.has(m.champion))score+=12;
  if(!m.p.roles.includes(m.role))score-=9;
  score-=m.p.difficulty*(style==='balanced'?.65:style==='fun'?.2:0);
  if(context?.play?.difficulty==='easy')score-=m.p.difficulty*2;
  const rolePool=context?.rolePools?.[m.role];if(rolePool?.mode==='prefer'&&rolePool.heroes.includes(m.champion))score+=15;
  score+=(roleWeights[`${m.champion}:${m.role}`]||0)*(style==='balanced'?8:style==='fun'?3:0);
  if(m.role==='support'&&['crit','onhit','meleeCrit','fighter'].includes(m.p.build))score-=9;
 }
 if(scoreOnly){
  if(cacheKey)rememberSearchValue(context.scoreCache,cacheKey,score,8192);
  if(publicKey)rememberSearchValue(publicGrades,publicKey,score,8192);
  return score;
 }
 fit.ranked={adjustment:rankedAdjustment,evidence:ranked?.flatMap(row=>row.evidence)||[]};
 const partyMembers=pairMembers.filter(s=>s.champion);
 const adaptive=context?.cooperationGraph&&scope!=='solo'&&partyMembers.length<=3?cooperationPlan(partyMembers,context.cooperationGraph,{...context.play,catalogStatus:context.planCatalogStatus??context.catalogStatus,catalogReviewPatch:context.patch}):null;
 // Score the known team, but name the plan around controllable party members.
 // Keep useful mixed-party catalog plans when no full-party mechanism exists.
 const onlyMember=scope==='context'&&party.length===1?party[0]:null;
 const ownCandidate=onlyMember&&(requestedIds.includes(onlyMember.champion)||context.mandatoryOwn?.role===onlyMember.role)?onlyMember:null;
 const valid=combo=>reviewedCatalogEntry(combo,context?.catalogStatus,context?.patch);
 const isOwnPlan=combo=>!ownCandidate||comboMembers(combo).some(member=>member.role===ownCandidate.role&&member.champion===ownCandidate.champion);
 const duo=catalog.find(c=>comboMembers(c).length===2&&valid(c)&&isOwnPlan(c))||null;
 const trio=catalog.find(c=>comboMembers(c).length===3&&valid(c)&&isOwnPlan(c))||null;
 const ids=new Set(slots.map(s=>s.champion)),linkHit=new Set(),linkByChamp=context.linkByChamp;
 for(const id of ids)for(const link of linkByChamp.get(id)||[])if(ids.has(link[0])&&ids.has(link[1]))linkHit.add(link);
 const connections=context.catalogLinks.filter(l=>linkHit.has(l)&&(!ownCandidate||l[0]===ownCandidate.champion||l[1]===ownCandidate.champion));
 const relevant=combo=>{
  if(!combo||party.length<2)return !!combo;
  const members=combo.members||[{role:'bottom',champion:combo.carry},{role:'support',champion:combo.support}];
  const belongs=m=>party.some(s=>s.role===m.role&&s.champion===m.champion);
  return adaptive?members.length===party.length&&members.every(belongs):members.some(belongs);
 };
 const partyCombos=matchingCombos(party,context?.comboCache,undefined,context?.comboIndex),partyDuo=partyCombos.find(c=>comboMembers(c).length===2&&valid(c)),partyTrio=partyCombos.find(c=>comboMembers(c).length===3&&valid(c));
 const planDuo=(relevant(partyDuo)?partyDuo:undefined)||(relevant(duo)?duo:undefined),planTrio=(relevant(partyTrio)?partyTrio:undefined)||(relevant(trio)?trio:undefined);
 const out={score,compositionFit:composition,analysis:a,duo:planDuo,trio:planTrio,connections,opponentFit:fit,adaptive,pairEvidence};
 return out;
}
const signature=slots=>slots.map(s=>`${s.role}:${s.champion||'-'}`).join('|');
// Full-party planning has no scoring bonus. Build it only for displayed results,
// not every search-beam candidate, and keep all ranking constraints unchanged.
function completePartyPlan(entry,slots,context){
 if(context.scope==='solo'||context.scope==='bot')return entry;
 const members=slots.filter(s=>s.party&&s.champion);if(members.length<4)return entry;
 const plan=cooperationPlan(members,context.cooperationGraph,{...context.play,catalogStatus:context.catalogStatus,catalogReviewPatch:context.patch});
 return plan?{...entry,adaptive:plan,trio:null,duo:null}:entry;
}
const canRefreshCounterplay=(enemies,patch)=>Array.isArray(enemies)&&enemies.length>0&&typeof patch==='string'&&/^\d+\.\d+$/.test(patch);

function attachPartyCounterplay(entry,scope,champions,enemies,patch){
 if(scope==='solo'||entry.creativePlan)return entry;
 const execution=resultCooperation(entry),authored=comboMembers(entry.trio||entry.duo);
 if(execution?.historicalNeutral||!canRefreshCounterplay(enemies,patch))return entry;
 const members=execution?.members||(authored.length?authored:entry.creative?.members||scopeSlots(entry.slots,scope==='bot'?'bot':'party').filter(m=>m.champion));
 const counterplay=createPartyCounterplay(members,enemies,champions,{patch});
 return counterplay?{...entry,counterplay}:entry;
}
function summaryCombo(entry){
 // A party plan describes that group. In whole-team mode, a partial party
 // cannot replace the strategy of the other already picked team members.
 const adaptive=resultCooperation(entry),coversAnalysis=adaptive&&adaptive.members.length===entry.analysis.members.length;
 return entry.trio||entry.duo||(coversAnalysis&&{tempo:adaptive.tempo,why:adaptive.why,risk:adaptive.failures.join(' ')})||(entry.creative&&{tempo:entry.creative.tempo,why:entry.creative.why,risk:entry.creative.caution});
}
// Catalog lookup indexes. Rebuilt only when the catalog arrays are replaced
// (configureRuleCatalog reassigns them); reads are O(1)/O(subsets) instead of
// full scans inside every grade call. Order-sensitive consumers re-sort by
// catalog order, so scoring semantics never change.
let comboIndexCache={duos:null,trios:null,links:null};
function comboIndex(){
 if(comboIndexCache.duos!==DUOS||comboIndexCache.trios!==TRIOS||comboIndexCache.links!==CROSS_SYNERGIES){
  const duoByMembers=new Map(DUOS.map(d=>[comboKey(d),d])),duoOrder=new Map(DUOS.map((d,i)=>[d,i]));
  const trioByMembers=new Map(),trioOrder=new Map();
  TRIOS.forEach((t,i)=>{trioOrder.set(t,i);if(t&&Array.isArray(t.members))trioByMembers.set(t.members.map(m=>`${m.role}:${m.champion}`).sort().join('|'),t);});
  const linkByChamp=new Map();
  for(const link of CROSS_SYNERGIES){for(const id of [link[0],link[1]]){if(!linkByChamp.has(id))linkByChamp.set(id,[]);linkByChamp.get(id).push(link);}}
  comboIndexCache={duos:DUOS,trios:TRIOS,links:CROSS_SYNERGIES,duoByMembers,duoOrder,trioByMembers,trioOrder,linkByChamp};
 }
 return comboIndexCache;
}
function readyCandidate(row){return {row,render:()=>row};}
const EXACT_FIT={compatible:true,exact:true};

export function recommend(input,{communityCandidates=null}={}){
 const candidates=createOrderedRecommendationStream(input,{communityCandidates});
 return candidates.map(candidate=>candidate.render());
}

function createOrderedRecommendationStream({slots,champions,style='fun',excluded=[],publicBans=[],eligibleByRole={},confirmedPick=null,enemy=[],visibleEnemies=enemy,publicPicks=[],publicAllies=[],rankedDraft=null,sourceRoles=[],limit=5,offset=0,builds={},pairStatistics=null,buildSource,patch,pool:heroPool=[],poolMode='off',scope='context',soloRole='',soloChampion=null,play={},rolePools={},catalogStatus={},linkReviewContext=null,creativePlan=null,clientSession=null,party=null,includePreselected=false,randomSeed='',familiarityByRole={},roomFamiliarity=[],ownRole=soloRole,mode='rift',includeCommunityRecommendations=true}, {communityCandidates=null,deferred=false,scoreSource={owner:champions}}={}) {
 if(!catalogStatus||typeof catalogStatus!=='object'||Array.isArray(catalogStatus))catalogStatus={};
 creativePlan=automaticCreativePlan(creativePlan,catalogStatus,patch);
 if(Array.isArray(clientSession?.myTeam)){
  ({slots,session:clientSession}=clientRecommendationDraft(slots,clientSession,champions,{includePreselected,ownRole:ownRole||soloRole}));
  const picked=new Set(clientSession.myTeam.map(player=>champions.find(champion=>Number(champion.key)===Number(player.championId))?.id).filter(Boolean));
  const own=clientSession.myTeam.find(player=>player.cellId===clientSession.localPlayerCellId),ownId=champions.find(champion=>Number(champion.key)===Number(own?.championId))?.id;
  if(ownId&&confirmedPlayerPick(own,clientSession)&&!lockedOwnSlot(slots,clientSession))throw Error('请先确认已锁定英雄的分路，再继续推荐');
  publicPicks=publicPicks.filter(id=>picked.has(id));publicAllies=publicAllies.filter(id=>picked.has(id));
  if(!ownId)confirmedPick=null;
  if(scope==='solo')soloChampion=ownId||null;
 }
 // A saved board may serialize the five lanes in any order. New searches
 // must choose the same graph anchors and plan identity for that same board.
 // Frozen adopted plans retain their own content and execution order.
 if(Array.isArray(slots)&&slots.every(s=>s&&typeof s==='object')){
  slots=[...slots].sort((a,b)=>ROLES.findIndex(r=>r.id===a.role)-ROLES.findIndex(r=>r.id===b.role));
  slots=clientContextDraft(slots,champions,clientSession,{scope:effectiveDraftScope(slots,scope),soloRole,bans:publicBans,eligibleByRole,party,includePreselected});
 }
 validateSlots(slots,champions);
 scope=effectiveDraftScope(slots,scope);
 publicAllies=['context','solo'].includes(scope)?publicAllyIds(clientSession,champions,{includePreselected}).concat(publicAllies):[];
 limit=Number.isInteger(limit)?Math.max(0,limit):5;
 offset=Number.isInteger(offset)?Math.max(0,offset):0;
 if(scope==='solo'){
  const options={champions,style,excluded,publicBans,eligibleByRole,confirmedPick,enemy,visibleEnemies,publicPicks,publicAllies,rankedDraft,sourceRoles,builds,pairStatistics,buildSource,patch,pool:heroPool,poolMode,play,rolePools,catalogStatus,linkReviewContext,creativePlan,clientSession,includePreselected,randomSeed,familiarityByRole,roomFamiliarity,mode,includeCommunityRecommendations};
  const targets=soloChampion?[]:draftTargets(slots,'solo',soloRole);
  if(!targets.length){
    return recommend({...options,clientSession:null,slots:slots.map(s=>({...s,party:false})),limit:1}).map(r=>readyCandidate({...r,slots:structuredClone(slots),scope:'solo',soloRole:soloRole||slots.find(s=>s.champion===soloChampion)?.role||'',title:'我的本局配置',reason:'已选英雄保留，可查看自己的出装与符文；本局位置由你确认。'}));
  }
   const candidates=[],errors=[];
  for(const role of targets){
   try{
    const localCommunity=communityCandidates?[]:null;
    const results=createOrderedRecommendationStream({...options,slots:slots.map(s=>({...s,party:s.role===role})),limit:offset+limit,offset:0},{communityCandidates:localCommunity,deferred,scoreSource});
    const ownLineup=row=>row.slots.map(s=>({...s,party:slots.find(prior=>prior.role===s.role).party}));
    const ownResult=(result,ownSlots=ownLineup(result))=>{
     const hero=ownSlots.find(slot=>slot.role===role).champion;
     return {...result,scope:'solo',soloRole:role,title:ROLES.find(r=>r.id===role).name+' · '+champions.find(c=>c.id===hero)?.name,slots:ownSlots};
    };
    const ownCandidate=({row,render,fitException})=>{
     const ownSlots=ownLineup(row);
     return {row:{...row,scope:'solo',soloRole:role,slots:ownSlots},fitException,render:()=>ownResult(render(),ownSlots)};
    };
    candidates.push(...results.map(deferred?ownCandidate:entry=>readyCandidate(ownResult(entry.render()))));
    if(localCommunity)communityCandidates.push(...localCommunity.map(deferred?ownCandidate:row=>ownResult(row)));
   }
   catch(error){errors.push(error);}
  }
   if(!candidates.length&&errors.length)throw errors[0];
  // Interleave lanes so one lane cannot consume the first page.
   const ordered=[],groups=targets.map(role=>candidates.filter(({row})=>row.targets.includes(role)));
   for(let i=0;i<offset+limit;i++)for(const group of groups){if(group[i])ordered.push(group[i]);}
  return ordered.slice(offset,offset+limit);
 }
 // An old link may be readable in the catalogue while its current source
 // has been withdrawn. Such text cannot return through recommendation hints.
 const currentPatch=patch||champions[0]?.combatStatsSource?.patch;
 const catalogLinks=linkReviewContext?.baseKind==='installed'&&currentPatch===RULES_PATCH?CROSS_SYNERGIES:reviewedCatalogLinks(RULE_CATALOG,{...linkReviewContext,patch:currentPatch});
 const publicSnapshot=scoreSource.snapshot?.champions===champions?scoreSource.snapshot:null;
 const linkByChamp=new Map();for(const link of catalogLinks)for(const id of link.slice(0,2)){if(!linkByChamp.has(id))linkByChamp.set(id,[]);linkByChamp.get(id).push(link);}
 // Profiles are constant for one calculation; reuse them across the search beam.
 // Visibility affects fit in every draft; `enemy` separately controls which
 // heroes cannot be selected. Keep the legacy argument as the default.
 const context={byId:new Map(champions.map(c=>[c.id,c])),mandatoryOwn:lockedOwnSlot(slots,clientSession),publicAllies,profiles:publicProfiles(champions,publicSnapshot),pool:new Set(heroPool),poolMode,scope,play,rolePools,catalogStatus,catalogLinks,linkByChamp,enemyTraits:summarizeEnemyTraits(visibleEnemies,champions),comboCache:new Map(),scoreCache:new Map(),comboLoadouts:new Map()};
 context.baseMembers=new Map();context.averageDifficulty=style==='balanced';context.tempoRequested=play.tempo&&play.tempo!=='any';
 context.compositionScores=null;context.publicGrades=null;
 if(deferred){context.comboIndex=comboIndex();context.loadouts=LOADOUTS;}
 context.rankedMatchup=rankedDraft?.ranked?createRankedMatchupIndex(rankedDraft.enemies,builds,{patch,source:buildSource}):null;
 context.patch=currentPatch;context.cooperationGraph=publicCooperationGraph(champions,catalogLinks,currentPatch,publicSnapshot?.scoringGraphs);
 context.pairStatistics=createPairStatisticsIndex(pairStatistics,champions,{source:buildSource,patch});
 context.hasPairStatistics=!!pairStatistics;
 // Catalog identities and plans do not affect scalar fit. Only a reviewed
 // combo's damage override can change a member profile used by the beam.
 const damageLoadoutMembers=new Map();
 if(LOADOUTS.some(loadout=>loadout.damage))for(const combo of [...TRIOS,...DUOS]){
  if(!reviewedCatalogEntry(combo,catalogStatus,currentPatch))continue;
  for(const {role,champion:id} of comboMembers(combo)){
   const champion={id},loadoutId=comboLoadout(combo,champion,role);
   if(!loadoutId)continue;
   const key=id+':'+role+':'+loadoutId;
   if(!context.comboLoadouts.has(key))context.comboLoadouts.set(key,loadoutOptions(champion,role,'rift').find(entry=>entry.id===loadoutId));
   if(!context.comboLoadouts.get(key)?.damage)continue;
   if(!damageLoadoutMembers.has(role))damageLoadoutMembers.set(role,new Set());
   damageLoadoutMembers.get(role).add(id);
  }
 }
 context.damageLoadoutMembers=damageLoadoutMembers;
 // Rune-page samples are used only as a coarse position-frequency signal.
 // They do not measure how strong a champion or a composition is.
 const maxSamples={},roleWeights={};
 for(const ref of Object.values(builds))if(Number.isFinite(ref.runeSamples))maxSamples[ref.champion]=Math.max(maxSamples[ref.champion]||1,ref.runeSamples);
 for(const ref of Object.values(builds))if(maxSamples[ref.champion])roleWeights[`${ref.champion}:${ref.role}`]=Math.max(0,Math.min(1,ref.runeSamples/maxSamples[ref.champion]));
 const targets=draftTargets(slots,scope);
 // A single target reuses its initial scores in the beam. With multiple
 // targets the beam scores distinct partial lineups; cache their pairs only.
 if(targets.length>1)context.scoreCache=null;
 const unavailable=slots.find(s=>s.champion&&!targets.includes(s.role)&&(publicBans.includes(s.champion)||enemy.includes(s.champion)));
 if(unavailable)throw Error(`${ROLES.find(r=>r.id===unavailable.role).name}的${context.byId.get(unavailable.champion).name}${publicBans.includes(unavailable.champion)?'已被本局禁用':'已被敌方选走，本局不能重复选择'}；已保留阵容，请同步选人或解锁调整后重新推荐`);
 const ownUnavailable=slots.find(s=>s.champion&&!targets.includes(s.role)&&Array.isArray(eligibleByRole[s.role])&&!eligibleByRole[s.role].includes(s.champion)&&!(confirmedPick?.role===s.role&&confirmedPick.champion===s.champion));
 if(ownUnavailable)throw Error(ROLES.find(r=>r.id===ownUnavailable.role).name+'的'+context.byId.get(ownUnavailable.champion).name+'不在本机当前可选范围；已保留阵容，请核对我的位置、同步选人或解锁调整后重新推荐');
 if(!targets.length){
  const g=completePartyPlan(grade(slots,champions,style,[],{},context),slots,context);
  // A newly joined party member needs their own job. Keep the saved subgroup
  // readable, but let the complete current-party candidate cover everyone.
  const group=scopeSlots(slots,scope==='context'?'party':scope);
  // A one-player context plan may include fixed public partners. A saved
  // multi-player party plan cannot keep jobs from a different current group.
  const ownContext=scope==='context'&&group.length===1&&creativePlan?.editableTargets?.length===1&&creativePlan.editableTargets[0]===group[0].role;
  if(creativePlanMatches(creativePlan,slots)&&creativePlan.members.every(m=>(ownContext?slots:group).some(s=>s.role===m.role))&&(!g.adaptive||g.adaptive.members.length<=creativePlan.members.length)){
   let plan=validateCreativePlan(creativePlan,slots);
   // Offer the current public conditions as a new candidate. The accepted
   // input object and its original skill/stage text remain untouched.
   if(canRefreshCounterplay(visibleEnemies,context.patch)&&!plan.shared?.historicalNeutral&&!plan.cooperation?.historicalNeutral){
    const counterplay=createPartyCounterplay(plan.members,visibleEnemies,champions,{patch:context.patch});
    if(JSON.stringify(counterplay)!==JSON.stringify(plan.counterplay??null)){
     plan={...plan,counterplay:counterplay??undefined};
     plan.id=creativePlanId(plan);
     plan=validateCreativePlan(plan,slots);
    }
   }
   const cooperation=['cooperation','shared'].includes(plan.archetype),curated=plan.archetype==='curated',original=curated?creativeMemberCombo(plan,plan.members[0].champion,plan.members[0].role):null;
   // Accepted picks are locked for the next search. That must not grant new
   // replacement permissions to friends who were fixed before the search.
   // Legacy plans have no record of that permission: require an explicit unlock.
   const editableTargets=(plan.editableTargets||[]).filter(role=>scopeSlots(slots,scope).some(s=>s.role===role&&(s.party||['bot','solo'].includes(scope))&&!(clientSession&&s.locked&&Number.isInteger(s.clientCellId))));
   const strategyCombo=plan.members.length===g.analysis.members.length?{tempo:plan.tempo,why:plan.why,risk:plan.caution}:summaryCombo({...g,adaptive:null,creative:null});
    return [readyCandidate({id:signature(slots),slots:structuredClone(slots),...g,trio:curated&&plan.members.length===3?original:null,duo:curated&&plan.members.length===2?original:null,creative:cooperation||curated?null:plan,adaptive:cooperation?(plan.shared||plan.cooperation):curated?null:g.adaptive,creativePlan:plan,origin:curated?'curated':cooperation?'adaptive':'creative',scope,title:plan.name,reason:plan.why,reasonPoints:[plan.why],targets:[],editableTargets,contributions:[],strategy:strategySummary(g.analysis,strategyCombo,play.tempo,context.enemyTraits),catalogState:null})];
  }
   return [readyCandidate(attachPartyCounterplay({id:signature(slots),slots:structuredClone(slots),...g,scope,origin:g.trio||g.duo?'curated':g.adaptive?'adaptive':'generated',title:g.trio?.name||g.duo?.name||g.adaptive?.name||'当前阵容',reason:'当前范围没有未锁定位置，下面展示已选英雄的配合与配置。',reasonPoints:['当前范围没有未锁定位置，下面展示已选英雄的配合与配置。'],targets:[],contributions:[],strategy:strategySummary(g.analysis,summaryCombo(g),play.tempo,context.enemyTraits),catalogState:catalogStatus[(g.trio||g.duo)?.id]||null},scope,champions,visibleEnemies,context.patch))];
 }
 const fixed=slots.map(s=>{if(!targets.includes(s.role))return {...s};const {clientCellId,manualPosition,...draft}=s;return {...draft,champion:null};});
 const slotIndex=new Map(fixed.map((slot,index)=>[slot.role,index]));
 const targetIndexes=targets.map(role=>slotIndex.get(role));
 if(poolMode==='only'&&!heroPool.some(id=>context.byId.has(id)))throw Error('先添加英雄池，或切换为“全部英雄”');
 const blocked=new Set([...excluded,...publicBans,...enemy.filter(Boolean),...publicPicks.filter(id=>context.byId.has(id)),...publicAllies.filter(id=>context.byId.has(id)),...fixed.map(s=>s.champion).filter(Boolean)]);
 const {byId}=context;
 const supportedBySource=new Set((Array.isArray(sourceRoles)?sourceRoles:[]).filter(r=>byId.has(r?.champion)&&ROLES.some(role=>role.id===r.role)).map(r=>r.champion+':'+r.role));
 const candidateSets={};
 // Candidate filtering and grading share profiles for unique hero IDs.
 // Duplicates use their original first-filtered and last-graded records.
 const profCache=byId.size===champions.length?context.profiles:new Map();
 const profOf=(c,role)=>{const k=`${c.id}:${role}`;let p=profCache.get(k);if(!p){p=profile(c,role);profCache.set(k,p);}return p;};
 for(const role of targets) {
  const allowed=c=>!blocked.has(c.id)&&(!Array.isArray(eligibleByRole[role])||eligibleByRole[role].includes(c.id))&&(poolMode!=='only'||context.pool.has(c.id))&&(rolePools[role]?.mode!=='only'||rolePools[role].heroes?.includes(c.id))&&(role!=='bottom'||play.meleeBottom!==false||!Number.isFinite(c.stats?.attackrange)||c.stats.attackrange>250);
  let candidates=champions.filter(c=>allowed(c)&&(play.unusual===false?conventionalRole(c,role,profCache):profOf(c,role).roles.includes(role)||supportedBySource.has(c.id+':'+role)));
  // Curated pairs can deliberately use unconventional roles.
  const extras=play.unusual===false?[]:[...DUOS.filter(d=>reviewedCatalogEntry(d,catalogStatus,context.patch)).flatMap(d=>comboMembers(d).filter(m=>m.role===role).map(m=>m.champion)),...TRIOS.filter(t=>reviewedCatalogEntry(t,catalogStatus,context.patch)).flatMap(t=>t.members.filter(m=>m.role===role).map(m=>m.champion))];
  for(const id of extras)if(byId.has(id)&&allowed(byId.get(id))&&!candidates.some(c=>c.id===id))candidates.push(byId.get(id));
  const index=slotIndex.get(role);
  candidates=candidates.map(c=>{
   const lineup=fixed.slice();
   lineup[index]={...lineup[index],champion:c.id};
   return {c,score:grade(lineup,champions,style,[c.id],roleWeights,context,true)};
  }).sort((a,b)=>b.score-a.score||a.c.id.localeCompare(b.c.id));
  candidateSets[role]=candidates.map(x=>x.c);
  if(!candidates.length)throw new Error(`${ROLES.find(r=>r.id===role).name}没有可选英雄，请调整英雄池或排除条件${Array.isArray(eligibleByRole[role])?'，并核对本局可选范围与我的位置':''}`);
 }
 // Narrow pools do less work than a full factory comparison.
 if(targets.length>=2&&targets.reduce((size,role)=>size*Math.min(28,candidateSets[role].length),1)>=256){
  if(scoreSource.snapshot===undefined)scoreSource.snapshot=publicScoreSnapshot(scoreSource.owner,deferred?champions:null);
  const {snapshot}=scoreSource;
  if(snapshot){
   const scores=reuseUnchangedData(compositionScoreTables,snapshot,
    {catalogLinks,currentPatch,rulesPatch:RULES_PATCH,rulesVersion:RULES_VERSION,roles:ROLES},
    ()=>({composition:new Map(),publicGrades:new Map()}),()=>null);
   if(scores){
    context.compositionScores=scores.composition;
    // Cache the exact operation sequence when only public lane and style
    // rules apply. Other drafts reuse just the mechanism score.
    if(['fun','balanced','wild'].includes(style)&&!context.mandatoryOwn&&!publicAllies.length&&!context.enemyTraits.count&&
       !context.rankedMatchup&&!context.hasPairStatistics&&!context.tempoRequested&&play.difficulty!=='easy'&&poolMode!=='prefer'&&
       !Object.keys(roleWeights).length&&ROLES.every(({id})=>rolePools[id]?.mode!=='prefer')&&champions.every(c=>typeof c.id==='string'&&c.id)){
     context.publicGrades=scores.publicGrades;
     context.championOrder=new Map(champions.map((champion,index)=>[champion.id,index]));
    }
   }
  }
 }
 // One bounded beam explores positions. Library size must not multiply
 // search work or reserve candidate slots for authored combinations.
 const seeds=[fixed];
 // Trait-derived ideas fill all three open positions; the same fit model
 // grades them and catalogue seeds without a bonus for their source label.
 const creativeBySig=new Map(),familiarity=roleFamiliarityWeights(targets,candidateSets,familiarityByRole),shared=canonicalRoomFamiliarity(roomFamiliarity);
 const exploration={...(shared.length?Object.fromEntries(targets.map(role=>[role,roomChampionUsageWeights(candidateSets[role],shared)])):{}),...familiarity};
 for(const def of generateCreativeTrios({targets,candidateSets,champions,style,randomSeed,familiarity:exploration})){
  const trioSlots=fixed.map(s=>{const m=def.members.find(m=>m.role===s.role);return m?{...s,champion:m.champion}:s;});
  const picked=trioSlots.map(s=>s.champion).filter(Boolean);
  if(new Set(picked).size!==picked.length||trioSlots.some(s=>targets.includes(s.role)&&!s.champion))continue;
  seeds.push(trioSlots);
  creativeBySig.set(signature(trioSlots),def);
 }
 const familiarSeeds=familiarityLineups(fixed,targets,candidateSets,exploration,randomSeed);
 let finished=[...discoveryLineups(fixed,targets,candidateSets,randomSeed),...familiarSeeds].map(slots=>({slots,score:0}));
 for(const seed of new Map(seeds.map(seed=>[signature(seed),seed])).values()) {
  let beam=[{slots:seed,score:0}];
  for(const role of ['bottom','support','jungle','mid','top'].filter(r=>targets.includes(r)&&!seed[slotIndex.get(r)].champion)) {
   const next=[];
   const index=slotIndex.get(role),requestedIndex=targets.indexOf(role);
   // Wide drafts keep every valid authored seed. Bound generic expansions,
   // while retaining low-ranked catalog links and authored skill partners.
   for(const partial of beam){
    const candidates=targets.length<4?candidateSets[role]:candidateSets[role].filter((c,rank)=>rank<24||(context.linkByChamp.get(c.id)||[]).some(link=>partial.slots.some(s=>s.champion===(link[0]===c.id?link[1]:link[0])))||partial.slots.some(s=>s.champion&&context.cooperationGraph.edge({champion:c.id,role},s)?.family.startsWith('pair:')));
    const requestedIds=targetIndexes.map(i=>partial.slots[i].champion);
    for(const c of candidates){
     if(partial.slots.some(s=>s.champion===c.id))continue;
     const result=partial.slots.slice();
     result[index]={...result[index],champion:c.id};requestedIds[requestedIndex]=c.id;
     const score=grade(result,champions,style,requestedIds,roleWeights,context,true);
     next.push({slots:result,score});
    }
   }
   beam=next.sort((a,b)=>b.score-a.score).slice(0,targets.length>=4?12:28);
  }
  finished.push(...beam);
 }
 const unique=new Map();
 for(const entry of finished){
  const id=signature(entry.slots);
  if(unique.has(id)||entry.slots.some(s=>targets.includes(s.role)&&!s.champion))continue;
  const g=grade(entry.slots,champions,style,entry.slots.filter(s=>targets.includes(s.role)).map(s=>s.champion),roleWeights,context);
  const creative=creativeBySig.get(id);
  unique.set(id,creative?{...entry,...g,creative}:{...entry,...g});
 }
 const tempoRequested=context.tempoRequested;
 const matchesTempo=entry=>tempoRequested&&strategySummary(entry.analysis,summaryCombo(entry),play.tempo).matched;
 const ranks=new Map([...unique].map(([id,entry])=>[id,{
  id,entry,priority:Number(!!matchesTempo(entry)),
  rankScore:entry.score+(randomSeed?seededFraction(randomSeed,id)*(style==='balanced'?5:style==='fun'?8:11):0),
  heroes:targets.map(role=>entry.slots.find(slot=>slot.role===role).champion),
  style:(entry.trio||entry.duo)?.style||'balanced',similarity:0,
 }]));
 // An explicit play preference remains first. Within it, actual fit and
 // player preferences dominate without a source-category tie-breaker.
 const order=(a,b)=>b.priority-a.priority||b.rankScore-a.rankScore||a.id.localeCompare(b.id);
 const hasPreferredTempo=[...ranks.values()].some(rank=>rank.priority);
 const allowedPreference=rank=>targets.every((role,i)=>!exploration[role]||(exploration[role][rank.heroes[i]]||0)>0);
 const weighted=targets.some(role=>exploration[role]);
 const allowedRank=rank=>rank&&allowedPreference(rank)&&(!weighted||!hasPreferredTempo||rank.priority);
 const sorted=[...ranks.values()].filter(allowedRank).sort(order);
 const chosen=[];
 // Preserve hero coverage and weighted samples, never library labels.
 const heroAnchors=new Map(),tacticAnchors=new Map();
 for(const rank of sorted){
  for(let i=0;i<targets.length;i++){const key=targets[i]+':'+rank.heroes[i];if(!heroAnchors.has(key))heroAnchors.set(key,rank);}
  const tactic=rank.entry.compositionFit?.tactic?.id;if(tactic&&!tacticAnchors.has(tactic))tacticAnchors.set(tactic,rank);
 }
 const familiarAnchors=familiarSeeds.map(slots=>ranks.get(signature(slots))).filter(allowedRank);
 const preserved=new Map([...heroAnchors.values(),...tacticAnchors.values(),...familiarAnchors].map(rank=>[rank.id,rank]));
 const pool=[...preserved.values(),...sorted.filter(rank=>!preserved.has(rank.id)).slice(0,Math.max(0,240-preserved.size))].sort(order);
 const count=Math.min(Math.max(0,limit+offset),pool.length);
 const roleHeroCounts=targets.map(()=>new Map());
 for(let i=0;i<count;i++) {
  let winner=0,best=-Infinity,bestPriority=-1;
  const bestFitByPriority=[-Infinity,-Infinity],priorityCeiling=pool[0].priority;
  for(const rank of pool)bestFitByPriority[rank.priority]=Math.max(bestFitByPriority[rank.priority],rank.entry.score);
  // One preference sampler covers curated, creative and generated lineups.
  // Source/discovery reservations cannot silently bypass a member's heroes.
  const preferred=weighted?familiarityWinner(pool.filter(rank=>rank.priority===priorityCeiling&&rank.entry.score>=bestFitByPriority[priorityCeiling]-18).map(rank=>rank.entry),targets,exploration,randomSeed,i):null;
  if(preferred)winner=pool.findIndex(rank=>rank.entry===preferred);
  else for(let j=0;j<pool.length;j++) {
   const rank=pool[j],p=rank.priority;
   // Sample only within a useful fit band. Discovery must not buy novelty by
   // recommending a clearly worse or non-executable team.
   const lowFit=rank.entry.score<bestFitByPriority[p]-18;
   let repeated=0;
   for(let k=0;k<targets.length;k++)if(roleHeroCounts[k].get(rank.heroes[k])>=2)repeated++;
   const v=rank.rankScore-rank.similarity-repeated*18-(lowFit?80:0);
   if(p>bestPriority||p===bestPriority&&v>best){best=v;winner=j;bestPriority=p;}
  }
  const [picked]=pool.splice(winner,1);
  chosen.push(picked.entry);
  if(i+1===count)break;
  for(let k=0;k<targets.length;k++){
   const counts=roleHeroCounts[k],hero=picked.heroes[k];
   counts.set(hero,(counts.get(hero)||0)+1);
  }
  const selected=picked.entry;
  for(const rank of pool){
   let sameHeroes=0;
   for(let k=0;k<targets.length;k++)if(rank.heroes[k]===picked.heroes[k])sameHeroes++;
   const entry=rank.entry;
   rank.similarity+=sameHeroes*9+
    (entry.duo&&selected.duo?.id===entry.duo.id?18:0)+
    (entry.trio&&selected.trio?.id===entry.trio.id?22:0)+
    (entry.trio&&selected.trio?.tempo===entry.trio.tempo?6:0)+
    (rank.style===picked.style?10:0)+
    (entry.creative&&selected.creative?.archetype===entry.creative.archetype?14:0);
  }
 }
 const communityCombos=includeCommunityRecommendations?applicableCommunityCombinations({combos:[...DUOS,...TRIOS],slots:fixed,targets,scope,patch:context.patch,catalogStatus,mode}):[];
 const communityIds=new Set(communityCombos.map(combo=>combo.id));
 const matchingCommunity=slots=>matchingCombos(slots,context.comboCache).find(combo=>communityIds.has(combo.id));
 const familiarCommunity=lineup=>targets.every(role=>{
  const hero=lineup.find(s=>s.role===role).champion,local=familiarityByRole[role],explicit=rolePools[role];
  if(['only','prefer'].includes(explicit?.mode)&&explicit.heroes?.includes(hero)||['only','prefer'].includes(poolMode)&&heroPool.includes(hero))return true;
  if(local?.usage?.counts&&Object.keys(local.usage.counts).length)return (local.usage.counts[hero]||0)>0;
  return shared.some(member=>(member.usage.counts[hero]||0)>0);
 });
 const scopedFixed=scopeSlots(fixed,scope);
 const sharedBefore=analyzeTeam(scopedFixed,champions,context);
 const planContext=deferred?{...context,catalogStatus:{}}:context;
 const partySize=slots.filter(slot=>slot.party).length;
 const reviewedTrios=deferred&&scope!=='bot'&&partySize>=3?
  TRIOS.filter(trio=>reviewedCatalogEntry(trio,catalogStatus,context.patch)):[];
 const hasReviewedTrio=lineup=>reviewedTrios.some(trio=>trio.members.every(member=>lineup.some(slot=>slot.party&&slot.role===member.role&&slot.champion===member.champion)));
 const deferredGradeContext=deferred?{...context,planCatalogStatus:{}}:context;
 const present=(entry,{id,communityRecommendation,communityCombinationId},recommendationSource)=>{
  const execution=resultCooperation(entry),origin=execution?'adaptive':entry.trio||entry.duo?'curated':entry.creative?'creative':'generated';
  const points=buildReasonPoints(entry,scope);
  const row=attachPartyCounterplay({
   ...entry,id,targets,scope,origin,
   ...(communityRecommendation?{communityRecommendation,communityCombinationId}:{}),
  title:execution?.name||entry.creative?.name||entry.trio?.name||entry.duo?.name||entry.adaptive?.name||'职能搭配参考',
  reason:execution?.why||entry.creative?.why||entry.trio?.why||entry.duo?.why||entry.adaptive?.why||entry.connections[0]?.[2]||`${describeComposition(entry.analysis)}。${entry.analysis.missing.length?`短板是${entry.analysis.missing.join('、')}，具体补充作用见方案详情。`:'具体补充作用见方案详情。'}`,
  reasonPoints:points,
  catalogState:catalogStatus[(entry.trio||entry.duo)?.id]||null,
  strategy:strategySummary(entry.analysis,summaryCombo(entry),play.tempo,context.enemyTraits),
   contributions:explainContributions(scopedFixed,scopeSlots(entry.slots,scope),targets,champions,context,{before:sharedBefore,after:entry.analysis}),
  },scope,champions,visibleEnemies,context.patch);
  return {...row,recommendationSource};
 };
 const candidate=(entry,recommendationSource,requestedSource,gradeEntry)=>{
  const source=requestedSource||matchingCommunity(entry.slots);
  const row={id:signature(entry.slots),slots:entry.slots,targets,scope};
  if(source&&comboMembers(source).every(m=>entry.slots.some(s=>s.role===m.role&&s.champion===m.champion&&!s.publicIntent))&&(!tempoRequested||matchesTempo(entry))){
   row.communityRecommendation={...communityRecommendation(source),priority:weighted?(familiarCommunity(entry.slots)?'familiar':'natural'):'reserved'};
   row.communityCombinationId=source.id;
  }
  // Full-party plans read the installed catalog. Capture plans that can use
  // an authored trio now, and evaluate catalog-independent plans on demand.
  const catalogPlan=partySize>=4&&hasReviewedTrio(entry.slots)?completePartyPlan(entry,entry.slots,context):null;
  return {row,fitException:deferred&&row.communityRecommendation&&communityFitException(row,EXACT_FIT),
   render(){
    const graded=gradeEntry?gradeEntry():entry;
    return present(catalogPlan||completePartyPlan(graded,graded.slots,planContext),row,recommendationSource);
   },
  };
 };
 // Community completions never enter the ordinary beam, diversity sampler or
 // preference population. This side queue is consumed only by display policy.
 if(communityCandidates){
  for(const {slots:lineup,combo}of communityLineups({combos:communityCombos,fixed,targets,candidateSets,weights:exploration,randomSeed})){
   if(!matchingCombos(lineup,context.comboCache).some(value=>value.id===combo.id))continue;
   const gradeLineup=gradeContext=>({slots:lineup,...grade(lineup,champions,style,lineup.filter(s=>targets.includes(s.role)).map(s=>s.champion),roleWeights,gradeContext)});
   const deferGrade=deferred&&!tempoRequested&&!hasReviewedTrio(lineup);
   const entry=deferGrade?candidate({slots:lineup},'community',combo,()=>gradeLineup(deferredGradeContext)):
    candidate(gradeLineup(context),'community',combo);
   if(entry.row.communityRecommendation)communityCandidates.push(deferred?entry:entry.render());
  }
 }
 return chosen.slice(offset,offset+limit).map(entry=>candidate(entry,'algorithm'));
}

// Keep the worker snapshot boundary, without retaining the later multi-lane
// catalogue traversal. Every page comes from the same weighted search order.
const workerScoreSources=new WeakMap();
export function createRecommendationResources(input,{workerSnapshot=false}={}){
 const {champions,builds,pairStatistics,catalog,patch,buildSource}=input;
 const resources={matches:next=>next.champions===champions&&next.builds===builds&&next.pairStatistics===pairStatistics&&next.catalog===catalog&&next.patch===patch&&
  (next.buildSource===buildSource||workerSnapshot&&sameBuildSource(next.buildSource,buildSource)),clearDraftCaches(){}};
 // Only the worker receives an isolated factory that it replaces on changes.
 if(workerSnapshot)workerScoreSources.set(resources,{owner:champions,snapshot:newPublicScoreSnapshot(undefined,true)});
 return resources;
}
function candidateQueue(candidates,accept){
 const accepted=[];
 let scanned=0;
 const fill=index=>{
  while(accepted.length<=index&&scanned<candidates.length){
   const candidate=candidates[scanned++];
   if(accept(candidate))accepted.push(candidate);
  }
 };
 return {
  at(index){fill(index);return accepted[index];},
  slice(start,end){
   // Preserve Array.slice's treatment of fractional or negative limits.
   const last=Math.trunc(end);
   fill(last<0?Infinity:last-1);
   return accepted.slice(start,end);
  },
 };
}

function captureChampionEvidence(champions,slots,ids,sessions,captured=new Set()){
 const used=new Set(ids);
 for(const slot of slots)if(slot.champion)used.add(slot.champion);
 const playerKeys=new Set();
 for(const session of sessions)if(Array.isArray(session?.myTeam))for(const player of session.myTeam){
  playerKeys.add(Number(player.championId));playerKeys.add(Number(player.championPickIntent));
 }
 // Only heroes reachable from these rows or their public context can be
 // read after the first advance. Keep their nested mechanics independent.
 const reachable=champions.filter(champion=>!captured.has(champion)&&(used.has(champion.id)||playerKeys.has(Number(champion.key))));
 const evidence=structuredClone(reachable);
 for(let i=0;i<reachable.length;i++){
  Object.assign(reachable[i],evidence[i]);
  captured.add(reachable[i]);
 }
}

export function createRecommendationSearch(input,resources=null){
 let rows=null,community=null,cursor=0,communityCursor=0,fitOptions,minimumFitScore,championRecords;
 const fitFor=candidate=>{
  if(!Object.hasOwn(candidate,'fit')){
   const {row}=candidate;
   const fit=recommendationFit(row,{...fitOptions,soloRole:row.soloRole||fitOptions.soloRole});
   candidate.fit=!row.targets.length||!Number.isFinite(minimumFitScore)||meetsRecommendationFit(fit,minimumFitScore)||candidate.fitException&&fit.compatible===true&&fit.exact===true?fit:null;
  }
  return candidate.fit;
 };
 const prefersHeroes=canonicalFamiliarity(input.familiarityByRole||{}).length>0||canonicalRoomFamiliarity(input.roomFamiliarity||[]).length>0;
 return {retain:true,communityAfter:'',advance({limit=6}={}){
  if(rows===null){
   const candidates=[],groups=new Map();
   // Fit uses the visible draft at the beginning of this search, including
   // when the caller updates its draft before retrieving another page.
   const {soloRole,includePreselected,patch,play,enemy,visibleEnemies=enemy}=input;
   championRecords=new Map(input.champions.map(champion=>[champion.id,champion]));
   // Only the fields used for search, fit and plan presentation belong to the
   // search snapshot. Results still expose the original champion records.
   const managedScoreSource=workerScoreSources.get(resources);
   const ownedFactory=managedScoreSource&&resources.matches(input);
   const scoreSource=ownedFactory?managedScoreSource:{owner:input.champions};
   if(!ownedFactory&&publicScoreSnapshots.has(input.champions)&&input.scope!=='solo'&&Array.isArray(input.slots)&&
      input.slots.every(slot=>slot&&typeof slot==='object')&&draftTargets(input.slots,input.scope).length>=2){
    scoreSource.snapshot=publicScoreSnapshot(input.champions);
   }
   const champions=projectChampions(input.champions,scoreSource.snapshot);
   const fitDraft=structuredClone({slots:input.fitSlots||input.slots,clientSession:input.fitSession||input.clientSession,party:input.party});
   const catalogStatus=input.catalogStatus&&typeof input.catalogStatus==='object'&&!Array.isArray(input.catalogStatus)?
    Object.fromEntries(Object.entries(input.catalogStatus).map(([id,review])=>[id,review&&typeof review==='object'?{...review}:review])):input.catalogStatus;
   const ordinary=createOrderedRecommendationStream({...input,champions,catalogStatus,play:play&&{...play},rolePools:structuredClone(input.rolePools),visibleEnemies:Array.isArray(visibleEnemies)?[...visibleEnemies]:visibleEnemies,offset:0,limit:240},{communityCandidates:candidates,deferred:true,scoreSource});
   const publicSnapshot=scoreSource.snapshot?.champions===champions?scoreSource.snapshot:null;
   captureChampionEvidence(champions,[...fitDraft.slots,...ordinary.flatMap(candidate=>candidate.row.slots),...candidates.flatMap(candidate=>candidate.row.slots)],
    [...(input.publicAllies||[]),...(Array.isArray(visibleEnemies)?visibleEnemies:[])],[input.clientSession,fitDraft.clientSession],publicSnapshot?.captured);
   const index=comboIndex(),fitPatch=patch===undefined?champions[0]?.combatStatsSource?.patch||RULES_PATCH:patch;
   if(catalogStatus&&typeof catalogStatus==='object'&&!Array.isArray(catalogStatus))fitCatalogIndexes.set(catalogStatus,index);
   const context={byId:new Map(champions.map(c=>[c.id,c])),profiles:publicProfiles(champions,publicSnapshot),cooperationGraph:publicCooperationGraph(champions,CROSS_SYNERGIES,fitPatch,publicSnapshot?.fitGraphs),
    comboCache:new Map(),comboLoadouts:new Map(),comboIndex:index,loadouts:LOADOUTS,patch:fitPatch,catalogStatus};
   fitOptions={champions,scope:input.fitScope||input.scope,soloRole,includePreselected,patch,catalogStatus,context,...fitDraft};
   minimumFitScore=input.minimumFitScore;
   for(const candidate of candidates){const key=candidate.row.soloRole||'';if(!groups.has(key))groups.set(key,[]);groups.get(key).push(candidate);}
   const bounded=[];
   for(let i=0;bounded.length<48;i++){
    let active=false;
    for(const group of groups.values()){if(group[i]){bounded.push(group[i]);active=true;if(bounded.length===48)break;}}
    if(!active)break;
   }
   const ordinaryMatches=new Map(bounded.map(({row})=>[row.id,[]]));
   for(const candidate of ordinary)ordinaryMatches.get(candidate.row.id)?.push(candidate);
   if(prefersHeroes)bounded.sort((a,b)=>Number(b.row.communityRecommendation?.priority==='familiar')-Number(a.row.communityRecommendation?.priority==='familiar'));
   rows=candidateQueue(ordinary,fitFor);
   // A matching ordinary ID only suppresses the side candidate if its ordinary
   // row also passes the fit policy, including rows beyond the current page.
   community=candidateQueue(bounded,candidate=>!ordinaryMatches.get(candidate.row.id).some(fitFor)&&fitFor(candidate));
  }
  // At least half a page remains available to the untouched ordinary queue.
  const reserved=prefersHeroes?(community.at(communityCursor)?.row.communityRecommendation?.priority==='familiar'?Math.min(1,Math.floor(limit/2)):0):Math.floor(limit/2);
  const page=community.slice(communityCursor,communityCursor+(rows.at(cursor)?reserved:limit));communityCursor+=page.length;
  const regular=rows.slice(cursor,cursor+limit-page.length);cursor+=regular.length;page.push(...regular);
  if(page.length<limit){const extra=community.slice(communityCursor,communityCursor+limit-page.length);communityCursor+=extra.length;page.push(...extra);}
  const exhausted=!rows.at(cursor)&&!community.at(communityCursor);
  return {rows:page.map(candidate=>{
   const row=candidate.render();
   // Internal profiles, slots and graph edges may be shared with candidates
   // on a later page. Detach the delivered row while keeping its game records.
   const members=row.analysis.members.map(member=>({...member,c:null}));
   const result=structuredClone({...row,analysis:{...row.analysis,members},recommendationFit:fitFor(candidate)});
   for(const member of result.analysis.members)member.c=championRecords.get(member.champion);
   return result;
  }),complete:true,exhausted,steps:page.length,preparationSteps:0};
 }};
}

export function replaceMember(result,role,input){
  const editableTargets=result.editableTargets||result.targets;
  const target=scopeSlots(result.slots,result.scope).find(s=>s.role===role);if(!target||(!target.party&&!['bot','solo'].includes(result.scope))||!editableTargets.includes(role))throw Error('只能替换本次推荐范围中的位置');
 const session=input.fitSession||input.clientSession;
 if(Array.isArray(session?.myTeam)){
  const {slots:confirmed}=clientRecommendationDraft(input.fitSlots||input.slots||result.slots,session,input.champions);
  if(confirmed.some(slot=>slot.role===role&&slot.locked))throw Error('这个位置已在客户端锁定');
 }
 // Freeze the kept members so the new search only fills the replaced role.
 const slots=result.slots.map(s=>({...s,locked:s.role!==role,champion:s.role===role?null:s.champion}));
 const next=createRecommendationSearch({...input,slots,...(result.scope==='solo'?{scope:'solo',soloRole:role,soloChampion:null}:{}),excluded:[...(input.excluded||[]),target.champion],offset:0,limit:3}).advance({limit:3}).rows;
 const previous=result.trio||result.duo||result.creativePlan||result.creative;
 return next.map(r=>({...r,editableTargets:[...editableTargets],replacementNote:previous&&(r.trio||r.duo||r.creativePlan||r.creative)?.id!==previous.id?`替换后不再构成「${previous.name}」，原分工不再适用，按新的配合与分工推荐。`:'只替换这一位，其他英雄保留；仍可继续调整其他推荐位置。'}));
}

export function explainContributions(fixed,next,targets,champions,context,reuse=null){
 // `reuse.after` must be analyzeTeam(next) with the same context; recommend
 // passes entry.analysis, which grade already computed for those exact slots.
 const before=reuse?.before||analyzeTeam(fixed,champions,context),labels={frontline:'前排承伤',engage:'先手控制',peel:'后排保护',sustain:'持续输出',poke:'远程消耗',aoe:'范围伤害'};
 const damageName={ad:'物理',ap:'法术',mixed:'混合'};
 const after=reuse?.after||analyzeTeam(next,champions,context);
 const graph=context?.cooperationGraph||createCooperationGraph(champions);
 const kept=new Set(fixed.filter(s=>s.champion&&!targets.includes(s.role)).map(s=>s.champion));
 return after.members.filter(m=>targets.includes(m.role)).map(m=>({
  hero:m.champion,role:m.role,name:m.c.name,unusual:!conventionalRole(m.c,m.role),
  damage:m.p.damage==='ap'?'法术':m.p.damage==='ad'?'物理':'混合',
  helps:Object.entries(labels).filter(([key])=>m.p[key]).map(([key,label])=>`${before.traits[key]?'增加':'补上'}${label}`),
  pairings:(context?.catalogLinks||[]).filter(([a,b])=>[a,b].includes(m.champion)&&fixed.some(s=>s.champion===([a,b].find(id=>id!==m.champion)))).map(([, ,text])=>text),
  interactions:after.members.filter(other=>other.champion!==m.champion).map(other=>{const edge=graph.edge(m,other);return edge?.current?{with:other.champion,kept:kept.has(other.champion),name:edge.name,step:edge.step,condition:edge.condition,failure:edge.failure}:null;}).filter(Boolean).sort((a,b)=>Number(b.kept)-Number(a.kept)),
 }));
}
// Structured, human-readable reasons. Curated texts (why/plan/risk) are reused
// verbatim; everything else is composed from the same traits the score uses.
export function describeComposition(analysis){
 return `覆盖${analysis.strengths.slice(0,3).join('、')||'当前位置的输出分工'}；${analysis.control}，${analysis.curve.label}，${analysis.forgiveness.label}`;
}
export function buildReasonPoints(entry,scope){
 const combo=entry.trio||entry.duo,a=entry.analysis,points=[],execution=resultCooperation(entry);
 if(execution){
  points.push(execution.why);
  points.push('打法：'+execution.steps.join(' → '));
  points.push('成立条件：'+execution.conditions.join(' '));
  points.push('失败就退出：'+execution.failures.join(' '));
  points.push(execution.sourceNote);
 }else if(entry.creative){
  const d=entry.creative;
  points.push(d.why);
  points.push(`打法：${d.steps.join(' → ')}；${d.window}`);
  points.push(`注意：${d.caution}`);
 }else if(combo){
  points.push(combo.why);
  if(scope==='bot'&&entry.duo&&combo.plan)points.push(`对线要点：${combo.plan}`);
  else if(combo.plan)points.push(`配合要点：${combo.plan}`);
  if(combo.risk)points.push(`注意：${combo.risk}`);
 }else if(entry.adaptive){
  points.push(entry.adaptive.why);
  points.push('成立条件：'+entry.adaptive.conditions.join(' '));
  points.push('失败就退出：'+entry.adaptive.failures.join(' '));
  points.push(entry.adaptive.sourceNote);
 }else if(entry.connections[0])points.push(entry.connections[0][2]);
 if(entry.opponentFit?.factors?.length)points.push(`公开对手与排序：${entry.opponentFit.factors[0].note}`);
 points.push(`阵容面：${describeComposition(a)}`);
 if(a.members.length===1)points.push('目前只确认一名我方英雄，按本位置分工、英雄池与公开敌方取舍排序；其余队友尚未选好，暂不判断全队短板。');
 else if(a.missing.length)points.push(`短板：${a.missing.join('、')}偏少；${a.curve.unknown.length?'成员阶段条件尚未整理完整，先核对各人的准备条件':'先确认各人的技能、成长与装备条件，再决定一起行动'}`);
 if(a.avgDifficulty!=null&&a.avgDifficulty>=7)points.push(`操作门槛：阵容平均难度偏高（${a.avgDifficulty.toFixed(1)}），先约好分工再锁`);
 else if(combo?.difficulty==='较高')points.push('操作门槛：这套配合难度较高，先约好进场时机再锁');
 if(a.threats?.length)points.push(`对方阵容：${a.threats.join('；')}`);
 return points.filter(Boolean).slice(0,5);
}

export function mergeClientSession(slots, session, champions, {autoArrange=true,autoParty=false,party=null,roleOrder={},ownRole='',creativePlan=null,partyCount,partyRangeMode}={}) {
 if(partyRangeMode==='manual')autoParty=false;
 const byKey=new Map(champions.map(c=>[c.key,c])),next=structuredClone(slots),unassigned=[],displaced=[];
 const allEntries=(session?.myTeam||[]).filter((p,i,a)=>Number.isInteger(p.cellId)&&p.cellId>=0&&p.cellId<30&&a.findIndex(q=>q.cellId===p.cellId)===i).slice(0,5);
 const entries=allEntries.filter(p=>byKey.has(Number(p.championId))),placed=new Set();
 for(const slot of next)if(Number.isInteger(slot.clientCellId)){slot.champion=null;slot.locked=false;delete slot.clientCellId;delete slot.manualPosition;delete slot.automaticPosition;}
 const put=(p,target,manual=false,automatic=false)=>{
  const id=byKey.get(Number(p.championId))?.id;
  for(const slot of next)if(slot!==target&&slot.champion===id&&!Number.isInteger(slot.clientCellId)&&slot.automaticPosition){slot.champion=null;slot.locked=false;delete slot.automaticPosition;}
  if(target.champion&&target.champion!==id)displaced.push(target.champion);
  delete target.manualPosition;delete target.automaticPosition;
  Object.assign(target,{champion:id||null,locked:!!id,clientCellId:p.cellId});
  if(manual)target.manualPosition=true;
  if(automatic)target.automaticPosition=true;
  placed.add(p.cellId);
 };
 // A player's explicit lane remains attached to the client cell through swaps.
 for(const prior of slots.filter(s=>s.manualPosition&&Number.isInteger(s.clientCellId))){
  const current=allEntries.find(p=>p.cellId===prior.clientCellId),target=next.find(s=>s.role===prior.role);
  if(current&&target&&!placed.has(current.cellId))put(current,target,true);
 }
 for(const p of entries){
  if(placed.has(p.cellId))continue;
  const declared=CLIENT_POSITION_ROLES[String(p.assignedPosition||'').toUpperCase()];
  const same=next.find(s=>s.champion===byKey.get(Number(p.championId)).id&&!Number.isInteger(s.clientCellId)&&(!s.automaticPosition||!declared||s.role===declared));
  if(same)put(p,same,!same.automaticPosition,same.automaticPosition&&same.role!==declared);
 }
 // Declared lanes have priority over inferred lanes, independent of cell order.
 const ordered=[...entries].sort((a,b)=>Number(!!CLIENT_POSITION_ROLES[String(b.assignedPosition||'').toUpperCase()])-Number(!!CLIENT_POSITION_ROLES[String(a.assignedPosition||'').toUpperCase()])||a.cellId-b.cellId);
 for(const p of ordered){
  if(placed.has(p.cellId))continue;
  const champion=byKey.get(Number(p.championId)),declared=CLIENT_POSITION_ROLES[String(p.assignedPosition||'').toUpperCase()],prior=slots.find(s=>s.clientCellId===p.cellId);
  const member=party?.status==='known'&&party.members?.find(value=>value.cellId===p.cellId),intentRole=ROLES.some(value=>value.id===member?.intentRole)?member.intentRole:'';
  const preferred=[declared,...(!declared&&intentRole?[intentRole]:[]),...(!declared&&prior?.champion===champion.id?[prior.role]:[]),...(roleOrder[champion.id]||[]),...profile(champion).roles,...ROLES.map(r=>r.id)].filter((r,i,a)=>r&&a.indexOf(r)===i);
  let target=next.find(s=>s.role===declared&&!Number.isInteger(s.clientCellId)&&(!s.champion||autoArrange&&(s.automaticPosition||!s.locked)));
  if(!target&&autoArrange)target=preferred.map(r=>next.find(s=>s.role===r)).find(s=>s&&!s.champion&&!Number.isInteger(s.clientCellId));
  // Public picks supersede only prospective local suggestions, never a bound pick.
  if(!target&&autoArrange)target=preferred.map(r=>next.find(s=>s.role===r)).find(s=>s&&!Number.isInteger(s.clientCellId));
  if(target)put(p,target,false,target.role!==declared);
  else unassigned.push({champion:champion.id,cellId:p.cellId,local:p.cellId===session.localPlayerCellId});
 }
 const local=allEntries.find(p=>p.cellId===session?.localPlayerCellId),bound=next.find(s=>s.clientCellId===session?.localPlayerCellId);
 const localRole=bound?.role||CLIENT_POSITION_ROLES[String(local?.assignedPosition||'').toUpperCase()],mine=next.find(s=>s.role===localRole);
 const previous=slots.some(s=>s.clientCellId===session?.localPlayerCellId),changed=!!(mine&&!mine.party&&!mine.partyManual&&!mine.manualPosition&&!previous);
 if(changed&&!validPartyCount(partyCount))mine.party=true;
 if(autoParty&&party&&!validPartyCount(partyCount)){
  const known=party.status==='known';
  const members=(party.members||[]).filter((m,i,all)=>allEntries.some(p=>p.cellId===m.cellId)&&all.findIndex(p=>p.cellId===m.cellId)===i&&(known||m.cellId===session?.localPlayerCellId||m.source==='manual-id'));
  const hoverContext=recommendationDraft(next,session,champions,{ownRole});
  const publicRole=player=>{
   const at=next.find(s=>s.clientCellId===player.cellId),declared=CLIENT_POSITION_ROLES[String(player.assignedPosition||'').toUpperCase()];
   const manual=at?.manualPosition?at.role:player.cellId===session?.localPlayerCellId&&next.some(s=>s.role===ownRole)?ownRole:'';
   const hover=byKey.get(Number(player.championPickIntent)),preview=hoverContext.find(s=>s.publicIntent&&s.champion===hover?.id);
   return {at,manual,declared,preview};
  };
  const reserved=new Map();
  // Real bindings stay fixed; an explicit local lane outranks an unpicked
  // teammate's declared lane. Apply that priority before reserving, too.
  const reservations=allEntries.map(player=>({player,...publicRole(player)})).sort((a,b)=>(a.at?0:a.manual?1:a.declared?2:3)-(b.at?0:b.manual?1:b.declared?2:3)||a.player.cellId-b.player.cellId);
  for(const {player,at,manual,declared,preview} of reservations){const role=at?.role||manual||declared||preview?.role;if(role&&!reserved.has(role))reserved.set(role,player.cellId);}
  const infos=members.map(member=>{
   const player=allEntries.find(p=>p.cellId===member.cellId),position=publicRole(player),champion=byKey.get(Number(player.championId))||byKey.get(Number(player.championPickIntent)),p=champion&&profile(champion);
   const usual=champion?[...(roleOrder[champion.id]||[]),...(p.reviewed?p.roles:[])]:[];
   const lobbyRoles=known?[CLIENT_POSITION_ROLES[String(member.firstPosition||'').toUpperCase()],CLIENT_POSITION_ROLES[String(member.secondPosition||'').toUpperCase()]].filter(Boolean):[];
   const fixed=position.manual||position.declared||position.at?.role;
   const excluded=!!fixed&&next.some(s=>s.role===fixed&&s.partyManual&&!s.party);
   return {member,...position,usual,lobbyRoles,excluded,priority:position.manual?0:position.declared?1:position.preview?2:position.at?3:usual.length?4:lobbyRoles.length?5:6};
  }).sort((a,b)=>a.priority-b.priority||Number(b.member.cellId===session?.localPlayerCellId)-Number(a.member.cellId===session?.localPlayerCellId)||a.member.cellId-b.member.cellId);
  const manualOn=next.filter(s=>s.partyManual&&s.party),used=new Set(manualOn.map(s=>s.role)),claimed=new Set();
  const count=Math.min(next.length,Math.max(members.length,Number.isInteger(party.lobbyCount)?party.lobbyCount:0));
  const limit=Math.max(manualOn.length,count-infos.filter(info=>info.excluded).length);
  const available=(slot,cellId)=>slot&&!claimed.has(slot.role)&&!(slot.partyManual&&!slot.party)&&(!Number.isInteger(slot.clientCellId)||slot.clientCellId===cellId)&&(!reserved.has(slot.role)||reserved.get(slot.role)===cellId);
  const provisional=slot=>slot&&!slot.manualPosition&&!Number.isInteger(slot.clientCellId)&&(!slot.champion||slot.automaticPosition);
  // A user can claim a different role in an adopted plan before anyone picks.
  // Reuse that plan's remaining unbound lane before inventing a new range.
  const fallback=known?next.filter(provisional).sort((a,b)=>Number(!!b.party&&!!b.automaticPosition)-Number(!!a.party&&!!a.automaticPosition)):[];
  for(const info of infos){
   if(info.excluded)continue;
   const {member,manual,declared,preview,at,usual,lobbyRoles}=info,role=manual||declared;
   const direct=[role&&next.find(s=>s.role===role),preview&&next.find(s=>s.role===preview.role),at].filter(Boolean);
   const preferred=[...usual,...lobbyRoles].filter((r,i,a)=>r&&a.indexOf(r)===i);
   // A saved, unbound hero constrains recommendations, not who occupies a lane.
   // Public member hints may move the range flag without changing that plan.
   const candidates=[...direct,...preferred.map(r=>next.find(s=>s.role===r)).filter(s=>s&&!s.manualPosition&&!Number.isInteger(s.clientCellId)),...fallback];
   const target=candidates.find(s=>available(s,member.cellId)&&(!known||used.has(s.role)||used.size<limit));
   if(target){used.add(target.role);claimed.add(target.role);}
  }
  if(known){
   // Unlocated members still contribute to the range. These temporary slots
   // carry no player binding; later public picks, hovers and lanes replace them.
   for(const slot of fallback)if(used.size<limit&&available(slot,null)){used.add(slot.role);claimed.add(slot.role);}
   // Saved local plans may occupy every slot. A range flag does not bind a
   // player or replace a hero, so unbound planned slots can still count here.
   for(const slot of next)if(used.size<limit&&!Number.isInteger(slot.clientCellId)&&available(slot,null)){used.add(slot.role);claimed.add(slot.role);}
   for(const slot of next)if(!slot.partyManual)slot.party=used.has(slot.role);
  }else{
   // Missing the lobby is not evidence that the old default mid/bot/support
   // range belongs to this party. A matching explicitly adopted plan is a
   // saved recommendation range, not evidence about hidden player identities.
   let planned=[];
   if(creativePlan)try{
    const plan=validateCreativePlan(creativePlan,next);
    const conflict=allEntries.some(player=>{
     if(player.cellId===session.localPlayerCellId)return false;
     const {manual,declared,at}=publicRole(player),role=manual||declared||at?.role,member=plan.members.find(m=>m.role===role),hero=byKey.get(Number(player.championId||player.championPickIntent));
     return member&&hero&&member.champion!==hero.id;
    });
    if(!conflict)planned=plan.members.filter(m=>slots.some(s=>s.role===m.role&&s.party&&s.champion===m.champion)).map(m=>m.role);
   }catch{}
   for(const slot of next)if(!slot.partyManual)slot.party=used.has(slot.role)||planned.includes(slot.role);
  }
 }
 const ranged=validPartyCount(partyCount)?reconcilePartyRange(next,session,champions,{count:partyCount,party,ownRole,roleOrder,mode:partyRangeMode}):next;
 return {slots:ranged,unassigned,displaced,markedLocalRole:localRole||null,markedLocalChanged:changed&&!!ranged.find(slot=>slot.role===localRole)?.party};
}
