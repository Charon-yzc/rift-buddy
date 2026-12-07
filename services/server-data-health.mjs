import {ABILITIES_FEED_PATH,ABILITIES_FEED_MAX_MANIFEST,verifyAbilitiesEnvelope} from './abilities-feed.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {atomicJSON} from './data.mjs';
import {DATA_FEED_KEYS,validFeedPatch,verifyFeedEnvelope} from './data-feed.mjs';
import {GENERATION_MAX_MANIFEST,GENERATION_V3_MIN_BUILD_COVERAGE,GENERATION_V3_MIN_HEX_COVERAGE,GENERATION_V3_MIN_RANKINGS,compareGenerationVersions,verifyGenerationEnvelope} from './data-generation.mjs';
import {NATIONAL_FEED_PATH,verifyNationalEnvelope} from './national-feed.mjs';
import {HEX_RANKINGS_FEED_PATH,verifyHexRankingsEnvelope} from './hex-rankings-feed.mjs';
import {HEX_ITEMS_FEED_PATH,HEX_ITEMS_MAX_MANIFEST,verifyHexItemsEnvelope} from './hex-items-feed.mjs';
import {PAIRS_FEED_PATH,PAIRS_FEED_MAX_MANIFEST,validPairsCoverage,verifyPairsEnvelope} from './pairs-feed.mjs';
import {EXTRA_BUILDS_FEED_PATH,EXTRA_BUILDS_V2_FEED_PATH,EXTRA_BUILDS_V2_SCOPES,EXTRA_BUILDS_MAX_MANIFEST,validExtraBuildsScopes,verifyExtraBuildsEnvelope} from './extra-builds-feed.mjs';
import {verifyCommunityEnvelope} from './community-data.mjs';
import {COMMUNITY_RADAR_FEED_PATH,COMMUNITY_RADAR_MAX_MANIFEST,verifyCommunityRadarEnvelope} from './community-radar-feed.mjs';
import {BUILD_REGIONS,BUILD_TIERS,DEFAULT_BUILD_SOURCE} from '../src/core/build-source.mjs';
import {COMMUNITY_RADAR_SOURCES} from '../src/core/community-radar.mjs';
import {rankingKey} from '../src/core/rankings.mjs';

export const HEALTH_FEED_PATH='/health/v1/status.json';
export const HEALTH_MAX_AGE_HOURS=26;
export const HEALTH_MAX_BYTES=64*1024;
const hour=60*60*1000;
const roundStates=['running','ok','partial','failed'];
const coreChannels=['coreV3','coreV2','legacy'];
const sourceNames=new Map([
 ['OP.GG','OP.GG'],['https://ddragon.leagueoflegends.com','Data Dragon'],['https://raw.communitydragon.org','CommunityDragon'],
 ['https://game.gtimg.cn','Tencent Game Data'],['https://mlol.qt.qq.com','Tencent National Rankings'],
 ['https://mayhemmeta.com','Mayhem Meta'],['https://www.leagueoflegends.com','Riot Patch Notes'],
]);
const datasetSources={
 game:['Data Dragon','CommunityDragon','Tencent Game Data'],rankings:['OP.GG'],builds:['OP.GG'],
 'hex-builds':['OP.GG'],'hex-pools':['Mayhem Meta'],'patch-notes':['Riot Patch Notes'],
};
const exact=(value,fields)=>!!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===fields.length&&fields.every(key=>Object.hasOwn(value,key));
const timestamp=value=>{
 const time=value==null?NaN:new Date(value).getTime();
 return Number.isFinite(time)&&time>=0&&time<253402300800000?new Date(time).toISOString():null;
};
const validTime=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)&&!!timestamp(value);
const validVersion=value=>typeof value==='string'&&/^\d{1,4}(?:\.\d{1,4}){2,3}$/.test(value);
const sortedList=(values,valid)=>Array.isArray(values)&&Array.from(values).every((value,index)=>valid(value)&&(index===0||values[index-1]<value));
const invalid=()=>Error('Invalid server health document');
const emptyChannel=()=>({present:false,version:null,patch:null,publishedAt:null,checkedAt:null,coverage:null});

function validCoverage(value,patch){
 if(!exact(value,['schema','rankings','builds','hex'])||value.schema!==1)return false;
 const rankings=new Set(BUILD_REGIONS.flatMap(region=>BUILD_TIERS.map(tier=>rankingKey(patch,{region:region.id,tier:tier.id}))));
 const build=new RegExp('^[A-Za-z][A-Za-z0-9]+:(?:top|jungle|mid|bottom|support):global:emerald_plus:'+patch.replace('.','\\.')+'$');
 const rules=[['rankings',rankings.size,id=>rankings.has(id)],['builds',5000,id=>build.test(id)],['hex',1000,id=>/^[A-Za-z][A-Za-z0-9]+$/.test(id)]];
 for(const [name,max,validKey] of rules){
  const row=value[name];
  if(!exact(row,['expected','collected','missing'])||!Number.isSafeInteger(row.expected)||row.expected<1||row.expected>max||!Number.isSafeInteger(row.collected)||row.collected<1||!sortedList(row.missing,id=>typeof id==='string'&&validKey(id))||row.collected+row.missing.length!==row.expected)return false;
 }
 return value.rankings.expected===rankings.size&&value.rankings.collected>=GENERATION_V3_MIN_RANKINGS&&!value.rankings.missing.includes(rankingKey(patch,DEFAULT_BUILD_SOURCE))&&value.builds.collected/value.builds.expected>=GENERATION_V3_MIN_BUILD_COVERAGE&&value.hex.collected/value.hex.expected>=GENERATION_V3_MIN_HEX_COVERAGE;
}

export function validateServerDataHealth(doc){
 if(!exact(doc,['schema','generatedAt','overall','version','patch','round','channels','parserDrift'])||doc.schema!==1||!validTime(doc.generatedAt)||!['ok','degraded','stale','blocked'].includes(doc.overall)||doc.version!==null&&!validVersion(doc.version)||doc.patch!==null&&!validFeedPatch(doc.patch))throw invalid();
 const {round,channels,parserDrift}=doc;
 const validChannelCoverage=(name,channel)=>{
  if(name==='pairs')return validPairsCoverage(channel.coverage);
  if(name==='buildsExtra')return validExtraBuildsScopes(channel.coverage)&&channel.coverage.every(scope=>validTime(scope.checkedAt));
  if(name==='buildsExtraV2')return validExtraBuildsScopes(channel.coverage,{allowed:EXTRA_BUILDS_V2_SCOPES})&&channel.coverage.every(scope=>validTime(scope.checkedAt));
  if(name==='hexItems')return exact(channel.coverage,['heroesWithStats','totalHeroes'])&&Number.isSafeInteger(channel.coverage.totalHeroes)&&channel.coverage.totalHeroes>=1&&Number.isSafeInteger(channel.coverage.heroesWithStats)&&channel.coverage.heroesWithStats>=1&&channel.coverage.heroesWithStats<=channel.coverage.totalHeroes;
  if(name==='communityRadar'){
   if(!exact(channel.coverage,['playsCount','sourceCounts']))return false;
   const {playsCount,sourceCounts}=channel.coverage;
   if(!Number.isSafeInteger(playsCount)||playsCount<1||playsCount>280||!sourceCounts||typeof sourceCounts!=='object')return false;
   const prototype=Object.getPrototypeOf(sourceCounts);
   if(prototype!==Object.prototype&&prototype!==null)return false;
   let total=0;
   for(const [source,count] of Object.entries(sourceCounts)){
    if(!COMMUNITY_RADAR_SOURCES.includes(source)||!Number.isSafeInteger(count)||count<1||count>playsCount)return false;
    total+=count;
   }
   return total===playsCount;
  }
  return validCoverage(channel.coverage,channel.patch);
 };
 if(!exact(round,['state','startedAt','checkedAt','limited','publishableV3','blockedSources'])||!roundStates.includes(round.state)||![round.startedAt,round.checkedAt].every(time=>time===null||validTime(time))||typeof round.limited!=='boolean'||typeof round.publishableV3!=='boolean'||!sortedList(round.blockedSources,source=>[...sourceNames.values()].includes(source)))throw invalid();
 if(!channels||typeof channels!=='object'||Array.isArray(channels)||!['coreV3','coreV2','national'].every(name=>Object.hasOwn(channels,name)))throw invalid();
 for(const [name,channel] of Object.entries(channels)){
  if(!/^[a-z][a-zA-Z0-9]{0,31}$/.test(name)||!exact(channel,Object.keys(emptyChannel()))||typeof channel.present!=='boolean')throw invalid();
  if(!channel.present){
   if(Object.entries(channel).some(([key,value])=>key!=='present'&&value!==null))throw invalid();
  }else if(!validFeedPatch(channel.patch)||channel.version!==null&&!validVersion(channel.version)||!validTime(channel.publishedAt)||channel.checkedAt!==null&&!validTime(channel.checkedAt)||((name==='coreV3'||name==='communityRadar'||channel.coverage!==null)&&!validChannelCoverage(name,channel)))throw invalid();
 }
 if(!exact(parserDrift,['detected','datasets'])||!sortedList(parserDrift.datasets,name=>Object.hasOwn(datasetSources,name))||parserDrift.detected!==!!parserDrift.datasets.length)throw invalid();
 return doc;
}

async function readManifest(publicRoot,relative,limit,verify){
 try{
  const parts=relative.split('/'),filename=path.join(publicRoot,...parts);
  let dir=publicRoot;
  for(const part of parts.slice(0,-1)){dir=path.join(dir,part);if(!(await fs.lstat(dir)).isDirectory())return null;}
  const stat=await fs.lstat(filename);if(!stat.isFile()||stat.size>limit)return null;
  const bytes=await fs.readFile(filename);if(bytes.length>limit)return null;
  return verify(JSON.parse(bytes));
 }catch{return null;}
}
function channelSummary(manifest){
 if(!manifest||!validFeedPatch(manifest.patch)||!timestamp(manifest.publishedAt))return emptyChannel();
 return {present:true,version:validVersion(manifest.version)?manifest.version:null,patch:manifest.patch,publishedAt:timestamp(manifest.publishedAt),checkedAt:timestamp(manifest.checkedAt),coverage:manifest.coverage??null};
}
async function readLegacy(publicRoot,keys){
 const folder=path.join(publicRoot,'v1','patches');
 const entries=await fs.readdir(folder,{withFileTypes:true}).catch(()=>[]);
 const patches=entries.filter(entry=>entry.isDirectory()&&validFeedPatch(entry.name)).map(entry=>entry.name).sort((a,b)=>compareGenerationVersions(b+'.0',a+'.0'));
 for(const patch of patches){
  const manifest=await readManifest(publicRoot,`v1/patches/${patch}/latest.json`,64*1024,envelope=>verifyFeedEnvelope(envelope,{keys}));
  if(manifest?.patch===patch)return channelSummary({...manifest,version:null,coverage:null});
 }
 return null;
}

export async function buildServerDataHealth({status,publicRoot,keys=DATA_FEED_KEYS,clock=Date.now}){
 const generatedAt=timestamp(clock());if(!generatedAt)throw invalid();
 const core=(schema)=>readManifest(publicRoot,`v${schema}/latest.json`,GENERATION_MAX_MANIFEST,envelope=>{
  const manifest=verifyGenerationEnvelope(envelope,{keys});return manifest.schema===schema?manifest:null;
 });
 const [v3,v2,national,community,communityRadar,hexRankings,hexItems,pairs,buildsExtra,buildsExtraV2,abilities,legacy]=await Promise.all([
  core(3),core(2),readManifest(publicRoot,NATIONAL_FEED_PATH.slice(1),1000000,envelope=>verifyNationalEnvelope(envelope,undefined,{keys})),
  readManifest(publicRoot,'community/v1/latest.json',64*1024,envelope=>verifyCommunityEnvelope(envelope,{keys})),
  readManifest(publicRoot,COMMUNITY_RADAR_FEED_PATH.slice(1),COMMUNITY_RADAR_MAX_MANIFEST,envelope=>verifyCommunityRadarEnvelope(envelope,{keys})),
  readManifest(publicRoot,HEX_RANKINGS_FEED_PATH.slice(1),1_000_000,envelope=>verifyHexRankingsEnvelope(envelope,undefined,{keys})),
  readManifest(publicRoot,HEX_ITEMS_FEED_PATH.slice(1),HEX_ITEMS_MAX_MANIFEST,envelope=>verifyHexItemsEnvelope(envelope,{keys})),
  readManifest(publicRoot,PAIRS_FEED_PATH.slice(1),PAIRS_FEED_MAX_MANIFEST,envelope=>verifyPairsEnvelope(envelope,{keys})),
  readManifest(publicRoot,EXTRA_BUILDS_FEED_PATH.slice(1),EXTRA_BUILDS_MAX_MANIFEST,envelope=>verifyExtraBuildsEnvelope(envelope,{keys})),
  readManifest(publicRoot,EXTRA_BUILDS_V2_FEED_PATH.slice(1),EXTRA_BUILDS_MAX_MANIFEST,envelope=>verifyExtraBuildsEnvelope(envelope,{keys})),
  readManifest(publicRoot,ABILITIES_FEED_PATH.slice(1),ABILITIES_FEED_MAX_MANIFEST,envelope=>verifyAbilitiesEnvelope(envelope,{keys})),readLegacy(publicRoot,keys),
 ]);
 const channels={coreV3:channelSummary(v3),coreV2:channelSummary(v2),national:channelSummary(national&&{patch:national.patch,publishedAt:national.publishedAt})};
 if(community)channels.community=channelSummary({...community,checkedAt:null,coverage:null});
 if(communityRadar)channels.communityRadar=channelSummary({...communityRadar,coverage:{playsCount:communityRadar.playsCount,sourceCounts:communityRadar.sourceCounts}});
 if(hexRankings)channels.hexRankings=channelSummary({...hexRankings,coverage:null});
 if(hexItems)channels.hexItems=channelSummary({...hexItems,coverage:{heroesWithStats:hexItems.heroesWithStats,totalHeroes:hexItems.totalHeroes}});
 if(pairs)channels.pairs=channelSummary(pairs);
 if(buildsExtra)channels.buildsExtra=channelSummary({...buildsExtra,coverage:buildsExtra.scopes.map(scope=>({...scope,checkedAt:timestamp(scope.checkedAt)}))});
 if(buildsExtraV2)channels.buildsExtraV2=channelSummary({...buildsExtraV2,coverage:buildsExtraV2.scopes.map(scope=>({...scope,checkedAt:timestamp(scope.checkedAt)}))});
 if(abilities)channels.abilities=channelSummary(abilities);
 if(legacy)channels.legacy=legacy;
 const blockedKeys=Object.keys(status?.network?.blocked||{}),blockedSources=blockedKeys.map(key=>sourceNames.get(key)).filter(Boolean).sort();
 const round={state:roundStates.includes(status?.state)?status.state:'failed',startedAt:timestamp(status?.startedAt),checkedAt:timestamp(status?.checkedAt),limited:status?.limited===true,publishableV3:status?.publishableV3===true,blockedSources};
 const datasets=Object.keys(datasetSources).filter(name=>{
  const dataset=status?.datasets?.[name];
  return (dataset?.failed>0||dataset?.errors?.length>0)&&!dataset.interruption&&!datasetSources[name].some(source=>blockedSources.includes(source));
 }).sort();
 const published=coreChannels.map(name=>channels[name]).filter(channel=>channel?.present);
 const freshest=Math.max(...published.map(channel=>Date.parse(channel.checkedAt||channel.publishedAt)));
 const interrupted=['SOURCE_PAUSED','ROUND_LIMIT'].includes(status?.interruption)||Object.values(status?.datasets||{}).some(dataset=>['SOURCE_PAUSED','ROUND_LIMIT'].includes(dataset?.interruption));
 let overall='ok';
 if(blockedKeys.length||interrupted)overall='blocked';
 else if(published.length&&Date.parse(generatedAt)-freshest>HEALTH_MAX_AGE_HOURS*hour)overall='stale';
 else if(round.state!=='ok'||round.limited||datasets.length||!published.length)overall='degraded';
 const patch=validFeedPatch(status?.patch)?status.patch:published[0]?.patch??channels.national.patch;
 const version=validVersion(status?.version)?status.version:published.find(channel=>channel.patch===patch&&channel.version)?.version??null;
 return validateServerDataHealth({schema:1,generatedAt,overall,version,patch,round,channels,parserDrift:{detected:!!datasets.length,datasets}});
}

export async function writeServerDataHealth(options){
 const doc=await buildServerDataHealth(options),root=path.resolve(options.publicRoot);
 await fs.mkdir(root,{recursive:true,mode:0o755});
 if(!(await fs.lstat(root)).isDirectory())throw invalid();
 for(const folder of [path.join(root,'health'),path.join(root,'health','v1')]){
  await fs.mkdir(folder,{recursive:true,mode:0o755});
  if(!(await fs.lstat(folder)).isDirectory())throw invalid();
  await fs.chmod(folder,0o755);
 }
 await atomicJSON(path.join(root,HEALTH_FEED_PATH.slice(1)),doc,{mode:0o644});
 return doc;
}
