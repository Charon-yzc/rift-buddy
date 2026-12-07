// Public aggregate selections only. Never contains individual matches or player identities.
const RARITIES=new Set(['Silver','Gold','Prismatic']);
const POOL_RECORD_KEYS=['champion','fetchedAt','kind','patch','rows','source','sourceUrl'];
const POOL_ROW_KEYS=['games','id','withheld'];
const AUG_STATS_KEYS_7=['champion','fetchedAt','patch','rows','schema','source','sourceUrl'];
const AUG_STATS_KEYS_8=['champion','combos','fetchedAt','patch','rows','schema','source','sourceUrl'];
const AUG_ROW_KEYS=['baselineWinRate','games','id','pickRate','rarity','winRate','withheld'];
const COMBO_KEYS=['a','b','delta','pickRate','winRate'];
const MAYHEM_URL_RE=/^https:\/\/mayhemmeta\.com\/champions\/([a-z0-9-]{1,50})\?patch=(\d{2}\.\d{1,2})$/;

const validRate=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=100;

function hasExactKeys(obj,expected){
 const len=expected.length;
 if(Object.keys(obj).length!==len)return false;
 for(let i=0;i<len;i++)if(!Object.hasOwn(obj,expected[i]))return false;
 return true;
}

function slugMatchesHero(slug,hero){
 const target=String(hero);
 let ti=0;
 for(let si=0;si<slug.length;si++){
  const code=slug.charCodeAt(si);
  if(code===45)continue; // '-'
  if(ti>=target.length)return false;
  let tc=target.charCodeAt(ti++);
  if(tc>=65&&tc<=90)tc+=32;
  if(code!==tc)return false;
 }
 return ti===target.length;
}

function validMayhemSource(record,hero,patch){
 if(typeof record.sourceUrl!=='string')return false;
 const match=MAYHEM_URL_RE.exec(record.sourceUrl);
 if(!match||match[2]!==patch)return false;
 return slugMatchesHero(match[1],hero);
}

export function validHexPoolRecord(record,hero,patch){
 if(!record||record.champion!==hero||record.patch!==patch||record.kind!=='selected-game-counts'||record.source!=='Mayhem:Meta'||typeof record.fetchedAt!=='string'||!Number.isFinite(Date.parse(record.fetchedAt))||!Array.isArray(record.rows)||!record.rows.length||record.rows.length>400)return null;
 if(!hasExactKeys(record,POOL_RECORD_KEYS))return null;
 if(!validMayhemSource(record,hero,patch))return null;
 const ids=new Set();
 for(let i=0;i<record.rows.length;i++){
  const row=record.rows[i];
  if(!row||!hasExactKeys(row,POOL_ROW_KEYS)||!Number.isSafeInteger(row.id)||row.id<=0||row.id>100000||ids.has(row.id)||!Number.isSafeInteger(row.games)||row.games<0||row.games>1e9||typeof row.withheld!=='boolean')return null;
  ids.add(row.id);
 }
 return record;
}

export function validHexAugmentStats(record,hero,patch){
 if(!record||record.schema!==1||record.champion!==hero||record.patch!==patch||record.source!=='Mayhem:Meta'||typeof record.fetchedAt!=='string'||!Number.isFinite(Date.parse(record.fetchedAt))||!Array.isArray(record.rows)||!record.rows.length||record.rows.length>400)return null;
 const expectedTopKeys=Object.hasOwn(record,'combos')?AUG_STATS_KEYS_8:AUG_STATS_KEYS_7;
 if(!hasExactKeys(record,expectedTopKeys))return null;
 if(!validMayhemSource(record,hero,patch))return null;
 const ids=new Set();
 for(let i=0;i<record.rows.length;i++){
  const row=record.rows[i];
  if(!row||!hasExactKeys(row,AUG_ROW_KEYS))return null;
  if(!Number.isSafeInteger(row.id)||row.id<=0||row.id>100000||ids.has(row.id)||!Number.isSafeInteger(row.games)||row.games<0||row.games>1e9||typeof row.withheld!=='boolean'||!RARITIES.has(row.rarity)||!validRate(row.pickRate))return null;
  if(row.games===0?(row.winRate!==null&&!validRate(row.winRate))||(row.baselineWinRate!==null&&!validRate(row.baselineWinRate)):!validRate(row.winRate)||!validRate(row.baselineWinRate))return null;
  ids.add(row.id);
 }
 if(record.combos!==undefined){
  if(!Array.isArray(record.combos)||record.combos.length>64)return null;
  const pairs=new Set();
  for(let i=0;i<record.combos.length;i++){
   const c=record.combos[i];
   if(!c||!hasExactKeys(c,COMBO_KEYS))return null;
   if(!Number.isSafeInteger(c.a)||!Number.isSafeInteger(c.b)||c.a<=0||c.b<=c.a||c.b>100000||!validRate(c.winRate)||!validRate(c.pickRate)||typeof c.delta!=='number'||!Number.isFinite(c.delta)||c.delta<-100||c.delta>100)return null;
   const pairKey=c.a*131072+c.b;
   if(pairs.has(pairKey))return null;
   pairs.add(pairKey);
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
