import {createPublicKey,verify} from 'node:crypto';
import path from 'node:path';
import {atomicJSON} from './data.mjs';
import {DATA_FEED_KEYS,decodeFeedFile,feedHash,validFeedPatch} from './data-feed.mjs';
import {downloadSignedFeed} from './signed-feed-download.mjs';
import {commitReferenceCache,createReferenceContext} from './reference-cache-write.mjs';
import {buildSourceKey,collectBuildSources,preferBuildReference,projectBuildSources,sameBuildSource} from '../src/core/build-source.mjs';
import {validReference,validReferenceForUse} from '../src/core/builds.mjs';

export const EXTRA_BUILDS_FEED_PATH='/builds-extra/v1/latest.json';
export const EXTRA_BUILDS_V2_FEED_PATH='/builds-extra/v2/latest.json';
export const EXTRA_BUILDS_SCOPES=Object.freeze([
 Object.freeze({region:'kr',tier:'emerald_plus'}),
 Object.freeze({region:'global',tier:'diamond_plus'}),
]);
export const EXTRA_BUILDS_V2_SCOPES=Object.freeze([
 ...EXTRA_BUILDS_SCOPES,
 Object.freeze({region:'kr',tier:'diamond_plus'}),
 Object.freeze({region:'global',tier:'gold_plus'}),
 Object.freeze({region:'kr',tier:'gold_plus'}),
]);
export const EXTRA_BUILDS_MAX_MANIFEST=64*1024;
export const EXTRA_BUILDS_MAX_PACKED=8*1024*1024;
export const EXTRA_BUILDS_MAX_RAW=32*1024*1024;
export const EXTRA_BUILDS_V2_MAX_PACKED=12*1024*1024;
export const EXTRA_BUILDS_V2_MAX_RAW=64*1024*1024;
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const bounded=(value,min,max)=>Number.isSafeInteger(value)&&value>=min&&value<=max;
const dated=value=>typeof value==='string'&&Number.isFinite(Date.parse(value));
const scopeKey=scope=>scope.region+':'+scope.tier;
const scopesForSchema=schema=>schema===2?EXTRA_BUILDS_V2_SCOPES:EXTRA_BUILDS_SCOPES;
const limitsForSchema=schema=>schema===2?{packed:EXTRA_BUILDS_V2_MAX_PACKED,raw:EXTRA_BUILDS_V2_MAX_RAW}:{packed:EXTRA_BUILDS_MAX_PACKED,raw:EXTRA_BUILDS_MAX_RAW};

export function extraBuildsFeedRelease({patch,scopes,file}){
 return feedHash(JSON.stringify({patch,scopes,file}));
}
export function validExtraBuildsScopes(scopes,{allowed=EXTRA_BUILDS_SCOPES}={}){
 return Array.isArray(scopes)&&scopes.length>0&&scopes.length<=allowed.length&&
  Array.from(scopes).every(scope=>allowed.some(item=>sameBuildSource(scope,item))&&
   bounded(scope.expected,1,Number.MAX_SAFE_INTEGER)&&bounded(scope.collected,1,scope.expected)&&
   scope.missingCount===scope.expected-scope.collected&&dated(scope.checkedAt))&&
  new Set(scopes.map(scopeKey)).size===scopes.length;
}
export function validateExtraBuildsManifest(manifest){
 if(![1,2].includes(manifest?.schema)||manifest.kind!=='extra-builds'||manifest.provider!=='OP.GG'||!validFeedPatch(manifest.patch)||!dated(manifest.publishedAt)||!bounded(manifest.sequence,1,Number.MAX_SAFE_INTEGER))throw Error('Invalid extra builds manifest');
 const {scopes,file}=manifest,allowed=scopesForSchema(manifest.schema),limits=limitsForSchema(manifest.schema);
 if(!validExtraBuildsScopes(scopes,{allowed})||!hash(file?.sha256)||!hash(file.rawSha256)||file.file!==file.sha256+'.json.gz'||!bounded(file.bytes,1,limits.packed)||!bounded(file.rawBytes,1,limits.raw)||manifest.release!==extraBuildsFeedRelease(manifest))throw Error('Invalid extra builds manifest metadata');
 return manifest;
}
export function verifyExtraBuildsEnvelope(envelope,{keys=DATA_FEED_KEYS}={}){
 const {keyId,payload,signature}=envelope||{};
 if(typeof keyId!=='string'||!Object.hasOwn(keys,keyId)||typeof payload!=='string'||payload.length>EXTRA_BUILDS_MAX_MANIFEST||typeof signature!=='string'||!/^[A-Za-z0-9+/]{86}==$/.test(signature))throw Error('Invalid extra builds signature format');
 const bytes=Buffer.from(payload,'base64'),sig=Buffer.from(signature,'base64'),key=createPublicKey(keys[keyId]);
 if(bytes.toString('base64')!==payload||sig.toString('base64')!==signature||key.asymmetricKeyType!=='ed25519'||!verify(null,bytes,key,sig))throw Error('Invalid extra builds signature');
 return validateExtraBuildsManifest(JSON.parse(bytes));
}
export function validateExtraBuildsEntries(entries,{patch,scopes,schema=1},data,{allowInvalidEquipment=false}={}){
 if(!validExtraBuildsScopes(scopes,{allowed:scopesForSchema(schema)})||!entries||typeof entries!=='object'||Array.isArray(entries))throw Error('Invalid extra builds asset');
 const champions=new Map(data.champions.map(champion=>[champion.id,champion]));
 const counts=new Map(scopes.map(scope=>[scopeKey(scope),0]));
 const valid=allowInvalidEquipment?validReferenceForUse:validReference;
 for(const [key,ref] of Object.entries(entries)){
  const champion=champions.get(ref?.champion);
  if(!champion||ref.patch!==patch||!counts.has(scopeKey(ref))||!['top','jungle','mid','bottom','support'].includes(ref.role)||
   !valid(ref,champion,ref.role,data)||key!==buildSourceKey(ref.champion,ref.role,ref,ref.patch))throw Error('Invalid extra builds reference');
  const scope=scopeKey(ref);
  counts.set(scope,counts.get(scope)+1);
 }
 if(scopes.some(scope=>counts.get(scopeKey(scope))!==scope.collected))throw Error('Extra builds asset coverage does not match its manifest');
 return entries;
}
export async function decodeExtraBuildsAsset(bytes,manifest,data,{allowInvalidEquipment=true}={}){
 validateExtraBuildsManifest(manifest);
 const limits=limitsForSchema(manifest.schema);
 const payload=await decodeFeedFile(bytes,manifest.file,{maxRawBytes:limits.raw,maxPackedBytes:limits.packed});
 if(payload?.schema!==2)throw Error('Invalid extra builds asset schema');
 return validateExtraBuildsEntries(payload.entries,manifest,data,{allowInvalidEquipment});
}
function isFresh(publishedAt,now){
 const age=now-Date.parse(publishedAt);
 return Number.isFinite(age)&&age>=-5*60_000&&age<=36*3_600_000;
}

export async function fetchExtraBuildsFeed(data,{fetcher=fetch,clock=()=>new Date().toISOString(),keys=DATA_FEED_KEYS}={}){
 const download=async(relative,limit)=>{
  try{return await downloadSignedFeed(relative,{fetcher,limit,label:'额外出装'});}
  catch(error){
   if(error?.status===404||error?.status===410||error?.status>=500&&error.status<600||error?.name==='TimeoutError'||error instanceof TypeError)return null;
   throw error;
  }
 };
 for(const [manifestPath,assetPrefix,expectedSchema] of [
  [EXTRA_BUILDS_V2_FEED_PATH,'/builds-extra/v2/assets/',2],
  [EXTRA_BUILDS_FEED_PATH,'/builds-extra/v1/assets/',1],
 ]){
  const bytes=await download(manifestPath,EXTRA_BUILDS_MAX_MANIFEST);
  if(!bytes)continue;
  const envelope=JSON.parse(bytes),manifest=verifyExtraBuildsEnvelope(envelope,{keys});
  if(manifest.schema!==expectedSchema||manifest.patch!==data.patch)continue;
  if(!isFresh(manifest.publishedAt,Date.parse(clock())))throw Error('Extra builds manifest is outside its freshness window');
  const limits=limitsForSchema(manifest.schema);
  const packed=await download(assetPrefix+manifest.file.file,limits.packed);
  if(!packed)continue;
  return {manifest,envelope,entries:await decodeExtraBuildsAsset(packed,manifest,data)};
 }
 return null;
}
export function createExtraBuildsFeedSync({root,getData,fetcher=fetch,clock=()=>new Date().toISOString(),keys=DATA_FEED_KEYS,write=atomicJSON,onUpdate=()=>{},canActivate=()=>true}){
 const filename=path.join(root,'builds.json'),context=createReferenceContext(getData),checks=new Map();
 const activationDeferred=Error('当前阶段暂缓启用资料');
 const activationExpired=Error('资料候选时间已失效');
 let candidate=null;
 async function check({force=false,pendingOnly=false}={}){
  const request=context(),{data,patch}=request,now=Date.parse(clock());
  let previous=checks.get(patch);
  if(previous?.key===request.key&&previous.inFlight)return previous.inFlight;
  if(candidate?.key!==request.key)candidate=null;
  if(candidate&&!isFresh(candidate.result.manifest.publishedAt,now)){
   candidate=null;
   checks.delete(patch);
   previous=null;
  }
  if(candidate){
   if(!canActivate())return null;
  }else if(pendingOnly||!force&&previous&&now-previous.at<previous.interval)return null;
  const verified=candidate?.result;
  candidate=null;
  const attempt={key:request.key,at:now,interval:15*60000,inFlight:null};
  checks.set(patch,attempt);
  attempt.inFlight=(async()=>{
   const result=verified??await fetchExtraBuildsFeed(data,{fetcher,clock,keys});
   const current=()=>request.current()&&checks.get(patch)===attempt;
   if(!result||!current())return null;
   const allowActivation=()=>{
    if(!isFresh(result.manifest.publishedAt,Date.parse(clock())))throw activationExpired;
    if(!canActivate())throw activationDeferred;
    return true;
   };
   try{
    allowActivation();
    const previousSources=data.buildSources,previousBuilds=data.builds,source=data.buildSource;
    const next=collectBuildSources(data);
    for(const [key,ref] of Object.entries(result.entries))if(preferBuildReference(ref,next[key]))next[key]=ref;
    const projected=projectBuildSources(next,source,patch);
    await commitReferenceCache(filename,{schema:2,entries:next},{
     write,current:()=>current()&&data.buildSources===previousSources&&data.builds===previousBuilds&&data.buildSource===source&&allowActivation(),
     commit:()=>{data.buildSources=next;data.builds=projected;},
    });
    attempt.at=Date.parse(clock());
    attempt.interval=12*3600000;
    onUpdate();
    return next;
   }catch(error){
    if(error!==activationDeferred&&error!==activationExpired)throw error;
    if(current()){
     if(error===activationDeferred)candidate={key:request.key,result};
     else checks.delete(patch);
    }
    return null;
   }
  })();
  try{return await attempt.inFlight;}finally{attempt.inFlight=null;}
 }
 return {check,flushPending:()=>check({pendingOnly:true})};
}
