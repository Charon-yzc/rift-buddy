import {createHash,verify} from 'node:crypto';
import {types as utilTypes} from 'node:util';
import {canonicalKeys} from '../src/core/content-fingerprint.mjs';
import {gzipSync} from 'node:zlib';
import {DATA_FEED_KEYS,DATA_FEED_NAMES,DATA_FEED_MAX_PACKED,DATA_FEED_MAX_RAW,feedHash,resolveFeedPublicKey,validFeedPatch,decodeFeedFile,validateFeedBundle} from './data-feed.mjs';
import {readValidatedSnapshot,validSnapshot} from './data.mjs';
import {hasCurrentCombatStats} from './champion-stats.mjs';
import {mechanicSourceInput} from '../src/core/mechanic-source.mjs';
import {BUILD_PARSER_VERSION} from '../src/core/builds.mjs';
import {BUILD_REGIONS,BUILD_TIERS,DEFAULT_BUILD_SOURCE,buildSourceKey,sameBuildSource} from '../src/core/build-source.mjs';
import {rankingKey} from '../src/core/rankings.mjs';
import {defaultBuildJobs} from '../src/core/default-build-jobs.mjs';
import {validPatchNotes} from '../src/core/patch-notes.mjs';

export const GENERATION_NAMES=Object.freeze(['game',...DATA_FEED_NAMES]);
export const GENERATION_MAX_MANIFEST=192*1024,GENERATION_MAX_PACKED=24*1024*1024,GENERATION_MAX_RAW=48*1024*1024;
export const GENERATION_V3_MIN_BUILD_COVERAGE=0.97,GENERATION_V3_MIN_HEX_COVERAGE=0.97,GENERATION_V3_MIN_RANKINGS=4;
export const GENERATION_COVERAGE_KEYS=Object.freeze({rankings:'rankings',builds:'builds','hex-builds':'hex'});
const hash=/^[a-f0-9]{64}$/,hero=/^[A-Za-z][A-Za-z0-9]+$/;
const baseFields=new Set('schema contentRevision mechanicSourceRevision itemTooltipRevision version patch fetchedAt checkedAt contentCheckedAt sources cnVersion augmentVersion augmentError champions items runes spells augments patchNotes'.split(' '));
const baseFieldList=[...baseFields];
const lookupGetter=Object.prototype.__lookupGetter__;
const cloneBail=Symbol();

const CLONE_NODE_LIMIT=200000;
function clonePlainGameNode(node,depth,budget){
 if(node===null||typeof node!=='object'){
  const t=typeof node;
  if(t==='function'||t==='symbol')throw cloneBail;
  return node;
 }
 if(depth>64||++budget.count>CLONE_NODE_LIMIT||utilTypes.isProxy(node))throw cloneBail;
 if(Array.isArray(node)){
  if(Object.getPrototypeOf(node)!==Array.prototype||Object.getOwnPropertySymbols(node).length!==0||Object.keys(node).length!==node.length)throw cloneBail;
  const len=node.length,out=new Array(len);
  for(let i=0;i<len;i++){
   if(!Object.hasOwn(node,i)||lookupGetter.call(node,i))throw cloneBail;
   out[i]=clonePlainGameNode(node[i],depth+1,budget);
  }
  return out;
 }
 if(Object.getPrototypeOf(node)!==Object.prototype||Object.getOwnPropertySymbols(node).length!==0)throw cloneBail;
 const keys=Object.keys(node),len=keys.length,out={};
 for(let i=0;i<len;i++){
  const k=keys[i];
  if(lookupGetter.call(node,k))throw cloneBail;
  const child=clonePlainGameNode(node[k],depth+1,budget);
  if(k==='__proto__')Object.defineProperty(out,k,{value:child,configurable:true,enumerable:true,writable:true});
  else out[k]=child;
 }
 return out;
}

export function pureGameSnapshot(game){
 const picked={};
 for(let i=0;i<baseFieldList.length;i++){
  const key=baseFieldList[i];
  if(Object.hasOwn(game,key))picked[key]=game[key];
 }
 try{return clonePlainGameNode(picked,0,{count:0});}
 catch(err){if(err!==cloneBail)throw err;return structuredClone(picked);}
}
// Source observations and transport checks do not order two different manual
// and automatic snapshots. Compare their actual base content separately from
// the raw local-file token identifying an explicit manual update.
export async function readManualBase(root,{includeData=false}={}){
 try{
  const snapshot=await readValidatedSnapshot(root);
  if(!snapshot)return null;
  const {bytes,data:game}=snapshot;
  return {token:feedHash(bytes),version:game.version,baseHash:generationBaseIdentity(game),...(includeData?{data:game}:{})};
 }catch{return null;}
}
const identityFields=baseFieldList.filter(key=>!['fetchedAt','checkedAt','contentCheckedAt','patchNotes'].includes(key)).sort();
const identityStringEscapes=/[\u0000-\u001f"\\\ud800-\udfff]/;
const quotedKeyColonCache=new Map();
for(const key of identityFields)quotedKeyColonCache.set(key,'"'+key+'":');

function quotedKeyColon(key){
 let token=quotedKeyColonCache.get(key);
 if(token===undefined){
  token=(identityStringEscapes.test(key)?JSON.stringify(key):'"'+key+'"')+':';
  if(quotedKeyColonCache.size<8192)quotedKeyColonCache.set(key,token);
 }
 return token;
}

const baseIdentityCache=new WeakMap();

function computeGenerationBaseIdentity(game){
 const sha=createHash('sha256');
 let buffer='';
 const push=chunk=>{
  buffer+=chunk;
  if(buffer.length>=32768){sha.update(buffer,'utf8');buffer='';}
 };
 const pushQuoted=str=>{
  push(identityStringEscapes.test(str)?JSON.stringify(str):'"'+str+'"');
 };
 function writeValue(value,omitObservedAt){
  if(value===null){push('null');return;}
  const type=typeof value;
  if(type!=='object'){
   if(type==='string')pushQuoted(value);
   else if(type==='number')push(Number.isFinite(value)?String(value):'null');
   else if(type==='boolean')push(value?'true':'false');
   else if(type==='bigint')throw new TypeError('Do not know how to serialize a BigInt');
   else push('null');
   return;
  }
  if(Array.isArray(value)){
   push('[');
   for(let i=0;i<value.length;i++){
    if(i>0)push(',');
    const item=value[i];
    if(item===undefined||typeof item==='function'||typeof item==='symbol')push('null');
    else writeValue(item,false);
   }
   push(']');
   return;
  }
  push('{');
  let first=true;
  const keys=canonicalKeys(value);
  for(let i=0;i<keys.length;i++){
   const key=keys[i];
   if(omitObservedAt&&key==='observedAt')continue;
   const child=value[key];
   if(child===undefined||typeof child==='function'||typeof child==='symbol')continue;
   if(!first)push(',');
   first=false;
   push(quotedKeyColon(key));
   writeValue(child,false);
  }
  push('}');
 }
 push('{');
 if(game&&typeof game==='object'){
  let firstTop=true;
  for(let i=0;i<identityFields.length;i++){
   const key=identityFields[i];
   if(!Object.hasOwn(game,key))continue;
   const val=game[key];
   if(val===undefined||typeof val==='function'||typeof val==='symbol')continue;
   if(!firstTop)push(',');
   firstTop=false;
   push(quotedKeyColon(key));
   if(key==='champions'&&Array.isArray(val)){
    push('[');
    for(let cIdx=0;cIdx<val.length;cIdx++){
     if(cIdx>0)push(',');
     const champ=val[cIdx];
     if(!champ||typeof champ!=='object'||Array.isArray(champ)){writeValue(champ,false);continue;}
     push('{');
     let firstChamp=true;
     const cKeys=canonicalKeys(champ);
     for(let kIdx=0;kIdx<cKeys.length;kIdx++){
      const ck=cKeys[kIdx],cv=champ[ck];
      if(cv===undefined||typeof cv==='function'||typeof cv==='symbol')continue;
      if(!firstChamp)push(',');
      firstChamp=false;
      push(quotedKeyColon(ck));
      writeValue(cv,ck==='mechanicSource'&&!!cv&&typeof cv==='object'&&!Array.isArray(cv));
     }
     push('}');
    }
    push(']');
   }else{
    writeValue(val,false);
   }
  }
 }
 push('}');
 if(buffer)sha.update(buffer,'utf8');
 return sha.digest('hex');
}

export function generationBaseIdentity(game){
 if(!game||typeof game!=='object'||('toJSON' in Object.prototype)||('toJSON' in Array.prototype)){
  return computeGenerationBaseIdentity(game);
 }
 const observed={};
 for(let i=0;i<identityFields.length;i++){
  const k=identityFields[i];
  if(Object.hasOwn(game,k))observed[k]=game[k];
 }
 let snapDigest;
 try{snapDigest=feedHash(JSON.stringify(observed));}
 catch{return computeGenerationBaseIdentity(game);}
 const saved=baseIdentityCache.get(game);
 if(saved&&saved.snapDigest===snapDigest)return saved.result;
 const result=computeGenerationBaseIdentity(game);
 baseIdentityCache.set(game,{snapDigest,result});
 return result;
}
export function captureBaseIdentityChecker(game){
 if(!game||typeof game!=='object'||('toJSON' in Object.prototype)||('toJSON' in Array.prototype)){
  const base=generationBaseIdentity(game);
  return ()=>generationBaseIdentity(game)===base;
 }
 const observed={};
 for(let i=0;i<identityFields.length;i++){
  const k=identityFields[i];
  if(Object.hasOwn(game,k))observed[k]=game[k];
 }
 let snapDigest;
 try{snapDigest=feedHash(JSON.stringify(observed));}
 catch{
  const base=generationBaseIdentity(game);
  return ()=>generationBaseIdentity(game)===base;
 }
 const saved=baseIdentityCache.get(game);
 const baseResult=saved&&saved.snapDigest===snapDigest?saved.result:computeGenerationBaseIdentity(game);
 if(!saved||saved.snapDigest!==snapDigest)baseIdentityCache.set(game,{snapDigest,result:baseResult});
 return ()=>{
  const curObserved={};
  for(let i=0;i<identityFields.length;i++){
   const k=identityFields[i];
   if(Object.hasOwn(game,k))curObserved[k]=game[k];
  }
  let curDigest;
  try{curDigest=feedHash(JSON.stringify(curObserved));}
  catch{return generationBaseIdentity(game)===baseResult;}
  if(curDigest===snapDigest)return true;
  return generationBaseIdentity(game)===baseResult;
 };
}
const exact=(value,fields)=>!!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===fields.length&&fields.every(key=>Object.hasOwn(value,key));
const dated=value=>typeof value==='string'&&/(?:Z|[+-]\d{2}:\d{2})$/.test(value)&&Number.isFinite(Date.parse(value));
const sortedUnique=(values,max,valid)=>Array.isArray(values)&&values.length>0&&values.length<=max&&values.every((value,index)=>valid(value)&&(index===0||values[index-1]<value));
const rankingKeys=patch=>BUILD_REGIONS.flatMap(region=>BUILD_TIERS.map(tier=>rankingKey(patch,{region:region.id,tier:tier.id}))).sort();
const sameKeys=(entries,expected)=>Object.keys(entries).sort().join('\n')===expected.join('\n');
const validVersion=value=>typeof value==='string'&&/^[1-9]\d{0,2}\.[1-9]\d{0,2}\.\d{1,4}$/.test(value);
export function compareGenerationVersions(left,right){
 if(!validVersion(left)||!validVersion(right))throw Error('整套资料版本无效');
 const a=left.split('.').map(Number),b=right.split('.').map(Number);return Math.sign(a[0]-b[0]||a[1]-b[1]||a[2]-b[2]);
}
export const generationRelease=value=>feedHash(JSON.stringify({version:value.version,patch:value.patch,files:value.files,recipe:value.recipe,...(value.schema===3?{coverage:value.coverage}:{})}));

export function validateGenerationRecipe(value,patch){
 const key=new RegExp('^[A-Za-z][A-Za-z0-9]+:(?:top|jungle|mid|bottom|support):global:emerald_plus:'+patch.replace('.','\\.')+'$');
 if(!exact(value,['schema','baseSha256','builds','rankings','hex'])||value.schema!==1||!hash.test(value.baseSha256||'')||!sortedUnique(value.builds,5000,v=>typeof v==='string'&&key.test(v))||!sortedUnique(value.hex,1000,v=>typeof v==='string'&&hero.test(v))||!sortedUnique(value.rankings,6,v=>typeof v==='string')||value.rankings.join('\n')!==rankingKeys(patch).join('\n'))throw Error('整套资料采集范围无效');
 return value;
}
export function validateGenerationCoverage(value,recipe,patch){
 if(!exact(value,['schema','rankings','builds','hex'])||value.schema!==1)throw Error('整套资料覆盖率无效');
 for(const name of Object.values(GENERATION_COVERAGE_KEYS)){
  const row=value[name],keys=recipe[name],allowed=new Set(keys);
  if(!exact(row,['expected','collected','missing'])||row.expected!==keys.length||!Number.isSafeInteger(row.collected)||row.collected<0||!Array.isArray(row.missing)||row.collected+row.missing.length!==row.expected||!Array.from(row.missing).every((key,index)=>allowed.has(key)&&(index===0||row.missing[index-1]<key)))throw Error('整套资料覆盖率无效');
 }
 if(value.rankings.collected<GENERATION_V3_MIN_RANKINGS||value.rankings.missing.includes(rankingKey(patch,DEFAULT_BUILD_SOURCE))||value.builds.collected/value.builds.expected<GENERATION_V3_MIN_BUILD_COVERAGE||value.hex.collected/value.hex.expected<GENERATION_V3_MIN_HEX_COVERAGE)throw Error('整套资料覆盖率不足');
 return value;
}
export function createGenerationCoverage(recipe,missingKeys={}){
 return {schema:1,...Object.fromEntries(Object.entries(GENERATION_COVERAGE_KEYS).map(([dataset,scope])=>{
  const missing=[...(missingKeys[dataset]||[])].sort(),expected=recipe[scope].length;
  return [scope,{expected,collected:expected-missing.length,missing}];
 }))};
}
const collectedKeys=(recipe,name,coverage)=>{
 const keys=recipe[name];
 if(coverage===undefined)return keys;
 const missing=new Set(coverage[name].missing);
 return keys.filter(key=>!missing.has(key));
};
export function validateGenerationManifest(value){
 const v3=value?.schema===3;
 if(!exact(value,['schema','version','patch','sequence','publishedAt','checkedAt','files','recipe','release',...(v3?['coverage']:[])])||!v3&&value.schema!==2||!validFeedPatch(value.patch)||!validVersion(value.version)||value.version.split('.').slice(0,2).join('.')!==value.patch||!Number.isSafeInteger(value.sequence)||value.sequence<1||!dated(value.publishedAt)||!dated(value.checkedAt)||!hash.test(value.release||'')||!exact(value.files,GENERATION_NAMES))throw Error('整套资料清单无效');
 let packed=0,raw=0;
 for(const name of GENERATION_NAMES){
  const file=value.files[name];
  if(!exact(file,['file','sha256','bytes','rawSha256','rawBytes'])||!hash.test(file.sha256||'')||!hash.test(file.rawSha256||'')||file.file!==file.sha256+'.json.gz'||!Number.isSafeInteger(file.bytes)||file.bytes<1||file.bytes>DATA_FEED_MAX_PACKED||!Number.isSafeInteger(file.rawBytes)||file.rawBytes<1||file.rawBytes>DATA_FEED_MAX_RAW)throw Error('整套资料文件无效');
  packed+=file.bytes;raw+=file.rawBytes;
 }
 if(packed>GENERATION_MAX_PACKED||raw>GENERATION_MAX_RAW)throw Error('整套资料超过总大小限制');
 validateGenerationRecipe(value.recipe,value.patch);
 if(v3)validateGenerationCoverage(value.coverage,value.recipe,value.patch);
 if(value.recipe.baseSha256!==value.files.game.rawSha256||generationRelease(value)!==value.release)throw Error('整套资料身份不匹配');
 return value;
}
export function verifyGenerationEnvelope(envelope,{keys=DATA_FEED_KEYS}={}){
 if(!exact(envelope,['keyId','payload','signature'])||typeof envelope.keyId!=='string'||!Object.hasOwn(keys,envelope.keyId)||typeof envelope.payload!=='string'||envelope.payload.length>176*1024||typeof envelope.signature!=='string'||!/^[A-Za-z0-9+/]{86}==$/.test(envelope.signature))throw Error('整套资料签名格式无效');
 const payload=Buffer.from(envelope.payload,'base64'),key=resolveFeedPublicKey(keys[envelope.keyId]);
 if(payload.toString('base64')!==envelope.payload||key.asymmetricKeyType!=='ed25519'||!verify(null,payload,key,Buffer.from(envelope.signature,'base64')))throw Error('整套资料签名校验失败');
 return validateGenerationManifest(JSON.parse(payload));
}
function localIcon(value){return typeof value==='string'&&/^[A-Za-z0-9_/-]+\.(?:png|svg|webp)$/.test(value)&&!value.startsWith('/')&&!value.split('/').includes('..');}
const iconAt=(value,prefix)=>typeof value==='string'&&value.startsWith(prefix)&&localIcon(value.slice(prefix.length));
export function validateGenerationGame(game){
 if(!game||Object.keys(game).some(key=>!baseFields.has(key)))throw Error('整套资料含有非基础字段');
 if(game.patchNotes!==undefined&&!validPatchNotes(game.patchNotes,game))throw Error('整套版本改动资料无效');
 if(!validSnapshot(game)||game.augmentError||game.augmentVersion!==undefined&&game.augmentVersion!==game.version||!game.augments.length||!game.augments.every(a=>typeof a.description==='string'&&a.description.trim()&&a.descriptionStatus!=='missing')||!game.sources.augmentDescriptions||game.contentRevision<8||game.mechanicSourceRevision!==1||game.itemTooltipRevision!==1||!game.champions.every(c=>hasCurrentCombatStats(c,game.patch)&&(game.contentRevision>=8||mechanicSourceInput(c,game.patch)?.version===game.version)))throw Error('整套基础资料来源不完整');
 const dd='https://ddragon.leagueoflegends.com/cdn/'+game.version+'/data/zh_CN/',cd='https://raw.communitydragon.org/'+game.patch;
 const expected={champions:dd+'championFull.json',items:dd+'item.json',runes:dd+'runesReforged.json',names:'https://game.gtimg.cn/images/lol/act/img/js/heroList/hero_list.js',augments:cd+'/plugins/rcp-be-lol-game-data/global/zh_cn/v1/augment-lists.json',augmentDescriptions:cd+'/game/maps/modespecificdata/kiwi.bin.json',championCombatStats:cd+'/game/data/characters'};
 if(!exact(game.sources,Object.keys(expected))||Object.entries(expected).some(([key,url])=>game.sources[key]!==url))throw Error('基础资料来源地址不匹配');
 const images='https://ddragon.leagueoflegends.com/cdn/'+game.version+'/img/';
 if(!game.champions.every(c=>iconAt(c.icon,images+'champion/'))||!Object.values(game.items).every(item=>iconAt(item.icon,images+'item/'))||!Object.values(game.spells).every(spell=>localIcon(spell.image?.full))||!game.runes.every(tree=>localIcon(tree.icon)&&tree.slots.every(slot=>slot.runes.every(rune=>localIcon(rune.icon))))||!game.augments.every(augment=>iconAt(augment.icon,cd+'/plugins/rcp-be-lol-game-data/global/default/assets/')))throw Error('基础资料图片地址无效');
 return game;
}
export function createGenerationRecipe(bundle,jobs){
 validateGenerationGame(bundle.game);
 return validateGenerationRecipe({schema:1,baseSha256:feedHash(JSON.stringify(bundle.game)),builds:jobs.map(({champion,role})=>buildSourceKey(champion.id,role,DEFAULT_BUILD_SOURCE,bundle.game.patch)).sort(),rankings:rankingKeys(bundle.game.patch),hex:bundle.game.champions.map(c=>c.id).sort()},bundle.game.patch);
}
// This projection consumes a recipe frozen independently before collection;
// missing entries remain missing and fail validation rather than shrinking it.
export function projectGenerationBundle(bundle,recipe,{coverage}={}){
 if(coverage!==undefined){
  validateGenerationRecipe(recipe,bundle.game.patch);
  validateGenerationCoverage(coverage,recipe,bundle.game.patch);
 }
 return {game:bundle.game,...Object.fromEntries(DATA_FEED_NAMES.map(name=>[name,{schema:name==='builds'?2:1,entries:Object.fromEntries(collectedKeys(recipe,GENERATION_COVERAGE_KEYS[name],coverage).map(key=>[key,bundle[name].entries[key]]))}]))};
}
function validateGenerationBundleInternal(bundle,recipe,{allowInvalidEquipment=false,coverage}={},captureRawGame=false){
 if(!exact(bundle,GENERATION_NAMES))throw Error('整套资料文件不完整');
 const game=validateGenerationGame(bundle.game);validateGenerationRecipe(recipe,game.patch);
 const rawGame=captureRawGame?Buffer.from(JSON.stringify(game)):null;
 const gameSha256=rawGame?feedHash(rawGame):feedHash(JSON.stringify(game));
 if(recipe.baseSha256!==gameSha256||recipe.hex.join('\n')!==game.champions.map(c=>c.id).sort().join('\n'))throw Error('整套基础资料或英雄范围不匹配');
 if(coverage!==undefined){validateGenerationCoverage(coverage,recipe,game.patch);allowInvalidEquipment=false;}
 for(const [name,scope] of Object.entries(GENERATION_COVERAGE_KEYS)){
  const expected=collectedKeys(recipe,scope,coverage);
  if(!bundle[name]?.entries||!sameKeys(bundle[name].entries,expected)||expected.some(key=>!bundle[name].entries[key]))throw Error('整套资料未覆盖预定采集范围');
 }
 validateFeedBundle(bundle,game,{allowInvalidEquipment,requireAllRankings:coverage===undefined});
 const expected=new Set(recipe.builds);
 for(const {champion,role} of defaultBuildJobs(game,bundle.rankings.entries,{}))if(!expected.has(buildSourceKey(champion.id,role,DEFAULT_BUILD_SOURCE,game.patch)))throw Error('整套资料缺少基础分路配置');
 // validateFeedBundle above already ran validReference / validReferenceForUse and
 // validHexReference for every entry; enforce strict current-patch & parser invariants.
 for(const ref of Object.values(bundle.builds.entries))if(ref.parserVersion!==BUILD_PARSER_VERSION||!sameBuildSource(ref,DEFAULT_BUILD_SOURCE)||ref.patch!==game.patch)throw Error('整套配置不是当前补丁有效来源');
 for(const ref of Object.values(bundle['hex-builds'].entries))if(ref.parserVersion!==3||ref.patch!==game.patch)throw Error('整套海克斯资料不是当前补丁有效来源');
 return captureRawGame?{rawGame,gameSha256}:bundle;
}
export function validateGenerationBundle(bundle,recipe,options={}){
 return validateGenerationBundleInternal(bundle,recipe,options,false);
}
export function packGenerationBundle(bundle,recipe,{coverage}={}){
 const {rawGame,gameSha256}=validateGenerationBundleInternal(bundle,recipe,{coverage},true);
 const files={},assets={};let rawTotal=0,packedTotal=0;
 for(const name of GENERATION_NAMES){
  const raw=name==='game'?rawGame:Buffer.from(JSON.stringify(bundle[name]));
  rawTotal+=raw.length;if(raw.length>DATA_FEED_MAX_RAW||rawTotal>GENERATION_MAX_RAW)throw Error('整套资料超过原始大小限制');
  const packed=gzipSync(raw);packedTotal+=packed.length;if(packed.length>DATA_FEED_MAX_PACKED||packedTotal>GENERATION_MAX_PACKED)throw Error('整套资料超过压缩大小限制');
  const sha256=feedHash(packed);files[name]={file:sha256+'.json.gz',sha256,bytes:packed.length,rawSha256:name==='game'?gameSha256:feedHash(raw),rawBytes:raw.length};assets[sha256]=packed;
 }
 return {files,assets};
}
export async function decodeGenerationAssets(manifest,assets,{allowInvalidEquipment=false}={}){
 validateGenerationManifest(manifest);
 const decoded=await Promise.all(GENERATION_NAMES.map(name=>decodeFeedFile(assets[manifest.files[name].sha256],manifest.files[name])));
 const bundle={};
 for(let i=0;i<GENERATION_NAMES.length;i++)bundle[GENERATION_NAMES[i]]=decoded[i];
 if(bundle.game.version!==manifest.version||bundle.game.patch!==manifest.patch)throw Error('整套资料补丁不匹配');
 return validateGenerationBundle(bundle,manifest.recipe,{allowInvalidEquipment,coverage:manifest.coverage});
}
