import {catalogChoiceMatches,catalogPlanCurrent} from './catalog-choice.mjs';
import {DUOS,TRIOS,CROSS_SYNERGIES,profile,conventionalRole} from './rules.mjs';
import {comboLoadout,loadoutOptions,LOADOUTS,RUNE_PLANS,SKILL_PLANS} from './loadouts.mjs';
import {creativePlanMatches,creativeMemberCombo,validateCreativePlan} from './creative-plan.mjs';
import {createCooperationGraph} from './cooperation.mjs';
import {reviewedCatalogEntry} from './mechanic-review.mjs';
import {comboKey} from './combo-members.mjs';
import {threatNotes,describeCurve,describeForgiveness,controlChainLabel} from './strategy.mjs';

const TEAM_TRAITS=['frontline','engage','peel','sustain','poke','aoe'];
const singleProfileBox={cur:null,get(){return this.cur;}};
function computeRelationshipKey(role,champion,p,c){
 const tank=p.build==='tank'||p.build==='supportTank';
 const off=!tank&&p.build!=='enchanter';
 const carry=!!p.sustain&&off;
 const ranged=(c?.stats?.attackrange??0)>250;
 const bits=(p.peel?1:0)|(p.engage?2:0)|(p.frontline?4:0)|(p.poke?8:0)|(p.aoe?16:0)|(carry?32:0)|(off?64:0)|(ranged?128:0);
 return `${role}:${champion}:${bits}`;
}

export function signature(slots){
 const n=slots.length;
 if(n===5){
  return `${slots[0].role}:${slots[0].champion||'-'}|${slots[1].role}:${slots[1].champion||'-'}|${slots[2].role}:${slots[2].champion||'-'}|${slots[3].role}:${slots[3].champion||'-'}|${slots[4].role}:${slots[4].champion||'-'}`;
 }
 let out='';
 for(let i=0;i<n;i++){
  if(i>0)out+='|';
  out+=slots[i].role+':'+(slots[i].champion||'-');
 }
 return out;
}

// Search explores far more teams than it displays. Memoize scalar scores only;
// retaining every team's analysis and play instructions grows the worker heap
// by hundreds of MB in a wide draft. Eviction changes work, never scoring.
export function rememberSearchValue(cache,key,value,limit){
 if(!cache.has(key)&&cache.size>=limit)cache.delete(cache.keys().next().value);
 cache.set(key,value);
}

// Catalog lookup indexes. Rebuilt only when the catalog arrays are replaced
// (configureRuleCatalog reassigns them); reads are O(1)/O(subsets) instead of
// full scans inside every grade call. Order-sensitive consumers re-sort by
// catalog order, so scoring semantics never change.
let comboIndexCache={duos:null,trios:null,links:null};
export function comboIndex(){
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

export const fitCatalogIndexes=new WeakMap();

function averageDifficulty(members){
 const n=members.length;
 if(!n)return null;
 let sum=0;
 for(let i=0;i<n;i++){
  const d=members[i].p.difficulty;
  sum+=Number.isFinite(d)?d:5;
 }
 return sum/n;
}

export function memberCombo(matches,champion,role){
 if(!champion)return matches[0]||null;
 const relevant=matches.filter(c=>comboLoadout(c,{id:champion},role)!==null);
 return relevant.find(c=>comboLoadout(c,{id:champion},role)!=='default')||relevant[0]||null;
}

export function matchingCombos(slots,comboCache=null,slotSignature,index){
 const sig=comboCache?(slotSignature??signature(slots)):'';
 let matches=comboCache?.get(sig);
 if(!matches){
  // Resolve all member loadout bindings and scoring anchors once per team,
  // rather than enumerating identical pairs/triples separately for each hero.
  const filled=[];
  for(let i=0;i<slots.length;i++){const s=slots[i];if(s.champion)filled.push(s.role+':'+s.champion);}
  if(filled.length>1)filled.sort();
  const {trioByMembers,trioOrder,duoByMembers,duoOrder}=index||comboIndex(),trios=[],duos=[];
  for(let i=0;i<filled.length;i++)for(let j=i+1;j<filled.length;j++){
   const pair=filled[i]+'|'+filled[j],duo=duoByMembers.get(pair);if(duo)duos.push(duo);
   for(let k=j+1;k<filled.length;k++){const trio=trioByMembers.get(pair+'|'+filled[k]);if(trio)trios.push(trio);}
  }
  if(trios.length>1)trios.sort((a,b)=>trioOrder.get(a)-trioOrder.get(b));
  if(duos.length>1)duos.sort((a,b)=>duoOrder.get(a)-duoOrder.get(b));
  matches=trios.length&&duos.length?[...trios,...duos]:trios.length?trios:duos;
  if(comboCache)rememberSearchValue(comboCache,sig,matches,2048);
 }
 return matches;
}

export function teamAnalysis(slots,champions,context,scoreOnly,catalogMatches,compact=false){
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
 for(let i=0;i<analyzed.length;i++){
  const s=analyzed[i];
  if(!s.champion&&!byId.has(s.champion))continue;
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
  let member;
  if(compact){
   singleProfileBox.cur=p;
   const conv=Boolean(c&&conventionalRole(c,s.role,singleProfileBox));
   singleProfileBox.cur=null;
   member={champion:s.champion,role:s.role,c,p,roleWeightKey:key,coopKey:s.role+':'+s.champion,relKey:computeRelationshipKey(s.role,s.champion,p,c),conv};
  }else{
   member={...s,c,p,catalogLoadoutId:loadoutId};
  }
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

export function analyzeTeam(slots,champions,context,scoreOnly=false,catalogMatches=null){
 return teamAnalysis(slots,champions,context,scoreOnly,catalogMatches);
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

export function selectedCatalogCombo(slots,id,status,patch){
 return id?matchingCombos(slots,null,undefined,fitCatalogIndexes.get(status)).find(combo=>combo.id===id&&reviewedCatalogEntry(combo,status,patch))||null:null;
}
