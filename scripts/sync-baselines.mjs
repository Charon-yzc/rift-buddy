import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {atomicJSON} from '../services/data.mjs';
import {DATA_FEED_ORIGIN,DATA_FEED_KEYS} from '../services/data-feed.mjs';
import {GENERATION_MAX_MANIFEST,decodeGenerationAssets,verifyGenerationEnvelope} from '../services/data-generation.mjs';
import {NATIONAL_FEED_PATH,validateNationalFeed,verifyNationalEnvelope} from '../services/national-feed.mjs';
import {PAIRS_FEED_PATH,PAIRS_FEED_MAX_MANIFEST,decodePairsAsset,verifyPairsEnvelope} from '../services/pairs-feed.mjs';
import {ABILITIES_FEED_PATH,ABILITIES_FEED_MAX_MANIFEST,decodeAbilitiesAsset,verifyAbilitiesEnvelope} from '../services/abilities-feed.mjs';

async function download(url,fetcher,limit,{optional=false,missing=false}={}){
 const response=await fetcher(url.href,{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(20_000)});
 if(response.status!==200){
  await response.body?.cancel();
  if(optional||missing&&[404,410].includes(response.status))return null;
  throw Error(`HTTP ${response.status} for ${url.pathname}`);
 }
 const reader=response.body.getReader(),chunks=[];
 let size=0;
 try{
  while(true){
   const {done,value}=await reader.read();
   if(done)return Buffer.concat(chunks,size);
   size+=value.byteLength;
   if(size>limit)throw Error(`Response exceeds size limit for ${url.pathname}`);
   chunks.push(value);
  }
 }finally{
  await reader.cancel().catch(()=>{});
  reader.releaseLock();
 }
}

export async function syncBaselines({
 dataDir='data',origin=DATA_FEED_ORIGIN,dryRun=false,fetcher=fetch,keys=DATA_FEED_KEYS,clock=Date.now,
}={}){
 const base=new URL(origin);
 if(!['http:','https:'].includes(base.protocol)||base.username||base.password)throw Error('Invalid data feed origin');
 const get=(relative,limit,options)=>download(new URL(relative,base),fetcher,limit,options);
 const checkDate=(...dates)=>{
  if(dates.some(date=>Date.parse(date)>new Date(clock()).getTime()+300_000))throw Error('Feed timestamp is in the future');
 };
 let protocol=3;
 let latest=await get('/v3/latest.json',GENERATION_MAX_MANIFEST,{missing:true});
 if(!latest){
  protocol=2;
  latest=await get('/v2/latest.json',GENERATION_MAX_MANIFEST);
 }
 const manifest=verifyGenerationEnvelope(JSON.parse(latest),{keys});
 if(manifest.schema!==protocol)throw Error('Generation manifest does not match its endpoint');
 checkDate(manifest.publishedAt,manifest.checkedAt);
 const assets=Object.fromEntries(await Promise.all(Object.values(manifest.files).map(async file=>[
  file.sha256,await get(`/v${protocol}/assets/${file.file}`,file.bytes),
 ])));
 const bundle=await decodeGenerationAssets(manifest,assets);
 const {game}=bundle,{patch,version}=game;
 const files=new Map(Object.entries(bundle).map(([name,value])=>[name+'.json',value]));
 const skipped=[];
 if(game.patchNotes)files.set('patch-notes.json',game.patchNotes);
 else skipped.push('patch-notes.json');

 const nationalBytes=await get(NATIONAL_FEED_PATH,1_000_000,{optional:true});
 if(nationalBytes!==null){
  const national=JSON.parse(nationalBytes);
  const payload=verifyNationalEnvelope(national,undefined,{keys});
  if(payload.patch===patch){
   checkDate(payload.publishedAt);
   validateNationalFeed(payload,game);
   files.set('national-feed.json',national);
  }
 }
 if(!files.has('national-feed.json'))skipped.push('national-feed.json');

 for(const feed of [
  {endpoint:PAIRS_FEED_PATH,limit:PAIRS_FEED_MAX_MANIFEST,name:'pair-statistics.json',
   verify:verifyPairsEnvelope,matches:doc=>doc.patch===patch,decode:decodePairsAsset},
  {endpoint:ABILITIES_FEED_PATH,limit:ABILITIES_FEED_MAX_MANIFEST,name:'abilities.json',
   verify:verifyAbilitiesEnvelope,matches:doc=>doc.version===version,decode:decodeAbilitiesAsset},
 ]){
  const bytes=await get(feed.endpoint,feed.limit,{optional:true});
  if(bytes!==null){
   const doc=feed.verify(JSON.parse(bytes),{keys});
   if(feed.matches(doc)){
    checkDate(doc.publishedAt);
    const asset=await get(new URL('./assets/'+doc.file.file,new URL(feed.endpoint,base)).pathname,doc.file.bytes,{optional:true});
    if(asset!==null)files.set(feed.name,await feed.decode(asset,doc,game));
   }
  }
  if(!files.has(feed.name))skipped.push(feed.name);
 }

 // Finish validation before replacing any local baseline, including on dry runs.
 if(!dryRun)for(const [name,value] of files)await atomicJSON(path.join(dataDir,name),value);
 return {dryRun,protocol,version,patch,updated:[...files.keys()],skipped};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const {values}=parseArgs({options:{
   origin:{type:'string'},'data-dir':{type:'string'},'dry-run':{type:'boolean'},json:{type:'boolean'},
  }});
  const result=await syncBaselines({dataDir:values['data-dir'],origin:values.origin,dryRun:values['dry-run']});
  console.log(JSON.stringify(result,null,values.json?0:2));
 }catch(error){
  console.error(error.message);
  process.exitCode=1;
 }
}
