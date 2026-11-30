import fs from 'node:fs/promises';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {loadServerData} from '../services/server-data-store.mjs';
import {createServerDataFetch} from '../services/server-data-fetch.mjs';
import {collectAbilityReference} from '../services/server-abilities-collector.mjs';
import {ABILITIES_FEED_PATH,ABILITIES_FEED_MAX_MANIFEST,verifyAbilitiesEnvelope} from '../services/abilities-feed.mjs';
import {publishAbilitiesFeed} from '../services/abilities-feed-publish.mjs';
import {writeServerDataHealth} from '../services/server-data-health.mjs';

const {values}=parseArgs({options:{root:{type:'string'},'public-root':{type:'string'},key:{type:'string'},force:{type:'boolean'}}});
if(!values.root||!values['public-root']||!values.key)throw Error('Usage: node scripts/collect-server-abilities.mjs --root <candidate directory> --public-root <public directory> --key <signing key> [--force]');
const root=path.resolve(values.root),publicRoot=path.resolve(values['public-root']);

async function main(){
 const candidate=await loadServerData(root);
 if(!candidate)throw Error('No verified server data candidate');
 const {game}=candidate.bundle;
 if(!values.force){
  const filename=path.join(publicRoot,ABILITIES_FEED_PATH.slice(1));
  const stat=await fs.lstat(filename).catch(error=>{
   if(error.code!=='ENOENT')throw error;
   return null;
  });
  if(stat){
   if(!stat.isFile()||stat.size>ABILITIES_FEED_MAX_MANIFEST)throw Error('Invalid existing abilities manifest');
   const prior=verifyAbilitiesEnvelope(JSON.parse(await fs.readFile(filename)));
   if(prior.version===game.version){
    console.log(JSON.stringify({skipped:true,reason:'up-to-date',version:game.version}));
    return;
   }
  }
 }

 try{
  const {fetcher}=createServerDataFetch({maxRequests:500,maxBytes:512*1024*1024,durationMs:30*60*1000});
  const {reference,warnings,autoFixedIcons}=await collectAbilityReference({game,fetcher});
  const {release}=await publishAbilitiesFeed({reference,data:game,publicRoot,keyFile:values.key});
  console.log(JSON.stringify({version:reference.version,champions:reference.champions.length,warnings,autoFixedIcons,release}));
 }finally{
  await (async()=>{
   const status=await fs.readFile(path.join(root,'status.json'),'utf8').then(JSON.parse).catch(()=>null);
   await writeServerDataHealth({status,publicRoot});
  })().catch(error=>console.warn(JSON.stringify({healthError:error.message})));
 }
}

await main();
