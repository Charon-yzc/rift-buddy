import snapshot from './hex-statistics-16.22.json' with {type:'json'};
import {isReadableHexData} from './hex-data-current.mjs';
import {validHexAugmentStats} from './hex-pool-evidence.mjs';

const metadata={
 patch:snapshot.patch,source:snapshot.source,sourceUrl:snapshot.sourceUrl,licenseUrl:snapshot.licenseUrl,
 regionScope:snapshot.regionScope,windowStart:snapshot.windowStart,windowEndExclusive:snapshot.windowEndExclusive,
 validMatches:snapshot.validMatches,attribution:'海克斯大乱斗统计：czgreat/aramhex-data · CC BY-NC 4.0；按胜场和结算持有数加总。'
};
const matchesCurrent=data=>data?.patch===snapshot.patch&&isReadableHexData(data);

function liveMayhemHeroStats(data){
 if(!isReadableHexData(data)||!Array.isArray(data.champions)||!data.hexBuilds)return null;
 const rows=[];
 let latestDate='';
 for(const hero of data.champions){
  const stats=validHexAugmentStats(data.hexBuilds[hero.id]?.augmentStats,hero.id,data.patch);
  if(!stats)continue;
  const active=stats.rows.filter(r=>r.games>0&&typeof r.baselineWinRate==='number');
  if(!active.length)continue;
  const weightSum=active.reduce((sum,r)=>sum+r.games,0);
  if(!weightSum)continue;
  const winRate=active.reduce((sum,r)=>sum+r.baselineWinRate*r.games,0)/weightSum/100;
  const date=stats.fetchedAt.slice(0,10);
  if(date>latestDate)latestDate=date;
  rows.push({hero:hero.id,winRate:Math.round(winRate*10000)/10000,samples:null,date});
 }
 if(!rows.length)return null;
 return {
  patch:data.patch,source:'Mayhem:Meta',sourceUrl:'https://mayhemmeta.com',licenseUrl:'https://mayhemmeta.com',
  regionScope:'全球统计',windowStart:latestDate,windowEndExclusive:latestDate,validMatches:null,
  attribution:'海克斯大乱斗统计：Mayhem:Meta（全球当前版本英雄基准胜率）。',rows,
 };
}

function liveMayhemAugmentStats(data){
 if(!isReadableHexData(data)||!Array.isArray(data.champions)||!Array.isArray(data.augments)||!data.hexBuilds)return null;
 const catalog=new Map(data.augments.map(a=>[a.id,a]));
 const totals=new Map();
 const coveredHeroes=new Set();
 let latestFetched='',totalPicks=0;
 for(const hero of data.champions){
  const stats=validHexAugmentStats(data.hexBuilds[hero.id]?.augmentStats,hero.id,data.patch);
  if(!stats)continue;
  for(const row of stats.rows){
   if(row.withheld||row.games<=0||typeof row.winRate!=='number')continue;
   const aug=catalog.get(row.id);
   if(!aug||aug.catalogEnabled===false)continue;
   coveredHeroes.add(hero.id);
   if(stats.fetchedAt>latestFetched)latestFetched=stats.fetchedAt;
   totalPicks+=row.games;
   const prev=totals.get(row.id)||{id:row.id,name:aug.name,rarity:row.rarity.toLowerCase(),games:0,wins:0,heroCount:0};
   prev.games+=row.games;
   prev.wins+=row.games*(row.winRate/100);
   prev.heroCount+=1;
   totals.set(row.id,prev);
  }
 }
 if(!totals.size||!totalPicks)return null;
 const rows=[...totals.values()]
  .filter(r=>r.games>=40)
  .map(r=>({...r,wins:Math.round(r.wins),winRate:Math.round((r.wins/r.games)*10000)/10000,holdingShare:Math.round((r.games/totalPicks)*100000)/100000}))
  .sort((a,b)=>b.winRate-a.winRate||b.games-a.games||a.id-b.id);
 if(!rows.length)return null;
 return {
  patch:data.patch,source:'Mayhem:Meta',sourceUrl:'https://mayhemmeta.com',licenseUrl:'https://mayhemmeta.com',
  regionScope:'全球统计',windowStart:latestFetched,windowEndExclusive:latestFetched,validMatches:null,
  coveredHeroCount:coveredHeroes.size,refreshedAt:latestFetched,
  shareBasis:'augment-pick-share',shareLabel:'全英雄选取份额',shareDenominator:totalPicks,
  attribution:'海克斯大乱斗统计：Mayhem:Meta（全球当前版本强化胜率汇总）。',rows,
 };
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
