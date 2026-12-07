import {BUILD_POSITIONS} from './build-json.mjs';
import {fetchChampionBuild} from './build-sources.mjs';
import {EXTRA_BUILDS_V2_SCOPES} from './extra-builds-feed.mjs';
import {createServerDataFetch} from './server-data-fetch.mjs';
import {buildSourceKey,sameBuildSource} from '../src/core/build-source.mjs';
import {validReference} from '../src/core/builds.mjs';
import {rankingKey} from '../src/core/rankings.mjs';
import {PRIMARY_ROLES,profile} from '../src/core/rules.mjs';

export async function collectServerExtraBuilds({game,rankings,existingEntries={},scope,clock=()=>new Date().toISOString(),
 network=createServerDataFetch({maxRequests:380,maxBytes:96*1024*1024,durationMs:20*60*1000}),
 fetchBuild=fetchChampionBuild,minCoverage=0.95}){
 const startedAt=clock(),selected=EXTRA_BUILDS_V2_SCOPES.find(candidate=>sameBuildSource(candidate,scope));
 if(!selected)throw Error('Unsupported extra builds scope');
 const champions=new Map(game.champions.map(champion=>[champion.id,champion])),targets=new Map();
 const board=rankings[rankingKey(game.patch,selected)];
 for(const role of Object.keys(BUILD_POSITIONS)){
  const rows=board==null?game.champions.filter(champion=>(PRIMARY_ROLES[champion.id]||profile(champion).roles[0])===role).map(champion=>({champion:champion.id})):board.boards?.[role]||[];
  for(const row of rows){
   const champion=champions.get(row.champion);
   if(champion)targets.set(champion.id+':'+role,{champion,role});
  }
 }
 const jobs=[...targets.keys()].sort().map(key=>targets.get(key)),entries={};
 for(const [key,ref] of Object.entries(existingEntries)){
  const champion=champions.get(ref?.champion);
  if(champion&&ref.patch===game.patch&&Object.hasOwn(BUILD_POSITIONS,ref.role)&&
   EXTRA_BUILDS_V2_SCOPES.some(candidate=>candidate!==selected&&sameBuildSource(candidate,ref))&&
   validReference(ref,champion,ref.role,game)&&key===buildSourceKey(ref.champion,ref.role,ref,ref.patch))entries[key]=ref;
 }
 let collected=0,interruption=null,failed=0,skipped=0;
 for(const [index,{champion,role}] of jobs.entries()){
  try{
   const ref=await fetchBuild(champion,role,game,{fetcher:network.fetcher,jsonOnly:true,...selected});
   if(!sameBuildSource(ref,selected)||!validReference(ref,champion,role,game))throw Error('Extra builds returned a different or invalid reference');
   entries[buildSourceKey(champion.id,role,selected,game.patch)]=ref;
   collected++;
  }catch(error){
   failed++;
   if(error?.code==='SOURCE_PAUSED'||error?.code==='ROUND_LIMIT'){
    interruption=error.code;
    skipped=jobs.length-index-1;
    break;
   }
  }
 }
 const expected=jobs.length,checkedAt=clock(),blocked=interruption==='SOURCE_PAUSED';
 const coverage={...selected,expected,collected,missingCount:expected-collected,checkedAt};
 const publishable=!interruption&&skipped===0&&expected>0&&collected/expected>=minCoverage;
 return {startedAt,checkedAt,patch:game.patch,...selected,coverage,publishable,blocked,interruption,failed,skipped,network:network.stats?.(),entries};
}
