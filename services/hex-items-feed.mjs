import fs from 'node:fs/promises';
import path from 'node:path';
import {verify} from 'node:crypto';
import {atomicJSON} from './data.mjs';
import {DATA_FEED_KEYS,decodeFeedFile,feedHash,resolveFeedPublicKey,validFeedPatch} from './data-feed.mjs';
import {downloadSignedFeed} from './signed-feed-download.mjs';
import {commitReferenceCache,createReferenceContext} from './reference-cache-write.mjs';

export const HEX_ITEMS_FEED_PATH='/hex-items/v1/latest.json';
export const HEX_ITEMS_MAX_MANIFEST=64*1024;
export const HEX_ITEMS_MAX_PACKED=2*1024*1024;
export const HEX_ITEMS_MAX_RAW=8*1024*1024;
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const bounded=(value,min,max)=>Number.isSafeInteger(value)&&value>=min&&value<=max;
const validRate=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=100;
const dated=value=>typeof value==='string'&&Number.isFinite(Date.parse(value));

export function hexItemsFeedRelease({patch,heroesWithStats,totalHeroes,file}){
 return feedHash(JSON.stringify({patch,heroesWithStats,totalHeroes,file}));
}
export function validateHexItemsManifest(manifest){
 if(manifest?.schema!==1||manifest.kind!=='hex-items'||manifest.provider!=='Mayhem:Meta'||!validFeedPatch(manifest.patch)||!dated(manifest.publishedAt)||!bounded(manifest.sequence,1,Number.MAX_SAFE_INTEGER))throw Error('Invalid hex items manifest');
 const {heroesWithStats,totalHeroes,file}=manifest;
 if(!bounded(totalHeroes,1,1000)||!bounded(heroesWithStats,1,totalHeroes)||!hash(file?.sha256)||!hash(file.rawSha256)||file.file!==file.sha256+'.json.gz'||!bounded(file.bytes,1,HEX_ITEMS_MAX_PACKED)||!bounded(file.rawBytes,1,HEX_ITEMS_MAX_RAW)||manifest.release!==hexItemsFeedRelease(manifest))throw Error('Invalid hex items manifest metadata');
 return manifest;
}
export function verifyHexItemsEnvelope(envelope,{keys=DATA_FEED_KEYS}={}){
 const {keyId,payload,signature}=envelope||{};
 if(typeof keyId!=='string'||!Object.hasOwn(keys,keyId)||typeof payload!=='string'||payload.length>HEX_ITEMS_MAX_MANIFEST||typeof signature!=='string'||!/^[A-Za-z0-9+/]{86}==$/.test(signature))throw Error('Invalid hex items signature format');
 const bytes=Buffer.from(payload,'base64'),sig=Buffer.from(signature,'base64'),key=resolveFeedPublicKey(keys[keyId]);
 if(bytes.toString('base64')!==payload||sig.toString('base64')!==signature||key.asymmetricKeyType!=='ed25519'||!verify(null,bytes,key,sig))throw Error('Invalid hex items signature');
 return validateHexItemsManifest(JSON.parse(bytes));
}
export function validHexItemStatsEntry(entry,hero,patch){
 if(!entry||entry.champion!==hero||entry.patch!==patch||entry.source!=='Mayhem:Meta'||!dated(entry.fetchedAt)||typeof entry.sourceUrl!=='string'||!/^https:\/\/mayhemmeta\.com\/champions\/[a-z0-9-]{1,50}\?patch=\d{2}\.\d{1,2}$/.test(entry.sourceUrl))return false;
 if(!Array.isArray(entry.firstItems)||entry.firstItems.length>8||!Array.isArray(entry.coreBuilds)||entry.coreBuilds.length>10||(!entry.firstItems.length&&!entry.coreBuilds.length))return false;
 for(const r of entry.firstItems){
  if(!r||!bounded(r.id,1,1000000)||!bounded(r.games,1,1e9)||!validRate(r.winRate)||!validRate(r.pickRate)||!validRate(r.baselineWinRate))return false;
 }
 for(const r of entry.coreBuilds){
  if(!r||!Array.isArray(r.items)||r.items.length<2||r.items.length>3||r.items.some(id=>!bounded(id,1,1000000))||new Set(r.items).size!==r.items.length||!bounded(r.games,1,1e9)||!validRate(r.winRate)||!validRate(r.pickRate)||!validRate(r.baselineWinRate))return false;
 }
 return true;
}
export function validateHexItemsPayload(payload,data){
 if(payload?.schema!==1||payload.kind!=='hex-items'||payload.provider!=='Mayhem:Meta'||!validFeedPatch(payload.patch)||!dated(payload.publishedAt)||!payload.champions||typeof payload.champions!=='object'||Array.isArray(payload.champions))throw Error('Invalid hex items payload');
 if(data&&payload.patch!==data.patch)throw Error('Hex items patch mismatch');
 const known=data?new Set(data.champions.map(c=>c.id)):null;
 const keys=Object.keys(payload.champions);
 if(!keys.length||keys.length>1000)throw Error('Invalid hex items champion count');
 for(const [hero,entry] of Object.entries(payload.champions)){
  if(known&&!known.has(hero))throw Error('Unknown champion in hex items');
  if(!validHexItemStatsEntry(entry,hero,payload.patch))throw Error('Invalid hex items entry for '+hero);
 }
 return payload;
}
export async function decodeHexItemsAsset(bytes,manifest,data){
 validateHexItemsManifest(manifest);
 const payload=validateHexItemsPayload(await decodeFeedFile(bytes,manifest.file,{maxRawBytes:HEX_ITEMS_MAX_RAW,maxPackedBytes:HEX_ITEMS_MAX_PACKED}),data);
 if(payload.patch!==manifest.patch||Object.keys(payload.champions).length!==manifest.heroesWithStats)throw Error('Hex items asset does not match manifest');
 return payload;
}
function isFresh(publishedAt,now){
 const age=now-Date.parse(publishedAt);
 return Number.isFinite(age)&&age>=-5*60_000&&age<=36*3_600_000;
}

export async function fetchHexItemsFeed(data,{fetcher=fetch,clock=()=>new Date().toISOString(),keys=DATA_FEED_KEYS}={}){
 const download=async(relative,limit)=>{
  try{return await downloadSignedFeed(relative,{fetcher,limit,label:'海克斯出装统计'});}
  catch(error){
   if(error?.status===404||error?.status===410||error?.status>=500&&error.status<600||error?.name==='TimeoutError'||error instanceof TypeError)return null;
   throw error;
  }
 };
 const bytes=await download(HEX_ITEMS_FEED_PATH,HEX_ITEMS_MAX_MANIFEST);
 if(!bytes)return null;
 const envelope=JSON.parse(bytes),manifest=verifyHexItemsEnvelope(envelope,{keys});
 if(manifest.patch!==data.patch)return null;
 if(!isFresh(manifest.publishedAt,Date.parse(clock())))throw Error('Hex items manifest is outside its freshness window');
 const asset=await download('/hex-items/v1/assets/'+manifest.file.file,HEX_ITEMS_MAX_PACKED);
 if(!asset)return null;
 return {manifest,envelope,asset,payload:await decodeHexItemsAsset(asset,manifest,data)};
}
export async function loadCachedHexItemsFeed(localRoot,data,{keys=DATA_FEED_KEYS}={}){
 try{
  const filename=path.join(localRoot,'hex-items-feed.json');
  if((await fs.stat(filename)).size>HEX_ITEMS_MAX_MANIFEST+4*Math.ceil(HEX_ITEMS_MAX_PACKED/3)+256)return null;
  const {envelope,asset}=JSON.parse(await fs.readFile(filename,'utf8'));
  const manifest=verifyHexItemsEnvelope(envelope,{keys});
  if(manifest.patch!==data.patch||typeof asset!=='string'||asset.length!==4*Math.ceil(manifest.file.bytes/3))return null;
  return await decodeHexItemsAsset(Buffer.from(asset,'base64'),manifest,data);
 }catch{return null;}
}
export function createHexItemsFeedSync({root,getData,fetcher=fetch,clock=()=>new Date().toISOString(),keys=DATA_FEED_KEYS,write=atomicJSON,onUpdate=()=>{},canActivate=()=>true}){
 const filename=path.join(root,'hex-items-feed.json'),context=createReferenceContext(getData),checks=new Map();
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
   const result=verified??await fetchHexItemsFeed(data,{fetcher,clock,keys});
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
     write,current:()=>current()&&allowActivation(),commit:()=>{data.hexItemStats=payload;},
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
