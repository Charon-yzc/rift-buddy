import fs from 'node:fs/promises';
import path from 'node:path';
import {collectSnapshot,atomicJSON,loadSnapshot} from './data.mjs';
import {fetchRankings,loadRankings} from './rankings-cache.mjs';
import {fetchChampionBuild} from './build-sources.mjs';
import {fetchHexBuild} from './hex-sources.mjs';
import {loadBuildSources,loadHexBuilds} from './build-cache.mjs';
import {createServerDataFetch} from './server-data-fetch.mjs';
import {contentEqual,validateServerGame,validateServerData,loadServerData,stageServerData} from './server-data-store.mjs';
import {BUILD_REGIONS,BUILD_TIERS,DEFAULT_BUILD_SOURCE,buildSourceKey,sameBuildSource,preferBuildReference} from '../src/core/build-source.mjs';
import {validReference,validHexReference,compareBuildPatches} from '../src/core/builds.mjs';
import {rankingKey,validRankingReference} from '../src/core/rankings.mjs';
import {defaultBuildJobs} from '../src/core/default-build-jobs.mjs';
import {createGenerationRecipe,createGenerationCoverage,validateGenerationCoverage,GENERATION_COVERAGE_KEYS} from './data-generation.mjs';
import {fetchHexPoolIndex,fetchHexPoolEvidence,fetchHexPoolBundle} from './hex-pool-sources.mjs';
import {validHexPoolRecord,validHexAugmentStats,mergeHexPoolEvidence} from '../src/core/hex-pool-evidence.mjs';
import {fetchPatchNotes,loadPatchNotes} from './patch-notes.mjs';
import {preferredPatchNotes,validPatchNotes} from '../src/core/patch-notes.mjs';

const scopes=BUILD_REGIONS.flatMap(region=>BUILD_TIERS.map(tier=>({region:region.id,tier:tier.id})));
const counts=bundle=>Object.fromEntries(['rankings','builds','hex-builds'].map(name=>[name,Object.keys(bundle[name].entries).length]));
const errorText=error=>String(error?.message||error).replace(/[\r\n]/g,' ').slice(0,240);

export async function loadServerSeed(root){
 const game=await loadSnapshot(root);
 const notes=await loadPatchNotes(root,game);if(notes.patches.length)game.patchNotes=preferredPatchNotes(game,game.patchNotes,notes);
 const [rankings,builds,hex]=await Promise.all([loadRankings([root],game),loadBuildSources([root],game),loadHexBuilds([root],game)]);
 const bundle={game,rankings:{schema:1,entries:rankings},builds:{schema:2,entries:builds},'hex-builds':{schema:1,entries:hex}};
 validateServerData(bundle);return bundle;
}
export function pruneServerBuilds(entries,game,{currentOnly=false}={}){
 const heroes=new Map(game.champions.map(c=>[c.id,c]));
 const valid=[];let latestOlder=null;
 for(const [key,ref] of Object.entries(entries||{})){
  const hero=heroes.get(ref?.champion);
  if(!hero||!validReference(ref,hero,ref.role,game,{allowOlder:true})||key!==buildSourceKey(hero.id,ref.role,ref,ref.patch)||ref.scope!==undefined||ref.opponent!==undefined)continue;
  valid.push([key,ref]);
  if(compareBuildPatches(ref.patch,game.patch)<0&&(!latestOlder||compareBuildPatches(ref.patch,latestOlder)>0))latestOlder=ref.patch;
 }
 const keep=new Map();
 for(const [key,ref] of valid){
  if(ref.patch!==game.patch&&(currentOnly||ref.patch!==latestOlder))continue;
  const slot=`${ref.champion}:${ref.role}:${ref.region}:${ref.tier}`;
  const current=keep.get(slot);
  if(!current||preferBuildReference(ref,current[1]))keep.set(slot,[key,ref]);
 }
 return Object.fromEntries(keep.values());
}
function compatibleBundle(previous,game){
 const heroes=new Map(game.champions.map(c=>[c.id,c]));
 return {game,
  rankings:{schema:1,entries:Object.fromEntries(Object.entries(previous.rankings.entries).filter(([,ref])=>validRankingReference(ref,game)))},
  builds:{schema:2,entries:pruneServerBuilds(previous.builds.entries,game)},
  'hex-builds':{schema:1,entries:Object.fromEntries(Object.entries(previous['hex-builds'].entries).filter(([id,ref])=>heroes.has(id)&&validHexReference(ref,heroes.get(id),game,{allowOlder:true})))}};
}
export function serverBuildJobs(bundle,champions=bundle.game.champions){
 return defaultBuildJobs(bundle.game,bundle.rankings.entries,bundle.builds.entries,champions);
}
// Called under an OS-held flock by the deployment. The staged cache can retain
// usable prior entries; the signed v3 projection describes this round alone.
export async function collectServerData({root,seedRoot,clock=()=>new Date().toISOString(),network=createServerDataFetch(),
 providers={},maxChampions=null,collectHexPools=false,onProgress=()=>{}}){
 if(maxChampions!==null&&(!Number.isInteger(maxChampions)||maxChampions<1))throw Error('采集数量无效');
 const current=await loadServerData(root),previous=current?.bundle||await loadServerSeed(seedRoot);
 let priorStatus={};try{priorStatus=JSON.parse(await fs.readFile(path.join(root,'status.json'),'utf8'));}catch{}
 const status={schema:1,state:'running',startedAt:clock(),checkedAt:null,limited:maxChampions!==null,publishableV3:false,
  release:current?.pointer.release||null,previousRelease:current?.pointer.release||null,changed:false,datasets:{},network:network.stats()};
 const missingKeys={};
 const checkpoint=async()=>{status.network=network.stats();await atomicJSON(path.join(root,'status.json'),status);await onProgress(status);};
 const begin=(name,total)=>{
  const prior=priorStatus.datasets?.[name]||{};
  if(Object.hasOwn(GENERATION_COVERAGE_KEYS,name))missingKeys[name]=[];
  return status.datasets[name]={state:'running',total,checked:0,changed:0,failed:0,skipped:0,errors:[],
   ...(missingKeys[name]?{missingKeys:[]}:{}),
   checkedAt:null,lastCompleteAt:prior.lastCompleteAt||null,changedAt:prior.changedAt||null};
 };
 const fail=(state,key,error,{dataset,errorKey=key}={})=>{
  state.failed++;
  if(state.errors.length<12)state.errors.push({key:errorKey,message:errorText(error)});
  if(['SOURCE_PAUSED','ROUND_LIMIT'].includes(error.code)){
   state.interruption=error.code;
   if(status.interruption!=='SOURCE_PAUSED')status.interruption=error.code;
  }else if(missingKeys[dataset]){
   missingKeys[dataset].push(key);
   state.missingKeys=[...new Set([...state.missingKeys,key])].sort().slice(0,64);
  }
  return !!state.interruption;
 };
 const finish=state=>{state.checkedAt=clock();state.state=state.failed||state.skipped?'partial':'ok';if(state.state==='ok')state.lastCompleteAt=state.checkedAt;if(state.changed)state.changedAt=state.checkedAt;};
 await checkpoint();
 const base=begin('game',1);let game=previous.game;await checkpoint();
 try{
  base.checked++;
  const candidate=await (providers.game||collectSnapshot)(()=>{},game,{readJSON:network.readJSON,recheckVersion:true});
  validateServerGame(candidate);
  const next=candidate.version.split('.').map(Number),old=game.version.split('.').map(Number);
  // Content revisions include patch-specific formulas and are comparable only within a patch.
  if((next[0]-old[0]||next[1]-old[1]||next[2]-old[2])<0||(candidate.patch===game.patch&&candidate.contentRevision<game.contentRevision))throw Error('拒绝基础资料版本回退');
  // Patch notes are independently rechecked below; a base fetch must not drop
  // previously verified official records on a same-patch refresh.
  if(game.patchNotes)candidate.patchNotes=preferredPatchNotes(candidate,candidate.patchNotes,game.patchNotes);
  if(!contentEqual(game,candidate)){game=candidate;base.changed++;}
 }catch(error){fail(base,'game',error);}
 finish(base);
 const notes=begin('patch-notes',1);notes.optional=true;await checkpoint();
 let previousNotes=game.patchNotes;
 try{
  // Existing server candidates predate this field. Carry the reviewed bundled
  // history/region annotations into their first real official-page refresh.
  previousNotes=preferredPatchNotes(game,game.patchNotes,await loadPatchNotes(seedRoot,game));
  notes.checked++;const incoming=await (providers.patchNotes||fetchPatchNotes)(game,{fetcher:network.fetcher,previous:previousNotes});
  if(!validPatchNotes(incoming,game)||incoming.patches[0]?.patch!==game.patch)throw Error('官方版本改动未覆盖当前补丁');
  if(!contentEqual(game.patchNotes,incoming)){game={...game,patchNotes:incoming};notes.changed++;}
 }catch(error){fail(notes,'patch-notes',error);if(previousNotes)game={...game,patchNotes:{...previousNotes,unavailable:true}};}
 finish(notes);
 const bundle=compatibleBundle(previous,game);await checkpoint();
 const rankings=begin('rankings',scopes.length);await checkpoint();
 for(const source of scopes){
  const key=rankingKey(game.patch,source);rankings.checked++;
  try{
   const ref=await (providers.rankings||fetchRankings)(game,source,{fetcher:network.fetcher,clock}),old=bundle.rankings.entries[key];
   if(ref.key!==key||!validRankingReference(ref,game))throw Error('排行榜版本、地域或段位不匹配');
   if(old&&Date.parse(ref.analyzedAt)<Date.parse(old.analyzedAt))throw Error('来源统计时间倒退，保留较新的统计');
   if(!contentEqual(ref,old)){bundle.rankings.entries[key]=ref;rankings.changed++;}
  }catch(error){if(fail(rankings,key,error,{dataset:'rankings'})){rankings.skipped=scopes.length-rankings.checked;break;}}
 }
 finish(rankings);await checkpoint();
 const champions=game.champions.slice(0,maxChampions??game.champions.length),allJobs=serverBuildJobs(bundle),jobs=allJobs.filter(job=>champions.includes(job.champion)),totalJobs=allJobs.length,builds=begin('builds',totalJobs);
 try{status.generationRecipe=createGenerationRecipe(bundle,allJobs);}catch(error){status.generationError=errorText(error);}await checkpoint();
 for(const {champion,role} of jobs){
  const key=buildSourceKey(champion.id,role,DEFAULT_BUILD_SOURCE,game.patch);builds.checked++;
  try{
   const ref=await (providers.builds||fetchChampionBuild)(champion,role,game,{fetcher:network.fetcher,jsonOnly:true,...DEFAULT_BUILD_SOURCE});
   if(ref.patch!==game.patch||!sameBuildSource(ref,DEFAULT_BUILD_SOURCE)||!validReference(ref,champion,role,game))throw Error('出装版本、位置或来源不匹配');
   if(!contentEqual(ref,bundle.builds.entries[key])){bundle.builds.entries[key]=ref;builds.changed++;}
  }catch(error){if(fail(builds,key,error,{dataset:'builds',errorKey:champion.id+':'+role})){builds.skipped=jobs.length-builds.checked;break;}}
  if(builds.checked%25===0)await checkpoint();
 }
 if(maxChampions!==null)builds.skipped+=Math.max(0,totalJobs-jobs.length);
 bundle.builds.entries=pruneServerBuilds(bundle.builds.entries,game,{currentOnly:builds.failed===0&&builds.skipped===0&&maxChampions===null});
 finish(builds);await checkpoint();
 const hex=begin('hex-builds',game.champions.length);await checkpoint();
 for(const champion of champions){
  hex.checked++;
  try{
   const ref=await (providers.hex||fetchHexBuild)(champion,game,{fetcher:network.fetcher});
   if(ref.patch!==game.patch||!validHexReference(ref,champion,game))throw Error('海克斯资料版本或英雄不匹配');
   const old=bundle['hex-builds'].entries[champion.id];
   if(old&&compareBuildPatches(ref.patch,old.patch)<0)throw Error('拒绝海克斯资料版本回退');
   const next=mergeHexPoolEvidence(ref,old);if(!contentEqual(next,old)){bundle['hex-builds'].entries[champion.id]=next;hex.changed++;}
  }catch(error){if(fail(hex,champion.id,error,{dataset:'hex-builds'})){hex.skipped=champions.length-hex.checked;break;}}
  if(hex.checked%25===0)await checkpoint();
 }
 if(maxChampions!==null)hex.skipped+=Math.max(0,game.champions.length-champions.length);
 finish(hex);
 if(collectHexPools){
  // Supplementary public observations use the same lock/network budgets and
  // signed Hex file. Their outage must not freeze valid base/build updates.
  const pools=begin('hex-pools',game.champions.length);pools.optional=true;await checkpoint();
  const hexItemsPath=path.join(root,'hex-items.json');
  const hexItems={};
  try{
   const prevItems=JSON.parse(await fs.readFile(hexItemsPath,'utf8'));
   if(prevItems?.patch===game.patch&&prevItems.champions&&typeof prevItems.champions==='object')Object.assign(hexItems,prevItems.champions);
  }catch{}
  let hexItemsChanged=false;
  try{
   const index=await (providers.hexPoolIndex||fetchHexPoolIndex)({patch:game.patch,fetcher:network.fetcher});
   for(const champion of champions){
    pools.checked++;try{
     const ref=bundle['hex-builds'].entries[champion.id],slug=index.get(champion.key);
     if(ref?.patch!==game.patch||!slug)throw Error('缺少同版本英雄来源，保留已有记录');
     let other;
     if(providers.hexPool){
      const evidence=await providers.hexPool(champion,{patch:game.patch,slug,fetcher:network.fetcher});
      if(!validHexPoolRecord(evidence,champion.id,game.patch))throw Error('英雄选取记录不匹配');
      other={poolEvidence:evidence};
     }else{
      const fetched=await fetchHexPoolBundle(champion,{patch:game.patch,slug,fetcher:network.fetcher});
      if(!validHexPoolRecord(fetched.poolEvidence,champion.id,game.patch))throw Error('英雄选取记录不匹配');
      other={poolEvidence:fetched.poolEvidence,...(validHexAugmentStats(fetched.augmentStats,champion.id,game.patch)?{augmentStats:fetched.augmentStats}:{})};
      if(fetched.itemStats&&!contentEqual(fetched.itemStats,hexItems[champion.id])){hexItems[champion.id]=fetched.itemStats;hexItemsChanged=true;}
     }
     const next=mergeHexPoolEvidence(ref,other);if(!contentEqual(next,ref)){bundle['hex-builds'].entries[champion.id]=next;pools.changed++;}
    }catch(error){if(fail(pools,champion.id,error)){pools.skipped=champions.length-pools.checked;break;}}
    if(pools.checked%25===0)await checkpoint();
   }
  }catch(error){fail(pools,'index',error);pools.skipped=champions.length;}
  if(hexItemsChanged&&Object.keys(hexItems).length){
   await atomicJSON(hexItemsPath,{schema:1,patch:game.patch,champions:hexItems}).catch(()=>{});
  }
  if(maxChampions!==null)pools.skipped+=Math.max(0,game.champions.length-champions.length);finish(pools);await checkpoint();
 }
 status.network=network.stats();
 status.version=game.version;status.patch=game.patch;
 const blocked=Object.keys(status.network.blocked||{}).length>0||!!status.interruption;
 const state=status.limited||blocked||status.generationError||Object.values(status.datasets).some(state=>!state.optional&&state.state!=='ok')?'partial':'ok';
 if(status.generationRecipe&&[rankings,builds,hex].every(dataset=>dataset.skipped===0&&dataset.checked===dataset.total&&!dataset.interruption)){
  status.generationCoverage=createGenerationCoverage(status.generationRecipe,missingKeys);
 }
 let publishableV3=false;
 if(!status.limited&&!blocked&&!status.generationError&&base.state==='ok'&&status.generationCoverage){
  try{validateGenerationCoverage(status.generationCoverage,status.generationRecipe,game.patch);publishableV3=true;}catch{}
 }
 try{
  // Legacy local refreshes can retain usable same-patch entries for retry.
  if(state==='partial'&&!publishableV3&&game.patch!==previous.game.patch)throw Error('新补丁未达到采集覆盖率');
  const generation=publishableV3&&state==='partial'?{recipe:status.generationRecipe,coverage:status.generationCoverage}:undefined;
  const result=await stageServerData(root,bundle,{expectedRelease:current?.pointer.release||null,clock,generation});
  status.release=result.pointer.release;status.changed=result.changed;status.coverage=counts(result.bundle);
  status.state=state;status.publishableV3=publishableV3;
 }catch(error){status.state='failed';status.error=errorText(error);}
 status.checkedAt=clock();await checkpoint();return status;
}
