import {createPublicKey,verify} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {atomicJSON} from './data.mjs';
import {DATA_FEED_KEYS} from './data-feed.mjs';
import {downloadSignedFeed} from './signed-feed-download.mjs';
import {validateHexRankings} from '../src/core/hex-rankings.mjs';

export const HEX_RANKINGS_FEED_PATH='/hex-rankings/v1/latest.json';
const CACHE_FILE='hex-rankings-feed.json';
const CHECK_INTERVAL=12*60*60*1000;
const RETRY_INTERVAL=15*60*1000;

export function verifyHexRankingsEnvelope(envelope,data,{keys=DATA_FEED_KEYS}={}){
 if(!envelope||typeof envelope.payload!=='string'||envelope.payload.length>900000||typeof envelope.signature!=='string'||!Object.hasOwn(keys,envelope.keyId)||!/^[A-Za-z0-9+/]{86}==$/.test(envelope.signature))throw Error('海克斯榜单资料签名格式无效');
 const bytes=Buffer.from(envelope.payload,'base64'),signature=Buffer.from(envelope.signature,'base64');
 const key=createPublicKey(keys[envelope.keyId]);
 if(bytes.toString('base64')!==envelope.payload||signature.toString('base64')!==envelope.signature||key.asymmetricKeyType!=='ed25519'||!verify(null,bytes,key,signature))throw Error('海克斯榜单资料签名校验失败');
 const payload=JSON.parse(bytes);
 return data===undefined?validateHexRankings(payload):validateHexRankings(payload,data);
}

export async function fetchHexRankingsFeed(data,{fetcher=fetch,clock=()=>new Date().toISOString(),keys=DATA_FEED_KEYS}={}){
 let bytes;
 try{bytes=await downloadSignedFeed(HEX_RANKINGS_FEED_PATH,{fetcher,timeout:12000,limit:1_000_000,label:'海克斯榜单资料'});}
 catch(error){if(error?.status===404||error?.status===410||error?.status>=500||error?.name==='TimeoutError'||error instanceof TypeError)return null;throw error;}
 const envelope=JSON.parse(bytes.toString('utf8'));
 const authenticated=verifyHexRankingsEnvelope(envelope,undefined,{keys});
 if(authenticated.patch!==data.patch)return null;
 const payload=validateHexRankings(authenticated,data),age=Date.parse(clock())-Date.parse(payload.publishedAt);
 if(!Number.isFinite(age)||age<-5*60000||age>26*3600000)throw Error('海克斯榜单资料时间无效或已超过更新周期，请保留缓存并稍后刷新');
 return {payload,envelope};
}

export async function loadCachedHexRankings(localRoot,data,{keys=DATA_FEED_KEYS}={}){
 try{
  const envelope=JSON.parse(await fs.readFile(path.join(localRoot,CACHE_FILE),'utf8'));
  return verifyHexRankingsEnvelope(envelope,data,{keys});
 }catch{return null;}
}

export function createHexRankingsCache({root,getData,fetcher=fetch,clock=()=>new Date().toISOString(),keys=DATA_FEED_KEYS,write=atomicJSON,onUpdate=()=>{}}){
 const filename=path.join(root,CACHE_FILE),checks=new Map();
 let pendingWrite=Promise.resolve();
 return {
  async check({force=false}={}){
   const data=getData(),patch=data.patch,now=Date.parse(clock()),previous=checks.get(patch);
   if(previous?.pending)return previous.pending;
   if(!force&&previous&&now-previous.at<(previous.interval??CHECK_INTERVAL))return null;
   const check={at:now,interval:RETRY_INTERVAL,pending:null};
   checks.set(patch,check);
   try{
    check.pending=(async()=>{
     const result=await fetchHexRankingsFeed(data,{fetcher,clock,keys});
     if(!result)return null;
     check.interval=CHECK_INTERVAL;
     const commit=pendingWrite.then(async()=>{
      const current=getData();
      if(current.patch!==patch)return null;
      const {payload,envelope}=result;
      validateHexRankings(payload,current);
      await write(filename,envelope);
      const active=getData();
      if(active.patch!==patch)return null;
      if(active!==current)validateHexRankings(payload,active);
      active.hexRankings=payload;
      active.hexRankingsSource='signed';
      onUpdate(payload);
      return payload;
     });
     pendingWrite=commit.catch(()=>null);
     return commit;
    })();
    return await check.pending;
   }finally{check.pending=null;}
  }
 };
}
