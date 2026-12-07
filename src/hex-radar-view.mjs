import {describeRadarEvidenceScope,generateStatisticalHexPlays,getRadarGameplayNote,isAllowedCommunityUrl} from './core/community-radar.mjs';
import {COMMUNITY_RADAR_SOURCE_LABELS,formatCommunityRadarSourceCounts} from './core/data-channels-status.mjs';
import {matchesSearch} from './core/rules.mjs';
import {augmentIndex,championIndex} from './core/client-dictionary.mjs';
import {asset,escape as e,formatNumber,icon,portrait} from './ui.mjs';

const evidenceLabels={
 'stat-backed':'当版数据核验',
 'community-trending':'社区热门',
};
const searchLabel='搜索英雄、套路或强化';
const pct=value=>value.toFixed(2)+'%';
const playHaystackCache=new WeakMap();
const SOURCE_LABEL_ENTRIES=Object.entries(COMMUNITY_RADAR_SOURCE_LABELS);

function getPlayBaseHaystack(play){
 let text=playHaystackCache.get(play);
 if(text===undefined||text.title!==play.title||text.author!==play.author){
  text={
   title:play.title,
   author:play.author,
   lower:`${play.title||''}\n${play.author||''}`.toLowerCase(),
  };
  playHaystackCache.set(play,text);
 }
 return text.lower;
}

function filters(query,sources,source,statOnly){
 const sourceChips=SOURCE_LABEL_ENTRIES.filter(([id])=>id==='all'||sources.has(id));
 return `<div class="hex-rank-bar hex-radar-filters">
  <label class="search-wrap">${icon('search')}<input id="hex-radar-search" value="${e(query)}" placeholder="${searchLabel}" aria-label="${searchLabel}"></label>
  <div class="hex-rank-controls" role="group" aria-label="套路来源">${sourceChips.map(([id,label])=>
   `<button type="button" class="chip ${source===id?'active':''}" data-action="hex-radar-source" data-source="${e(id)}" aria-pressed="${source===id}">${e(label)}</button>`).join('')}</div>
  <button type="button" class="chip ${statOnly?'active':''}" data-action="hex-radar-stat-only" aria-pressed="${e(statOnly)}">仅看当版数据核验</button>
 </div>`;
}

function augmentChip(augment){
 return `<button type="button" class="chip hex-rank-augment" data-action="augment-detail" data-id="${e(augment.id)}">${asset('augment',augment.id,augment.name)}<span>${e(augment.name)}</span></button>`;
}

function statsStrip({winRate,delta,pickRate,games}){
 const deltaClass=delta>0?'hex-delta-pos':delta<0?'hex-delta-neg':'';
 return `<div class="hex-radar-stats"><span>胜率 <b>${e(pct(winRate))}</b></span>
  <span class="${deltaClass}">${delta>0?'+':''}${e(pct(delta))}</span>
  <span>选取率 ${e(pct(pickRate))}</span>
  ${games!=null?`<span>${e(formatNumber(games))} 场</span>`:''}
 </div>`;
}

function playCard(play,hero,augments,data){
 const itemIcons=(play.itemIds||[]).filter(id=>data.items?.[id]).slice(0,4).map(id=>{
  const {name}=data.items[id];
  return `<span title="${e(name)}">${asset('item',id,name)}</span>`;
 }).join('');
 const metadata=[play.author,play.publishedAt?.slice(0,10),play.views!=null?`${formatNumber(play.views)} 次观看`:null]
  .filter(Boolean).map(e).join(' · ');
 const sourceLink=isAllowedCommunityUrl(play.url)
  ?`<button type="button" class="btn quiet small" data-action="link" data-url="${e(play.url)}">原帖/视频</button>`:'';
 const scope=describeRadarEvidenceScope(play,data);
 const warning=play.evidenceTier==='conflict-warning';
 const partialBacking=play.evidenceTier==='stat-backed'&&play.augmentIds.length>(play.stats.kind==='combo'?2:1);
 const badge=partialBacking?(play.stats.kind==='combo'?'双卡有当版统计':'单卡有当版统计'):evidenceLabels[play.evidenceTier];
 const note=warning?play.summary:getRadarGameplayNote(play);
 // A conflict warning can still carry statistics for a single augment or pair.
 const statsScope=warning&&play.stats?describeRadarEvidenceScope({...play,evidenceTier:undefined},data):scope;

 return `<article class="hex-radar-card">
  <header class="hex-radar-head">
   <div class="hex-rank-name">${portrait(hero,'sm')}<b>${e(hero.name)}</b></div>
   <span class="hex-radar-source-tag">${e(COMMUNITY_RADAR_SOURCE_LABELS[play.source])}</span>
   <span class="hex-radar-badge ${e(play.evidenceTier)}">${e(warning?scope:badge)}</span>
  </header>
  <h3 class="hex-radar-title">${e(play.title)}</h3>
  ${note?`<p class="hex-radar-summary">${e(note)}</p>`:''}
  ${augments.length?`<div class="hex-rank-aug-chips">${augments.map(augmentChip).join('')}</div>`:''}
  ${itemIcons?`<div class="hex-radar-items" aria-label="装备">${itemIcons}</div>`:''}
  ${!warning||play.stats?`<p class="hex-radar-summary hex-radar-evidence-scope">${e(statsScope)}</p>`:''}
  ${play.stats?statsStrip(play.stats):''}
  <footer class="hex-radar-foot">
   ${metadata?`<span class="hex-radar-meta">${metadata}</span>`:''}
   <div class="hex-radar-actions">
    <button type="button" class="btn quiet small" data-action="hex-rank-pick-hero" data-id="${e(hero.id)}">看选卡</button>${sourceLink}
   </div>
  </footer>
 </article>`;
}

export function renderHexRadar({data,query='',source='all',statOnly=false}){
 const radar=data.communityRadar;
 const signed=radar?.patch===data.patch&&Array.isArray(radar?.plays)&&radar.plays.length>0;
 const plays=signed?radar.plays:generateStatisticalHexPlays(data,{hexItemStats:data.hexItemStats});
 const sourceCounts=signed?formatCommunityRadarSourceCounts(radar.sourceCounts):'';
 const patchInfo=`补丁 ${e(data.patch)} · 共 ${e(plays.length)} 条`;
 const provenance=signed
  ?`自动发现 + 当版数据核验 · ${patchInfo}（区别于人工精选）${sourceCounts?` · ${e(sourceCounts)}`:''}`
  :`本地统计汇总 · 等待社区雷达同步 · ${patchInfo}`;
 const heroes=championIndex(data.champions).byId;
 const augments=augmentIndex(data.augments).byId;
 const sources=new Set();
 for(let i=0;i<plays.length;i++)sources.add(plays[i].source);
 const activeSource=sources.has(source)?source:'all';
 const needle=query.trim().toLowerCase();
 const cardParts=[];
 for(let i=0;i<plays.length;i++){
  const play=plays[i];
  if((activeSource!=='all'&&play.source!==activeSource)||(statOnly&&play.evidenceTier!=='stat-backed'))continue;
  const hero=heroes.get(play.hero);
  if(!hero)continue;
  const playAugments=[];
  for(let j=0;j<play.augmentIds.length;j++){
   const aug=augments.get(play.augmentIds[j]);
   if(aug)playAugments.push(aug);
  }
  if(needle){
   let hit=matchesSearch(hero,needle)||getPlayBaseHaystack(play).includes(needle);
   if(!hit){
    for(let j=0;j<playAugments.length;j++){
     if(playAugments[j].name?.toLowerCase().includes(needle)){hit=true;break;}
    }
   }
   if(!hit)continue;
  }
  cardParts.push(playCard(play,hero,playAugments,data));
 }
 const cards=cardParts.join('');

 return `<p class="hex-rank-source hex-radar-provenance">${provenance}</p>`+
  filters(query,sources,activeSource,statOnly)+
  (cards?`<div class="hex-radar-grid">${cards}</div>`:
   `<p class="empty-state">${plays.length?'没有匹配的套路。':'当前补丁暂无社区套路或统计组合。'}</p>`);
}
