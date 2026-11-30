import {BUILD_POSITIONS} from './build-json.mjs';
import {fetchPairStatistics} from './pair-statistics-cache.mjs';
import {createServerDataFetch} from './server-data-fetch.mjs';
import {DEFAULT_BUILD_SOURCE,requireBuildSource,sameBuildSource} from '../src/core/build-source.mjs';
import {validatePairStatistics} from '../src/core/pair-statistics.mjs';

export async function collectServerPairs({game,builds,source=DEFAULT_BUILD_SOURCE,clock=()=>new Date().toISOString(),
 network=createServerDataFetch({maxRequests:350,maxBytes:96*1024*1024,durationMs:20*60*1000}),
 fetchEntry=fetchPairStatistics,minCoverage=0.95}){
 const startedAt=clock(),scope=requireBuildSource(source);
 const champions=new Map(game.champions.map(champion=>[champion.id,champion])),targets=new Map();
 for(const ref of Object.values(builds.entries)){
  if(ref?.patch!==game.patch||!sameBuildSource(ref,scope)||!champions.has(ref.champion)||!Object.hasOwn(BUILD_POSITIONS,ref.role)||ref.scope!==undefined||ref.opponent!==undefined)continue;
  targets.set(ref.champion+':'+ref.role,{champion:ref.champion,role:ref.role});
 }
 const jobs=[...targets.keys()].sort().map(key=>targets.get(key));
 const snapshot={schema:1,source:'OP.GG',...scope,patch:game.patch,entries:[]};
 let blocked=false,interruption=null,failed=0,skipped=0;
 for(const [index,target] of jobs.entries()){
  try{
   const entry=await fetchEntry(champions.get(target.champion),target.role,game,scope,{fetcher:network.fetcher});
   if(entry?.champion!==target.champion||entry.role!==target.role)throw Error('Pair statistics returned a different target');
   validatePairStatistics({...snapshot,entries:[entry]},game.champions);
   snapshot.entries.push(entry);
  }catch(error){
   failed++;
   if(error?.code==='SOURCE_PAUSED'||error?.code==='ROUND_LIMIT'){
    interruption=error.code;
    blocked=interruption==='SOURCE_PAUSED';
    skipped=jobs.length-index-1;
    break;
   }
  }
 }
 const expected=jobs.length,collected=snapshot.entries.length;
 const coverage={expected,collected,missingCount:expected-collected};
 const publishable=!blocked&&!interruption&&skipped===0&&expected>0&&collected/expected>=minCoverage;
 return {startedAt,checkedAt:clock(),patch:game.patch,...scope,coverage,publishable,blocked,interruption,failed,skipped,
  network:network.stats?.(),snapshot:publishable?validatePairStatistics(snapshot,game.champions):null};
}
