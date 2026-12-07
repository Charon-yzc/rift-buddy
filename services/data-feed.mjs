import {createHash,createPublicKey,verify} from 'node:crypto';
import {gunzip} from 'node:zlib';
import {promisify} from 'node:util';
import {validRankingReference,rankingKey,newerRanking} from '../src/core/rankings.mjs';
import {validReference,validReferenceForUse,validHexReference,compareBuildPatches} from '../src/core/builds.mjs';
import {BUILD_REGIONS,BUILD_TIERS,DEFAULT_BUILD_SOURCE,sameBuildSource,buildSourceKey,preferBuildReference,selectBuildSource} from '../src/core/build-source.mjs';
import {mergeHexPoolEvidence} from '../src/core/hex-pool-evidence.mjs';

export const DATA_FEED_ORIGIN='https://data.riftbuddy.dpdns.org';
export const DATA_FEED_KEYS=Object.freeze({'data-20261014':`-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEA01SEpVxVmulRWdIiVvTYKI4qcc9tb3lKgywo/9bpjOE=
-----END PUBLIC KEY-----
`});
export const DATA_FEED_NAMES=Object.freeze(['rankings','builds','hex-builds']);
export const DATA_FEED_MAX_PACKED=8*1024*1024,DATA_FEED_MAX_RAW=16*1024*1024;
const unzip=promisify(gunzip),hashPattern=/^[a-f0-9]{64}$/;
const pemPublicKeyCache=new Map();
const propIsEnum=Object.prototype.propertyIsEnumerable;
const isJsonOmitted=v=>v===undefined||typeof v==='function'||typeof v==='symbol';
const isJsonNullScalar=v=>v===null||typeof v==='number'&&!Number.isFinite(v);
const isFeedIgnoredKey=k=>k==='fetchedAt'||k==='checkedAt'||k==='serverCheckedAt';

export function resolveFeedPublicKey(rawKey){
 if(typeof rawKey==='string'){
  let cached=pemPublicKeyCache.get(rawKey);
  if(!cached){
   cached=createPublicKey(rawKey);
   if(pemPublicKeyCache.size>=64)pemPublicKeyCache.clear();
   pemPublicKeyCache.set(rawKey,cached);
  }
  return cached;
 }
 return createPublicKey(rawKey);
}

export const feedHash=value=>createHash('sha256').update(value).digest('hex');
export const validFeedPatch=value=>typeof value==='string'&&/^[1-9]\d{0,2}\.[1-9]\d{0,2}$/.test(value);

function feedContentEqual(left,right,protoClean){
 if(typeof left==='bigint'||typeof right==='bigint'){JSON.stringify(left);JSON.stringify(right);}
 const leftOmitted=isJsonOmitted(left),rightOmitted=isJsonOmitted(right);
 if(leftOmitted||rightOmitted)return leftOmitted&&rightOmitted;
 function equalNode(a,b){
  if(typeof a==='bigint'||typeof b==='bigint'){JSON.stringify(a);JSON.stringify(b);}
  if(a===b)return true;
  if(a===null||typeof a!=='object'||b===null||typeof b!=='object'){
   return isJsonNullScalar(a)&&isJsonNullScalar(b);
  }
  const arrA=Array.isArray(a);
  if(arrA!==Array.isArray(b))return false;
  if(arrA){
   const len=a.length;
   if(len!==b.length)return false;
   for(let i=0;i<len;i++){
    const ia=a[i],ib=b[i];
    if(!equalNode(isJsonOmitted(ia)?null:ia,isJsonOmitted(ib)?null:ib))return false;
   }
   return true;
  }
  const plainA=protoClean&&Object.getPrototypeOf(a)===Object.prototype;
  const plainB=protoClean&&Object.getPrototypeOf(b)===Object.prototype;
  let countB=0;
  for(const k in b){
   if(!plainB&&!Object.hasOwn(b,k))continue;
   if(isFeedIgnoredKey(k)||isJsonOmitted(b[k]))continue;
   countB++;
  }
  let countA=0;
  for(const k in a){
   if(!plainA&&!Object.hasOwn(a,k))continue;
   if(isFeedIgnoredKey(k))continue;
   const va=a[k];
   if(isJsonOmitted(va))continue;
   if(++countA>countB||!propIsEnum.call(b,k))return false;
   const vb=b[k];
   if(isJsonOmitted(vb)||!equalNode(va,vb))return false;
  }
  return countA===countB;
 }
 return equalNode(left,right);
}

export function validateFeedManifest(value){
 if(value?.schema!==1||!validFeedPatch(value.patch)||!Number.isSafeInteger(value.sequence)||value.sequence<1||!hashPattern.test(value.release||'')||!Number.isFinite(Date.parse(value.publishedAt)))throw Error('资料清单格式无效');
 if(value.checkedAt!==undefined&&(typeof value.checkedAt!=='string'||!Number.isFinite(Date.parse(value.checkedAt))))throw Error('来源复查时间无效');
 if(!value.files||Object.keys(value.files).length!==3)throw Error('资料清单不完整');
 for(const name of DATA_FEED_NAMES){
  const file=value.files[name];
  if(!hashPattern.test(file?.sha256||'')||!hashPattern.test(file?.rawSha256||'')||file.file!==file.sha256+'.json.gz'||!Number.isSafeInteger(file.bytes)||file.bytes<=0||file.bytes>DATA_FEED_MAX_PACKED||!Number.isSafeInteger(file.rawBytes)||file.rawBytes<=0||file.rawBytes>DATA_FEED_MAX_RAW)throw Error('资料文件清单无效');
 }
 if(feedHash(JSON.stringify({patch:value.patch,files:value.files}))!==value.release)throw Error('资料版本标识不匹配');
 return value;
}
export function verifyFeedEnvelope(envelope,{keys=DATA_FEED_KEYS}={}){
 if(!envelope||typeof envelope.keyId!=='string'||!Object.hasOwn(keys,envelope.keyId)||typeof envelope.payload!=='string'||envelope.payload.length>65536||typeof envelope.signature!=='string'||!/^[A-Za-z0-9+/]{86}==$/.test(envelope.signature))throw Error('资料签名格式无效');
 const payload=Buffer.from(envelope.payload,'base64'),signature=Buffer.from(envelope.signature,'base64');
 if(payload.toString('base64')!==envelope.payload)throw Error('资料清单编码无效');
 const key=resolveFeedPublicKey(keys[envelope.keyId]);
 if(key.asymmetricKeyType!=='ed25519'||!verify(null,payload,key,signature))throw Error('资料签名校验失败');
 return validateFeedManifest(JSON.parse(payload));
}
export async function decodeFeedFile(bytes,file,{maxRawBytes=DATA_FEED_MAX_RAW,maxPackedBytes=DATA_FEED_MAX_PACKED}={}){
 if(!Buffer.isBuffer(bytes)||bytes.length!==file.bytes||bytes.length>maxPackedBytes||feedHash(bytes)!==file.sha256)throw Error('资料下载校验失败');
 const raw=await unzip(bytes,{maxOutputLength:Math.min(file.rawBytes,maxRawBytes)});
 if(raw.length!==file.rawBytes||feedHash(raw)!==file.rawSha256)throw Error('资料解压校验失败');
 return JSON.parse(raw);
}
export function validateFeedBundle(bundle,game,{allowInvalidEquipment=false,requireAllRankings=true}={}){
 const heroes=new Map(game.champions.map(c=>[c.id,c]));
 for(const name of DATA_FEED_NAMES){
  const entries=bundle[name]?.entries;
  if(bundle[name]?.schema!==(name==='builds'?2:1)||!entries||typeof entries!=='object'||Array.isArray(entries)||!Object.keys(entries).length)throw Error('资料内容不完整');
  for(const [key,ref] of Object.entries(entries)){
   let valid=false;
   if(name==='rankings')valid=key===ref?.key&&validRankingReference(ref,game);
   if(name==='builds'){
    const champion=heroes.get(ref?.champion);
    valid=champion&&(allowInvalidEquipment?validReferenceForUse(ref,champion,ref.role,game,{allowOlder:true}):validReference(ref,champion,ref.role,game,{allowOlder:true}))&&key===buildSourceKey(champion.id,ref.role,ref,ref.patch)&&ref.scope===undefined&&ref.opponent===undefined;
   }
   if(name==='hex-builds')valid=heroes.has(key)&&validHexReference(ref,heroes.get(key),game,{allowOlder:true});
   if(!valid||Object.hasOwn(ref,'serverCheckedAt'))throw Error('资料与当前游戏版本不兼容');
  }
 }
 if(requireAllRankings)for(const region of BUILD_REGIONS)for(const tier of BUILD_TIERS)if(!bundle.rankings.entries[rankingKey(game.patch,{region:region.id,tier:tier.id})])throw Error('资料缺少来源榜单');
 return bundle;
}
// Mutates only reference collections. Saved drafts, accepted loadouts and LCU
// state are deliberately outside this operation.
export function applyFeedBundle(data,bundle,manifest=null){
 validateFeedBundle(bundle,data,{allowInvalidEquipment:true,requireAllRankings:manifest?.schema!==3});
 const rankings={...data.rankings},builds={...data.buildSources},hex={...data.hexBuilds};
 for(const [key,ref] of Object.entries(bundle.rankings.entries))if(newerRanking(ref,rankings[key]))rankings[key]=ref;
 for(const [key,ref] of Object.entries(bundle.builds.entries))if(preferBuildReference(ref,builds[key]))builds[key]=ref;
 for(const [key,ref] of Object.entries(bundle['hex-builds'].entries)){
  const old=hex[key],order=old?compareBuildPatches(ref.patch,old.patch):1;
  if(!old||order>0||order===0&&Date.parse(ref.fetchedAt)>Date.parse(old.fetchedAt))hex[key]=mergeHexPoolEvidence(ref,old);
  else if(order===0)hex[key]=mergeHexPoolEvidence(old,ref);
 }
 // Freshness authority comes only from the verified manifest. An asset may
 // retain other scopes or old patches which this collector never rechecked.
 const checkedMs=manifest?.patch===data.patch?Date.parse(manifest.checkedAt):NaN;
 if(Number.isFinite(checkedMs)){
  let protoClean=true;
  for(const _ in Object.prototype){protoClean=false;break;}
  for(const [name,target] of [['rankings',rankings],['builds',builds],['hex-builds',hex]])for(const [key,ref] of Object.entries(bundle[name].entries)){
   const local=target[key];if(!local||ref.patch!==data.patch||name==='builds'&&(!sameBuildSource(ref,DEFAULT_BUILD_SOURCE)||ref.scope!==undefined||ref.opponent!==undefined))continue;
   if(checkedMs<=Math.max(Date.parse(local.fetchedAt)||0,Date.parse(local.serverCheckedAt)||0)||!feedContentEqual(local,ref,protoClean))continue;
   target[key]={...local,serverCheckedAt:manifest.checkedAt};
  }
 }
 data.rankings=rankings;data.buildSources=builds;data.hexBuilds=hex;selectBuildSource(data,data.buildSource);
}
export function createDataFeedActivationGate({requireIdleConfirmation=false,maxAgeMs=Infinity,clock=Date.now}={}){
 let idle=!requireIdleConfirmation,observedAt=null;
 const current=()=>idle&&(observedAt===null||clock()-observedAt>=0&&clock()-observedAt<=maxAgeMs);
 const invalidate=()=>{idle=false;observedAt=null;};
 const observe=client=>{
  if(client?.connected){
   observedAt=clock();
   idle=['None','Lobby','EndOfGame','PreEndOfGame'].includes(client.phase);
  }else if(requireIdleConfirmation||observedAt!==null)invalidate();
  return current();
 };
 return Object.assign(observe,{current,invalidate});
}
