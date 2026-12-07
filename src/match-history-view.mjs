import {clientChampion} from './core/client-dictionary.mjs';
import {escape as e,button,portrait,roleIcon,icon,formatNumber,shortDateTimeLabel} from './ui.mjs';
import {championUsageView} from './champion-usage-view.mjs';
import {filterMatches,queueName,QUEUES} from './core/match-history/model.mjs';
import {analyzeMatches} from './core/match-history/analysis.mjs';
import {analyzeAkariHistory} from './core/akari/bridge.mjs';
import {historyTimelineChart} from './match-history-chart-view.mjs';
import {historyEventsView} from './match-history-events-view.mjs';
import {historyRunesView} from './match-history-runes-view.mjs';
import {historyBuildsView} from './match-history-builds-view.mjs';
import {historyComparisonView} from './match-history-comparison-view.mjs';
import {historyDetailTableView} from './match-history-detail-table-view.mjs';
import {historyAsset,historyTipAttributes} from './match-history-hover.mjs';
import {rankTierLabel} from './core/rank-display.mjs';

const num=(v,d=0)=>Number.isFinite(v)?formatNumber(v,d):'未读取';
const pct=v=>Number.isFinite(v)?(v*100).toFixed(0)+'%':'未读取';
const time=v=>Number.isFinite(v)?`${Math.floor(v/60)}:${String(Math.floor(v%60)).padStart(2,'0')}`:'未读取';
const resultName={win:'胜利',loss:'失败',remake:'重开',abort:'已中止',unknown:'结果未读取'};
const positions={TOP:'上路',JUNGLE:'打野',MIDDLE:'中路',BOTTOM:'下路',UTILITY:'辅助'};
const roles={TOP:'top',JUNGLE:'jungle',MIDDLE:'mid',BOTTOM:'bottom',UTILITY:'support'};
const QUEUE_OPTIONS=[['','全部模式'],...Object.entries(QUEUES)];
const RESULT_OPTIONS=[['','全部'],['win','胜利'],['loss','失败'],['remake','重开'],['abort','中止']];
const POSITION_OPTIONS=[['','全部位置'],...Object.entries(positions)];
const SOURCE_OPTIONS=[['auto','自动（后台优先）'],['lcu','客户端'],['sgp','游戏后台']];
const DETAIL_TABS=[['summary','总览'],['stats','详尽表格'],['runes','符文'],['events','事件'],['builds','构建'],['timeline','时间线']];
const OBJECTIVE_ENTRIES=Object.entries({baron:'大龙',dragon:'小龙',tower:'防御塔',inhibitor:'水晶',riftHerald:'先锋',horde:'巢虫',atakhan:'厄塔汗'});

const runeStyleNameCache=new WeakMap();
const createdLocaleCache=new Map();

function getRuneStyleNameMap(runes){
 if(!Array.isArray(runes))return null;
 let map=runeStyleNameCache.get(runes);
 if(!map){
  map=new Map();
  for(let i=0;i<runes.length;i++)map.set(runes[i].id,runes[i].name);
  runeStyleNameCache.set(runes,map);
 }
 return map;
}

function formatCreatedTitle(created){
 if(!created)return '';
 let formatted=createdLocaleCache.get(created);
 if(formatted===undefined){
  formatted=e(new Date(created).toLocaleString('zh-CN'));
  if(createdLocaleCache.size<2048)createdLocaleCache.set(created,formatted);
 }
 return formatted;
}

const options=(values,selected)=>{
 const sel=String(selected??'');
 let html='';
 for(let i=0;i<values.length;i++){
  const [v,label]=values[i];
  html+=`<option value="${e(v)}" ${sel===String(v)?'selected':''}>${e(label)}</option>`;
 }
 return html;
};
const select=(name,label,values,value)=>`<label>${label}<select data-history-field="${name}">${options(values,value)}</select></label>`;
const hero=(data,id)=>clientChampion(data,id);
const participantResult=p=>(resultName[p?.result||'unknown']||resultName.unknown)+(p?.surrender===true?' · 投降':'');
const context=(p,game)=>({participant:p,game});
function playerHero(data,p,game,tip=true){const c=hero(data,p?.champion);return c?`<span class="history-champion-tip" ${tip?historyTipAttributes('champion',p.champion,context(p,game)):''}>${portrait(c)}${Number.isFinite(p.level)?`<small class="history-level">${p.level}</small>`:''}</span>`:'<span class="history-empty-icon">?</span>';}
function gear(data,p,game){
 const ctx=context(p,game),items=p?.items||[];
 let html='<span class="history-gear">';
 for(let i=0;i<items.length;i++)html+=historyAsset(data,'item',items[i],ctx);
 if(p?.roleBoundItem>0)html+=`<span data-history-role-item="${e(p.roleBoundItem)}" title="职责绑定装备">${historyAsset(data,'item',p.roleBoundItem,ctx)}</span>`;
 return html+'</span>';
}
function loadout(data,p,game){
 const ctx=context(p,game);
 const primary=p?.styles?.[0],secondary=p?.styles?.[1],keystone=Array.isArray(primary?.selections)&&primary.selections.length?primary.selections[0]?.perk:p?.runes?.[0];
 const styleMap=getRuneStyleNameMap(data.runes);
 const style=id=>styleMap?.get(id)||String(id);
 const rawAugments=p?.augments||[];
 let augHtml='';
 for(let i=0;i<rawAugments.length;i++){
  if(rawAugments[i]>0)augHtml+=historyAsset(data,'augment',rawAugments[i],ctx);
 }
 return `<span class="history-loadout"><span class="history-spell-pair" aria-label="召唤师技能">${historyAsset(data,'spell',p?.spells?.[0],ctx)}${historyAsset(data,'spell',p?.spells?.[1],ctx)}</span><span class="history-perk-pair" aria-label="基石与符文系">${historyAsset(data,'rune',keystone,ctx)}${secondary?.style>0?`<span data-history-secondary-style="${e(secondary.style)}" class="history-style-name" ${historyTipAttributes('style',secondary.style,ctx)} aria-label="副系 ${e(style(secondary.style))}">${e(style(secondary.style).slice(0,2))}</span>`:'<small>副系未读取</small>'}${primary?.style>0?`<span class="sr-only">主系 ${e(style(primary.style))}</span>`:''}</span>${augHtml?`<span class="history-augments" aria-label="强化符文">${augHtml}</span>`:''}</span>`;
}
const originalAnalysis=games=>{try{return analyzeAkariHistory(games);}catch{return null;}};
export function historyMatchAkariScore(game,fullAnalysis){
 const single=fullAnalysis?.map&&Object.hasOwn(fullAnalysis.map,game.id)?fullAnalysis.map[game.id]:originalAnalysis([game])?.map?.[game.id];
 return Number.isFinite(single?.akariScore?.total)?single.akariScore:null;
}
function relationshipRecordIndexed(player,gamesById){
 let wins=0,losses=0;
 const pGames=player.games;
 for(let i=0;i<pGames.length;i++){
  const game=gamesById.get(pGames[i]);
  if(!game||game.pve)continue;
  const res=game.self?.result;
  if(res==='win')wins++;
  else if(res==='loss')losses++;
 }
 const other=player.count-wins-losses;
 return `${player.ally?'同队':'对手'} ${player.count} 局 · 我方 ${wins} 胜 / ${losses} 负${other>0?' · 其他 '+other+' 局（重开 / 中止 / 未知）':''}`;
}
export function historySummaryView(data,games,page){
 const a=analyzeMatches(games),full=page.fullAnalysis===undefined?originalAnalysis(games):page.fullAnalysis;
 a.score=Number.isFinite(full?.akariScore?.total)?full.akariScore:null;
 if(full?.count>0&&full.summary){a.kda=full.summary.avgKda;a.kp=full.summary.avgKillParticipation;a.damage=full.summary.avgChampionDamagePercentageOfTeam;a.cs=full.summary.avgCsPerMinute;}
 const topRelationships=a.relationships.slice(0,20);
 let gamesById=null;
 if(topRelationships.length){
  gamesById=new Map();
  for(let i=0;i<games.length;i++)gamesById.set(games[i].id,games[i]);
 }
 return `<aside class="history-summary"><h2>总览</h2><p class="muted">已加载 ${page.games.length} 局 · 筛选后 ${games.length} 局</p><div class="history-win"><strong>${pct(a.winRate)}</strong><span>${a.wins} 胜 / ${a.losses} 负</span></div><p class="muted">有效样本 ${a.count} 局${a.remakes?' · '+a.remakes+' 局重开':''}${a.aborted?' · '+a.aborted+' 局中止':''}</p><dl><div><dt>Akari 参考评分</dt><dd>${a.score?num(a.score.total,2)+' / 17':'资料不足'}</dd></div><div><dt>平均 KDA</dt><dd>${num(a.kda,2)}</dd></div><div><dt>平均参团率</dt><dd>${pct(a.kp)}</dd></div><div><dt>平均伤害占比</dt><dd>${pct(a.damage)}</dd></div><div><dt>分均补刀</dt><dd>${num(a.cs,1)}</dd></div></dl>${page.start===0&&a.streak.count>=2?`<p class="history-streak">${a.streak.count} 连${a.streak.result==='win'?'胜':'败'}</p>`:''}<h3>英雄使用</h3><div class="history-champion-usage">${a.champions.slice(0,12).map(c=>`<button data-action="history-champion" data-id="${c.champion}" title="${e(hero(data,c.champion)?.name||c.champion)} · ${c.count} 局 · ${pct(c.wins/c.count)}">${playerHero(data,c,undefined,false)}<small>${c.count}</small></button>`).join('')||'<p class="muted">没有有效样本</p>'}</div>${a.positions.length?`<details><summary>分路统计</summary>${a.positions.map(p=>`<p>${e(positions[p.position]||p.position)} · ${p.count} 局 · ${pct(p.wins/p.count)}</p>`).join('')}</details>`:''}<details><summary>近期共同对局</summary>${topRelationships.map(p=>`<button class="history-related" data-action="history-player" data-puuid="${e(p.puuid)}" data-server="${e(page.server)}">${e(p.name||'玩家')}<small>${e(relationshipRecordIndexed(p,gamesById))}</small></button>`).join('')||'<p>没有读取到共同对局</p>'}</details><small class="history-summary-note">参考评分为 Akari 自定义权重，非官方评分。未读取的数据不计作零。</small></aside>`;
}
const summary=historySummaryView;
const total=(players,key)=>players.length&&players.every(p=>Number.isFinite(p[key]))?players.reduce((sum,p)=>sum+p[key],0):null;
function damageCell(p,game,key,max){
 const value=p[key],width=Math.max(0,Math.min(100,Number.isFinite(value)?value/max*100:0));
 return `<div class="history-damage-cell" ${historyTipAttributes(key==='damage'?'damage':'taken',p.id,context(p,game))}><span>${num(value)}</span><div class="history-stat-bar" aria-hidden="true"><svg class="history-stat-fill" viewBox="0 0 100 5" preserveAspectRatio="none" aria-hidden="true"><rect width="${width.toFixed(2)}" height="5" rx="2" fill="currentColor"/></svg></div></div>`;
}
export function historyMatchSummaryView(data,d){
 const game=d.game;
 let maxDamage=1,maxDamageTaken=1;
 const allParts=game.participants||[];
 for(let i=0;i<allParts.length;i++){
  const p=allParts[i];
  if(Number.isFinite(p.damage)&&p.damage>maxDamage)maxDamage=p.damage;
  if(Number.isFinite(p.damageTaken)&&p.damageTaken>maxDamageTaken)maxDamageTaken=p.damageTaken;
 }
 return (game.teams||[]).map(team=>{
  const members=allParts.filter(p=>p.team===team.key),teamName=team.key.startsWith('CHERRY-')?'小队 '+team.key.slice(7):team.key==='TEAM-100'?'蓝色方':team.key==='TEAM-200'?'红色方':'队伍未读取';
  return `<section class="history-team ${e(team.result)}"><header class="history-team-heading"><strong>${resultName[team.result]||resultName.unknown}</strong><span>${e(teamName)}${members.some(p=>p.surrender===true)?' · 投降':''}${team.placement?' · 第 '+team.placement+' 名':''}</span><span>${num(team.kills)} / ${num(total(members,'deaths'))} / ${num(total(members,'assists'))}</span><span>${num(team.gold)} 金币</span><div class="history-objectives">${OBJECTIVE_ENTRIES.map(([key,label])=>`<span data-history-objective="${key}">${label} ${num(team.objectives?.[key])}</span>`).join('')}</div><div class="history-bans"><span class="sr-only">禁用：</span>${(team.bans||[]).length?team.bans.map(id=>{const champion=hero(data,id);return `<span data-history-ban="${e(id)}" title="${e(champion?.name||'英雄 '+id)}">${champion?portrait(champion):e(id)}</span>`;}).join(''):'<span class="sr-only">禁用记录未提供</span>'}</div></header><div class="history-table-scroll history-team-scroll"><table class="history-team-table"><thead><tr><th>玩家 / 分路</th><th>K / D / A</th><th>伤害</th><th>承伤</th><th>补刀 / 金币</th><th>装备</th></tr></thead><tbody>${members.map(p=>`<tr class="${game.self?.id===p.id?'history-self':''}" data-history-participant="${e(p.id)}"><td><div class="history-player">${playerHero(data,p,game)}${loadout(data,p,game)}<div class="history-player-name">${p.puuid?`<button data-action="history-player" data-puuid="${e(p.puuid)}" title="${e(p.name||'玩家')}">${e(p.name||'玩家')}</button>`:e(p.name||'身份未读取')}<small>${roleIcon(roles[p.position])}${e(positions[p.position]||p.position||'位置未读取')}</small></div></div></td><td><span class="history-kda-value" ${historyTipAttributes('kda',p.id,context(p,game))}>${num(p.kills)} / <em>${num(p.deaths)}</em> / ${num(p.assists)}<small>${num(p.kda,2)} KDA · ${pct(p.kp)}</small></span></td><td>${damageCell(p,game,'damage',maxDamage)}</td><td>${damageCell(p,game,'damageTaken',maxDamageTaken)}</td><td><span>${num(p.cs)} 补兵 <small>${num(p.csPerMinute,1)} / 分</small></span><small>${num(p.gold)} 金</small></td><td>${gear(data,p,game)}</td></tr>`).join('')}</tbody></table></div></section>`;
 }).join('')+historyComparisonView(d);
}
function detailView(data,d,id){
 const selected=DETAIL_TABS.some(([key])=>key===d.section)?d.section:'summary';
 const content=selected==='runes'?historyRunesView(data,d.game):selected==='timeline'?historyTimelineChart(d):selected==='builds'?historyBuildsView(d,data):selected==='events'?historyEventsView(d):selected==='stats'?historyDetailTableView(d,data):historyMatchSummaryView(data,d);
 return `<section class="history-details"><div class="history-detail-toolbar"><div class="history-detail-tabs" role="tablist" aria-label="本局详情">${DETAIL_TABS.map(([key,label])=>button('history-detail',label,'',selected===key?'active':'quiet',`role="tab" aria-selected="${selected===key}" data-id="${id}" data-section="${key}" id="history-tab-${id}-${key}" aria-controls="history-content-${id}"`)).join('')}</div><div class="history-detail-actions">${button('history-replay','','play','small quiet icon-only',`data-id="${id}" data-replay="status" aria-label="检查回放" title="检查回放"`)}${button('history-simulate','','sword','small quiet icon-only',`data-id="${id}" aria-label="用本局阵容演练实时对局" title="用本局阵容演练实时对局"`)}</div></div>${d.notice?`<p class="history-notice">${e(d.notice)}</p>`:''}${d.error?`<p class="history-error" role="alert">${e(d.error)} ${button('history-detail','重试','','small',`data-id="${id}" data-section="${selected}"`)}</p>`:''}${d.loading?'<p role="status">正在读取对局数据…</p>':''}<div id="history-content-${id}" role="tabpanel" aria-labelledby="history-tab-${id}-${selected}">${content}</div><div class="history-replay">${button('history-replay','下载回放','download','small quiet',`data-id="${id}" data-replay="download"`)}${button('history-replay','观看回放','','small quiet',`data-id="${id}" data-replay="watch"`)}${d.replay?`<small>${d.replay.pollingPaused?'自动检查已暂停，可点检查回放':e(d.replay.state||'请求已发送')}${d.replay.progress!=null?' · '+num(d.replay.progress)+'%':''}</small>`:''}</div></section>`;
}
// The roster preview is a dense summary: portraits are plain images (no tips,
// no tab stops) and names are plain text, because the expanded team table still
// links every name. Arena games have up to eight subteams, and even one unknown
// subteam key would collapse into a single unreadable column, so Arena always
// shows the summary instead.
function rosterPreview(data,m){
 const parts=m.participants||[];
 const teams=[];
 let t0=undefined,t1=undefined;
 for(let i=0;i<parts.length;i++){
  const t=parts[i].team;
  if(t===t0||t===t1)continue;
  if(t0===undefined){t0=t;teams.push(t);}
  else if(t1===undefined){t1=t;teams.push(t);}
  else if(!teams.includes(t))teams.push(t);
 }
 if(m.arena||teams.length>2){
  const known=m.arena?teams.filter(team=>/^CHERRY-[1-9]\d*$/.test(team)):teams;
  const label=!known.length?'小队未读取':known.length<teams.length?`已知 ${known.length} 队 · 部分未读取`:`${known.length} 支小队`;
  return `<div class="history-roster-preview is-summary" aria-label="本局阵容">${label} · ${parts.length} 人</div>`;
 }
 let cols='';
 for(let ti=0;ti<teams.length;ti++){
  const team=teams[ti];
  let membersHtml='';
  for(let i=0;i<parts.length;i++){
   const p=parts[i];
   if(p.team===team)membersHtml+=`<span class="history-roster-member">${playerHero(data,p,m,false)}<span>${e(p.name||'身份未读取')}</span></span>`;
  }
  cols+=`<div>${membersHtml}</div>`;
 }
 return `<div class="history-roster-preview" aria-label="本局阵容">${cols}</div>`;
}
function card(data,m,d,fullAnalysis){
 const p=m.self,score=historyMatchAkariScore(m,fullAnalysis),open=!!d?.open;
 return `<article class="history-match ${e(p?.result||'unknown')}" data-history-match="${m.id}" data-history-expanded="${open}"><div class="history-match-main"><div class="history-card-body"><div class="history-card-stats"><div class="history-champion">${playerHero(data,p,m)}</div>${loadout(data,p,m)}<div class="history-kda" ${historyTipAttributes('kda',p?.id,context(p,m))}><strong>${num(p?.kills)} / <em>${num(p?.deaths)}</em> / ${num(p?.assists)}</strong><small>${num(p?.kda,2)} KDA · ${pct(p?.kp)}</small></div><div class="history-card-damage" ${historyTipAttributes('damage',p?.id,context(p,m))}><strong>${pct(p?.damageShare)}</strong><small>${num(p?.damage)} 伤害</small></div><div class="history-card-cs"><strong>${num(p?.cs)} <small>补兵</small></strong><small>${num(p?.csPerMinute,1)} / 分钟</small></div></div><div class="history-card-equipment"><strong class="history-result">${e(participantResult(p))}</strong>${gear(data,p,m)}${score?`<small class="history-score">Akari 参考 ${num(score.total,2)}</small>`:''}</div><div class="history-card-meta"><span>${e(queueName(m.queue))}</span><span>${time(m.duration)}</span><time title="${formatCreatedTitle(m.created)}">${m.created?shortDateTimeLabel(m.created,'时间未读取'):'时间未读取'}</time><span>${m.map===11?'召唤师峡谷':m.map===12?'嚎哭深渊':e(m.mode||'地图未读取')}</span></div></div>${rosterPreview(data,m)}${button('history-detail',icon('chevron'),'','history-expand quiet',`data-id="${m.id}" data-section="toggle" aria-expanded="${open}" aria-controls="history-panel-${m.id}" aria-label="${open?'收起':'展开'}本局详情"`)}</div><div id="history-panel-${m.id}" ${open?'':'hidden'}>${open?detailView(data,d,m.id):''}</div></article>`;
}
function filters(tab,page,data){
 const seenChamps=new Set(),champChoices=[['','全部英雄']];
 for(let i=0;i<page.games.length;i++){
  const id=page.games[i].self?.champion;
  if(id&&!seenChamps.has(id)){seenChamps.add(id);champChoices.push([id,hero(data,id)?.name||id]);}
 }
 return `<div class="history-filters">${select('filter-result','结果',RESULT_OPTIONS,tab.filter.result)}${select('filter-queue','模式',QUEUE_OPTIONS,tab.filter.queue)}${select('filter-champion','英雄',champChoices,tab.filter.champion)}${select('filter-position','分路',POSITION_OPTIONS,tab.filter.position)}<label>最低 KDA<input type="number" min="0" max="100" step="0.5" data-history-field="filter-minKda" value="${e(tab.filter.minKda||'')}"></label><label>起始日期<input type="date" data-history-field="filter-from" value="${e(tab.filter.from||'')}"></label><label>结束日期<input type="date" data-history-field="filter-to" value="${e(tab.filter.to||'')}"></label><label class="history-checkbox"><input type="checkbox" data-history-field="filter-excludePve" ${tab.filter.excludePve?'checked':''}>排除人机 / 自定义</label>${button('history-filter-clear','清除筛选','','small quiet')}</div>`;
}
const tierText=(tier,division)=>rankTierLabel(tier,{division});
function profileView(tab,page,state){
 return `<div class="history-profile"><div class="history-profile-identity"><span class="history-profile-avatar">${icon('user')}</span><div><h2>${e(page.player.name||'玩家')}</h2><span>${e(page.source==='sgp'?'游戏后台':'当前大区客户端')} · ${e((state.servers||[]).find(s=>s.id===page.server)?.name||page.server||'当前大区')} · 等级 ${num(page.player.level)}</span></div></div><div class="history-ranked">${['RANKED_SOLO_5x5','RANKED_FLEX_SR'].map(queue=>{const q=tab.profile?.ranked?.find(value=>value.queue===queue);return `<div class="history-rank-card"><small>${queue==='RANKED_SOLO_5x5'?'单双排位':'灵活排位'}</small><strong>${e(q?tierText(q.tier,q.division):'排位未读取')}</strong><span>${q?`${num(q.wins)} 胜 ${num(q.losses)} 负 · ${num(q.lp)} LP`:'查询后显示公开资料'}</span></div>`;}).join('')}</div>${button('history-refresh','','refresh','quiet icon-only','aria-label="刷新玩家资料"')}${page.notice?`<p class="history-notice">${e(page.notice)}</p>`:''}</div>`;
}
function masteryView(tab,data){
 if(!tab.profile)return '';
 const all=tab.profile.mastery||[];
 return `<section class="history-mastery-panel"><header><h3>英雄点数</h3><small>${all.length} 位英雄</small></header>${all.slice(0,8).map(p=>`<div class="history-mastery-row">${playerHero(data,p)}<span><b>${e(hero(data,p.champion)?.name||(Number(p.champion)>0?`英雄 ${p.champion}`:p.champion))}</b><small>${num(p.level)} 级</small></span><span>${num(p.points)}<small>英雄点数</small></span></div>`).join('')||'<p class="muted">暂未读取</p>'}${tab.profile.notice?`<small>${e(tab.profile.notice)}</small>`:''}</section>`;
}
export function matchHistorySearchView(state){return `<div class="modal-backdrop" data-backdrop="true"><section class="modal" role="dialog" aria-modal="true" aria-label="玩家搜索结果"><header class="modal-header"><h2>选择玩家</h2>${button('close','','close','quiet icon-only')}</header><div class="panel-body">${state.searchResults.map(p=>`<button class="history-related" data-action="history-player" data-puuid="${e(p.puuid)}" data-server="${e(p.server)}">${e(p.name)}<small>查看战绩</small></button>`).join('')}</div></section></div>`;}
// Every detail update lists all cards again, and an expanded events or builds
// card is a large HTML string. Reuse a card's markup until its game, detail
// state, page analysis or bundled data changes. Large objects are compared by
// identity (the controller replaces them); small detail fields by value.
const cardCache=new WeakMap(),objectIds=new WeakMap();let nextObjectId=0;
const objectId=value=>{if(!value||typeof value!=='object')return '';let id=objectIds.get(value);if(id===undefined)objectIds.set(value,id=++nextObjectId);return id;};
const detailKey=d=>{
 if(!d)return '';
 const keys=Object.keys(d);
 if(!keys.length)return '';
 keys.sort();
 const pairs=new Array(keys.length);
 for(let i=0;i<keys.length;i++){
  const k=keys[i];
  pairs[i]=[k,k==='game'||k==='timeline'||k==='flight'?objectId(d[k]):d[k]];
 }
 return JSON.stringify(pairs);
};
function cachedCard(data,game,d,fullAnalysis){
 const key=`${objectId(data)}|${objectId(fullAnalysis)}|${detailKey(d)}`,cached=cardCache.get(game);
 if(cached?.key===key)return cached.html;
 const html=card(data,game,d,fullAnalysis);cardCache.set(game,{key,html});return html;
}
export function historyCardsView(state,data){
 const tab=state.tabs.find(t=>t.id===state.current),page=tab?.page,games=filterMatches(page?.games||[],tab?.filter);
 return {tab:tab?.id??0,items:games.map(game=>({id:game.id,html:cachedCard(data,game,tab.details[game.id],page.fullAnalysis)})),empty:page?.games.length?'已加载对局中没有符合条件的战绩':'客户端返回的战绩为空'};
}
export function matchHistoryView(state,data,{vueCards=false}={}){
 const tab=state.tabs.find(t=>t.id===state.current),page=tab?.page,games=filterMatches(page?.games||[],tab?.filter),servers=[['','当前大区'],...(state.servers||[]).map(s=>[s.id,s.name])];
 const searchOptions=`<details class="history-search-disclosure" data-disclosure-key="history-search"><summary class="history-search-options-btn" title="高级搜索设置（数据源 / 大区）" aria-label="数据源与大区设置">⋯</summary><div class="history-search-options-dropdown">${select('source','数据源',SOURCE_OPTIONS,state.source)}${select('server','大区',servers,state.server)}</div></details>`;
 const searchBar=`<form id="history-search" class="history-search-bar"><div class="history-search-input-wrap">${icon('search')}<input id="history-query" value="${e(state.query)}" placeholder="名字#标签" maxlength="81" autocomplete="off" aria-label="搜索玩家 ID"></div>${searchOptions}<button class="btn primary small history-search-btn" type="submit">查询战绩</button>${state.searchResults?.length?button('history-search-results','上次结果','','small quiet','title="查看已加载的玩家搜索结果，不重新查询"'):''}</form>`;
 const tabs=`<div class="history-tabs" role="tablist" aria-label="查询玩家">${state.tabs.map(t=>`<div class="${state.current===t.id?'active':''}"><button role="tab" aria-selected="${state.current===t.id}" data-action="history-tab" data-id="${t.id}">${e(t.page?.player.name||t.options.query||'我的战绩')}</button><button data-action="history-close" data-id="${t.id}" aria-label="关闭玩家标签">×</button></div>`).join('')}</div>`;
 const controls=page?`${state.compact?'<details class="history-sidebar-controls" data-disclosure-key="history-query-controls"><summary>队列、分页与筛选</summary>':'<section class="history-sidebar-controls">'}<div data-history-slot="sidebar-controls"></div><details class="history-filter-panel" data-disclosure-key="history-filter-panel"><summary>页内筛选</summary>${filters(tab,page,data)}<div data-history-slot="advanced-filters"></div></details>${state.compact?'</details>':'</section>'}`:'';
 const content=!tab?(state.championUsage?.status==='loading'?'':'<div class="history-empty">连接客户端后自动加载最近对局</div>'):!page?(!tab.loading?(tab.error
 // The error banner already explains the failure and offers a retry. Do not
 // blame the client connection when the client is connected but the data
 // source failed, and say what still works.
 ?(state.championUsage?.cached?'<div class="history-empty">战绩列表暂时无法读取；常用英雄统计来自本机缓存，选人推荐不受影响。</div>':'')
  :'<div class="history-empty">连接客户端后重试查询</div>'):''):`${profileView(tab,page,state)}<div class="history-layout"><div class="history-left-column">${controls}${summary(data,games,page)}${masteryView(tab,data)}<div data-history-slot="sidebar-extra"></div></div><div class="history-list"><div class="history-pagination">${button('history-prev','','arrow','small quiet',`aria-label="上一页" ${tab.loading||page.start===0?'disabled':''}`)}<span>第 ${Math.floor(page.start/page.count)+1} 页 · 每页 ${page.count} 局</span>${button('history-next','','arrow','small quiet',`aria-label="下一页" ${tab.loading||!page.hasMore?'disabled':''}`)}${button('history-refresh','','refresh','small quiet','aria-label="刷新战绩"')}${button('history-collect','批量加载','','small quiet',tab.loading?'disabled':'')}</div>${vueCards?'<div data-vue-route="history"></div>':games.map(m=>cachedCard(data,m,tab.details[m.id],page.fullAnalysis)).join('')||`<div class="history-empty">${page.games.length?'已加载对局中没有符合条件的战绩':'客户端返回的战绩为空'}</div>`}</div></div>`;
 return `<div class="history-page"><header class="history-heading"><div class="history-heading-actions">${searchBar}${button('history-self','我的战绩','user','small quiet')}</div></header>${championUsageView(state.championUsage,data,{mass:state.familiarityMass})}${tabs}${tab?.error?`<p class="history-error" role="alert">${e(tab.error)} ${button('history-refresh','重试','','small')}</p>`:''}${tab?.loading?`<p class="history-loading" role="status">${tab.collecting?'正在收集更多对局，已加载 '+(page?.games.length||0)+' 局':'正在查询战绩…'} ${tab.collecting?button('history-stop','停止','','small quiet'):''}</p>`:''}${content}<footer class="history-footer">数据来自已登录客户端与游戏后台 · 接口不可用时保留错误说明 · 不读取游戏内存</footer></div>`;
}
