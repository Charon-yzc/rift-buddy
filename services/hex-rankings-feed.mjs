import {verify} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {atomicJSON} from './data.mjs';
import {DATA_FEED_KEYS,resolveFeedPublicKey} from './data-feed.mjs';
import {downloadSignedFeed} from './signed-feed-download.mjs';
import {commitReferenceCache,createReferenceContext} from './reference-cache-write.mjs';
import {validateHexRankings} from '../src/core/hex-rankings.mjs';

export const HEX_RANKINGS_FEED_PATH='/hex-rankings/v1/latest.json';
const CACHE_FILE='hex-rankings-feed.json';
const CHECK_INTERVAL=12*60*60*1000;
const RETRY_INTERVAL=15*60*1000;

export function verifyHexRankingsEnvelope(envelope,data,{keys=DATA_FEED_KEYS}={}){
 if(!envelope||typeof envelope.payload!=='string'||envelope.payload.length>900000||typeof envelope.signature!=='string'||!Object.hasOwn(keys,envelope.keyId)||!/^[A-Za-z0-9+/]{86}==$/.test(envelope.signature))throw Error('海克斯榜单资料签名格式无效');
 const bytes=Buffer.from(envelope.payload,'base64'),signature=Buffer.from(envelope.signature,'base64');
 const key=resolveFeedPublicKey(keys[envelope.keyId]);
 if(bytes.toString('base64')!==envelope.payload||signature.toString('base64')!==envelope.signature||key.asymmetricKeyType!=='ed25519'||!verify(null,bytes,key,signature))throw Error('海克斯榜单资料签名校验失败');
 const payload=JSON.parse(bytes);
 return data===undefined?validateHexRankings(payload):validateHexRankings(payload,data);
}

function isFresh(publishedAt,now){
 const age=now-Date.parse(publishedAt);
 return Number.isFinite(age)&&age>=-5*60_000&&age<=26*3_600_000;
}

export async function fetchHexRankingsFeed(data,{fetcher=fetch,clock=()=>new Date().toISOString(),keys=DATA_FEED_KEYS}={}){
 let bytes;
 try{bytes=await downloadSignedFeed(HEX_RANKINGS_FEED_PATH,{fetcher,timeout:12000,limit:1_000_000,label:'海克斯榜单资料'});}
 catch(error){if(error?.status===404||error?.status===410||error?.status>=500||error?.name==='TimeoutError'||error instanceof TypeError)return null;throw error;}
 const envelope=JSON.parse(bytes.toString('utf8'));
 const authenticated=verifyHexRankingsEnvelope(envelope,undefined,{keys});
 if(authenticated.patch!==data.patch)return null;
 const payload=validateHexRankings(authenticated,data);
 if(!isFresh(payload.publishedAt,Date.parse(clock())))throw Error('海克斯榜单资料时间无效或已超过更新周期，请保留缓存并稍后刷新');
 return {payload,envelope};
}

export async function loadCachedHexRankings(localRoot,data,{keys=DATA_FEED_KEYS}={}){
 try{
  const envelope=JSON.parse(await fs.readFile(path.join(localRoot,CACHE_FILE),'utf8'));
  return verifyHexRankingsEnvelope(envelope,data,{keys});
 }catch{return null;}
}

export function createHexRankingsCache({root,getData,fetcher=fetch,clock=()=>new Date().toISOString(),keys=DATA_FEED_KEYS,write=atomicJSON,onUpdate=()=>{},canActivate=()=>true}){
 const filename=path.join(root,CACHE_FILE),context=createReferenceContext(getData),checks=new Map();
 const activationDeferred=Error('当前阶段暂缓启用资料');
 const activationExpired=Error('资料候选时间已失效');
 let candidate=null;
 async function check({force=false,pendingOnly=false}={}){
  const request=context(),{data,patch}=request,now=Date.parse(clock());
  let previous=checks.get(patch);
  if(previous?.key===request.key&&previous.inFlight)return previous.inFlight;
  if(candidate?.key!==request.key)candidate=null;
  if(candidate&&!isFresh(candidate.result.payload.publishedAt,now)){
   candidate=null;
   checks.delete(patch);
   previous=null;
  }
  if(candidate){
   if(!canActivate())return null;
  }else if(pendingOnly||!force&&previous&&now-previous.at<previous.interval)return null;
  const verified=candidate?.result;
  candidate=null;
  const attempt={key:request.key,at:now,interval:RETRY_INTERVAL,inFlight:null};
  checks.set(patch,attempt);
  attempt.inFlight=(async()=>{
   const result=verified??await fetchHexRankingsFeed(data,{fetcher,clock,keys});
   const current=()=>request.current()&&checks.get(patch)===attempt;
   if(!result||!current())return null;
   const allowActivation=()=>{
    if(!isFresh(result.payload.publishedAt,Date.parse(clock())))throw activationExpired;
    if(!canActivate())throw activationDeferred;
    return true;
   };
   try{
    allowActivation();
    const {payload,envelope}=result;
    await commitReferenceCache(filename,envelope,{
     write,current:()=>current()&&allowActivation(),
     commit:()=>{data.hexRankings=payload;data.hexRankingsSource='signed';},
    });
    attempt.at=Date.parse(clock());
    attempt.interval=CHECK_INTERVAL;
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
