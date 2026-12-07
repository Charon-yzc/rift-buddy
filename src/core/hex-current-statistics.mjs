import snapshot from './hex-statistics-16.22.json' with {type:'json'};
import {isReadableHexData} from './hex-data-current.mjs';
import {validHexAugmentStats} from './hex-pool-evidence.mjs';

const metadata={
 patch:snapshot.patch,source:snapshot.source,sourceUrl:snapshot.sourceUrl,licenseUrl:snapshot.licenseUrl,
 regionScope:snapshot.regionScope,windowStart:snapshot.windowStart,windowEndExclusive:snapshot.windowEndExclusive,
 validMatches:snapshot.validMatches,attribution:'海克斯大乱斗统计：czgreat/aramhex-data · CC BY-NC 4.0；按胜场和结算持有数加总。'
};
const matchesCurrent=data=>data?.patch===snapshot.patch&&isReadableHexData(data);

const liveHeroCache=new WeakMap();
const liveAugmentCache=new WeakMap();

function sameHeroStatsInputs(cached,data,hexBuilds){
 if(!cached||cached.patch!==data.patch||cached.champLen!==data.champions.length)return false;
 for(let i=0;i<cached.champLen;i++){
  const id=data.champions[i]?.id;
  if(id!==cached.champIds[i])return false;
  const cur=hexBuilds[id]?.augmentStats??null;
  if(cur!==cached.statsRefs[i])return false;
  if(cur!==null&&(cur.patch!==cached.statsPatches[i]||cur.fetchedAt!==cached.fetchedAts[i]||cur.rows!==cached.rowsRefs[i]||cur.rows?.length!==cached.rowsLens[i]))return false;
 }
 return true;
}

function sameAugmentCatalog(cached,augments){
 if(cached.augLen!==augments.length)return false;
 for(let i=0;i<cached.augLen;i++){
  const a=augments[i];
  if(a?.id!==cached.augIds[i]||a?.name!==cached.augNames[i]||(a?.catalogEnabled!==false)!==cached.augEnabled[i])return false;
 }
 return true;
}

function cloneStatsResult(result){
 return result?{...result,rows:result.rows.slice()}:null;
}

function liveMayhemHeroStats(data){
 const hexBuilds=data?.hexBuilds;
 if(!isReadableHexData(data)||!Array.isArray(data.champions)||!hexBuilds||typeof hexBuilds!=='object')return null;
 const cached=liveHeroCache.get(hexBuilds);
 if(sameHeroStatsInputs(cached,data,hexBuilds))return cloneStatsResult(cached.result);

 const rows=[];
 let latestDate='';
 for(let i=0;i<data.champions.length;i++){
  const hero=data.champions[i];
  const stats=validHexAugmentStats(hexBuilds[hero.id]?.augmentStats,hero.id,data.patch);
  if(!stats)continue;
  let weightSum=0,weightedWins=0;
  for(let j=0;j<stats.rows.length;j++){
   const r=stats.rows[j];
   if(r.games>0&&typeof r.baselineWinRate==='number'){
    weightSum+=r.games;
    weightedWins+=r.baselineWinRate*r.games;
   }
  }
  if(!weightSum)continue;
  const winRate=weightedWins/weightSum/100;
  const date=stats.fetchedAt.slice(0,10);
  if(date>latestDate)latestDate=date;
  rows.push({hero:hero.id,winRate:Math.round(winRate*10000)/10000,samples:null,date});
 }
 const result=rows.length?{
  patch:data.patch,source:'Mayhem:Meta',sourceUrl:'https://mayhemmeta.com',licenseUrl:'https://mayhemmeta.com',
  regionScope:'全球统计',windowStart:latestDate,windowEndExclusive:latestDate,validMatches:null,
  attribution:'海克斯大乱斗统计：Mayhem:Meta（全球当前版本英雄基准胜率）。',rows,
 }:null;

 const champIds=data.champions.map(c=>c?.id);
 const statsRefs=champIds.map(id=>hexBuilds[id]?.augmentStats??null);
 liveHeroCache.set(hexBuilds,{
  patch:data.patch,
  champLen:champIds.length,
  champIds,
  statsRefs,
  statsPatches:statsRefs.map(s=>s?.patch),
  fetchedAts:statsRefs.map(s=>s?.fetchedAt),
  rowsRefs:statsRefs.map(s=>s?.rows),
  rowsLens:statsRefs.map(s=>s?.rows?.length),
  result,
 });
 return cloneStatsResult(result);
}

function liveMayhemAugmentStats(data){
 const hexBuilds=data?.hexBuilds;
 if(!isReadableHexData(data)||!Array.isArray(data.champions)||!Array.isArray(data.augments)||!hexBuilds||typeof hexBuilds!=='object')return null;
 const cached=liveAugmentCache.get(hexBuilds);
 if(sameHeroStatsInputs(cached,data,hexBuilds)&&sameAugmentCatalog(cached,data.augments))return cloneStatsResult(cached.result);

 const catalog=new Map();
 for(let i=0;i<data.augments.length;i++){
  const a=data.augments[i];
  if(a)catalog.set(a.id,a);
 }
 const totals=new Map();
 const coveredHeroes=new Set();
 let latestFetched='',totalPicks=0;
 for(let i=0;i<data.champions.length;i++){
  const hero=data.champions[i];
  const stats=validHexAugmentStats(hexBuilds[hero.id]?.augmentStats,hero.id,data.patch);
  if(!stats)continue;
  let heroHasRow=false;
  for(let j=0;j<stats.rows.length;j++){
   const row=stats.rows[j];
   if(row.withheld||row.games<=0||typeof row.winRate!=='number')continue;
   const aug=catalog.get(row.id);
   if(!aug||aug.catalogEnabled===false)continue;
   heroHasRow=true;
   totalPicks+=row.games;
   let prev=totals.get(row.id);
   if(!prev){
    prev={id:row.id,name:aug.name,rarity:row.rarity.toLowerCase(),games:0,wins:0,heroCount:0};
    totals.set(row.id,prev);
   }
   prev.games+=row.games;
   prev.wins+=row.games*(row.winRate/100);
   prev.heroCount+=1;
  }
  if(heroHasRow){
   coveredHeroes.add(hero.id);
   if(stats.fetchedAt>latestFetched)latestFetched=stats.fetchedAt;
  }
 }
 let result=null;
 if(totals.size&&totalPicks){
  const rows=[];
  for(const r of totals.values()){
   if(r.games<40)continue;
   rows.push({...r,wins:Math.round(r.wins),winRate:Math.round((r.wins/r.games)*10000)/10000,holdingShare:Math.round((r.games/totalPicks)*100000)/100000});
  }
  rows.sort((a,b)=>b.winRate-a.winRate||b.games-a.games||a.id-b.id);
  if(rows.length){
   result={
    patch:data.patch,source:'Mayhem:Meta',sourceUrl:'https://mayhemmeta.com',licenseUrl:'https://mayhemmeta.com',
    regionScope:'全球统计',windowStart:latestFetched,windowEndExclusive:latestFetched,validMatches:null,
    coveredHeroCount:coveredHeroes.size,refreshedAt:latestFetched,
    shareBasis:'augment-pick-share',shareLabel:'全英雄选取份额',shareDenominator:totalPicks,
    attribution:'海克斯大乱斗统计：Mayhem:Meta（全球当前版本强化胜率汇总）。',rows,
   };
  }
 }

 const champIds=data.champions.map(c=>c?.id);
 const statsRefs=champIds.map(id=>hexBuilds[id]?.augmentStats??null);
 liveAugmentCache.set(hexBuilds,{
  patch:data.patch,
  champLen:champIds.length,
  champIds,
  statsRefs,
  statsPatches:statsRefs.map(s=>s?.patch),
  fetchedAts:statsRefs.map(s=>s?.fetchedAt),
  rowsRefs:statsRefs.map(s=>s?.rows),
  rowsLens:statsRefs.map(s=>s?.rows?.length),
  augLen:data.augments.length,
  augIds:data.augments.map(a=>a?.id),
  augNames:data.augments.map(a=>a?.name),
  augEnabled:data.augments.map(a=>a?.catalogEnabled!==false),
  result,
 });
 return cloneStatsResult(result);
}

export function currentHexChampionStatistics(data){
 if(matchesCurrent(data)&&Array.isArray(data.champions)){
  const roster=new Set(data.champions.map(hero=>hero.id));
  const rows=snapshot.heroes.filter(row=>roster.has(row.hero)).map(({hero,games,wins})=>({
   hero,winRate:wins/games,samples:games,date:snapshot.snapshotAt.slice(0,10)
  }));
  if(rows.length)return {...metadata,rows};
 }
 return liveMayhemHeroStats(data);
}

export function currentHexAugmentStatistics(data){
 if(matchesCurrent(data)){
  const catalog=new Map(data.augments.map(augment=>[augment.id,augment]));
  const rows=snapshot.augments.flatMap(row=>{
   const augment=catalog.get(row.id);
   if(!augment||augment.catalogEnabled===false)return [];
   return [{...row,name:augment.name,winRate:row.wins/row.games,holdingShare:row.games/snapshot.validPlayerAppearances}];
  }).sort((a,b)=>b.winRate-a.winRate||b.games-a.games||a.id-b.id);
  if(rows.length)return {
   ...metadata,coveredHeroCount:snapshot.heroes.length,refreshedAt:snapshot.snapshotAt,
   shareBasis:'player-appearance',shareLabel:'对局结算持有占比',shareDenominator:snapshot.validPlayerAppearances,rows,
  };
 }
 return liveMayhemAugmentStats(data);
}
