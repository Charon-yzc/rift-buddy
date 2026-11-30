import {createPublicKey,verify} from 'node:crypto';
import path from 'node:path';
import {atomicJSON} from './data.mjs';
import {DATA_FEED_KEYS,decodeFeedFile,feedHash,validFeedPatch} from './data-feed.mjs';
import {downloadSignedFeed} from './signed-feed-download.mjs';
import {mergePairStatistics} from './pair-statistics-cache.mjs';
import {commitReferenceCache,createReferenceContext} from './reference-cache-write.mjs';
import {requireBuildSource} from '../src/core/build-source.mjs';
import {validatePairStatistics} from '../src/core/pair-statistics.mjs';

export const PAIRS_FEED_PATH='/pairs/v1/latest.json';
export const PAIRS_FEED_MAX_MANIFEST=64*1024;
export const PAIRS_FEED_MAX_PACKED=4*1024*1024;
export const PAIRS_FEED_MAX_RAW=16*1024*1024;
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const bounded=(value,min,max)=>Number.isSafeInteger(value)&&value>=min&&value<=max;
export function pairsFeedRelease({region,tier,patch,coverage,file}){
 return feedHash(JSON.stringify({region,tier,patch,coverage,file}));
}
export function validPairsCoverage(coverage){
 return !!coverage&&bounded(coverage.expected,1,Number.MAX_SAFE_INTEGER)&&bounded(coverage.collected,1,Math.min(1000,coverage.expected))&&coverage.missingCount===coverage.expected-coverage.collected;
}
export function validatePairsManifest(manifest){
 if(manifest?.schema!==1||manifest.kind!=='pair-statistics'||manifest.provider!=='OP.GG'||!validFeedPatch(manifest.patch)||typeof manifest.publishedAt!=='string'||!Number.isFinite(Date.parse(manifest.publishedAt))||!bounded(manifest.sequence,1,Number.MAX_SAFE_INTEGER))throw Error('Invalid pair statistics manifest');
 if(typeof manifest.region!=='string'||typeof manifest.tier!=='string')throw Error('Invalid pair statistics scope');
 requireBuildSource(manifest);
 const {coverage,file}=manifest;
 if(!validPairsCoverage(coverage)||!hash(file?.sha256)||!hash(file.rawSha256)||file.file!==file.sha256+'.json.gz'||!bounded(file.bytes,1,PAIRS_FEED_MAX_PACKED)||!bounded(file.rawBytes,1,PAIRS_FEED_MAX_RAW)||manifest.release!==pairsFeedRelease(manifest))throw Error('Invalid pair statistics manifest metadata');
 return manifest;
}
export function verifyPairsEnvelope(envelope,{keys=DATA_FEED_KEYS}={}){
 const {keyId,payload,signature}=envelope||{};
 if(typeof keyId!=='string'||!Object.hasOwn(keys,keyId)||typeof payload!=='string'||payload.length>PAIRS_FEED_MAX_MANIFEST||typeof signature!=='string'||!/^[A-Za-z0-9+/]{86}==$/.test(signature))throw Error('Invalid pair statistics signature format');
 const bytes=Buffer.from(payload,'base64'),sig=Buffer.from(signature,'base64'),key=createPublicKey(keys[keyId]);
 if(bytes.toString('base64')!==payload||sig.toString('base64')!==signature||key.asymmetricKeyType!=='ed25519'||!verify(null,bytes,key,sig))throw Error('Invalid pair statistics signature');
 return validatePairsManifest(JSON.parse(bytes));
}
export async function decodePairsAsset(bytes,manifest,data){
 validatePairsManifest(manifest);
 const snapshot=validatePairStatistics(await decodeFeedFile(bytes,manifest.file),data.champions);
 if(snapshot.patch!==manifest.patch||snapshot.region!==manifest.region||snapshot.tier!==manifest.tier||snapshot.entries.length!==manifest.coverage.collected)throw Error('Pair statistics asset does not match its manifest');
 return snapshot;
}
export async function fetchPairsFeed(data,{fetcher=fetch,clock=()=>new Date().toISOString(),keys=DATA_FEED_KEYS}={}){
 const download=async(relative,limit)=>{
  try{return await downloadSignedFeed(relative,{fetcher,limit,label:'同队统计'});}
  catch(error){
   if(error?.status===404||error?.status===410||error?.status>=500&&error.status<600||error?.name==='TimeoutError'||error instanceof TypeError)return null;
   throw error;
  }
 };
 const bytes=await download(PAIRS_FEED_PATH,PAIRS_FEED_MAX_MANIFEST);
 if(!bytes)return null;
 const envelope=JSON.parse(bytes),manifest=verifyPairsEnvelope(envelope,{keys});
 if(manifest.patch!==data.patch)return null;
 const age=Date.parse(clock())-Date.parse(manifest.publishedAt);
 if(!Number.isFinite(age)||age< -5*60000||age>36*3600000)throw Error('Pair statistics manifest is outside its freshness window');
 const packed=await download('/pairs/v1/assets/'+manifest.file.file,PAIRS_FEED_MAX_PACKED);
 if(!packed)return null;
 return {manifest,envelope,snapshot:await decodePairsAsset(packed,manifest,data)};
}
export function createPairsFeedSync({root,getData,fetcher=fetch,clock=()=>new Date().toISOString(),keys=DATA_FEED_KEYS,write=atomicJSON,onUpdate=()=>{}}){
 const filename=path.join(root,'pair-statistics-cache.json'),context=createReferenceContext(getData);
 const checks=new Map();
 return {
  async check({force=false}={}){
   const request=context(),{data,patch}=request,now=Date.parse(clock()),previous=checks.get(patch);
   if(previous?.key===request.key&&previous.pending)return previous.pending;
   if(!force&&previous&&now-previous.at<(previous.interval??12*3600000))return null;
   const check={key:request.key,at:now,interval:15*60000,pending:null};
   checks.set(patch,check);
   check.pending=(async()=>{
    const result=await fetchPairsFeed(data,{fetcher,clock,keys});
    if(!result||!request.current())return null;
    check.interval=12*3600000;
    const prior=data.pairStatistics,existing=prior?.snapshots||(prior?[prior]:[]);
    const next=mergePairStatistics([...existing,result.snapshot],data);
    await commitReferenceCache(filename,{schema:1,snapshots:next.snapshots},{
     write,current:()=>request.current()&&data.pairStatistics===prior,
     commit:()=>{data.pairStatistics=next;},
    });
    onUpdate();
    return next;
   })();
   try{return await check.pending;}finally{check.pending=null;}
  },
 };
}
