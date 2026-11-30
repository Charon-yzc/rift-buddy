import fs from 'node:fs/promises';
import path from 'node:path';
import {createPublicKey,verify} from 'node:crypto';
import {atomicJSON} from './data.mjs';
import {DATA_FEED_KEYS,decodeFeedFile,feedHash,validFeedPatch} from './data-feed.mjs';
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
 const bytes=Buffer.from(payload,'base64'),sig=Buffer.from(signature,'base64'),key=createPublicKey(keys[keyId]);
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
 // Version-matched releases can remain current indefinitely.
 if(Date.parse(manifest.publishedAt)-Date.parse(clock())>5*60_000)throw Error('Abilities manifest publication time is in the future');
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

export function createAbilitiesFeedSync({root,getData,fetcher=fetch,clock=defaultClock,keys=DATA_FEED_KEYS,write=atomicJSON,onUpdate=()=>{}}){
 const filename=path.join(root,'abilities-feed.json'),context=createReferenceContext(getData),checks=new Map();
 return {
  async check({force=false}={}){
   const request=context(),{data}=request,{version}=data;
   if(data.abilityReference?.version===version)return null;
   const previous=checks.get(version),now=Date.parse(clock());
   if(previous?.key===request.key&&previous.pending)return previous.pending;
   if(!force&&previous&&now-previous.at<(previous.interval??12*3600000))return null;
   const check={key:request.key,at:now,interval:15*60000,pending:null};
   checks.set(version,check);
   check.pending=(async()=>{
    const result=await fetchAbilitiesFeed(data,{fetcher,clock,keys});
    const current=()=>request.current()&&checks.get(version)===check&&data.abilityReference?.version!==version;
    if(!result||!current())return null;
    check.interval=12*3600000;
    const {reference,envelope,asset}=result;
    await commitReferenceCache(filename,{envelope,asset:asset.toString('base64')},{
     write,current,commit:()=>{data.abilityReference=reference;},
    });
    onUpdate();
    return reference;
   })();
   try{return await check.pending;}finally{check.pending=null;}
  },
 };
}
