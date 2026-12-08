import {escape as e,asset,button} from './ui.mjs';
import {hexRecommendations} from './core/hex-recommendations.mjs';
import {hexOrdinaryAugments,hexManualAugments} from './core/hex-acquisition.mjs';
import {isCurrentHexData,isReadableHexData,HEX_DATA_PENDING} from './core/hex-data-current.mjs';
import {validHexReference} from './core/builds.mjs';
import {hexPlayerRoutes} from './core/hex-routes.mjs';
import {renderHexRoutes} from './hex-routes-view.mjs';
import {hexDecision} from './core/hex-decisions.mjs';
import {renderHexDecision} from './hex-decision-view.mjs';
import {hexItemSynergies} from './core/hex-item-synergies.mjs';
import {describeRadarEvidenceScope,getRadarEvidenceAugmentIds,isAllowedCommunityUrl} from './core/community-radar.mjs';
import {compatibleRadarPlay} from './core/hex-augment-tiers.mjs';
import {augmentIndex,championIndex} from './core/client-dictionary.mjs';

const datalistCache=new WeakMap();

function getManualOptionHtmlEntries(data){
 const augments=data?.augments;
 const manual=hexManualAugments(data);
 if(!Array.isArray(augments))return manual.map(a=>({id:a.id,html:`<option value="${e(a.name)} · #${a.id}"></option>`}));
 const cached=datalistCache.get(augments);
 if(cached&&cached.patch===data.patch&&cached.len===manual.length){
  let same=true;
  for(let i=0;i<manual.length;i++){
   if(cached.entries[i].id!==manual[i].id||cached.names[i]!==manual[i].name){same=false;break;}
  }
  if(same)return cached.entries;
 }
 const entries=manual.map(a=>({id:a.id,html:`<option value="${e(a.name)} · #${a.id}"></option>`}));
 const names=manual.map(a=>a.name);
 datalistCache.set(augments,{patch:data.patch,len:manual.length,names,entries});
 return entries;
}

export function renderHexSourceReference({data,hero,filtered=false}){
 if(!isCurrentHexData(data))return `<p class="bottom-note">${e(HEX_DATA_PENDING)}</p>`;
 const champion=championIndex(data.champions).byId.get(hero),ref=data.hexBuilds?.[hero];
 if(!champion||!validHexReference(ref,champion,data))return `<div class="callout">当前版本的英雄参考暂未就绪，旧版参考已停用。${button('refresh-hex','获取当前配置','refresh','small')}</div>`;
 const current=new Map(hexOrdinaryAugments(data).map(a=>[a.id,a])),known=ref.augmentIds.map(id=>current.get(id)).filter(Boolean),missing=ref.augmentIds.length-known.length;
 return `<section class="panel hex-reference"><div class="panel-head"><div><h3>${e(champion.name)}的强化参考</h3><p>先在局内实际出现的选项中找，选不到也不用强求。</p></div><button class="chip ${filtered?'active':''}" data-action="hex-hero-filter">${filtered?'查看全部强化':'只看这些强化'}</button></div><div class="panel-body"><div class="chips">${known.map(a=>`<button class="chip" data-action="augment-detail" data-id="${a.id}">${e(a.name)}</button>`).join('')}</div>${missing?`<p class="bottom-note">来源中 ${missing} 项强化未收录于当前资料，不作为当前可选项。</p>`:''}<p class="bottom-note">OP.GG 英雄页面所列参考 · 全球海克斯大乱斗 · ${e(ref.patch)}。这份清单不预测胜率，已选强化之间的配合仍需结合效果判断。</p><button class="source-link" data-action="link" data-url="${e(ref.sourceUrl)}">查看来源 ↗</button></div></section>`;
}
const contextAttributes=round=>round?` data-hex-context="${e(round.context)}" data-hex-revision="${round.revision}"`:'';
function equipmentImpactView(equipment){
 return equipment.length?`<section class="hex-equipment-impact" aria-label="已选强化的装备影响"><h3>已选后，装备怎么搭</h3>${equipment.map(row=>`<details><summary>${e(row.title)}</summary><p>${e(row.why)}</p>${row.items.length?`<div class="hex-item-options">${row.items.map(item=>`<span>${asset('item',item.id,item.name)}${e(item.name)}</span>`).join('')}</div>`:''}</details>`).join('')}<small>机制建议，手动决定是否调整；不会自动改动你的装备方案。</small></section>`:'';
}
function adviceCard(row,{best=false,compare=false,ownedSet=null}={}){
 const headline=row.level==='conflict'?row.cautions[0]||row.description:row.mechanicReviewed?row.reasons.find(reason=>!reason.startsWith('当前版本 OP.GG'))||row.cautions[0]||row.description:row.description||row.cautions[0]||row.reasons[0],effectPreview=headline===row.description,seen=new Set([headline]);
 const paragraphs=(values,cls)=>values.filter(text=>{if(seen.has(text))return false;seen.add(text);return true;}).map(text=>`<p class="${cls}">${e(text)}</p>`).join('');
 const isOwned=Boolean(ownedSet?.has(row.id));
 return `<article class="hex-advice-row ${compare?'compare-card':''}" data-hex-level="${row.level}" data-augment="${row.id}"><header>${asset('augment',row.id,row.name)}<b>${e(row.name)}</b><small>${best?'优先看这项':e(compare?row.priority:row.label)}</small>${compare?button('compare-augment','×','','quiet small',`data-id="${row.id}" aria-label="移出比较${e(row.name)}"`):button('compare-augment','加入比较','','quiet small',`data-id="${row.id}"`)}</header><p class="hex-advice-summary" ${effectPreview?'data-effect-preview':''}>${e(headline)}</p><details data-disclosure-key="hex-${compare?'option':'advice'}-${row.id}"><summary>效果与依据</summary><p class="compare-effect">${e(row.description)}</p>${paragraphs(row.reasons,'compare-reason')}${paragraphs(row.interactions,'compare-interaction')}${paragraphs(row.cautions,'compare-caution')}${row.review?`<p>${e(row.review.label)} · ${e(row.review.note)} ${button('link','官方依据 ↗','','quiet small',`data-url="${e(row.review.sourceUrl)}"`)}</p>`:''}</details>${compare?button('own-augment',isOwned?'已标记':'我选了','check','small hex-choice-action',`data-id="${row.id}" aria-label="${e(row.name)}：标记为本局已选" ${isOwned?'disabled':''}`):''}</article>`;
}
function renderHexMayhemItems(data,hero){
 const feed=data?.hexItemStats;
 const stats=feed?.patch&&feed.patch===data.patch?feed.champions?.[hero]:null;
 if(!stats)return '';
 const purchasable=id=>{const item=data.items?.[id];return !!(item&&item.maps?.['12']&&item.inStore&&item.gold?.purchasable!==false);};
 const firsts=(stats.firstItems||[]).filter(r=>purchasable(r.id)).slice(0,3);
 const builds=(stats.coreBuilds||[]).filter(b=>b.items?.length>=2&&b.items.every(purchasable)).slice(0,3);
 if(!firsts.length&&!builds.length)return '';
 const fmtDelta=d=>{const v=Math.round(d*10)/10;return `<span class="${v>0?'hex-delta-pos':v<0?'hex-delta-neg':''}">${v>0?'+':''}${v.toFixed(1)}%</span>`;};
 const firstHtml=firsts.length?`<div class="hex-mayhem-group"><h4>热门首件</h4><div class="hex-mayhem-list">${firsts.map(r=>{const item=data.items[r.id];return `<div class="hex-mayhem-row">${asset('item',r.id,item.name)}<span class="hex-mayhem-name">${e(item.name)}</span><span class="hex-mayhem-stat"><b>${r.winRate.toFixed(1)}%</b> ${fmtDelta(r.winRate-r.baselineWinRate)} · 选 ${r.pickRate.toFixed(1)}% · ${r.games} 局</span></div>`;}).join('')}</div></div>`:'';
 const buildsHtml=builds.length?`<div class="hex-mayhem-group"><h4>核心出装组合</h4><div class="hex-mayhem-list">${builds.map(b=>`<div class="hex-mayhem-row"><div class="hex-mayhem-icons">${b.items.map(id=>asset('item',id,data.items[id].name)).join('')}</div><span class="hex-mayhem-stat"><b>${b.winRate.toFixed(1)}%</b> ${fmtDelta(b.winRate-b.baselineWinRate)} · 选 ${b.pickRate.toFixed(1)}% · ${b.games} 局</span></div>`).join('')}</div></div>`:'';
 return `<details class="hex-mayhem-items" open><summary>热门出装胜率 · Mayhem:Meta ${e(stats.patch)}</summary>${firstHtml}${buildsHtml}<p class="bottom-note">来源：Mayhem:Meta · 补丁 ${e(stats.patch)} · 样本统计（非国服官榜）。</p></details>`;
}
export function renderHexAdvice({data,hero,owned=[],round=null}){
 const mayhemItemsHtml=hero?renderHexMayhemItems(data,hero):'';
 if(!isCurrentHexData(data)){
  const pending=`<p class="bottom-note">${e(HEX_DATA_PENDING)}</p>`;
  return mayhemItemsHtml?`<section class="hex-player-advice" aria-label="英雄出装统计"${contextAttributes(round)}>${pending}${mayhemItemsHtml}</section>`:pending;
 }
 if(!hero)return '<p class="bottom-note">选择英雄后显示对应的强化参考与装备影响。</p>';
 const advice=hexRecommendations({data,hero,owned});
 return `<section class="hex-player-advice" aria-label="英雄强化建议"${contextAttributes(round)}><header><h3>这个英雄，先看这些</h3><small>${advice.source?e(advice.source.patch)+' · 英雄参考':'当前机制参考'}</small></header>${advice.rows.length?advice.rows.slice(0,3).map(row=>adviceCard(row)).join('')+(advice.rows.length>3?`<details class="hex-advice-more"><summary>更多参考 · ${advice.rows.length-3}</summary>${advice.rows.slice(3).map(row=>adviceCard(row)).join('')}</details>`:''):'<p class="bottom-note">当前版本缺少已核实的英雄强化建议，可先比较局内实际选项。</p>'}${mayhemItemsHtml}<details class="hex-advice-method"><summary>推荐依据</summary><p>按当前英雄来源、已核实的触发条件与已选强化说明。不是胜率榜，也不保证局内出现；未核实的适用技能会明确提示。</p>${advice.source?button('link','查看英雄来源 ↗','','quiet small',`data-url="${e(advice.source.url)}"`):''}</details></section>`;
}
function renderHexRadarMatches({data,hero,options,owned}){
 const radar=data?.communityRadar;
 if(!hero||!options.length||!radar?.patch||radar.patch!==data.patch||!Array.isArray(radar.plays))return '';
 const offered=new Set(options),ownedIds=new Set(owned);
 const matches=[];
 for(let i=0;i<radar.plays.length;i++){
  const play=radar.plays[i];
  if(play.hero!==hero)continue;
  const ownedMatches=play.augmentIds.filter(id=>ownedIds.has(id));
  const warning=!compatibleRadarPlay(play,owned);
  const offers=[];
  for(let j=0;j<play.augmentIds.length;j++){
   const id=play.augmentIds[j];
   if(!offered.has(id))continue;
   offers.push({id,warning,partners:ownedMatches.filter(other=>other!==id)});
  }
  if(!offers.length)continue;
  const priority=offers.some(offer=>offer.warning)?2:offers.some(offer=>offer.partners.length)?1:0;
  matches.push({play,offers,priority});
 }
 if(!matches.length)return '';
 matches.sort((a,b)=>b.priority-a.priority);
 const byId=augmentIndex(data.augments).byId;
 const name=id=>`「${e(byId.get(id)?.name||`强化 #${id}`)}」`;
 return `<section class="hex-equipment-impact" aria-label="社区套路匹配"><h3>社区套路匹配</h3>${matches.map(({play,offers})=>{
  const playWarning=play.evidenceTier==='conflict-warning';
  const scope=playWarning?play.summary:describeRadarEvidenceScope(play,data);
  const statIds=getRadarEvidenceAugmentIds(play,data);
  const rate=statIds.length&&Number.isFinite(play.stats?.winRate)?` · 胜率 ${play.stats.winRate.toFixed(2)}%`:'';
  const source=isAllowedCommunityUrl(play.url)?button('link','原帖/视频','','quiet small',`data-url="${e(play.url)}"`):'';
  return `<article class="hex-advice-row"><header><b class="hex-radar-title">${e(play.title)}</b>${source}</header>
   ${offers.map(({id,warning,partners})=>{
    const badge=warning?'机制冲突警告':partners.length?'凑齐套路':'单卡匹配';
    const partnersHtml=partners.length?` · 已选 ${partners.map(name).join('、')}`:'';
    const conflictHint=warning&&!playWarning?' · 这条路线含与已选冲突的强化，回归基本功会禁用终极技能':'';
    return `<p><span class="hex-radar-badge ${warning?'conflict-warning':'community-trending'}">${badge}</span> ${name(id)}${partnersHtml}${conflictHint}</p>`;
   }).join('')}
   <p class="hex-radar-summary">${e(scope)}${rate}</p>
  </article>`;
 }).join('')}</section>`;
}
export function renderHexComparison({data,hero,options,owned,round=null,plan=null,surface='page'}){
 const radarMatchesHtml=renderHexRadarMatches({data,hero,options,owned});
 if(!isCurrentHexData(data)&&!isReadableHexData(data))return `<section class="hex-comparison"${contextAttributes(round)}><p class="bottom-note">${e(HEX_DATA_PENDING)}</p><div class="chips">${owned.map(id=>`<button class="chip active" data-action="remove-owned" data-id="${id}">旧记录 #${id} ×</button>`).join('')}</div>${options.length?button('clear-compare','清空旧选项','','quiet small'):''}${radarMatchesHtml}</section>`;
 const augById=augmentIndex(data.augments).byId;
 const lookup=id=>augById.get(id)?.name||'未收录强化 #'+id;
 const decision=hexDecision({data,hero,options,owned}),advice={rows:decision.rows,bestChoice:decision.rows.find(row=>row.top)?.id,equipment:decision.equipment};
 const authored=hexPlayerRoutes({data,hero,options,owned}),authoredIds=new Set(authored.map(r=>r.augment.id));
 const bound=plan?.selection?.id===hero&&plan.selection.mode==='hex'&&plan.build?.champion===hero&&plan.build.mode==='hex';
 const synergies=hexItemSynergies({data,hero,options,owned,preparedItems:bound?plan.build.items:[]}).filter(row=>!authoredIds.has(row.augment.id));
 const routes=[...authored,...synergies].sort((a,b)=>Number(b.state==='owned')-Number(a.state==='owned')),covered=new Set(routes.map(route=>route.augment.id));
 const listId="hex-option-list-"+e(surface);
 const optionSet=new Set(options),ownedSet=new Set(owned);
 let optionEntry='';
 if(options.length<3){
  const manualEntries=getManualOptionHtmlEntries(data);
  const datalistParts=[];
  for(let i=0;i<manualEntries.length;i++)if(!optionSet.has(manualEntries[i].id))datalistParts.push(manualEntries[i].html);
  optionEntry=`<div class="hex-option-entry"><input class="input" data-hex-option-input list="${listId}" aria-label="添加局内强化选项" placeholder="录入本轮实际出现的强化" autocomplete="off"/><datalist id="${listId}">${datalistParts.join('')}</datalist></div>`;
 }
 return `<section class="panel hex-comparison" aria-label="本轮强化三选一"${contextAttributes(round)}><header class="panel-head"><h3>这轮三选一</h3><small>${round&&!round.gameId?'手动预览':'手动录入实际选项'} · ${options.length}/3</small>${options.length?button('clear-compare','清空','','quiet small'):''}</header><div class="panel-body">${optionEntry}${owned.length>6?`<details class="hex-owned-details" data-disclosure-key="hex-owned-${e(round?.context||hero)}"><summary>${round&&!round.gameId?'预览已选':'本局已选'} · ${owned.length}</summary><div class="chips">${owned.map(id=>`<button class="chip active" data-action="remove-owned" data-id="${id}">${e(lookup(id))} ×</button>`).join('')||'<small>还没有标记</small>'}</div></details>`:`<div class="hex-owned"><b>${round&&!round.gameId?'预览已选':'本局已选'}</b><div class="chips">${owned.map(id=>`<button class="chip active" data-action="remove-owned" data-id="${id}">${e(lookup(id))} ×</button>`).join('')||'<small>还没有标记</small>'}</div></div>`}${options.length?(advice.rows.length?advice.rows.map(row=>adviceCard(row,{best:advice.bestChoice===row.id,compare:true,ownedSet})).join(''):`<div class="chips">${options.map(id=>`<button class="chip" data-action="compare-augment" data-id="${id}">${e(lookup(id))} ×</button>`).join('')}</div><p class="bottom-note">当前版本的通用适配仍待复核；已核对的社区路线单独显示。</p>`):routes.length?'':'<p class="bottom-note">按局内出现的强化录入，再比较触发条件与当前搭配。</p>'}${renderHexDecision(decision,{options:options.length})}${renderHexRoutes(routes)}${radarMatchesHtml}${equipmentImpactView(advice.equipment.filter(row=>!covered.has(row.augment)))}<details class="hex-advice-method"><summary>比较说明</summary><p>已选是本局记录，备选是想玩的清单。比较按人工机制和当前英雄来源解释，不预测出现概率或组合胜率。</p></details></div></section>`;
}
