// Public aggregate selections only. Never contains individual matches or player identities.
const RARITIES=new Set(['Silver','Gold','Prismatic']);
const POOL_RECORD_KEYS=['champion','fetchedAt','kind','patch','rows','source','sourceUrl'];
const POOL_ROW_KEYS=['games','id','withheld'];
const AUG_STATS_KEYS_7=['champion','fetchedAt','patch','rows','schema','source','sourceUrl'];
const AUG_STATS_KEYS_8=['champion','combos','fetchedAt','patch','rows','schema','source','sourceUrl'];
const AUG_ROW_KEYS=['baselineWinRate','games','id','pickRate','rarity','winRate','withheld'];
const COMBO_KEYS=['a','b','delta','pickRate','winRate'];

const POOL_RECORD_SET=new Set(POOL_RECORD_KEYS);
const POOL_ROW_SET=new Set(POOL_ROW_KEYS);
const AUG_STATS_SET_7=new Set(AUG_STATS_KEYS_7);
const AUG_STATS_SET_8=new Set(AUG_STATS_KEYS_8);
const AUG_ROW_SET=new Set(AUG_ROW_KEYS);
const COMBO_SET=new Set(COMBO_KEYS);

const MAYHEM_URL_RE=/^https:\/\/mayhemmeta\.com\/champions\/([a-z0-9-]{1,50})\?patch=(\d{2}\.\d{1,2})$/;

// Bounded augment IDs (1..100000) use an epoch stamp array for O(1) zero-alloc uniqueness checks.
const seenIdStamp=new Int32Array(100001);
let currentIdStamp=0;
function nextIdStamp(){
 currentIdStamp=(currentIdStamp+1)|0;
 if(currentIdStamp<=0){seenIdStamp.fill(0);currentIdStamp=1;}
 return currentIdStamp;
}

const validRate=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=100;

function isObjectProtoClean(){
 return Object.getPrototypeOf(Object.prototype)===null&&Object.keys(Object.prototype).length===0;
}

function hasExactKeys(obj,expected,expectedSet,protoClean){
 const len=expected.length;
 if(protoClean&&Object.getPrototypeOf(obj)===Object.prototype){
  let count=0;
  for(const k in obj){
   if(!expectedSet.has(k))return false;
   count++;
  }
  return count===len;
 }
 const keys=Object.keys(obj);
 if(keys.length!==len)return false;
 for(let i=0;i<len;i++)if(!expectedSet.has(keys[i]))return false;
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
 const protoClean=isObjectProtoClean();
 if(!hasExactKeys(record,POOL_RECORD_KEYS,POOL_RECORD_SET,protoClean))return null;
 if(!validMayhemSource(record,hero,patch))return null;
 const stamp=nextIdStamp(),rows=record.rows,rLen=rows.length;
 for(let i=0;i<rLen;i++){
  const row=rows[i];
  if(!row||typeof row!=='object'||!hasExactKeys(row,POOL_ROW_KEYS,POOL_ROW_SET,protoClean))return null;
  const id=row.id,games=row.games;
  if(!Number.isSafeInteger(id)||id<=0||id>100000||seenIdStamp[id]===stamp||!Number.isSafeInteger(games)||games<0||games>1e9||typeof row.withheld!=='boolean')return null;
  seenIdStamp[id]=stamp;
 }
 return record;
}

export function validHexAugmentStats(record,hero,patch){
 if(!record||record.schema!==1||record.champion!==hero||record.patch!==patch||record.source!=='Mayhem:Meta'||typeof record.fetchedAt!=='string'||!Number.isFinite(Date.parse(record.fetchedAt))||!Array.isArray(record.rows)||!record.rows.length||record.rows.length>400)return null;
 const protoClean=isObjectProtoClean();
 const hasCombos=Object.hasOwn(record,'combos');
 if(!hasExactKeys(record,hasCombos?AUG_STATS_KEYS_8:AUG_STATS_KEYS_7,hasCombos?AUG_STATS_SET_8:AUG_STATS_SET_7,protoClean))return null;
 if(!validMayhemSource(record,hero,patch))return null;
 const stamp=nextIdStamp(),rows=record.rows,rLen=rows.length;
 for(let i=0;i<rLen;i++){
  const row=rows[i];
  if(!row||typeof row!=='object'||!hasExactKeys(row,AUG_ROW_KEYS,AUG_ROW_SET,protoClean))return null;
  const id=row.id,games=row.games;
  if(!Number.isSafeInteger(id)||id<=0||id>100000||seenIdStamp[id]===stamp||!Number.isSafeInteger(games)||games<0||games>1e9||typeof row.withheld!=='boolean'||!RARITIES.has(row.rarity)||!validRate(row.pickRate))return null;
  if(games===0?(row.winRate!==null&&!validRate(row.winRate))||(row.baselineWinRate!==null&&!validRate(row.baselineWinRate)):!validRate(row.winRate)||!validRate(row.baselineWinRate))return null;
  seenIdStamp[id]=stamp;
 }
 if(record.combos!==undefined){
  const combos=record.combos;
  if(!Array.isArray(combos)||combos.length>64)return null;
  const cLen=combos.length;
  if(cLen>0){
   const pairs=cLen>1?new Set():null;
   for(let i=0;i<cLen;i++){
    const c=combos[i];
    if(!c||typeof c!=='object'||!hasExactKeys(c,COMBO_KEYS,COMBO_SET,protoClean))return null;
    if(!Number.isSafeInteger(c.a)||!Number.isSafeInteger(c.b)||c.a<=0||c.b<=c.a||c.b>100000||!validRate(c.winRate)||!validRate(c.pickRate)||typeof c.delta!=='number'||!Number.isFinite(c.delta)||c.delta<-100||c.delta>100)return null;
    if(pairs){
     const pairKey=c.a*131072+c.b;
     if(pairs.has(pairKey))return null;
     pairs.add(pairKey);
    }
   }
  }
 }
 return record;
}

export function mergeHexPoolEvidence(candidate,other){
 if(!candidate)return candidate;
 const a=validHexPoolRecord(candidate.poolEvidence,candidate.champion,candidate.patch),b=other?.poolEvidence?validHexPoolRecord(other.poolEvidence,candidate.champion,candidate.patch):null;
 const sa=validHexAugmentStats(candidate.augmentStats,candidate.champion,candidate.patch),sb=other?.augmentStats?validHexAugmentStats(other.augmentStats,candidate.champion,candidate.patch):null;
 const nextPool=b&&(!a||Date.parse(b.fetchedAt)>Date.parse(a.fetchedAt))?b:a;
 const nextStats=sb&&(!sa||Date.parse(sb.fetchedAt)>Date.parse(sa.fetchedAt))?sb:sa;
 if((nextPool||undefined)===candidate.poolEvidence&&(nextStats||undefined)===candidate.augmentStats)return candidate;
 const merged={...candidate};
 if(nextPool)merged.poolEvidence=nextPool;
 if(nextStats)merged.augmentStats=nextStats;
 return merged;
}
