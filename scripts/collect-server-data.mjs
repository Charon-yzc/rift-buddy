import path from 'node:path';
import fs from 'node:fs/promises';
import {parseArgs} from 'node:util';
import {collectServerData} from '../services/server-data-collector.mjs';
import {DATA_FEED_KEYS} from '../services/data-feed.mjs';
import {publishServerData,readServerDataSigningKey} from '../services/server-data-publish.mjs';
import {loadServerData} from '../services/server-data-store.mjs';
import {publishNationalFeed} from '../services/national-feed-publish.mjs';
import {publishHexRankingsFeed} from '../services/hex-rankings-publish.mjs';
import {publishHexItemsFeed} from '../services/hex-items-publish.mjs';
import {writeServerDataHealth} from '../services/server-data-health.mjs';

const {values}=parseArgs({options:{root:{type:'string'},seed:{type:'string'},'max-champions':{type:'string'},'public-root':{type:'string'},key:{type:'string'},'key-id':{type:'string',default:'data-20261014'},'legacy-only':{type:'boolean'},'national-rankings':{type:'boolean'}}});
if(!values.root||!values.seed)throw Error('用法：node scripts/collect-server-data.mjs --root <候选保存目录> --seed <基线资料目录>');
const root=path.resolve(values.root),seedRoot=path.resolve(values.seed),maxChampions=values['max-champions']===undefined?null:Number(values['max-champions']);
if(root===seedRoot||root.startsWith(seedRoot+path.sep)||seedRoot.startsWith(root+path.sep))throw Error('候选目录与基线目录不能重叠');
if(!!values['public-root']!==!!values.key)throw Error('签名发布需同时指定 --public-root 与 --key');
const keyId=values['key-id'];
if(!Object.hasOwn(DATA_FEED_KEYS,keyId))throw Error('未知的资料签名密钥标识');
if(values.key)await readServerDataSigningKey(values.key,DATA_FEED_KEYS[keyId]);
let phase='';
const status=await collectServerData({root,seedRoot,maxChampions,collectHexPools:true,onProgress:value=>{
 const next=Object.entries(value.datasets).find(([,state])=>state.state==='running')?.[0]||value.state;
 if(next!==phase){console.log(JSON.stringify({phase:next,requests:value.network.requests,bytes:value.network.bytes}));phase=next;}
}});
console.log(JSON.stringify(status));
// Nonzero status makes partial collection visible to systemd without removing
// a valid candidate produced by the other sources in this round.
process.exitCode=status.state==='ok'?0:status.state==='partial'?2:1;
try{
 if(values['public-root']&&(status.state==='ok'||status.state==='partial'&&status.publishableV3&&!values['legacy-only'])){
 const published=await publishServerData({root,publicRoot:values['public-root'],keyFile:values.key,keyId,expectedPublicKey:DATA_FEED_KEYS[keyId],generations:!values['legacy-only']});
 console.log(JSON.stringify({published:published.changed||!!published.generationV3?.changed,release:published.manifest.release,patch:published.manifest.patch,...(published.generation?{generation:{changed:published.generation.changed,refreshed:published.generation.refreshed,version:published.generation.manifest.version,release:published.generation.manifest.release}}:{}),...(published.generationV3?{generationV3:{changed:published.generationV3.changed,refreshed:published.generationV3.refreshed,version:published.generationV3.manifest.version,release:published.generationV3.manifest.release}}:{})}));
 }
 if(values['public-root']&&values.key&&maxChampions===null){
  try{
   const current=await loadServerData(root);
   if(current){
    const hexRankings=await publishHexRankingsFeed({data:current.bundle.game,hexBuilds:current.bundle['hex-builds'].entries,publicRoot:values['public-root'],keyFile:values.key,keyId});
    console.log(JSON.stringify({hexRankings}));
    try{
     const hexItemsFile=JSON.parse(await fs.readFile(path.join(root,'hex-items.json'),'utf8'));
     if(hexItemsFile?.patch===current.bundle.game.patch&&hexItemsFile.champions){
      const hexItems=await publishHexItemsFeed({champions:hexItemsFile.champions,data:current.bundle.game,publicRoot:values['public-root'],keyFile:values.key,keyId});
      console.log(JSON.stringify({hexItems:hexItems.skipped?hexItems:{patch:hexItems.patch,heroesWithStats:hexItems.heroesWithStats,totalHeroes:hexItems.totalHeroes,release:hexItems.release}}));
     }
    }catch(error){if(error?.code!=='ENOENT')(console.error||console.log)(JSON.stringify({hexItemsError:String(error?.message||error).slice(0,240)}));}
   }
  }catch(error){(console.error||console.log)(JSON.stringify({hexRankingsError:String(error?.message||error).slice(0,240)}));}
 }
 if(values['national-rankings']&&values['public-root']&&maxChampions===null){
 try{const current=await loadServerData(root);if(!current)throw Error('缺少已验证基础资料');const national=await publishNationalFeed({data:current.bundle.game,publicRoot:values['public-root'],keyFile:values.key,keyId});console.log(JSON.stringify({nationalRankings:national}));}
 catch(error){console.error(JSON.stringify({nationalRankingsError:String(error.message||'国服资料发布失败').slice(0,240),retainedPrevious:true}));if(!process.exitCode)process.exitCode=2;}
 }
}finally{
 if(values['public-root']&&values.key){
  try{
   await writeServerDataHealth({status,publicRoot:values['public-root']});
  }catch(error){(console.error||console.log)(JSON.stringify({healthError:String(error?.message||error).slice(0,240)}));}
 }
}
