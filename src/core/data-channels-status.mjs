import {BUILD_REGIONS,BUILD_TIERS} from './build-source.mjs';

const regionLabel=id=>BUILD_REGIONS.find(r=>r.id===id)?.name||id;
const tierLabel=id=>BUILD_TIERS.find(t=>t.id===id)?.name||id;

export const COMMUNITY_RADAR_SOURCE_LABELS=Object.freeze({
 all:'全部',bilibili:'B站',youtube:'YouTube','mayhem-meta':'数据组合',
 expcarry:'ExpCarry',deeparam:'DeepARAM',douyin:'抖音',manual:'精选收录',
});

export function formatCommunityRadarSourceCounts(counts){
 return Object.entries(COMMUNITY_RADAR_SOURCE_LABELS)
  .filter(([source])=>source!=='all'&&Number.isSafeInteger(counts?.[source])&&counts[source]>0)
  .map(([source,label])=>`${label} ${counts[source]}`).join(' · ');
}

export function buildDataChannelsSummary(data){
 if(!data)return [];
 const patch=data.patch||'',version=data.version||'';
 const rows=[];

 // 1. Core v3 / v2 coverage
 const cov=data.dataFeed?.coverage;
 const coreStatus=cov
  ?`v${data.dataFeed.protocol||3} · 榜单 ${cov.rankings.collected}/${cov.rankings.expected} · 出装 ${cov.builds.collected}/${cov.builds.expected} · 海克斯 ${cov.hex.collected}/${cov.hex.expected}`
  :`补丁 ${patch||'—'} · 本地或完整同步`;
 rows.push({id:'core',label:'核心统计包',state:cov?'ok':'ready',detail:coreStatus});

 // 2. Hex Global Rankings
 const hr=data.hexRankings?.patch===patch?data.hexRankings:null;
 rows.push({
  id:'hex-rankings',label:'海克斯全局榜',
  state:hr?'ok':'pending',
  detail:hr?`${data.hexRankingsSource==='signed'?'签名同步':'本地汇总'} · ${hr.patch} · ${hr.coverage.heroesWithStats}/${hr.coverage.totalHeroes} 位英雄`:'待当前补丁统计同步',
 });

 // 3. Hex Mayhem:Meta Item Build Stats
 const hi=data.hexItemStats?.patch===patch?data.hexItemStats:null;
 const hiCount=hi?Object.keys(hi.champions||{}).length:0;
 rows.push({
  id:'hex-items',label:'海克斯出装胜率',
  state:hiCount?'ok':'pending',
  detail:hiCount?`Mayhem:Meta · ${hi.patch} · ${hiCount} 位英雄`:'等待服务端同步',
 });

 // 4. Pair Statistics
 const snapshots=data.pairStatistics?.snapshots||(data.pairStatistics?[data.pairStatistics]:[]);
 const currentPairs=snapshots.find(s=>s?.patch===patch&&Array.isArray(s.entries)&&s.entries.length);
 const latestPairs=currentPairs||snapshots.find(s=>Array.isArray(s?.entries)&&s.entries.length);
 rows.push({
  id:'pairs',label:'同队搭档统计',
  state:currentPairs?'ok':latestPairs?'stale':'pending',
  detail:currentPairs?`OP.GG · ${currentPairs.patch} · ${currentPairs.entries.length} 条`:latestPairs?`离线基线 ${latestPairs.patch}（${latestPairs.entries.length} 条）· 待同步 ${patch}`:'暂无记录',
 });

 // 5. Pre-warmed OP.GG Build Scopes
 const scopeCounts=new Map();
 for(const ref of Object.values(data.buildSources||{})){
  if(!ref||ref.patch!==patch||ref.scope!==undefined||ref.opponent!==undefined)continue;
  const key=`${ref.region}:${ref.tier}`;
  scopeCounts.set(key,(scopeCounts.get(key)||0)+1);
 }
 const scopeText=[...scopeCounts.entries()]
  .sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))
  .map(([key,count])=>{const [r,t]=key.split(':');return `${regionLabel(r)}${tierLabel(t)} ${count}`;})
  .join(' · ');
 rows.push({
  id:'builds-scopes',label:'OP.GG 区段预热',
  state:scopeCounts.size>=2?'ok':scopeCounts.size===1?'ready':'pending',
  detail:scopeText||'暂无当前补丁预热出装',
 });

 // 6. Ability Reference
 const exactAbilities=data.abilityReference?.version===version;
 const histAbilities=data.historicalAbilityReference?.version||data.abilityReference?.version||null;
 rows.push({
  id:'abilities',label:'英雄技能参考',
  state:exactAbilities?'ok':histAbilities?'stale':'pending',
  detail:exactAbilities?`精确同版 ${version} · ${data.abilityReference.champions.length} 位英雄`:histAbilities?`离线基线 ${histAbilities} · 待同步 ${version}`:'暂无技能资料',
 });

 const radar=data.communityRadar;
 const synced=radar?.patch===patch&&Array.isArray(radar.plays)&&radar.plays.length>0;
 const sourceCounts=synced?formatCommunityRadarSourceCounts(radar.sourceCounts):'';
 rows.push({
  id:'community-radar',label:'社区套路雷达',
  state:synced?'ok':'pending',
  detail:synced?[radar.patch,`${radar.plays.length} 条套路`,sourceCounts].filter(Boolean).join(' · '):'等待服务端同步（本地可看数据组合）',
 });

 return rows;
}
