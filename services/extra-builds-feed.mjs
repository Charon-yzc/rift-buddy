import {createPublicKey,verify} from 'node:crypto';
import path from 'node:path';
import {atomicJSON} from './data.mjs';
import {DATA_FEED_KEYS,decodeFeedFile,feedHash,validFeedPatch} from './data-feed.mjs';
import {downloadSignedFeed} from './signed-feed-download.mjs';
import {commitReferenceCache,createReferenceContext} from './reference-cache-write.mjs';
import {buildSourceKey,collectBuildSources,preferBuildReference,projectBuildSources,sameBuildSource} from '../src/core/build-source.mjs';
import {validReference,validReferenceForUse} from '../src/core/builds.mjs';

export const EXTRA_BUILDS_FEED_PATH='/builds-extra/v1/latest.json';
export const EXTRA_BUILDS_SCOPES=Object.freeze([
 Object.freeze({region:'kr',tier:'emerald_plus'}),
 Object.freeze({region:'global',tier:'diamond_plus'}),
]);
export const EXTRA_BUILDS_MAX_MANIFEST=64*1024;
export const EXTRA_BUILDS_MAX_PACKED=8*1024*1024;
export const EXTRA_BUILDS_MAX_RAW=32*1024*1024;
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const bounded=(value,min,max)=>Number.isSafeInteger(value)&&value>=min&&value<=max;
const dated=value=>typeof value==='string'&&Number.isFinite(Date.parse(value));
const scopeKey=scope=>scope.region+':'+scope.tier;

export function extraBuildsFeedRelease({patch,scopes,file}){
 return feedHash(JSON.stringify({patch,scopes,file}));
}
export function validExtraBuildsScopes(scopes){
 return Array.isArray(scopes)&&scopes.length>0&&scopes.length<=EXTRA_BUILDS_SCOPES.length&&
  Array.from(scopes).every(scope=>EXTRA_BUILDS_SCOPES.some(allowed=>sameBuildSource(scope,allowed))&&
   bounded(scope.expected,1,Number.MAX_SAFE_INTEGER)&&bounded(scope.collected,1,scope.expected)&&
   scope.missingCount===scope.expected-scope.collected&&dated(scope.checkedAt))&&
  new Set(scopes.map(scopeKey)).size===scopes.length;
}
export function validateExtraBuildsManifest(manifest){
 if(manifest?.schema!==1||manifest.kind!=='extra-builds'||manifest.provider!=='OP.GG'||!validFeedPatch(manifest.patch)||!dated(manifest.publishedAt)||!bounded(manifest.sequence,1,Number.MAX_SAFE_INTEGER))throw Error('Invalid extra builds manifest');
 const {scopes,file}=manifest;
 if(!validExtraBuildsScopes(scopes)||!hash(file?.sha256)||!hash(file.rawSha256)||file.file!==file.sha256+'.json.gz'||!bounded(file.bytes,1,EXTRA_BUILDS_MAX_PACKED)||!bounded(file.rawBytes,1,EXTRA_BUILDS_MAX_RAW)||manifest.release!==extraBuildsFeedRelease(manifest))throw Error('Invalid extra builds manifest metadata');
 return manifest;
}
export function verifyExtraBuildsEnvelope(envelope,{keys=DATA_FEED_KEYS}={}){
 const {keyId,payload,signature}=envelope||{};
 if(typeof keyId!=='string'||!Object.hasOwn(keys,keyId)||typeof payload!=='string'||payload.length>EXTRA_BUILDS_MAX_MANIFEST||typeof signature!=='string'||!/^[A-Za-z0-9+/]{86}==$/.test(signature))throw Error('Invalid extra builds signature format');
 const bytes=Buffer.from(payload,'base64'),sig=Buffer.from(signature,'base64'),key=createPublicKey(keys[keyId]);
 if(bytes.toString('base64')!==payload||sig.toString('base64')!==signature||key.asymmetricKeyType!=='ed25519'||!verify(null,bytes,key,sig))throw Error('Invalid extra builds signature');
 return validateExtraBuildsManifest(JSON.parse(bytes));
}
export function validateExtraBuildsEntries(entries,{patch,scopes},data,{allowInvalidEquipment=false}={}){
 if(!validExtraBuildsScopes(scopes)||!entries||typeof entries!=='object'||Array.isArray(entries))throw Error('Invalid extra builds asset');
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
 const payload=await decodeFeedFile(bytes,manifest.file,{maxRawBytes:EXTRA_BUILDS_MAX_RAW});
 if(payload?.schema!==2)throw Error('Invalid extra builds asset schema');
 return validateExtraBuildsEntries(payload.entries,manifest,data,{allowInvalidEquipment});
}
export async function fetchExtraBuildsFeed(data,{fetcher=fetch,clock=()=>new Date().toISOString(),keys=DATA_FEED_KEYS}={}){
 const download=async(relative,limit)=>{
  try{return await downloadSignedFeed(relative,{fetcher,limit,label:'额外出装'});}
  catch(error){
   if(error?.status===404||error?.status===410||error?.status>=500&&error.status<600||error?.name==='TimeoutError'||error instanceof TypeError)return null;
   throw error;
  }
 };
 const bytes=await download(EXTRA_BUILDS_FEED_PATH,EXTRA_BUILDS_MAX_MANIFEST);
 if(!bytes)return null;
 const envelope=JSON.parse(bytes),manifest=verifyExtraBuildsEnvelope(envelope,{keys});
 if(manifest.patch!==data.patch)return null;
 const age=Date.parse(clock())-Date.parse(manifest.publishedAt);
 if(!Number.isFinite(age)||age< -5*60000||age>36*3600000)throw Error('Extra builds manifest is outside its freshness window');
 const packed=await download('/builds-extra/v1/assets/'+manifest.file.file,EXTRA_BUILDS_MAX_PACKED);
 if(!packed)return null;
 return {manifest,envelope,entries:await decodeExtraBuildsAsset(packed,manifest,data)};
}
export function createExtraBuildsFeedSync({root,getData,fetcher=fetch,clock=()=>new Date().toISOString(),keys=DATA_FEED_KEYS,write=atomicJSON,onUpdate=()=>{}}){
 const filename=path.join(root,'builds.json'),context=createReferenceContext(getData);
 const checks=new Map();
 return {
  async check({force=false}={}){
   const request=context(),{data,patch}=request,now=Date.parse(clock()),previous=checks.get(patch);
   if(previous?.key===request.key&&previous.pending)return previous.pending;
   if(!force&&previous&&now-previous.at<(previous.interval??12*3600000))return null;
   const check={key:request.key,at:now,interval:15*60000,pending:null};
   checks.set(patch,check);
   check.pending=(async()=>{
    const result=await fetchExtraBuildsFeed(data,{fetcher,clock,keys});
    if(!result||!request.current())return null;
    check.interval=12*3600000;
    const previousSources=data.buildSources,previousBuilds=data.builds,source=data.buildSource;
    const next=collectBuildSources(data);
    for(const [key,ref] of Object.entries(result.entries))if(preferBuildReference(ref,next[key]))next[key]=ref;
    const projected=projectBuildSources(next,source,patch);
    await commitReferenceCache(filename,{schema:2,entries:next},{
     write,current:()=>request.current()&&data.buildSources===previousSources&&data.builds===previousBuilds&&data.buildSource===source,
     commit:()=>{data.buildSources=next;data.builds=projected;},
    });
    onUpdate();
    return next;
   })();
   try{return await check.pending;}finally{check.pending=null;}
  },
 };
}
