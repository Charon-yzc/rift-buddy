import fs from 'node:fs/promises';
import path from 'node:path';
import {verify} from 'node:crypto';
import {COMMUNITY_RADAR_SOURCES,validateCommunityRadar} from '../src/core/community-radar.mjs';
import {atomicJSON} from './data.mjs';
import {DATA_FEED_KEYS,decodeFeedFile,feedHash,resolveFeedPublicKey,validFeedPatch} from './data-feed.mjs';
import {downloadSignedFeed} from './signed-feed-download.mjs';
import {commitReferenceCache,createReferenceContext} from './reference-cache-write.mjs';

export const COMMUNITY_RADAR_FEED_PATH='/community-radar/v1/latest.json';
export const COMMUNITY_RADAR_MAX_MANIFEST=64*1024;
export const COMMUNITY_RADAR_MAX_PACKED=2*1024*1024;
export const COMMUNITY_RADAR_MAX_RAW=8*1024*1024;
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const bounded=(value,min,max)=>Number.isSafeInteger(value)&&value>=min&&value<=max;
const dated=value=>typeof value==='string'&&Number.isFinite(Date.parse(value));

export function communityRadarFeedRelease({patch,playsCount,sourceCounts,file}){
 return feedHash(JSON.stringify({patch,playsCount,sourceCounts,file}));
}
export function validateCommunityRadarManifest(manifest){
 if(manifest?.schema!==1||manifest.kind!=='community-radar'||!validFeedPatch(manifest.patch)||!dated(manifest.publishedAt)||!bounded(manifest.sequence,1,Number.MAX_SAFE_INTEGER))throw Error('Invalid community radar manifest');
 const {playsCount,sourceCounts,file}=manifest;
 if(!bounded(playsCount,1,280)||!sourceCounts||typeof sourceCounts!=='object'||Array.isArray(sourceCounts))throw Error('Invalid community radar manifest counts');
 let total=0;
 for(const [source,count] of Object.entries(sourceCounts)){
  if(!COMMUNITY_RADAR_SOURCES.includes(source)||!bounded(count,1,playsCount))throw Error('Invalid community radar manifest counts');
  total+=count;
 }
 if(total!==playsCount||!hash(file?.sha256)||!hash(file.rawSha256)||file.file!==file.sha256+'.json.gz'||!bounded(file.bytes,1,COMMUNITY_RADAR_MAX_PACKED)||!bounded(file.rawBytes,1,COMMUNITY_RADAR_MAX_RAW)||manifest.release!==communityRadarFeedRelease(manifest))throw Error('Invalid community radar manifest metadata');
 return manifest;
}
export function verifyCommunityRadarEnvelope(envelope,{keys=DATA_FEED_KEYS}={}){
 const {keyId,payload,signature}=envelope||{};
 if(typeof keyId!=='string'||!Object.hasOwn(keys,keyId)||typeof payload!=='string'||payload.length>COMMUNITY_RADAR_MAX_MANIFEST||typeof signature!=='string'||!/^[A-Za-z0-9+/]{86}==$/.test(signature))throw Error('Invalid community radar signature format');
 const bytes=Buffer.from(payload,'base64'),sig=Buffer.from(signature,'base64'),key=resolveFeedPublicKey(keys[keyId]);
 if(bytes.toString('base64')!==payload||sig.toString('base64')!==signature||key.asymmetricKeyType!=='ed25519'||!verify(null,bytes,key,sig))throw Error('Invalid community radar signature');
 return validateCommunityRadarManifest(JSON.parse(bytes));
}
export async function decodeCommunityRadarAsset(bytes,manifest,data){
 validateCommunityRadarManifest(manifest);
 const payload=validateCommunityRadar(await decodeFeedFile(bytes,manifest.file,{maxRawBytes:COMMUNITY_RADAR_MAX_RAW,maxPackedBytes:COMMUNITY_RADAR_MAX_PACKED}),data);
 const sources=Object.entries(manifest.sourceCounts);
 if(payload.schema!==manifest.schema||payload.patch!==manifest.patch||payload.plays.length!==manifest.playsCount||Object.keys(payload.sourceCounts).length!==sources.length||sources.some(([source,count])=>payload.sourceCounts[source]!==count))throw Error('Community radar asset does not match manifest');
 return payload;
}
function isFresh(publishedAt,now){
 const age=now-Date.parse(publishedAt);
 return Number.isFinite(age)&&age>=-5*60_000&&age<=36*3_600_000;
}

export async function fetchCommunityRadarFeed(data,{fetcher=fetch,clock=()=>new Date().toISOString(),keys=DATA_FEED_KEYS}={}){
 const download=async(relative,limit)=>{
  try{return await downloadSignedFeed(relative,{fetcher,limit,label:'社区雷达'});}
  catch(error){
   if(error?.status===404||error?.status===410||error?.status>=500&&error.status<600||error?.name==='TimeoutError'||error instanceof TypeError)return null;
   throw error;
  }
 };
 const bytes=await download(COMMUNITY_RADAR_FEED_PATH,COMMUNITY_RADAR_MAX_MANIFEST);
 if(!bytes)return null;
 const envelope=JSON.parse(bytes),manifest=verifyCommunityRadarEnvelope(envelope,{keys});
 if(manifest.patch!==data.patch)return null;
 if(!isFresh(manifest.publishedAt,Date.parse(clock())))throw Error('Community radar manifest is outside its freshness window');
 const asset=await download('/community-radar/v1/assets/'+manifest.file.file,COMMUNITY_RADAR_MAX_PACKED);
 if(!asset)return null;
 return {manifest,envelope,asset,payload:await decodeCommunityRadarAsset(asset,manifest,data)};
}
export async function loadCachedCommunityRadarFeed(localRoot,data,{keys=DATA_FEED_KEYS}={}){
 try{
  const filename=path.join(localRoot,'community-radar-feed.json');
  if((await fs.stat(filename)).size>COMMUNITY_RADAR_MAX_MANIFEST+4*Math.ceil(COMMUNITY_RADAR_MAX_PACKED/3)+256)return null;
  const {envelope,asset}=JSON.parse(await fs.readFile(filename,'utf8'));
  const manifest=verifyCommunityRadarEnvelope(envelope,{keys});
  if(manifest.patch!==data.patch||typeof asset!=='string'||asset.length!==4*Math.ceil(manifest.file.bytes/3))return null;
  return await decodeCommunityRadarAsset(Buffer.from(asset,'base64'),manifest,data);
 }catch{return null;}
}
export function createCommunityRadarFeedSync({root,getData,fetcher=fetch,clock=()=>new Date().toISOString(),keys=DATA_FEED_KEYS,write=atomicJSON,onUpdate=()=>{},canActivate=()=>true}){
 const filename=path.join(root,'community-radar-feed.json'),context=createReferenceContext(getData),checks=new Map();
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
   const result=verified??await fetchCommunityRadarFeed(data,{fetcher,clock,keys});
   const current=()=>request.current()&&checks.get(patch)===attempt;
   if(!result||!current())return null;
   const allowActivation=()=>{
    if(!isFresh(result.manifest.publishedAt,Date.parse(clock())))throw activationExpired;
    if(!canActivate())throw activationDeferred;
    return true;
   };
   try{
    allowActivation();
    const {payload,envelope,asset}=result;
    await commitReferenceCache(filename,{envelope,asset:asset.toString('base64')},{
     write,current:()=>current()&&allowActivation(),commit:()=>{data.communityRadar=payload;},
    });
    attempt.at=Date.parse(clock());
    attempt.interval=12*3600000;
    onUpdate(payload);
    return payload;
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
