import fs from 'node:fs/promises';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {loadServerData} from '../services/server-data-store.mjs';
import {collectServerPairs} from '../services/server-pairs-collector.mjs';
import {publishPairsFeed} from '../services/pairs-feed-publish.mjs';
import {writeServerDataHealth} from '../services/server-data-health.mjs';

const {values}=parseArgs({options:{root:{type:'string'},'public-root':{type:'string'},key:{type:'string'}}});
if(!values.root||!values['public-root']||!values.key)throw Error('Usage: node scripts/collect-server-pairs.mjs --root <candidate directory> --public-root <public directory> --key <signing key>');
const root=path.resolve(values.root),publicRoot=path.resolve(values['public-root']);
try{
 const candidate=await loadServerData(root);
 if(!candidate)throw Error('No verified server data candidate');
 const {game,builds}=candidate.bundle;
 const {snapshot,...summary}=await collectServerPairs({game,builds});
 let release=null;
 if(summary.publishable)release=(await publishPairsFeed({snapshot,coverage:summary.coverage,data:game,publicRoot,keyFile:values.key})).release;
 console.log(JSON.stringify({...summary,release}));
}finally{
 await (async()=>{
  const status=await fs.readFile(path.join(root,'status.json'),'utf8').then(JSON.parse).catch(()=>null);
  await writeServerDataHealth({status,publicRoot});
 })().catch(error=>console.warn(JSON.stringify({healthError:error.message})));
}
