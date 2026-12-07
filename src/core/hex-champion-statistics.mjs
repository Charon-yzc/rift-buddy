import snapshot from './hex-champion-statistics.json' with {type:'json'};
import {isCurrentHexData} from './hex-data-current.mjs';
import {currentHexChampionStatistics} from './hex-current-statistics.mjs';
import {championIndex} from './client-dictionary.mjs';

export const HEX_CHAMPION_SOURCE='https://aramgg.com/data/champions-stats.json';
const validatedChampionStatsCache=new WeakMap();

// This provider attributes its snapshot to Tencent. It does not publish hero
// sample counts, an observation cutoff, or a joint/team win probability.
export function normalizeHexChampionStatistics(rows,{champions,patch,fetchedAt}){
 const fetchedMs=Date.parse(fetchedAt);
 if(!Array.isArray(rows)||!rows.length||rows.length>300||!Number.isFinite(fetchedMs))throw Error('海克斯英雄统计格式不正确');
 const heroes=new Map(champions.map(h=>[String(h.key),h.id])),seen=new Set();
 const result=rows.map(row=>{
  const hero=heroes.get(String(row.championId));
  const dateMs=Date.parse(row.date);
  if(!hero||seen.has(hero)||row.version!==patch||row.source!=='tencent'||row.region!=='CN'||!/^\d{4}-\d{2}-\d{2}$/.test(row.date)||!Number.isFinite(dateMs)||dateMs>fetchedMs||!Number.isFinite(row.winRate)||row.winRate<0||row.winRate>1||row.numGames!==null||row.numWinGames!==null)throw Error('海克斯英雄统计版本或口径不符');
  seen.add(hero);return {hero,winRate:row.winRate,samples:null,date:row.date};
 });
 return {schema:1,mode:'aram-mayhem',source:'ARAMGG',sourceUrl:HEX_CHAMPION_SOURCE,region:'CN',patch,fetchedAt,rows:result};
}
export function hexChampionStatistics(data){
 if(data?.hexChampionStats==null){const current=currentHexChampionStatistics(data);if(current)return current;}
 const ref=data?.hexChampionStats??snapshot;
 if(!isCurrentHexData(data)||!ref||typeof ref!=='object'||!Array.isArray(data.champions))return null;
 const cached=validatedChampionStatsCache.get(ref);
 if(cached&&cached.patch===data.patch&&cached.champions===data.champions&&cached.champLen===data.champions.length&&cached.rowsRef===ref.rows&&cached.rowsLen===ref.rows?.length){
  return cached.valid?ref:null;
 }
 const fetchedMs=Date.parse(ref.fetchedAt);
 if(ref.schema!==1||ref.mode!=='aram-mayhem'||ref.patch!==data.patch||ref.source!=='ARAMGG'||ref.sourceUrl!==HEX_CHAMPION_SOURCE||ref.region!=='CN'||!Number.isFinite(fetchedMs)||!Array.isArray(ref.rows)||!ref.rows.length||ref.rows.length>300){
  validatedChampionStatsCache.set(ref,{patch:data.patch,champions:data.champions,champLen:data.champions.length,rowsRef:ref.rows,rowsLen:ref.rows?.length,valid:false});
  return null;
 }
 const heroes=championIndex(data.champions).byId;
 const seen=new Set();
 for(let i=0;i<ref.rows.length;i++){
  const row=ref.rows[i];
  const dateMs=Date.parse(row?.date);
  if(!row||!heroes.has(row.hero)||seen.has(row.hero)||row.samples!==null||!Number.isFinite(row.winRate)||row.winRate<0||row.winRate>1||!/^\d{4}-\d{2}-\d{2}$/.test(row.date)||!Number.isFinite(dateMs)||dateMs>fetchedMs){
   validatedChampionStatsCache.set(ref,{patch:data.patch,champions:data.champions,champLen:data.champions.length,rowsRef:ref.rows,rowsLen:ref.rows.length,valid:false});
   return null;
  }
  seen.add(row.hero);
 }
 validatedChampionStatsCache.set(ref,{patch:data.patch,champions:data.champions,champLen:data.champions.length,rowsRef:ref.rows,rowsLen:ref.rows.length,valid:true});
 return ref;
}
