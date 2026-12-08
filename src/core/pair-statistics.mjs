import {DEFAULT_BUILD_SOURCE,requireBuildSource,sameBuildSource,buildSourceLabel} from './build-source.mjs';
import {reuseUnchangedData} from './content-fingerprint.mjs';

const positions={top:'top',jungle:'jungle',mid:'mid',bottom:'adc',support:'support'};
const roleIndex={top:0,jungle:1,mid:2,bottom:3,support:4};
const patchCache=new Map();
function patchParts(p){
 if(typeof p!=='string'||!p)return null;
 let v=patchCache.get(p);
 if(v!==undefined)return v;
 v=/^\d+\.\d+$/.test(p)?p.split('.').map(Number):null;
 if(patchCache.size<128)patchCache.set(p,v);
 return v;
}
const notFuture=(a,b)=>{const x=patchParts(a),y=patchParts(b);return !!x&&!!y&&(x[0]<y[0]||x[0]===y[0]&&x[1]<=y[1]);};
const patchOrder=(a,b)=>{const x=patchParts(a),y=patchParts(b);return x[0]-y[0]||x[1]-y[1];};
const pairBonusValues=(winRate,games)=>Math.max(-4,Math.min(4,(winRate-50)/2))*games/(games+500);
const pairBonus=row=>pairBonusValues(row.winRate,row.games);
export const pairSourceUrl=(champion,role,source,patch)=>`https://op.gg/lol/champions/${champion.toLowerCase()}/synergies/${positions[role]}?region=${source.region}&tier=${source.tier}&patch=${patch}`;
export const pairApiUrl=(championKey,role,source,patch)=>`https://lol-api-champion.op.gg/api/${source.region}/champions/ranked/${championKey}/${positions[role]}/synergies?tier=${source.tier}&version=${patch}`;
const hex64Pattern=/^[a-f0-9]{64}$/;

function buildChampionLookup(champions){
 const byId=new Map(),indexById=new Map();
 for(let i=0;i<champions.length;i++){
  const c=champions[i];
  byId.set(c.id,c);
  if(!indexById.has(c.id))indexById.set(c.id,i);
 }
 return {byId,indexById};
}

function validatePairStatisticsWithLookup(snapshot,{byId,indexById},champCount){
 if(!snapshot||snapshot.schema!==1||snapshot.source!=='OP.GG'||!patchParts(snapshot.patch)||!Array.isArray(snapshot.entries)||snapshot.entries.length>1000)throw Error('同队统计资料格式不正确');
 const source=requireBuildSource(snapshot);
 const slotCount=Math.max(1,champCount*5);
 const seenEntries=new Uint8Array(slotCount);
 const seenPairs=new Uint32Array(slotCount);
 let stamp=1,lastFetchedAt='',lastFetchedOk=false;
 for(let i=0;i<snapshot.entries.length;i++,stamp++){
  const entry=snapshot.entries[i];
  const ownId=entry?.champion,own=byId.get(ownId),er=roleIndex[entry?.role];
  if(!own||er===undefined||!Object.hasOwn(roleIndex,entry.role))throw Error('同队统计英雄、位置或来源不一致');
  const ownNode=indexById.get(ownId)*5+er;
  const fetchedAt=entry.fetchedAt;
  if(fetchedAt!==lastFetchedAt){
   lastFetchedAt=fetchedAt;
   lastFetchedOk=typeof fetchedAt==='string'&&Number.isFinite(Date.parse(fetchedAt));
  }
  if(seenEntries[ownNode]||!Array.isArray(entry.pairs)||entry.pairs.length>100||!lastFetchedOk||!hex64Pattern.test(entry.rawSha256||'')||entry.url!==pairApiUrl(own.key,entry.role,source,snapshot.patch)||entry.sourceUrl!==pairSourceUrl(own.id,entry.role,source,snapshot.patch))throw Error('同队统计英雄、位置或来源不一致');
  seenEntries[ownNode]=1;
  const entryPairs=entry.pairs;
  for(let j=0;j<entryPairs.length;j++){
   const pair=entryPairs[j],pc=pair?.champion,pr=roleIndex[pair?.role];
   const pIdx=indexById.get(pc);
   if(pIdx===undefined||pr===undefined||!Object.hasOwn(roleIndex,pair.role)||pc===own.id||pr===er||!Number.isSafeInteger(pair.games)||pair.games<=0||!Number.isSafeInteger(pair.wins)||pair.wins<0||pair.wins>pair.games)throw Error('同队统计样本不正确');
   const pairNode=pIdx*5+pr;
   if(seenPairs[pairNode]===stamp)throw Error('同队统计样本不正确');
   seenPairs[pairNode]=stamp;
  }
 }
 return snapshot;
}

// A snapshot contains directional observations from the vendor's top-pair
// tables. Missing rows mean unreported, never zero games or a losing pair.
export function validatePairStatistics(snapshot,champions){
 return validatePairStatisticsWithLookup(snapshot,buildChampionLookup(champions),champions.length);
}

function materializeRow(rec){
 const {entry,pair,patch,current}=rec;
 const a={champion:entry.champion,role:entry.role},b={champion:pair.champion,role:pair.role};
 return {
  members:[a,b],games:pair.games,wins:pair.wins,winRate:100*pair.wins/pair.games,
  patch,current,sourceUrl:entry.sourceUrl,fetchedAt:entry.fetchedAt,
  sourceCachedAt:entry.sourceCachedAt||'',origin:entry.role+':'+entry.champion,
 };
}

const pairIndexCache=new WeakMap();

function buildPairStatisticsIndexUncached(snapshot,champions,source,patch){
 const snapshots=snapshot?.snapshots||(snapshot?[snapshot]:[]);
 const lookup=buildChampionLookup(champions);
 const {indexById}=lookup;
 const stride=Math.max(8,champions.length*5);
 for(let i=0;i<snapshots.length;i++)validatePairStatisticsWithLookup(snapshots[i],lookup,champions.length);
 const matching=snapshots.filter(s=>sameBuildSource(s,source)&&notFuture(s.patch,patch)).sort((a,b)=>patchOrder(b.patch,a.patch));
 const records=new Map();
 for(let si=0;si<matching.length;si++){
  const value=matching[si],valuePatch=value.patch,isCurrent=valuePatch===patch,entries=value.entries;
  for(let ei=0;ei<entries.length;ei++){
   const entry=entries[ei],er=roleIndex[entry.role],ecIdx=indexById.get(entry.champion);
   const nodeA=ecIdx*5+er,fetchedAt=entry.fetchedAt,pairs=entry.pairs;
   for(let pi=0;pi<pairs.length;pi++){
    const pair=pairs[pi],nodeB=indexById.get(pair.champion)*5+roleIndex[pair.role];
    const identity=nodeA<nodeB?nodeA*stride+nodeB:nodeB*stride+nodeA;
    const prior=records.get(identity);
    if(prior){
     // Opposite directions overlap. Keep one observation; never add their games.
     if(prior.patch!==valuePatch){
      if(patchOrder(valuePatch,prior.patch)<=0)continue;
     }else{
      const priorGames=prior.pair.games;
      if(pair.games<priorGames)continue;
      if(pair.games===priorGames){
       const priorFetched=prior.entry.fetchedAt;
       if(fetchedAt<priorFetched)continue;
       if(fetchedAt===priorFetched&&(entry.role+':'+entry.champion)>=(prior.entry.role+':'+prior.entry.champion))continue;
      }
     }
    }
    records.set(identity,{entry,pair,patch:valuePatch,current:isCurrent});
   }
  }
 }
 const currentBonus=new Map();
 for(const [id,rec] of records){
  if(rec.current){
   const g=rec.pair.games;
   currentBonus.set(id,pairBonusValues(100*rec.pair.wins/g,g));
  }
 }
 const nodeOf=m=>{
  const cIdx=indexById.get(m.champion),rIdx=roleIndex[m.role];
  return cIdx!==undefined&&rIdx!==undefined&&Object.hasOwn(roleIndex,m.role)?cIdx*5+rIdx:-1;
 };
 const pairIdOf=(nA,nB)=>nA>=0&&nB>=0?(nA<nB?nA*stride+nB:nB*stride+nA):-1;
 return {scoreForMembers(members,partyOnly=false){
  let m0=null,m1=null,m2=null,n=0;
  for(let i=0;i<members.length;i++){
   const m=members[i];
   if(!m.champion||(partyOnly&&!m.party))continue;
   if(n===0)m0=m;else if(n===1)m1=m;else if(n===2)m2=m;
   if(++n>3)return 0;
  }
  if(n<2)return 0;
  const n0=nodeOf(m0),n1=nodeOf(m1);
  let count=0,bonus=0;
  const id01=pairIdOf(n0,n1);
  if(id01>=0){const b01=currentBonus.get(id01);if(b01!==undefined){count++;bonus+=b01;}}
  if(n===3){
   const n2=nodeOf(m2);
   const id02=pairIdOf(n0,n2);
   if(id02>=0){const b02=currentBonus.get(id02);if(b02!==undefined){count++;bonus+=b02;}}
   const id12=pairIdOf(n1,n2);
   if(id12>=0){const b12=currentBonus.get(id12);if(b12!==undefined){count++;bonus+=b12;}}
  }
  return count?bonus/count:0;
 },forMembers(members){
  members=members.filter(m=>m.champion);if(members.length<2||members.length>5)return null;
  const nodes=members.map(nodeOf);
  const pairs=[],missingPairs=[];
  for(let i=0;i<members.length;i++)for(let j=i+1;j<members.length;j++){
   const id=pairIdOf(nodes[i],nodes[j]),rec=id>=0?records.get(id):undefined;
   if(rec)pairs.push(materializeRow(rec));
   else missingPairs.push([members[i],members[j]].map(({role,champion})=>({role,champion})));
  }
  // A small, sample-shrunk ordering signal. This is an observed pair win rate,
  // not causal synergy lift, and must not become a trio/full-team prediction.
  const currentPairs=pairs.filter(p=>p.current),versions=[...new Set(pairs.map(p=>p.patch))],mixed=versions.length>1,current=pairs.length?currentPairs.length===pairs.length:matching[0]?.patch===patch;
  const bonus=members.length<=3&&currentPairs.length?currentPairs.reduce((n,p)=>n+pairBonus(p),0)/currentPairs.length:0;
  return {pairs,missingPairs,expectedPairs:members.length*(members.length-1)/2,bonus,source:{...source},sourceLabel:buildSourceLabel(source),patch:mixed?null:versions[0]||matching[0]?.patch||null,current,mixed,
   notice:!matching.length?'当前来源筛选暂无同队统计，按技能条件与分工推荐。':!pairs.length?'来源热门表未收录这组位置搭配，不能据此判定强弱。':members.length>3?'逐对样本供比较，不参与四五人候选排序；同队胜率受英雄强度、对局与选手影响，不证明配合提升。':!current?(mixed?'各对版本分别标明，旧版本样本不参与当前版本排序。':'旧版本统计保留供参考，不参与当前版本排序。'):'仅作候选排序参考；同队胜率受英雄强度、对局与选手影响，不证明配合提升。'};
 }};
}

export function createPairStatisticsIndex(snapshot,champions,{source=DEFAULT_BUILD_SOURCE,patch}={}){
 source=requireBuildSource(source);
 if(!snapshot||typeof snapshot!=='object'||!Array.isArray(champions)){
  return buildPairStatisticsIndexUncached(snapshot,champions,source,patch);
 }
 const champKeys=new Array(champions.length*2);
 for(let i=0;i<champions.length;i++){
  const c=champions[i];
  champKeys[i*2]=c?.id;
  champKeys[i*2+1]=c?.key;
 }
 let subCache=pairIndexCache.get(snapshot);
 if(!subCache){subCache=new Map();pairIndexCache.set(snapshot,subCache);}
 const patchTag=patch===undefined?'\0u':patch===null?'\0n':String(patch);
 const bucketKey=`${source.region}:${source.tier}:${patchTag}`;
 let wm=subCache.get(bucketKey);
 if(!wm){
  if(subCache.size>=64)subCache.clear();
  wm=new WeakMap();subCache.set(bucketKey,wm);
 }
 return reuseUnchangedData(wm,snapshot,{snapshot,champKeys},()=>buildPairStatisticsIndexUncached(snapshot,champions,source,patch));
}
