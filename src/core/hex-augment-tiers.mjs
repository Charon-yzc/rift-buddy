import {isReadableHexData} from './hex-data-current.mjs';
import {hexCatalogDisabled} from './hex-catalog.mjs';
import {ULTIMATE_AUGMENT_IDS} from './hex-mechanics.mjs';
import {validHexReference} from './builds.mjs';
import {validHexPoolRecord,validHexAugmentStats} from './hex-pool-evidence.mjs';
import {describeRadarEvidenceScope,getRadarEvidenceAugmentIds,getRadarGameplayNote} from './community-radar.mjs';
import {inventoryFulfillsItem} from './live-situation.mjs';
import {formatHexPoints} from './hex-format.mjs';
import communityRoutes from './hex-community-routes.json' with {type:'json'};

export const HEX_RARITY_ORDER=Object.freeze(['kPrismatic','kGold','kSilver']);
export const HEX_RARITY_LABELS=Object.freeze({kPrismatic:'棱彩',kGold:'黄金',kSilver:'白银'});
const STAT_RARITY_TO_KEY=Object.freeze({Prismatic:'kPrismatic',Gold:'kGold',Silver:'kSilver'});
const TIER_RANK=Object.freeze({S:4,A:3,B:2,'—':1,C:0});
const TIER_LABELS=Object.freeze({S:'必看',A:'强推',B:'可用',C:'慎选','—':'样本少'});
const RADAR_EVIDENCE_RANK=Object.freeze({'stat-backed':2,'community-trending':1,'conflict-warning':0});
const GLOBAL_COMBO_INDEX=new WeakMap();

const normalizeAugmentIds=list=>{
 if(!Array.isArray(list)||!list.length)return [];
 const seen=new Set(),out=[];
 for(const raw of list){
  const n=Number(raw);
  if(Number.isSafeInteger(n)&&n>0&&!seen.has(n)){seen.add(n);out.push(n);}
 }
 return out;
};

// Cross-patch durable mechanic relationships (independent of per-patch text hashes).
const SYNERGY_PAIRS=[
 [1047,1048,'暴击几率可与珠光护手的技能暴击叠加'],
 [1029,1058,'虚幻武器让技能触发攻击特效，联动秘术冲拳高频减冷却'],
 [1118,1141,'会心治疗护盾与全心为你叠加放大友军保护收益'],
 [1311,1056,'法力上限与转化效果互相放大'],
 [1058,1996,'普攻减冷却与咒刃强化形成高频技能穿插'],
 [1047,1077,'高暴击率放大暴击吸血续航'],
 [1047,1080,'高暴击率提高会心防御触发频率'],
 [1047,1328,'高暴击率加快暴击叠攻速启动'],
];

const cleanText=value=>String(value||'').replace(/<br\s*\/?>/gi,'；').replace(/<[^>]+>/g,'').replace(/@[^@]+@/g,'〔动态〕').replace(/\s+/g,' ').trim();
const purchasableHexItem=(data,id)=>{const item=data.items?.[id];return !!(item&&item.maps?.['12']&&item.inStore&&item.gold?.purchasable!==false);};
const round1=value=>Math.round(value*10)/10;

function currentHexItemChoices(data,hero){
 const stats=data?.patch&&data.hexItemStats?.patch===data.patch?data.hexItemStats.champions?.[hero]:null;
 const firstItems=new Map((stats?.firstItems||[]).filter(row=>purchasableHexItem(data,row.id)).map(row=>[row.id,row]));
 const coreBuilds=(stats?.coreBuilds||[]).map(build=>(build.items||[]).filter(id=>purchasableHexItem(data,id)));
 return {firstItems,coreBuilds};
}

function confirmedInventory(liveInventory,inventoryKnown){
 if(!Array.isArray(liveInventory)||inventoryKnown===false)return null;
 return liveInventory.flatMap(item=>{
  if(!Number.isInteger(item?.count)||item.count<=0||!['string','number'].includes(typeof item.id))return [];
  const id=Number(item.id);
  return Number.isSafeInteger(id)&&id>0?[{id:String(id),count:item.count}]:[];
 });
}

function nextMayhemItem(data,{firstItems,coreBuilds},preferred,communityItems,{inventory,fallbackItems,bootId}){
 const unowned=id=>inventory===null||!inventoryFulfillsItem({data,id:String(id),inventory});
 const findMatch=items=>items.find(({id})=>firstItems.has(id)&&unowned(id))
  ||items.find(({id})=>coreBuilds.some(build=>build.includes(id))&&unowned(id));
 const match=findMatch(preferred)||findMatch(communityItems);
 const id=match?.id??[...firstItems.keys()].find(unowned)??coreBuilds.flat().find(unowned);
 if(id===undefined){
  if(inventory===null)return null;
  const reference=[...preferred,...communityItems].find(item=>purchasableHexItem(data,item.id)&&unowned(item.id));
  if(reference)return {id:reference.id,name:data.items[reference.id].name,winRate:null,games:null,reason:reference.reason};
  const remaining=fallbackItems.filter(item=>unowned(item.id));
  const fallback=remaining.find(item=>item.id!==bootId&&!item.isBoot&&!data.items[item.id]?.tags?.includes('Boots'))||remaining[0];
  return fallback?{id:fallback.id,name:fallback.name,winRate:null,games:null,reason:'当版装备路线参考'}:null;
 }
 const first=firstItems.get(id);
 return {
  id,name:data.items[id].name,winRate:first?.winRate??null,games:first?.games??null,
  reason:match?.reason||(first?'Mayhem:Meta 当版热门首件':'Mayhem:Meta 当版核心出装参考'),
 };
}

function currentHeroRadarPlays(data,hero){
 const radar=data?.communityRadar;
 return hero&&data?.patch&&radar?.patch===data.patch
  ?(radar.plays||[]).filter(play=>play.hero===hero):[];
}

function findRadarOffer(data,hero,offerId,ownedIds){
 const owned=new Set(normalizeAugmentIds(ownedIds));
 const id=Number(offerId);
 const matches=currentHeroRadarPlays(data,hero).filter(play=>play.augmentIds.includes(id)).map(play=>{
  const matchedOwnedIds=play.augmentIds.filter(aid=>aid!==id&&owned.has(aid));
  const evidenceIds=getRadarEvidenceAugmentIds(play,data);
  const backsOffer=evidenceIds.includes(id);
  const backsPair=backsOffer&&evidenceIds.some(aid=>aid!==id&&owned.has(aid));
  return {play,matchedOwnedIds,evidenceRank:backsPair?2:Number(backsOffer)};
 });
 matches.sort((a,b)=>Number(b.matchedOwnedIds.length>0)-Number(a.matchedOwnedIds.length>0)
  ||(RADAR_EVIDENCE_RANK[b.play.evidenceTier]??0)-(RADAR_EVIDENCE_RANK[a.play.evidenceTier]??0)
  ||b.evidenceRank-a.evidenceRank||b.matchedOwnedIds.length-a.matchedOwnedIds.length);
 return matches[0];
}

function describeRadarOffer(data,match){
 if(!match)return null;
 const {play,matchedOwnedIds}=match;
 const {title,source,evidenceTier,summary,url,stats,itemIds}=play;
 return {
  title,source,evidenceTier,completesCombo:matchedOwnedIds.length>0,matchedOwnedIds,
  evidenceScope:describeRadarEvidenceScope(play,data),summary,url,stats,itemIds,
 };
}

export function matchHexRadarOffers({data,hero,offerId,ownedIds=[]}){
 return describeRadarOffer(data,findRadarOffer(data,hero,offerId,ownedIds));
}

function augmentRarityKey(augment,statRow){
 if(augment?.rarity&&HEX_RARITY_LABELS[augment.rarity])return augment.rarity;
 if(statRow?.rarity&&STAT_RARITY_TO_KEY[statRow.rarity])return STAT_RARITY_TO_KEY[statRow.rarity];
 return 'kGold';
}

function classifyStatisticalTier({games,smoothedDelta,withheld,opggFeatured}){
 if(withheld||games<40)return '—';
 if(games>=60&&(smoothedDelta>=2.2||opggFeatured&&smoothedDelta>=1.5))return 'S';
 if(smoothedDelta>=0.7||opggFeatured&&smoothedDelta>=0)return 'A';
 if(games>=60&&smoothedDelta<=-1.2)return 'C';
 return 'B';
}

export function hasHexAugmentConflict(offerId,ownedIds){
 const id=Number(offerId),owned=normalizeAugmentIds(ownedIds);
 return id===1004?owned.some(oid=>ULTIMATE_AUGMENT_IDS.includes(oid))
  :ULTIMATE_AUGMENT_IDS.includes(id)&&owned.includes(1004);
}

function pairInteractions(id,ownedIds,catalog){
 const synergies=[],conflicts=[];
 if(id===1004){
  for(const otherId of ownedIds)if(ULTIMATE_AUGMENT_IDS.includes(otherId)){
   const name=catalog.get(otherId)?.name||'终极强化';
   conflicts.push(`与已选【${name}】冲突：回归基本功会禁用终极技能`);
  }
 }else if(hasHexAugmentConflict(id,ownedIds)){
  conflicts.push('与已选【回归基本功】冲突：本局无法施放终极技能');
 }
 for(const [a,b,note] of SYNERGY_PAIRS){
  if(id===a&&ownedIds.includes(b))synergies.push(`联动已选【${catalog.get(b)?.name||b}】：${note}`);
  if(id===b&&ownedIds.includes(a))synergies.push(`联动已选【${catalog.get(a)?.name||a}】：${note}`);
 }
 return {synergies,conflicts};
}

export function compatibleRadarPlay(play,ownedIds){
 const owned=normalizeAugmentIds(ownedIds);
 return play.evidenceTier!=='conflict-warning'&&!play.augmentIds.some(id=>hasHexAugmentConflict(id,owned));
}

function matchedOwnedRadarPlays(data,hero,ownedIds){
 const owned=normalizeAugmentIds(ownedIds);
 return currentHeroRadarPlays(data,hero).flatMap(play=>{
  const matchCount=play.augmentIds.filter(id=>owned.includes(id)).length;
  return matchCount&&compatibleRadarPlay(play,owned)?[{play,matchCount}]:[];
 }).sort((a,b)=>b.matchCount-a.matchCount).map(({play})=>play);
}

function radarItemChoices(plays){
 return plays.flatMap(play=>(play.itemIds||[]).map(id=>({id,reason:`社区套路「${play.title}」装备参考`})));
}

export function hexHeroAugmentTiers({data,hero,owned=[]}){
 const empty={hero:null,patch:data?.patch||null,mode:'unavailable',source:null,sourceUrl:null,fetchedAt:null,tiers:{kPrismatic:[],kGold:[],kSilver:[]},all:[],byId:new Map()};
 if(!hero||!isReadableHexData(data))return empty;
 const champion=data.champions.find(c=>c.id===hero);
 if(!champion)return empty;
 const normalizedOwned=normalizeAugmentIds(owned);
 const ref=data.hexBuilds?.[hero];
 const validRef=validHexReference(ref,champion,data)?ref:null;
 const opggIds=new Set(validRef?.augmentIds||[]);
 const stats=validRef?validHexAugmentStats(validRef.augmentStats,champion.id,data.patch):null;
 const pool=validRef?validHexPoolRecord(validRef.poolEvidence,champion.id,data.patch):null;
 const ownedSet=new Set(normalizedOwned);
 const catalog=new Map();
 for(const a of data.augments||[])if(!catalog.has(a.id))catalog.set(a.id,a);

 const statMap=new Map((stats?.rows||[]).map(row=>[row.id,row]));
 const poolMap=new Map((pool?.rows||[]).map(row=>[row.id,row]));
 const mode=stats?'winrate':pool||opggIds.size?'popularity':'catalog';
 const maxPoolGames=Math.max(1,...(pool?.rows||[]).map(r=>r.games||0));

 const all=[];
 for(const [id,aug] of catalog){
  if(!aug?.name?.trim())continue;
  if(hexCatalogDisabled(data,aug)&&!ownedSet.has(id))continue;
  const statRow=statMap.get(id)||null;
  const poolRow=poolMap.get(id)||null;
  const rarity=augmentRarityKey(aug,statRow);
  const opggFeatured=opggIds.has(id);
  const games=statRow?.games??poolRow?.games??0;
  const withheld=statRow?.withheld??poolRow?.withheld??false;
  const winRate=statRow&&games>0?statRow.winRate:null;
  const baselineWinRate=statRow&&games>0?statRow.baselineWinRate:null;
  const pickRate=statRow?statRow.pickRate:null;
  const delta=winRate!==null&&baselineWinRate!==null?round1(winRate-baselineWinRate):null;
  // Empirical Bayes shrinkage prevents small-sample outliers from claiming S-tier.
  const smoothedDelta=delta!==null?Math.round(delta*(games/(games+120))*100)/100:null;
  let tier='—',score=0;
  if(mode==='winrate'){
   tier=statRow?classifyStatisticalTier({games,smoothedDelta:smoothedDelta??0,withheld,opggFeatured}):opggFeatured?'A':'—';
   score=(TIER_RANK[tier]||0)*100+(smoothedDelta??-5)*10+(opggFeatured?4:0)+Math.log10(games+1);
  }else if(mode==='popularity'){
   const share=games/maxPoolGames;
   if(opggFeatured&&(games===0||share>=0.35))tier='S';
   else if(opggFeatured||games>=150&&share>=0.45)tier='A';
   else if(games>=30)tier='B';
   else tier='—';
   score=(TIER_RANK[tier]||0)*100+(opggFeatured?25:0)+share*40+Math.log10(games+1);
  }
  const {synergies,conflicts}=pairInteractions(id,normalizedOwned,catalog);
  if(conflicts.length)score-=250;
  if(synergies.length)score+=35*synergies.length;
  all.push({
   id,name:aug.name,rarity,rarityLabel:HEX_RARITY_LABELS[rarity],
   tier,tierLabel:conflicts.length?'冲突':TIER_LABELS[tier],
   winRate,baselineWinRate,delta,smoothedDelta,games,pickRate,withheld,
   opggFeatured,owned:ownedSet.has(id),
   synergies,conflicts,score:Math.round(score*100)/100,
   description:cleanText(aug.description),
  });
 }

 const sortRows=rows=>rows.sort((a,b)=>(TIER_RANK[b.tier]-TIER_RANK[a.tier])||(b.score-a.score)||(b.games-a.games)||a.id-b.id);
 sortRows(all);
 const tiers={kPrismatic:[],kGold:[],kSilver:[]};
 const byId=new Map();
 for(const row of all){tiers[row.rarity].push(row);byId.set(row.id,row);}
 return {
  hero:{id:champion.id,name:champion.name},
  patch:data.patch,
  mode,
  source:stats?'Mayhem:Meta':pool?'Mayhem:Meta + OP.GG':opggIds.size?'OP.GG':'当前目录',
  sourceUrl:stats?.sourceUrl||pool?.sourceUrl||validRef?.sourceUrl||null,
  fetchedAt:stats?.fetchedAt||pool?.fetchedAt||validRef?.fetchedAt||null,
  tiers,all,byId,
 };
}

// Augment-specific current-patch item affinities (only items purchasable on map 12 in current data.items are surfaced).
const AUGMENT_ITEM_AFFINITY={
 1156:[3089,3157], // 沃格勒特的巫师帽：帽子 + 中娅
 1318:[3157],      // 中娅凝滞强化
 1129:[3115,3089], // 神射法师：纳什 + 帽子
 1996:[3078,3100], // 咒刃强化：三相 / 巫妖
 1118:[6617,3504], // 会心治疗护盾：月石 + 香炉
 1141:[6617,3504], // 全心为你：月石 + 香炉
 1045:[6653,2503,3116], // 炼狱导管：大面具 + 黯炎火炬 + 冰杖
 1133:[6653,2503,3116], // 魔法飞弹：大面具 + 黯炎火炬 + 冰杖
 1311:[3003,3004], // 法力流：大天使 / 魔宗
 1056:[3003,3004], // 心灵转化：大天使 / 魔宗
 1180:[3003,3089], // 大脑强化/法强护盾：大天使 + 帽子
 1030:[6655,4645,3089], // 尤里卡：高法强转急速
 1048:[4645,3089,3031], // 珠光护手：影焰 / 帽子 / 无尽
 3150:[4646,4645], // 升级风暴狂涌：风暴狂涌 + 影焰
 1002:[3157,3107,3190], // 顶尖发明家：主动/冷却装备
 1047:[3031,3036], // 暴击强化：无尽 + 多米尼克
 1328:[3031,3085], // 暴击律动：无尽 + 飓风
 1029:[3153,3091,3124], // 虚幻武器：破败 + 智慧末刃 + 羊刀
 1077:[3031,3072], // 暴击吸血：无尽 + 饮血剑
 1071:[3085,3031], // 攻速/暴击强化：飓风 + 无尽
 1181:[3084,3075], // 巨像/坦度强化：心之钢 + 反甲
 1353:[3084,3068], // 生命/灼烧坦装：心之钢 + 日炎
};

function matchesComboIndexSnapshot(hexBuilds,patch,entry){
 const keys=Object.keys(hexBuilds);
 const {heroKeys,heroRefs,heroPatches,comboArrays,comboLengths,comboFields}=entry;
 if(keys.length!==heroKeys.length)return false;
 let cursor=0;
 for(let i=0;i<keys.length;i++){
  const key=keys[i];
  if(key!==heroKeys[i])return false;
  const ref=hexBuilds[key];
  if(ref!==heroRefs[i])return false;
  const isRefObj=Boolean(ref&&typeof ref==='object');
  const refPatch=isRefObj?ref.patch:undefined;
  if(!Object.is(refPatch,heroPatches[i]))return false;
  const combos=isRefObj&&ref.patch===patch?ref.augmentStats?.combos:null;
  if(combos!==comboArrays[i])return false;
  const len=Array.isArray(combos)?combos.length:-1;
  if(len!==comboLengths[i])return false;
  if(len>0){
   for(let j=0;j<len;j++){
    const hit=combos[j];
    const isObj=Boolean(hit&&typeof hit==='object');
    if(isObj!==comboFields[cursor++]
     ||!Object.is(isObj?hit.a:undefined,comboFields[cursor++])
     ||!Object.is(isObj?hit.b:undefined,comboFields[cursor++])
     ||!Object.is(isObj?hit.winRate:undefined,comboFields[cursor++])
     ||!Object.is(isObj?hit.delta:undefined,comboFields[cursor++])
     ||!Object.is(isObj?hit.pickRate:undefined,comboFields[cursor++])){
     return false;
    }
   }
  }
 }
 return cursor===comboFields.length;
}

function getGlobalComboIndex(hexBuilds,patch){
 if(!hexBuilds||typeof hexBuilds!=='object')return new Map();
 let byPatch=GLOBAL_COMBO_INDEX.get(hexBuilds);
 if(!byPatch){byPatch=new Map();GLOBAL_COMBO_INDEX.set(hexBuilds,byPatch);}
 const cached=byPatch.get(patch);
 if(cached&&matchesComboIndexSnapshot(hexBuilds,patch,cached))return cached.table;
 const table=new Map();
 const heroKeys=Object.keys(hexBuilds);
 const heroRefs=new Array(heroKeys.length);
 const heroPatches=new Array(heroKeys.length);
 const comboArrays=new Array(heroKeys.length);
 const comboLengths=new Array(heroKeys.length);
 const comboFields=[];
 for(let i=0;i<heroKeys.length;i++){
  const otherRef=hexBuilds[heroKeys[i]];
  heroRefs[i]=otherRef;
  const isRefObj=Boolean(otherRef&&typeof otherRef==='object');
  heroPatches[i]=isRefObj?otherRef.patch:undefined;
  const combos=isRefObj&&otherRef.patch===patch?otherRef.augmentStats?.combos:null;
  comboArrays[i]=combos;
  const isArr=Array.isArray(combos);
  comboLengths[i]=isArr?combos.length:-1;
  if(!isArr)continue;
  const seenPairs=new Set();
  for(let j=0;j<combos.length;j++){
   const hit=combos[j];
   const isObj=Boolean(hit&&typeof hit==='object');
   const a=isObj?hit.a:undefined;
   const b=isObj?hit.b:undefined;
   const winRate=isObj?hit.winRate:undefined;
   const delta=isObj?hit.delta:undefined;
   const pickRate=isObj?hit.pickRate:undefined;
   comboFields.push(isObj,a,b,winRate,delta,pickRate);
   if(!isObj||!Number.isInteger(a)||!Number.isInteger(b)||!Number.isFinite(winRate)||!Number.isFinite(delta))continue;
   const pairKey=a<b?`${a}:${b}`:`${b}:${a}`;
   if(seenPairs.has(pairKey))continue;
   seenPairs.add(pairKey);
   const pr=Number.isFinite(pickRate)?pickRate:0;
   const w=Math.max(0.15,pr||0.2);
   let agg=table.get(pairKey);
   if(!agg){agg={wSum:0,wrSum:0,dSum:0,count:0};table.set(pairKey,agg);}
   agg.wSum+=w;agg.wrSum+=winRate*w;agg.dSum+=delta*w;agg.count++;
  }
 }
 byPatch.set(patch,{table,heroKeys,heroRefs,heroPatches,comboArrays,comboLengths,comboFields});
 return table;
}

function lookupAugmentComboStat({data,hero,offerId,ownedIds,catalog}){
 const normalizedOwned=normalizeAugmentIds(ownedIds);
 const offer=Number(offerId);
 if(!normalizedOwned.length||!Number.isSafeInteger(offer)||offer<=0||!data?.hexBuilds||typeof data.hexBuilds!=='object')return null;
 const ref=data.hexBuilds[hero];
 const heroStats=ref&&ref.patch===data.patch?validHexAugmentStats(ref.augmentStats,hero,data.patch):null;
 const heroCombos=heroStats?.combos||[];
 const heroMatches=[];
 for(const ownId of normalizedOwned){
  if(ownId===offer)continue;
  const a=Math.min(ownId,offer),b=Math.max(ownId,offer);
  const hit=heroCombos.find(c=>c.a===a&&c.b===b);
  if(hit)heroMatches.push({
   partnerId:ownId,partnerName:catalog.get(ownId)?.name||`#${ownId}`,
   winRate:hit.winRate,delta:hit.delta,pickRate:hit.pickRate,scope:'hero',heroCount:1,
  });
 }
 if(heroMatches.length){
  heroMatches.sort((x,y)=>y.delta-x.delta||y.winRate-x.winRate);
  return {...heroMatches[0],matches:heroMatches};
 }
 // Layer 2: real same-patch cross-hero aggregate from Mayhem:Meta combos (O(1) indexed, never fabricated).
 const globalTable=getGlobalComboIndex(data.hexBuilds,data.patch);
 const globalMatches=[];
 for(const ownId of normalizedOwned){
  if(ownId===offer)continue;
  const a=Math.min(ownId,offer),b=Math.max(ownId,offer);
  const agg=globalTable.get(`${a}:${b}`);
  if(agg&&(agg.count>=2||agg.wSum>=0.8)){
   globalMatches.push({
    partnerId:ownId,partnerName:catalog.get(ownId)?.name||`#${ownId}`,
    winRate:round1(agg.wrSum/agg.wSum),delta:round1(agg.dSum/agg.wSum),pickRate:null,scope:'global',heroCount:agg.count,
   });
  }
 }
 if(!globalMatches.length)return null;
 globalMatches.sort((x,y)=>y.heroCount-x.heroCount||y.delta-x.delta);
 return {...globalMatches[0],matches:globalMatches};
}

export function buildHexOwnedEquipmentPlan({data,hero,owned=[],liveInventory=null,inventoryKnown}={}){
 const inventory=confirmedInventory(liveInventory,inventoryKnown);
 const hasLiveInventory=inventory!==null;
 const empty={hero:null,patch:data?.patch||null,ownedAugments:[],items:[],boot:null,reason:'',nextItem:null,cue:null,inventoryKnown:hasLiveInventory};
 if(!hero||!isReadableHexData(data))return empty;
 const normalizedOwned=normalizeAugmentIds(owned);
 const tierModel=hexHeroAugmentTiers({data,hero,owned:normalizedOwned});
 if(!tierModel.hero)return empty;
 const catalog=new Map((data.augments||[]).map(a=>[a.id,a]));
 const ref=data.hexBuilds?.[hero];
 const validRef=ref&&ref.patch===data.patch?ref:null;
 const opggCoreIds=(validRef?.core?.[0]?.items||[]).filter(id=>purchasableHexItem(data,id));
 const mayhemItems=currentHexItemChoices(data,hero);
 const coreIds=opggCoreIds.length?opggCoreIds:mayhemItems.coreBuilds[0]||[];
 const bootId=(validRef?.boots?.[0]?.items||[]).find(id=>purchasableHexItem(data,id))||null;
 const laterIds=(validRef?.later||[]).flat().flatMap(r=>r?.items||[]).filter(id=>id&&purchasableHexItem(data,id));

 const ownedAugments=[];
 const sigItems=[];
 const seenSig=new Set();
 const matchedReasons=[];
 for(const id of normalizedOwned){
  const entry=tierModel.byId.get(id);
  const raw=catalog.get(id);
  if(!entry&&!raw)continue;
  const name=entry?.name||raw.name;
  ownedAugments.push({
   id,name,
   rarity:entry?.rarity||raw?.rarity||'kGold',
   tier:entry?.tier||'—',
   winRate:entry?.winRate??null,
   delta:entry?.delta??null,
  });
  const affinity=(AUGMENT_ITEM_AFFINITY[id]||[]).filter(itemId=>purchasableHexItem(data,itemId));
  if(affinity.length){
   matchedReasons.push(name);
   for(const itemId of affinity){
    if(seenSig.has(itemId))continue;
    seenSig.add(itemId);
    sigItems.push({id:itemId,name:data.items[itemId].name,signature:true,fromAugmentName:name});
   }
  }
 }
 const items=[...sigItems];
 const seen=new Set(items.map(i=>i.id));
 const itemLimit=bootId?5:6;
 for(const itemId of [...coreIds,...laterIds]){
  if(items.length>=itemLimit)break;
  if(seen.has(itemId)||itemId===bootId)continue;
  seen.add(itemId);
  items.push({id:itemId,name:data.items[itemId].name,signature:false,fromAugmentName:null});
 }
 const boot=bootId&&!seen.has(bootId)?{id:bootId,name:data.items[bootId].name,signature:false,isBoot:true}:null;
 if(boot)items.push(boot);
 const reason=matchedReasons.length
  ?`已按【${matchedReasons.slice(0,2).join('、')}】优先适配`
  :validRef?`当前 ${data.patch} 英雄核心出装`:'';
 const ownedIds=ownedAugments.map(({id})=>id);
 const conflict=ownedIds.includes(1004)?pairInteractions(1004,ownedIds,catalog).conflicts[0]:null;
 const radarPlays=conflict?[]:matchedOwnedRadarPlays(data,hero,ownedIds);
 const signatureChoices=sigItems.map(({id,fromAugmentName})=>({
  id,reason:`适配已选【${fromAugmentName}】`,
 }));
 if(hasLiveInventory){
  for(const item of items)item.owned=inventoryFulfillsItem({data,id:String(item.id),inventory});
 }
 const visibleItems=items.slice(0,6);
 const nextItem=ownedIds.length||hasLiveInventory
  ?nextMayhemItem(data,mayhemItems,signatureChoices,radarItemChoices(radarPlays),{inventory,fallbackItems:items,bootId})
  :null;
 const cue=conflict||radarPlays.map(getRadarGameplayNote).find(Boolean)||null;
 return {hero:tierModel.hero,patch:data.patch,ownedAugments,items:visibleItems,boot,reason,nextItem,cue,inventoryKnown:hasLiveInventory};
}

// Strictly current-patch combos by default (no cross-patch stale routes unless opted in).
export function hexAdaptiveCombos({data,hero,owned=[],options=[],limit=8,allowCrossPatch=false}={}){
 if(!hero||!isReadableHexData(data))return [];
 const champion=data.champions.find(c=>c.id===hero);
 if(!champion)return [];
 const normalizedOwned=normalizeAugmentIds(owned),normalizedOptions=normalizeAugmentIds(options);
 const catalog=new Map((data.augments||[]).map(a=>[a.id,a]));
 const ownedSet=new Set(normalizedOwned),offeredSet=new Set(normalizedOptions);
 const noUltimate=ownedSet.has(1004);
 const tierModel=hexHeroAugmentTiers({data,hero,owned:normalizedOwned});
 const community=data.communityHexRoutes||communityRoutes;
 const rawRoutes=(community?.routes||[]).filter(r=>r.hero===hero&&(allowCrossPatch||r.patch===data.patch));
 const seenCore=new Set(),results=[];
 for(const r of rawRoutes){
  const coreAug=catalog.get(r.augment);
  if(!coreAug?.name?.trim())continue;
  if(hexCatalogDisabled(data,coreAug)&&!ownedSet.has(r.augment))continue;
  if((noUltimate&&r.requiresUltimate)||hasHexAugmentConflict(r.augment,normalizedOwned))continue;
  if((r.excludedAugments||[]).some(id=>ownedSet.has(id)))continue;
  const gearGroups=(r.gear||[]).map(([when,ids,why])=>{
   const items=(ids||[]).filter(id=>purchasableHexItem(data,id)).map(id=>({id,name:data.items[id].name,core:(r.coreItems||[]).includes(id)}));
   return items.length?{when,why,items}:null;
  }).filter(Boolean);
  if(!gearGroups.length)continue;
  const optional=(r.optional||[]).filter(id=>{const a=catalog.get(id);return a?.name?.trim()&&(!hexCatalogDisabled(data,a)||ownedSet.has(id))&&!hasHexAugmentConflict(id,normalizedOwned);}).map(id=>({id,name:catalog.get(id).name,owned:ownedSet.has(id),offered:offeredSet.has(id)}));
  const coreTier=tierModel.byId.get(r.augment)||null;
  const crossPatch=!!(r.patch&&r.patch!==data.patch);
  const key=`${r.augment}:${r.title}`;
  if(seenCore.has(key))continue;
  seenCore.add(key);
  const ownedMatch=ownedSet.has(r.augment)?1:0;
  const offeredMatch=offeredSet.has(r.augment)?1:0;
  const optionalOwned=optional.filter(o=>o.owned).length;
  const rankScore=ownedMatch*1000+offeredMatch*500+optionalOwned*120+(coreTier?(TIER_RANK[coreTier.tier]||0)*40+(coreTier.smoothedDelta||0)*5:0);
  results.push({
   id:`adaptive:${hero}:${r.augment}:${results.length}`,
   hero,title:r.title,summary:r.summary,
   play:noUltimate&&r.basicPlay?.length?r.basicPlay:r.play||[],
   caution:r.caution||'',
   augment:{id:coreAug.id,name:coreAug.name,rarity:coreAug.rarity,core:true,owned:ownedSet.has(coreAug.id),offered:offeredSet.has(coreAug.id),tier:coreTier?.tier||'—',delta:coreTier?.delta??null},
   optionalAugments:optional.slice(0,5),
   items:gearGroups[0].items.slice(0,4),
   gearGroups,
   crossPatch,sourcePatch:r.patch||community?.patch||null,
   sourceLabel:r.communitySource?.label||r.communitySource?.author||'社区思路',
   sourceUrl:r.communitySource?.url||null,
   rankScore,
  });
 }
 return results.sort((a,b)=>b.rankScore-a.rankScore).slice(0,Math.max(1,Math.min(30,limit)));
}

export {formatHexPoints};

function samePoolRerollAdvice({tierModel,cards,catalog,statRows,bestCard,rerollSuggested,uniqueOffers,owned,round}){
 if(cards.length!==3||tierModel.mode!=='winrate')return null;
 const poolRarity=cards[0].rarity;
 // The tier display defaults unclassified entries to gold. A reroll estimate needs a reported rarity.
 if(!cards.every(card=>card.rarity===poolRarity&&tierModel.byId.has(card.id)&&
  (HEX_RARITY_ORDER.includes(catalog.get(card.id)?.rarity)||statRows.some(row=>row.id===card.id))))return null;
 const allConflict=cards.every(card=>card.conflicts.length>0);
 if(!allConflict&&(!Number.isFinite(bestCard?.delta)||tierModel.byId.get(bestCard.id)?.withheld))return null;
 const bestDelta=allConflict?0:bestCard.winRate-bestCard.baselineWinRate;

 const excludedIds=new Set([...owned,...uniqueOffers]);
 const pool=tierModel.all.filter(row=>row.rarity===poolRarity&&!excludedIds.has(row.id)
  &&!row.withheld&&row.games>=40&&Number.isFinite(row.delta));
 if(pool.length<6)return null;
 const effectiveRound=Number.isInteger(round)&&round>=1&&round<=4?round:Math.min(4,owned.length+1);
 let upgrades=0,totalDelta=0;
 for(const row of pool){
  // A conflicting draw contributes no improvement, even if its measured rate is high.
  if(row.conflicts.length)continue;
  const delta=row.winRate-row.baselineWinRate;
  totalDelta+=delta-bestDelta;
  if(allConflict||delta>bestDelta)upgrades++;
 }
 const evDelta=totalDelta/pool.length;
 const poolMeanDelta=round1(bestDelta+evDelta);
 const upgradeChance=upgrades/pool.length;
 const shouldReroll=rerollSuggested||!bestCard||bestCard.tier==='C'||(evDelta>=1.5&&upgradeChance>=0.65&&bestDelta<0);
 const label=`第${effectiveRound}轮同池均差 ${formatHexPoints(poolMeanDelta,'点')}`+
  `，重随提升概率 ${Math.round(upgradeChance*100)}%（${pool.length} 项等权估算${allConflict?'，以避开冲突计':''}）`;
 return {effectiveRound,poolRarity,poolSize:pool.length,poolMeanDelta,
  upgradeChance:Math.round(upgradeChance*100)/100,evDelta:round1(evDelta),shouldReroll,allConflict,label};
}

export function evaluateHexOffers({data,hero,offers=[],owned=[],round=null,liveInventory=null,inventoryKnown}={}){
 const normalizedOwned=normalizeAugmentIds(owned);
 const uniqueOffers=normalizeAugmentIds(offers).slice(0,4);
 const tierModel=hexHeroAugmentTiers({data,hero,owned:normalizedOwned});
 const inventory=confirmedInventory(liveInventory,inventoryKnown);
 const combos=hexAdaptiveCombos({data,hero,owned:normalizedOwned,options:uniqueOffers,limit:12,allowCrossPatch:false});
 const ref=data?.hexBuilds?.[hero];
 const validRef=ref&&ref.patch===data?.patch?ref:null;
 const mayhemItems=currentHexItemChoices(data,hero);
 const coreItemIds=(validRef?.core?.[0]?.items||[]).filter(id=>purchasableHexItem(data,id));
 const bootId=(validRef?.boots?.[0]?.items||[]).find(id=>purchasableHexItem(data,id));
 const defaultItemIds=[...coreItemIds,...(bootId?[bootId]:[]),...mayhemItems.firstItems.keys(),...(mayhemItems.coreBuilds[0]||[])];

 const itemsForAugment=(id,combo)=>{
  const affinity=(AUGMENT_ITEM_AFFINITY[id]||[]).filter(itemId=>purchasableHexItem(data,itemId));
  const merged=[...new Set([...affinity,...defaultItemIds])].slice(0,4);
  const items=combo?.items?.length?combo.items.slice(0,4)
   :merged.map(itemId=>({id:itemId,name:data.items[itemId].name,signature:affinity.includes(itemId)}));
  return items.map(item=>{
   const first=mayhemItems.firstItems.get(item.id);
   return first?{...item,winRate:first.winRate,games:first.games}:item;
  });
 };

 const catalog=new Map((data?.augments||[]).map(a=>[a.id,a]));
 const ownedSet=new Set(normalizedOwned);
 const cards=uniqueOffers.map((id,index)=>{
  const entry=tierModel.byId.get(id);
  const rawAug=catalog.get(id);
  const combo=combos.find(c=>c.augment.id===id)||combos.find(c=>c.optionalAugments.some(o=>o.id===id))||null;
  const comboStat=lookupAugmentComboStat({data,hero,offerId:id,ownedIds:normalizedOwned,catalog});
  const matchedOffer=findRadarOffer(data,hero,id,normalizedOwned);
  const radarMatch=describeRadarOffer(data,matchedOffer);
  const keyItems=itemsForAugment(id,combo);
  const name=entry?.name||rawAug?.name||`未知强化 #${id}`;
  const hasRouteItems=!!combo?.items.length;
  const itemReason=hasRouteItems?`适配套路「${combo.title}」`:`适配【${name}】`;
  const preferredItems=keyItems.filter(item=>item.signature||hasRouteItems).map(item=>({id:item.id,reason:itemReason}));
  const tier=entry?.tier||'—';
  const conflicts=entry?.conflicts||pairInteractions(id,normalizedOwned,catalog).conflicts;
  const compatible=matchedOffer&&!conflicts.length&&compatibleRadarPlay(matchedOffer.play,normalizedOwned);
  const communityItems=compatible?radarItemChoices([matchedOffer.play]):[];
  const nextItemHint=nextMayhemItem(data,mayhemItems,preferredItems,communityItems,{inventory,fallbackItems:keyItems,bootId});
  const synergies=[...(entry?.synergies||[]),...(combo&&combo.augment.id===id?[`当版套路「${combo.title}」`]:[])];
  if(compatible&&radarMatch.completesCombo){
   synergies.push(`社区套路成型「${radarMatch.title}」`);
  }
  const comboBonus=comboStat&&!conflicts.length?Math.max(-40,Math.min(90,comboStat.delta*(comboStat.scope==='hero'?4.5:2))):0;
  const score=(entry?.score??0)+(combo&&combo.augment.id===id?18:0)+comboBonus;
  return {
   slot:index,id,
   name,
   rarity:entry?.rarity||rawAug?.rarity||'kGold',
   rarityLabel:entry?.rarityLabel||HEX_RARITY_LABELS[rawAug?.rarity]||'强化',
   tier,tierLabel:conflicts.length?'冲突':TIER_LABELS[tier],
   winRate:entry?.winRate??null,baselineWinRate:entry?.baselineWinRate??null,
   delta:entry?.delta??null,smoothedDelta:entry?.smoothedDelta??null,
   games:entry?.games??0,pickRate:entry?.pickRate??null,
   comboStat,radarMatch,radarConflict:!!matchedOffer&&!compatible,
   opggFeatured:entry?.opggFeatured===true,
   owned:ownedSet.has(id),
   synergies,conflicts,
   comboTitle:combo?.title||null,comboTip:combo?.summary||null,comboCrossPatch:false,
   keyItems,nextItemHint,description:entry?.description||cleanText(rawAug?.description),
   score:Math.round(score*100)/100,
   recommended:false,
  };
 });

 const incompleteOffers=cards.length>0&&cards.length<3;
 const rerollSuggested=cards.length===3&&cards.every(c=>c.conflicts.length>0||c.tier==='C');
 const bestCard=cards.filter(c=>!c.conflicts.length&&!c.owned).sort((a,b)=>b.score-a.score)[0];
 const best=incompleteOffers||rerollSuggested?null:bestCard;
 const rerollAdvice=samePoolRerollAdvice({tierModel,cards,catalog,statRows:validRef?.augmentStats?.rows||[],bestCard,rerollSuggested,uniqueOffers,owned:normalizedOwned,round});
 if(best)best.recommended=true;
 const conflictingCard=incompleteOffers?cards.find(c=>c.conflicts.length):null;
 const summary=incompleteOffers
  ?`${conflictingCard?`【${conflictingCard.name}】${conflictingCard.conflicts[0]}。`:''}仅识别到 ${cards.length}/3 张候选，请补全其余选项后再比较首选`
  :rerollSuggested
  ?'三张均偏弱或冲突，建议重随'
  :best
   ?`推荐【${best.name}】${best.tier!=='—'?' · '+best.tier+'级':''}${best.winRate!==null?' · 胜率 '+best.winRate.toFixed(1)+'%':''}${best.delta!==null?' · 较英雄基准 '+formatHexPoints(best.delta):''}`
   :'当前版本统计样本较少，请结合局内效果选择';

 const ownedAugments=normalizedOwned.map(id=>{const a=catalog.get(id);return a?{id:a.id,name:a.name}:null;}).filter(Boolean);
 return {
  hero:tierModel.hero,patch:tierModel.patch,mode:tierModel.mode,source:tierModel.source,
  ownedAugments,cards,bestId:best?.id??null,incompleteOffers,rerollSuggested,summary,rerollAdvice,
 };
}
