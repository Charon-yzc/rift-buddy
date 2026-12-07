import fs from 'node:fs/promises';
import path from 'node:path';
import {verify} from 'node:crypto';
import {atomicJSON} from './data.mjs';
import {DATA_FEED_KEYS,decodeFeedFile,feedHash,resolveFeedPublicKey,validFeedPatch} from './data-feed.mjs';
import {downloadSignedFeed} from './signed-feed-download.mjs';
import {commitReferenceCache,createReferenceContext} from './reference-cache-write.mjs';
import {validAbilityReference} from '../src/core/abilities.mjs';

export const ABILITIES_FEED_PATH='/abilities/v1/latest.json';
export const ABILITIES_FEED_MAX_MANIFEST=64*1024;
export const ABILITIES_FEED_MAX_PACKED=4*1024*1024;
export const ABILITIES_FEED_MAX_RAW=20*1024*1024;
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const bounded=(value,max)=>Number.isSafeInteger(value)&&value>=1&&value<=max;
const defaultClock=()=>new Date().toISOString();
const matchesGame=(manifest,data)=>manifest.version===data.version&&manifest.patch===data.patch;

export function abilitiesFeedRelease({version,patch,champions,file}){
 return feedHash(JSON.stringify({version,patch,champions,file}));
}

export function validateAbilitiesManifest(manifest){
 if(manifest?.schema!==1||manifest.kind!=='abilities'||!validFeedPatch(manifest.patch)||
    typeof manifest.version!=='string'||!/^\d+\.\d+\.\d{1,4}$/.test(manifest.version)||
    manifest.version.split('.').slice(0,2).join('.')!==manifest.patch||
    typeof manifest.publishedAt!=='string'||!Number.isFinite(Date.parse(manifest.publishedAt))||
    !bounded(manifest.sequence,Number.MAX_SAFE_INTEGER)||!bounded(manifest.champions,Number.MAX_SAFE_INTEGER)){
  throw Error('Invalid abilities manifest');
 }
 const {file}=manifest;
 if(!hash(file?.sha256)||!hash(file.rawSha256)||file.file!==file.sha256+'.json.gz'||
    !bounded(file.bytes,ABILITIES_FEED_MAX_PACKED)||!bounded(file.rawBytes,ABILITIES_FEED_MAX_RAW)||
    manifest.release!==abilitiesFeedRelease(manifest)){
  throw Error('Invalid abilities manifest metadata');
 }
 return manifest;
}

export function verifyAbilitiesEnvelope(envelope,{keys=DATA_FEED_KEYS}={}){
 const {keyId,payload,signature}=envelope||{};
 if(typeof keyId!=='string'||!Object.hasOwn(keys,keyId)||typeof payload!=='string'||payload.length>ABILITIES_FEED_MAX_MANIFEST||
    typeof signature!=='string'||!/^[A-Za-z0-9+/]{86}==$/.test(signature))throw Error('Invalid abilities signature format');
 const bytes=Buffer.from(payload,'base64'),sig=Buffer.from(signature,'base64'),key=resolveFeedPublicKey(keys[keyId]);
 if(bytes.toString('base64')!==payload||sig.toString('base64')!==signature||
    key.asymmetricKeyType!=='ed25519'||!verify(null,bytes,key,sig))throw Error('Invalid abilities signature');
 return validateAbilitiesManifest(JSON.parse(bytes));
}

export async function decodeAbilitiesAsset(bytes,manifest,data){
 validateAbilitiesManifest(manifest);
 const reference=await decodeFeedFile(bytes,manifest.file,{maxRawBytes:ABILITIES_FEED_MAX_RAW});
 if(!matchesGame(manifest,data)||!validAbilityReference(reference,data)||!matchesGame(reference,data)||
    reference.champions.length!==manifest.champions)throw Error('Abilities asset does not match the current game and manifest');
 return reference;
}

function isFresh(publishedAt,now){
 // Version-matched releases can remain current indefinitely.
 return !(Date.parse(publishedAt)-now>5*60_000);
}

export async function fetchAbilitiesFeed(data,{fetcher=fetch,clock=defaultClock,keys=DATA_FEED_KEYS}={}){
 async function download(relative,limit){
  try{return await downloadSignedFeed(relative,{fetcher,limit,label:'技能资料'});}
  catch(error){
   if(error?.status===404||error?.status===410||error?.status>=500&&error.status<600||
      error?.name==='TimeoutError'||error instanceof TypeError)return null;
   throw error;
  }
 }
 const bytes=await download(ABILITIES_FEED_PATH,ABILITIES_FEED_MAX_MANIFEST);
 if(!bytes)return null;
 const envelope=JSON.parse(bytes),manifest=verifyAbilitiesEnvelope(envelope,{keys});
 if(!matchesGame(manifest,data))return null;
 if(!isFresh(manifest.publishedAt,Date.parse(clock())))throw Error('Abilities manifest publication time is in the future');
 const asset=await download('/abilities/v1/assets/'+manifest.file.file,ABILITIES_FEED_MAX_PACKED);
 if(!asset)return null;
 return {manifest,envelope,asset,reference:await decodeAbilitiesAsset(asset,manifest,data)};
}

export async function loadCachedAbilitiesFeed(localRoot,data,{keys=DATA_FEED_KEYS}={}){
 try{
  const filename=path.join(localRoot,'abilities-feed.json');
  if((await fs.stat(filename)).size>ABILITIES_FEED_MAX_MANIFEST+4*Math.ceil(ABILITIES_FEED_MAX_PACKED/3)+256)return null;
  const {envelope,asset}=JSON.parse(await fs.readFile(filename));
  const manifest=verifyAbilitiesEnvelope(envelope,{keys});
  if(!matchesGame(manifest,data)||typeof asset!=='string'||asset.length!==4*Math.ceil(manifest.file.bytes/3))return null;
  return await decodeAbilitiesAsset(Buffer.from(asset,'base64'),manifest,data);
 }catch{return null;}
}

export function createAbilitiesFeedSync({root,getData,fetcher=fetch,clock=defaultClock,keys=DATA_FEED_KEYS,write=atomicJSON,onUpdate=()=>{},canActivate=()=>true}){
 const filename=path.join(root,'abilities-feed.json'),context=createReferenceContext(getData),checks=new Map();
 const activationDeferred=Error('当前阶段暂缓启用资料');
 const activationExpired=Error('资料候选时间已失效');
 let candidate=null;
 async function check({force=false,pendingOnly=false}={}){
  const request=context(),{data}=request,{version}=data;
  if(data.abilityReference?.version===version){candidate=null;return null;}
  const now=Date.parse(clock());
  let previous=checks.get(version);
  if(previous?.key===request.key&&previous.inFlight)return previous.inFlight;
  if(candidate?.key!==request.key)candidate=null;
  if(candidate&&!isFresh(candidate.result.manifest.publishedAt,now)){
   candidate=null;
   checks.delete(version);
   previous=null;
  }
  if(candidate){
   if(!canActivate())return null;
  }else if(pendingOnly||!force&&previous&&now-previous.at<previous.interval)return null;
  const verified=candidate?.result;
  candidate=null;
  const attempt={key:request.key,at:now,interval:15*60000,inFlight:null};
  checks.set(version,attempt);
  attempt.inFlight=(async()=>{
   const result=verified??await fetchAbilitiesFeed(data,{fetcher,clock,keys});
   const current=()=>request.current()&&checks.get(version)===attempt&&data.abilityReference?.version!==version;
   if(!result||!current())return null;
   const allowActivation=()=>{
    if(!isFresh(result.manifest.publishedAt,Date.parse(clock())))throw activationExpired;
    if(!canActivate())throw activationDeferred;
    return true;
   };
   try{
    allowActivation();
    const {reference,envelope,asset}=result;
    await commitReferenceCache(filename,{envelope,asset:asset.toString('base64')},{
     write,current:()=>current()&&allowActivation(),commit:()=>{data.abilityReference=reference;},
    });
    attempt.at=Date.parse(clock());
    attempt.interval=12*3600000;
    onUpdate();
    return reference;
   }catch(error){
    if(error!==activationDeferred&&error!==activationExpired)throw error;
    if(current()){
     if(error===activationDeferred)candidate={key:request.key,result};
     else checks.delete(version);
    }
    return null;
   }
  })();
  try{return await attempt.inFlight;}finally{attempt.inFlight=null;}
 }
 return {check,flushPending:()=>check({pendingOnly:true})};
}
