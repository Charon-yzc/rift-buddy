// Public aggregate selections only. Never contains individual matches or player identities.
const RARITIES=new Set(['Silver','Gold','Prismatic']);
const validRate=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=100;
function validMayhemSource(record,hero,patch){
 if(typeof record.sourceUrl!=='string'||!/^https:\/\/mayhemmeta\.com\/champions\/[a-z0-9-]{1,50}\?patch=\d{2}\.\d{1,2}$/.test(record.sourceUrl))return false;
 const url=new URL(record.sourceUrl);
 return url.searchParams.get('patch')===patch&&url.pathname.split('/').at(-1).replaceAll('-','')===String(hero).toLowerCase();
}
export function validHexPoolRecord(record,hero,patch){
 if(!record||record.champion!==hero||record.patch!==patch||record.kind!=='selected-game-counts'||record.source!=='Mayhem:Meta'||typeof record.fetchedAt!=='string'||!Number.isFinite(Date.parse(record.fetchedAt))||!Array.isArray(record.rows)||!record.rows.length||record.rows.length>400)return null;
 if(Object.keys(record).sort().join(',')!=='champion,fetchedAt,kind,patch,rows,source,sourceUrl')return null;
 if(!validMayhemSource(record,hero,patch))return null;
 const ids=new Set();for(const row of record.rows){if(!row||Object.keys(row).sort().join(',')!=='games,id,withheld'||!Number.isSafeInteger(row.id)||row.id<=0||row.id>100000||ids.has(row.id)||!Number.isSafeInteger(row.games)||row.games<0||row.games>1e9||typeof row.withheld!=='boolean')return null;ids.add(row.id);}
 return record;
}
export function validHexAugmentStats(record,hero,patch){
 if(!record||record.schema!==1||record.champion!==hero||record.patch!==patch||record.source!=='Mayhem:Meta'||typeof record.fetchedAt!=='string'||!Number.isFinite(Date.parse(record.fetchedAt))||!Array.isArray(record.rows)||!record.rows.length||record.rows.length>400)return null;
 const keys=Object.keys(record).sort().join(',');
 if(keys!=='champion,fetchedAt,patch,rows,schema,source,sourceUrl'&&keys!=='champion,combos,fetchedAt,patch,rows,schema,source,sourceUrl')return null;
 if(!validMayhemSource(record,hero,patch))return null;
 const ids=new Set();
 for(const row of record.rows){
  if(!row||Object.keys(row).sort().join(',')!=='baselineWinRate,games,id,pickRate,rarity,winRate,withheld')return null;
  if(!Number.isSafeInteger(row.id)||row.id<=0||row.id>100000||ids.has(row.id)||!Number.isSafeInteger(row.games)||row.games<0||row.games>1e9||typeof row.withheld!=='boolean'||!RARITIES.has(row.rarity)||!validRate(row.pickRate))return null;
  if(row.games===0?(row.winRate!==null&&!validRate(row.winRate))||(row.baselineWinRate!==null&&!validRate(row.baselineWinRate)):!validRate(row.winRate)||!validRate(row.baselineWinRate))return null;
  ids.add(row.id);
 }
 if(record.combos!==undefined){
  if(!Array.isArray(record.combos)||record.combos.length>64)return null;
  const pairs=new Set();
  for(const c of record.combos){
   if(!c||Object.keys(c).sort().join(',')!=='a,b,delta,pickRate,winRate')return null;
   if(!Number.isSafeInteger(c.a)||!Number.isSafeInteger(c.b)||c.a<=0||c.b<=c.a||c.b>100000||!validRate(c.winRate)||!validRate(c.pickRate)||typeof c.delta!=='number'||!Number.isFinite(c.delta)||c.delta<-100||c.delta>100)return null;
   const key=`${c.a}:${c.b}`;if(pairs.has(key))return null;pairs.add(key);
  }
 }
 return record;
}
export function mergeHexPoolEvidence(candidate,other){
 if(!candidate)return candidate;
 const a=validHexPoolRecord(candidate.poolEvidence,candidate.champion,candidate.patch),b=validHexPoolRecord(other?.poolEvidence,candidate.champion,candidate.patch);
 const sa=validHexAugmentStats(candidate.augmentStats,candidate.champion,candidate.patch),sb=validHexAugmentStats(other?.augmentStats,candidate.champion,candidate.patch);
 const nextPool=b&&(!a||Date.parse(b.fetchedAt)>Date.parse(a.fetchedAt))?b:a;
 const nextStats=sb&&(!sa||Date.parse(sb.fetchedAt)>Date.parse(sa.fetchedAt))?sb:sa;
 if((nextPool||undefined)===candidate.poolEvidence&&(nextStats||undefined)===candidate.augmentStats)return candidate;
 const merged={...candidate};
 if(nextPool)merged.poolEvidence=nextPool;
 if(nextStats)merged.augmentStats=nextStats;
 return merged;
}
