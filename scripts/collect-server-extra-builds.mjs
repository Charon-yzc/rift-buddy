import fs from 'node:fs/promises';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {loadServerData} from '../services/server-data-store.mjs';
import {collectServerExtraBuilds} from '../services/server-extra-builds-collector.mjs';
import {publishExtraBuildsFeed} from '../services/extra-builds-publish.mjs';
import {EXTRA_BUILDS_FEED_PATH,EXTRA_BUILDS_V2_FEED_PATH,EXTRA_BUILDS_MAX_MANIFEST,EXTRA_BUILDS_SCOPES,EXTRA_BUILDS_V2_SCOPES,decodeExtraBuildsAsset,verifyExtraBuildsEnvelope} from '../services/extra-builds-feed.mjs';
import {writeServerDataHealth} from '../services/server-data-health.mjs';
import {sameBuildSource} from '../src/core/build-source.mjs';

const {values}=parseArgs({options:{root:{type:'string'},'public-root':{type:'string'},key:{type:'string'},scope:{type:'string'}}});
if(!values.root||!values['public-root']||!values.key)throw Error('Usage: node scripts/collect-server-extra-builds.mjs --root <candidate directory> --public-root <public directory> --key <signing key> [--scope kr:emerald_plus|global:diamond_plus|kr:diamond_plus|global:gold_plus|kr:gold_plus]');
const explicitScope=EXTRA_BUILDS_V2_SCOPES.find(scope=>scope.region+':'+scope.tier===values.scope);
if(values.scope!==undefined&&!explicitScope)throw Error('Unsupported extra builds scope');
const root=path.resolve(values.root),publicRoot=path.resolve(values['public-root']);

async function readExisting(game){
 for(const feedPath of [EXTRA_BUILDS_V2_FEED_PATH,EXTRA_BUILDS_FEED_PATH]){
  const filename=path.join(publicRoot,feedPath.slice(1));
  let stat;
  try{stat=await fs.lstat(filename);}catch(error){if(error.code==='ENOENT')continue;throw error;}
  if(!stat.isFile()||stat.size>EXTRA_BUILDS_MAX_MANIFEST)throw Error('Invalid existing extra builds manifest');
  const manifest=verifyExtraBuildsEnvelope(JSON.parse(await fs.readFile(filename)));
  if(manifest.patch!==game.patch)continue;
  const asset=path.join(path.dirname(filename),'assets',manifest.file.file);
  const assetStat=await fs.lstat(asset);
  if(!assetStat.isFile()||assetStat.size!==manifest.file.bytes)throw Error('Invalid existing extra builds asset');
  const entries=await decodeExtraBuildsAsset(await fs.readFile(asset),manifest,game);
  return {entries,scopes:manifest.scopes};
 }
 return null;
}

try{
 const candidate=await loadServerData(root);
 if(!candidate)throw Error('No verified server data candidate');
 const {game,rankings}=candidate.bundle;
 const prior=await readExisting(game);
 const previousScope=scope=>prior?.scopes.find(previous=>sameBuildSource(previous,scope));
 const checkedAt=scope=>Date.parse(previousScope(scope)?.checkedAt)||0;
 const scope=explicitScope||[...EXTRA_BUILDS_V2_SCOPES].sort((a,b)=>checkedAt(a)-checkedAt(b))[0];
 const {entries,...summary}=await collectServerExtraBuilds({game,rankings:rankings.entries,existingEntries:prior?.entries,scope});
 let release=null,releaseV2=null;
 if(summary.publishable){
  const scopesV2=EXTRA_BUILDS_V2_SCOPES.flatMap(candidate=>{
   if(sameBuildSource(candidate,scope))return [summary.coverage];
   const previous=previousScope(candidate);
   if(!previous)return [];
   const collected=Object.values(entries).filter(ref=>sameBuildSource(ref,candidate)).length;
   return collected?[{...previous,collected,missingCount:previous.expected-collected}]:[];
  });
  releaseV2=(await publishExtraBuildsFeed({entries,scopes:scopesV2,data:game,publicRoot,keyFile:values.key,schema:2})).release;
  // Project the 2-scope subset to v1 for backward compatibility with v1.0.5/v1.0.6 clients.
  const scopesV1=scopesV2.filter(s=>EXTRA_BUILDS_SCOPES.some(allowed=>sameBuildSource(s,allowed)));
  if(scopesV1.length){
   const entriesV1=Object.fromEntries(Object.entries(entries).filter(([,ref])=>scopesV1.some(s=>sameBuildSource(ref,s))));
   release=(await publishExtraBuildsFeed({entries:entriesV1,scopes:scopesV1,data:game,publicRoot,keyFile:values.key,schema:1})).release;
  }
 }
 console.log(JSON.stringify({...summary,release,releaseV2}));
}finally{
 await (async()=>{
  const status=await fs.readFile(path.join(root,'status.json'),'utf8').then(JSON.parse).catch(()=>null);
  await writeServerDataHealth({status,publicRoot});
 })().catch(error=>console.warn(JSON.stringify({healthError:error.message})));
}
