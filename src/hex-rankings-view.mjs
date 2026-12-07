import {deriveLocalHexRankings,HEX_RANKINGS_RARITIES} from './core/hex-rankings.mjs';
import {matchesSearch} from './core/rules.mjs';
import {augmentIndex,championIndex} from './core/client-dictionary.mjs';
import {asset,escape as e,icon,portrait} from './ui.mjs';

const tabs=Object.entries({handbook:'选卡参考',champions:'英雄强度榜',augments:'符文胜率榜',radar:'社区套路'});
const rarityNames={all:'全部',Prismatic:'棱彩',Gold:'黄金',Silver:'白银'};
const rarityEntries=Object.entries(rarityNames);
const augSortEntries=Object.entries({winRate:'胜率',avgDelta:'胜率增量',totalGames:'热度'});
const count=new Intl.NumberFormat('zh-CN');
const pct=value=>value.toFixed(2)+'%';
const delta=value=>`<span class="${value>0?'hex-delta-pos':value<0?'hex-delta-neg':''}">${value>0?'+':''}${pct(value)}</span>`;
const empty=message=>`<p class="empty-state">${message}</p>`;
const pending=()=>empty('当前补丁暂无海克斯榜单统计。');
const augmentSearchCache=new WeakMap();

function augmentMatchesNeedle(augment,needle){
 if(!augment)return false;
 if(!needle)return true;
 let entry=augmentSearchCache.get(augment);
 if(!entry||entry.name!==augment.name||entry.desc!==augment.description){
  entry={
   name:augment.name,
   desc:augment.description,
   lower:`${augment.name} ${augment.description||''}`.toLowerCase(),
  };
  augmentSearchCache.set(augment,entry);
 }
 return entry.lower.includes(needle);
}

export function renderHexRankingsTabs(activeTab,rankings){
 return `<nav class="segmented hex-tabs" aria-label="海克斯资料${rankings?' · '+e(rankings.patch):''}">${tabs.map(([id,label])=>
  `<button type="button" class="segment ${id===activeTab?'active':''}" data-action="hex-tab" data-tab="${id}" aria-pressed="${id===activeTab}">${label}</button>`).join('')}</nav>`;
}

function provenance(data,rankings){
 const {heroesWithStats,totalHeroes}=rankings.coverage;
 const local=data.hexRankingsSource==='local'||rankings.localDerived;
 return `<p class="hex-rank-source">来源：Mayhem:Meta · 补丁 ${e(rankings.patch)} · 样本统计（非国服官榜）· 已覆盖 ${heroesWithStats}/${totalHeroes} 位英雄${local?' · 本地汇总':''}</p>`;
}

function search(id,query,label){
 return `<label class="search-wrap">${icon('search')}<input id="${id}" value="${e(query)}" placeholder="${label}" aria-label="${label}"></label>`;
}

function chip(action,attribute,id,label,active){
 return `<button type="button" class="chip ${active?'active':''}" data-action="${action}" ${attribute?`data-${attribute}="${id}"`:''} aria-pressed="${active}">${label}</button>`;
}

function augmentChip(augment){
 return `<button type="button" class="chip hex-rank-augment" data-action="augment-detail" data-id="${augment.id}">${asset('augment',augment.id,augment.name)}<span>${e(augment.name)}</span></button>`;
}

function heroButton(hero,withPortrait=false){
 return `<button type="button" class="btn quiet small" data-action="hex-rank-pick-hero" data-id="${e(hero.id)}" aria-label="查看${e(hero.name)}的选卡参考" title="${e(hero.name)}">${withPortrait?portrait(hero,'sm'):'看选卡'}</button>`;
}

export function renderHexChampionsRanking({data,query='',sort='winRate'}){
 const rankings=(data.hexRankings?.patch===data.patch?data.hexRankings:null)||deriveLocalHexRankings(data);
 if(!rankings||rankings.patch!==data.patch)return pending();
 const heroes=championIndex(data.champions).byId;
 const augments=augmentIndex(data.augments).byId;
 const rows=sort==='sampleGames'
  ?rankings.champions.slice().sort((a,b)=>b.sampleGames-a.sampleGames||b.winRate-a.winRate)
  :rankings.champions;
 const hasQuery=query.trim().length>0;
 const controls=`<div class="hex-rank-bar">${search('hex-rank-search',query,'搜索英雄')}
  <div class="hex-rank-controls">${chip('hex-rank-sort','sort','winRate','胜率',sort==='winRate')}${chip('hex-rank-sort','sort','sampleGames','样本量',sort==='sampleGames')}</div></div>`;
 const parts=[];
 for(let index=0;index<rows.length;index++){
  const row=rows[index];
  const hero=heroes.get(row.champion);
  if(!hero||(hasQuery&&!matchesSearch(hero,query)))continue;
  const sigParts=[];
  for(let j=0;j<row.topAugments.length;j++){
   const aug=augments.get(row.topAugments[j].id);
   if(aug)sigParts.push(augmentChip(aug));
  }
  parts.push(`<li class="hex-rank-row">
   <span class="hex-rank-number">#${index+1}</span>
   <div class="hex-rank-name">${portrait(hero,'sm')}<b>${e(hero.name)}</b></div>
   <span class="hex-tier-badge ${e(row.tier||'') }">${e(row.tier||'样本少')}</span>
   <div class="hex-rank-metric"><b>${pct(row.winRate)}</b><small>${count.format(row.sampleGames)} 样本</small></div>
   <div class="hex-rank-aug-chips">${sigParts.join('')}</div>${heroButton(hero)}
  </li>`);
 }
 const list=parts.join('');
 return provenance(data,rankings)+controls+`<ul class="hex-rank-list hex-rank-champions" aria-label="英雄强度榜">${list}</ul>`+
  (list?'':hasQuery?empty('没有匹配的英雄。'):pending());
}

export function renderHexAugmentsRanking({data,rarity='all',sort='winRate',query='',showCombos=false}){
 const rankings=(data.hexRankings?.patch===data.patch?data.hexRankings:null)||deriveLocalHexRankings(data);
 if(!rankings||rankings.patch!==data.patch)return pending();
 const heroes=championIndex(data.champions).byId;
 const augments=augmentIndex(data.augments).byId;
 const needle=query.trim().toLowerCase();
 const groups=rarity==='all'?HEX_RANKINGS_RARITIES:[rarity];
 const rows=[];
 for(let g=0;g<groups.length;g++){
  const group=groups[g],groupRows=rankings.augments[group]||[];
  for(let i=0;i<groupRows.length;i++){
   const row=groupRows[i];
   if(!augmentMatchesNeedle(augments.get(row.id),needle))continue;
   rows.push({row,rarity:group});
  }
 }
 rows.sort((a,b)=>b.row[sort]-a.row[sort]||b.row.winRate-a.row.winRate||b.row.totalGames-a.row.totalGames||a.row.id-b.row.id);
 const controls=`<div class="hex-rank-bar">${search('hex-aug-search',query,'搜索强化')}
  <div class="hex-rank-controls">${rarityEntries.map(([id,label])=>chip('hex-aug-rarity','rarity',id,label,rarity===id)).join('')}</div>
  <div class="hex-rank-controls">${augSortEntries.map(([id,label])=>chip('hex-aug-sort','sort',id,label,sort===id)).join('')}
  ${chip('hex-aug-combos','','','热门组合',showCombos)}</div></div>`;
 const parts=new Array(rows.length);
 for(let i=0;i<rows.length;i++){
  const {row,rarity:rowRarity}=rows[i];
  const augment=augments.get(row.id);
  const fitParts=[];
  for(let j=0;j<row.topChampions.length;j++){
   const hero=heroes.get(row.topChampions[j].champion);
   if(hero)fitParts.push(heroButton(hero,true));
  }
  parts[i]=`<li class="hex-rank-row">
   ${augmentChip(augment)}<span class="hex-tier-badge hex-rarity-${rowRarity}">${rarityNames[rowRarity]}</span>
   <div class="hex-rank-metric"><b>${pct(row.winRate)}</b><small>胜率 ${delta(row.avgDelta)}</small></div>
   <div class="hex-rank-metric"><b>${count.format(row.totalGames)} 样本</b><small>${count.format(row.heroCount)} 位英雄</small></div>
   <div class="hex-rank-champ-icons" aria-label="适配英雄">${fitParts.join('')}</div>
  </li>`;
 }
 const list=parts.join('');
 const combos=showCombos?renderCombos(rankings.combos,heroes,augments):'';
 return provenance(data,rankings)+controls+combos+`<ul class="hex-rank-list hex-rank-augments" aria-label="符文胜率榜">${list}</ul>`+
  (list?'':needle||rarity!=='all'?empty('没有匹配的强化。'):pending());
}

function renderCombos(combos,heroes,augments){
 const parts=[];
 for(let i=0;i<combos.length;i++){
  const row=combos[i];
  const hero=heroes.get(row.champion),first=augments.get(row.a),second=augments.get(row.b);
  if(!hero||!first||!second)continue;
  parts.push(`<article class="hex-combo-card">
   <div class="hex-rank-name">${portrait(hero,'sm')}<b>${e(hero.name)}</b></div>
   <div class="hex-rank-aug-chips">${augmentChip(first)}${augmentChip(second)}</div>
   <div class="hex-combo-metrics"><span>胜率 <b>${pct(row.winRate)}</b></span><span>增量 ${delta(row.delta)}</span><span>选取率 ${pct(row.pickRate)}</span></div>
  </article>`);
 }
 const cards=parts.join('');
 return `<section><h3>热门组合</h3>${cards?`<div class="hex-combo-grid">${cards}</div>`:empty('当前补丁暂无组合统计。')}</section>`;
}
