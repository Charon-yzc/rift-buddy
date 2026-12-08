import {fingerprint,reuseUnchangedJSON} from './content-fingerprint.mjs';
const hash=/^[a-f0-9]{64}$/,legacyHash=/^[a-f0-9]{16}$/,patchPattern=/^\d+\.\d+$/,heroPattern=/^[A-Za-z][A-Za-z0-9]+$/,versionPattern=/^\d+\.\d+\.\d+$/,twoPartPatchPattern=/^\d{2}\.\d{1,2}$/;
const arraySome=Array.prototype.some;
const lookupGetter=Object.prototype.__lookupGetter__;
const payloadCache=new WeakMap();
const charUrlCache=new Map();
const ddragonUrlCache=new Map();
const observedDateCache=new Map();

function isFiniteTimestamp(value){
 if(typeof value==='string'){
  let cached=observedDateCache.get(value);
  if(cached===undefined){
   cached=Number.isFinite(Date.parse(value));
   if(observedDateCache.size<512)observedDateCache.set(value,cached);
  }
  return cached;
 }
 return Number.isFinite(Date.parse(value));
}

export function olderPatch(left,right){
 if(!twoPartPatchPattern.test(left||'')||!twoPartPatchPattern.test(right||''))return false;
 const ad=left.indexOf('.'),bd=right.indexOf('.');
 const a0=Number(left.slice(0,ad)),a1=Number(left.slice(ad+1));
 const b0=Number(right.slice(0,bd)),b1=Number(right.slice(bd+1));
 return a0<b0||a0===b0&&a1<b1;
}
export function characterSourceURL(patch,id){
 if(typeof patch==='string'&&typeof id==='string'){
  const cacheKey=patch+':'+id;
  const cached=charUrlCache.get(cacheKey);
  if(cached!==undefined)return cached;
  if(!patchPattern.test(patch)||!heroPattern.test(id))throw Error('英雄机制来源编号或补丁无效');
  const name=id.toLowerCase();
  const url=`https://raw.communitydragon.org/${patch}/game/data/characters/${name}/${name}.bin.json`;
  if(charUrlCache.size<1024)charUrlCache.set(cacheKey,url);
  return url;
 }
 if(!patchPattern.test(patch)||!heroPattern.test(id))throw Error('英雄机制来源编号或补丁无效');
 const name=id.toLowerCase();return `https://raw.communitydragon.org/${patch}/game/data/characters/${name}/${name}.bin.json`;
}
export function dataDragonMechanicURL(version){
 if(typeof version==='string'){
  let cached=ddragonUrlCache.get(version);
  if(cached===undefined){
   cached=`https://ddragon.leagueoflegends.com/cdn/${version}/data/zh_CN/championFull.json`;
   if(ddragonUrlCache.size<128)ddragonUrlCache.set(version,cached);
  }
  return cached;
 }
 return `https://ddragon.leagueoflegends.com/cdn/${version}/data/zh_CN/championFull.json`;
}
function versionMatchesPatch(version,patch){
 return typeof version==='string'&&typeof patch==='string'&&versionPattern.test(version)&&version.startsWith(patch+'.')&&version.indexOf('.',patch.length+1)===-1;
}
function validInput(input){
 return !!(input?.schema===1&&input.normalizer===1&&heroPattern.test(input.champion||'')&&patchPattern.test(input.patch||'')&&versionMatchesPatch(input.version,input.patch)&&input.locale==='zh_CN'&&input.character?.algorithm==='canonical-json-sha256-v1'&&hash.test(input.character.sha256||'')&&input.character.url===characterSourceURL(input.patch,input.champion)&&input.dataDragon?.url===dataDragonMechanicURL(input.version)&&legacyHash.test(input.dataDragon.fingerprint||''));
}
// Conservative upper bound on JSON.stringify(value).length (each UTF-16 unit
// expands to at most 6 bytes as \uXXXX). Falls back to Infinity if uncertain.
function jsonLengthUpperBound(value,depth){
 if(value===null)return 4;
 const t=typeof value;
 if(t==='string')return value.length*6+2;
 if(t==='number'||t==='boolean')return 32;
 if(t==='undefined'||t==='function'||t==='symbol')return 4;
 if(t!=='object'||depth>16)return Infinity;
 if(Array.isArray(value)){
  if(Object.getPrototypeOf(value)!==Array.prototype||Object.hasOwn(value,'toJSON'))return Infinity;
  const len=value.length;
  let total=2+(len>1?len-1:0);
  for(let i=0;i<len;i++){
   if(lookupGetter.call(value,i))return Infinity;
   total+=jsonLengthUpperBound(value[i],depth+1);
   if(total>262144)return Infinity;
  }
  return total;
 }
 if(Object.getPrototypeOf(value)!==Object.prototype||Object.hasOwn(value,'toJSON'))return Infinity;
 const keys=Object.keys(value),kLen=keys.length;
 let total=2+(kLen>1?kLen-1:0);
 for(let i=0;i<kLen;i++){
  const key=keys[i];
  if(lookupGetter.call(value,key))return Infinity;
  total+=key.length*6+3+jsonLengthUpperBound(value[key],depth+1);
  if(total>262144)return Infinity;
 }
 return total;
}
function evaluatePayload(payload){
 if('toJSON' in Array.prototype||'toJSON' in Object.prototype||jsonLengthUpperBound(payload,0)>262144){
  const json=JSON.stringify(payload);
  if(!json||json.length>262144)return null;
 }
 return fingerprint(payload);
}
// Transport/check timestamps are intentionally outside this input. Do not
// remove any fields from the character bin, including real time/charge fields.
export function mechanicSourceInput(champion,patch){
 const source=champion?.mechanicSource;
 if(!source||source.schema!==1||source.normalizer!==1||source.champion!==champion.id||source.patch!==patch||source.locale!=='zh_CN'||!isFiniteTimestamp(source.observedAt))return null;
 const spells=source.spells;
 if(!source.passive||typeof source.passive.description!=='string'||!Array.isArray(spells)||spells.length!==4||spells.some(spell=>!spell||typeof spell.id!=='string'||typeof spell.description!=='string'||typeof spell.tooltip!=='string'||!Number.isInteger(spell.maxrank)||spell.maxrank<1||spell.maxrank>6))return null;
 const payload={passive:source.passive,spells};
 const canCachePayload=Object.getPrototypeOf(spells)===Array.prototype&&!Object.hasOwn(spells,'some')&&Array.prototype.some===arraySome;
 const fp=canCachePayload?reuseUnchangedJSON(payloadCache,source,payload,()=>evaluatePayload(payload)):evaluatePayload(payload);
 if(!fp)return null;
 const character=source.character&&{algorithm:source.character.algorithm,url:source.character.url,sha256:source.character.sha256};
 const input={schema:source.schema,normalizer:source.normalizer,champion:champion.id,patch:source.patch,version:source.version,locale:source.locale,character,dataDragon:{url:source.dataDragonURL,fingerprint:fp}};
 return validInput(input)?input:null;
}
export function validMechanicSourceAnchor(anchor){
 return !!(anchor?.schema===1&&(anchor.kind==='migration-anchor'||anchor.kind==='explicit-review')&&anchor.reviewCoverage==='summary-v1'&&legacyHash.test(anchor.legacyFingerprint||'')&&isFiniteTimestamp(anchor.observedAt)&&validInput(anchor.input));
}
export function mechanicSourceMatches(champion,patch,anchor,legacyFingerprint){
 if(!validMechanicSourceAnchor(anchor)||anchor.legacyFingerprint!==legacyFingerprint)return false;
 const input=mechanicSourceInput(champion,patch);return !!input&&fingerprint(input)===fingerprint(anchor.input);
}
// Across patches, URLs and version necessarily differ. Keep both full source
// content checks; equality is change detection, not a new review.
export function mechanicSourceContentMatches(champion,patch,anchor,legacyFingerprint){
 if(!validMechanicSourceAnchor(anchor)||anchor.legacyFingerprint!==legacyFingerprint)return false;
 const input=mechanicSourceInput(champion,patch);
 return !!input&&input.character.sha256===anchor.input.character.sha256&&input.dataDragon.fingerprint===anchor.input.dataDragon.fingerprint;
}
// Call only for an explicit review or the one-time, reviewed migration tool.
// Collection, cache restoration and statistics refresh never create anchors.
export function captureMechanicSourceAnchor(champion,patch,legacyFingerprint,{kind='explicit-review'}={}){
 const input=mechanicSourceInput(champion,patch);
 if(!input||!/^[a-f0-9]{16}$/.test(legacyFingerprint)||!['migration-anchor','explicit-review'].includes(kind))throw Error('角色源不完整，保留原复核记录');
 const anchor={schema:1,kind,reviewCoverage:'summary-v1',legacyFingerprint,observedAt:champion.mechanicSource.observedAt,input};
 if(!validMechanicSourceAnchor(anchor))throw Error('角色源锚点格式无效');
 return structuredClone(anchor);
}
