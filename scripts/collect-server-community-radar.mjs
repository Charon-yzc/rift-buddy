import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {loadServerData} from '../services/server-data-store.mjs';
import {collectCommunityCandidates,LIVE_COMMUNITY_SOURCES,readCommunityIntake} from '../services/community-collectors.mjs';
import {publishCommunityRadarFeed} from '../services/community-radar-publish.mjs';
import {HEX_ITEMS_FEED_PATH,HEX_ITEMS_MAX_MANIFEST,decodeHexItemsAsset,verifyHexItemsEnvelope} from '../services/hex-items-feed.mjs';
import {writeServerDataHealth} from '../services/server-data-health.mjs';
import {buildEntityIndex,extractCommunityEntities} from '../src/core/community-extractor.mjs';
import {buildCommunityRadar} from '../src/core/community-radar.mjs';
import {verifyTranscriptHexCandidates} from '../src/core/transcript-playstyles.mjs';

export function prepareCuratedCommunityCandidates(posts,data,options){
 const index=buildEntityIndex(data);
 const roster=new Set(data.champions.map(champion=>champion.id));
 return posts.flatMap(post=>{
  const entities=extractCommunityEntities(post,index,data);
  if(!entities)return [];
  const spokenAugments=Array.isArray(post.augmentIds)?post.augmentIds:[];
  const spokenItems=Array.isArray(post.itemIds)?post.itemIds:[];
  if(post.mode!=='hex'||typeof post.hero!=='string'||!roster.has(post.hero)||(!spokenAugments.length&&!spokenItems.length)){
   return [{...post,...entities}];
  }
  // Keep explicit old-patch evidence from either the transcript or metadata.
  const patchMention=[post.patchMention,entities.patchMention].find(mention=>
   mention?.normalized&&mention.normalized!==data.patch)??post.patchMention??entities.patchMention;
  // Carry post.summary through for the radar to clean after verifying the build.
  const candidate={
   ...post,...entities,mode:'hex',hero:post.hero,kind:post.kind??entities.kind,patchMention,
   augmentIds:[...new Set([...spokenAugments,...entities.augmentIds])].slice(0,6),
   itemIds:[...new Set([...spokenItems,...entities.itemIds])].slice(0,6),
  };
  return verifyTranscriptHexCandidates([candidate],data,options).hexPlays.length?[candidate]:[];
 });
}

async function readHexItemStats(data,publicRoot){
 const filename=path.join(publicRoot,HEX_ITEMS_FEED_PATH.slice(1));
 let stat;
 try{stat=await fs.lstat(filename);}catch(error){if(error.code==='ENOENT')return null;throw error;}
 if(!stat.isFile()||stat.size>HEX_ITEMS_MAX_MANIFEST)throw Error('Invalid existing Hex items manifest');
 const bytes=await fs.readFile(filename);
 if(bytes.length>HEX_ITEMS_MAX_MANIFEST)throw Error('Invalid existing Hex items manifest');
 const manifest=verifyHexItemsEnvelope(JSON.parse(bytes));
 if(manifest.patch!==data.patch)return null;
 const asset=path.join(path.dirname(filename),'assets',manifest.file.file);
 const assetStat=await fs.lstat(asset);
 if(!assetStat.isFile()||assetStat.size!==manifest.file.bytes)throw Error('Invalid existing Hex items asset');
 return decodeHexItemsAsset(await fs.readFile(asset),manifest,data);
}

async function main(){
 const {values}=parseArgs({options:{
  root:{type:'string'},'public-root':{type:'string'},key:{type:'string'},intake:{type:'string'},sources:{type:'string'},
 }});
 if(!values.root||!values['public-root']||!values.key)throw Error('Usage: node scripts/collect-server-community-radar.mjs --root <candidate directory> --public-root <public directory> --key <signing key> [--intake <file>] [--sources bilibili,youtube,expcarry,deeparam]');
 const root=path.resolve(values.root),publicRoot=path.resolve(values['public-root']);
 const sources=values.sources?.split(',').map(source=>source.trim())??LIVE_COMMUNITY_SOURCES;
 if(sources.some(source=>!LIVE_COMMUNITY_SOURCES.includes(source)))throw Error('Unsupported community radar source');

 try{
  const candidate=await loadServerData(root);
  if(!candidate)throw Error('No verified server data candidate');
  const {game,'hex-builds':hexBuilds}=candidate.bundle;
  const data={...game,hexBuilds:hexBuilds.entries};
  const hexItemStats=await readHexItemStats(data,publicRoot);
  const posts=await readCommunityIntake(values.intake??path.join(root,'community-intake.json'));
  const {candidates,stats:collectStats}=await collectCommunityCandidates({data,sources,intervalMs:1800});
  const now=Date.now(),publishedAt=new Date(now).toISOString();
  const curated=prepareCuratedCommunityCandidates(posts,data,{now});
  // Put curated builds first so equal evidence for the same video and hero keeps intake order.
  const radar=buildCommunityRadar({data,candidates:[...curated,...candidates],hexItemStats,now,publishedAt});
  const result=await publishCommunityRadarFeed({radar,data,publicRoot,keyFile:values.key});
  console.log(JSON.stringify({
   patch:radar.patch,playsCount:radar.plays.length,sourceCounts:radar.sourceCounts,
   collectStats,release:result.release??null,skipped:result.skipped===true,
  }));
 }finally{
  await (async()=>{
   const status=await fs.readFile(path.join(root,'status.json'),'utf8').then(JSON.parse).catch(()=>null);
   await writeServerDataHealth({status,publicRoot});
  })().catch(error=>console.warn(JSON.stringify({healthError:error.message})));
 }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
