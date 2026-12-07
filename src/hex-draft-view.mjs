import {hexPartyDraft} from './core/hex-party-draft.mjs';
import {hexAugmentStatistics} from './core/hex-augment-statistics.mjs';
import {escape as e,portrait,button,asset} from './ui.mjs';

const labels={self:'我',party:'我们',teammate:'队友'};
export function hexDraftView({data,client,slots=[],clickPrepare=true,readOnly=false}){
 const model=hexPartyDraft({data,client,slots});
 const selectable=new Set(model.board.filter(p=>p.available).map(p=>p.hero.id));
 const member=(p,evidence)=>{const pick=!readOnly&&clickPrepare!==false&&p.self&&selectable.has(p.hero.id),condition=Object.values(evidence||{}).find(v=>typeof v==='string')||Object.values(evidence||{}).find(v=>v?.pending)?.pending||'机制资料待核';return `<span class="hex-party-member-wrap"><button type="button" class="hex-party-member ${p.self?'self':''}" data-action="${pick?'hex-quick-pick':p.self&&!readOnly?'hex-local-pick':'hex-reference-preview'}" data-id="${e(p.hero.id)}" title="${e(p.hero.name+' · '+condition)}" aria-label="${e((p.self?'我':'我们')+' · '+p.hero.name+(pick?'，点击直接切换':'，查看配置'))}">${portrait(p.hero,'sm')}${p.self?'<small>我</small>':''}</button>${pick?`<button type="button" class="hex-party-preview" data-action="hex-reference-preview" data-id="${e(p.hero.id)}" aria-label="${e('我 · '+p.hero.name+'，查看配置')}" title="查看配置">…</button>`:''}</span>`;};
 const lineup=(row,index)=>{
  const fit=row.fit,score=fit.minimum===fit.maximum?String(fit.minimum):fit.minimum===0&&fit.maximum===100?'—':`${fit.minimum}–${fit.maximum}`;
  const hint=['基础机制覆盖，非胜率',fit.covered.length?'已有：'+fit.covered.join('、'):'',fit.missing.length?'缺：'+fit.missing.join('、'):'',fit.pending.length?'待核：'+fit.pending.join('、'):''].filter(Boolean).join('；');
  return `<article class="hex-party-lineup" aria-label="推荐阵容 ${index+1}"><div>${row.members.map(p=>member(p,row.evidence.find(r=>r.hero===p.hero.name)?.traits)).join('')}</div><span class="hex-party-fit" title="${e(hint)}" aria-label="${e('契合 '+score+'，'+hint)}"><small>契合</small><b>${score}</b></span></article>`;
 };
 const empty=!model.active?'进入海克斯选人后同步':!model.benchKnown?'客户端暂未提供可换英雄':!model.own?'尚未确认本人选人位置':'暂无可换阵容';
 const benchEmpty=!model.active?'进入海克斯选人后同步':!model.benchKnown?'客户端暂未提供可换英雄':!model.own?'尚未确认本人选人位置':'暂无可换英雄';
 const stats=model.statistics,rates=new Map((stats?.rows||[]).map(r=>[r.hero,r])),date=stats?.rows.reduce((date,row)=>row.date>date?row.date:date,''),partyCells=new Set(model.party.map(p=>p.cellId)),seen=new Set();
 const pool=[...model.team.filter(p=>p.hero).map(p=>({hero:p.hero,selected:p.self?'self':partyCells.has(p.cellId)?'party':'teammate',statistics:rates.get(p.hero.id)||null})),...model.board].filter(p=>!seen.has(p.hero.id)&&seen.add(p.hero.id)).sort((a,b)=>(b.statistics?.winRate??-1)-(a.statistics?.winRate??-1)||a.hero.key-b.hero.key);
 const sourceTitle=stats?.source==='AramHex'?`${stats.regionScope} · ${data.patch} · 截至 ${date} · ${stats.validMatches.toLocaleString('zh-CN')} 局 · czgreat/aramhex-data（CC BY-NC 4.0）`:stats?.source==='Mayhem:Meta'?`${stats.regionScope} · ${data.patch} · 截至 ${date} · Mayhem:Meta`:`国服 · ${data.patch} · ${date} · ARAMGG 转述腾讯统计`;
 const source=stats?button('link','↗','','quiet small',`data-url="${e(stats.sourceUrl)}" title="${e(sourceTitle)}" aria-label="${e('胜率来源 · '+sourceTitle)}"`):'<small>暂无当版胜率</small>';
 const livePool=model.active&&model.benchKnown&&pool.length>0,localPreview=!['GameStart','InProgress','Reconnect'].includes(client?.phase);
 const selectedByHero=new Map(model.team.filter(p=>p.hero).map(p=>[p.hero.id,p.self?'self':partyCells.has(p.cellId)?'party':'teammate']));
 const visible=livePool?pool:data.champions.map(hero=>({hero,statistics:rates.get(hero.id)||null,selected:selectedByHero.get(hero.id)})).sort((a,b)=>(b.statistics?.winRate??-1)-(a.statistics?.winRate??-1)||a.hero.key-b.hero.key);
 const bench=`<section class="${livePool?'hex-shared-bench':'hex-reference-board'}" aria-label="${livePool?'全队共享备选池':'英雄胜率参考'}"><header class="companion-section-head"><h3>${livePool?'共享备选池':'英雄胜率'}</h3>${source}</header><div class="hex-bench-grid"${livePool?'':' data-scroll-key="hex-reference-board"'}>${visible.map(({hero,selected,statistics})=>{
  const pick=!readOnly&&clickPrepare!==false&&livePool&&!selected&&selectable.has(hero.id),local=!readOnly&&(selected==='self'||!livePool&&localPreview&&!selected),state=labels[selected]||'',rate=statistics?(statistics.winRate*100).toFixed(1)+'%':'',hint=[hero.name,state,rate,statistics?.samples?statistics.samples.toLocaleString('zh-CN')+' 场':'',pick?'点击切换':local?'选择配置':'查看配置'].filter(Boolean).join(' · ');
  return `<button type="button" class="hex-bench-hero ${selected||''}" data-action="${pick?'hex-quick-pick':local?'hex-local-pick':'hex-reference-preview'}" data-id="${e(hero.id)}" data-win-rate="${statistics?.winRate??''}" aria-label="${e(hint)}" title="${e(hint)}">${portrait(hero,'sm')}${state?`<small>${state}</small>`:''}${rate?`<span class="hex-bench-rate">${rate}</span>`:''}</button>`;
 }).join('')||`<p class="companion-empty">${livePool?benchEmpty:'暂无当版统计'}</p>`}</div></section>`;
 return `<section class="hex-draft hex-workspace" aria-label="海克斯阵容">${bench}${model.lineups.length?'<header class="companion-section-head"><h3>推荐阵容</h3></header>':''}${model.lineups.slice(0,3).map(lineup).join('')||(model.active&&pool.length?`<p class="hex-draft-empty">${empty}</p>`:'')}${model.lineups.length>3?`<details class="hex-workspace-more" data-disclosure-key="hex-party-${e(client?.session?.gameId||'draft')}"><summary>更多阵容</summary>${model.lineups.slice(3).map((row,index)=>lineup(row,index+3)).join('')}</details>`:''}${hexAugmentRankingView(data)}</section>`;
}

export function hexAugmentRankingView(data){
 const stats=hexAugmentStatistics(data);
 if(!stats)return '<section class="hex-augment-ranking"><header class="companion-section-head"><h3>强化胜率</h3></header><p class="hex-draft-empty">暂无当版统计</p></section>';
 const pickShare=stats.shareBasis==='augment-pick-share';
 const coveredHeroCount=stats.coveredHeroCount??stats.heroCount;
 const refreshedAt=(stats.refreshedAt??stats.snapshotAt)?.slice(0,10);
 const coverage=[coveredHeroCount>0?`覆盖 ${coveredHeroCount} 位英雄`:'',refreshedAt?`更新于 ${refreshedAt}`:''].filter(Boolean).join(' · ');
 const denominator=(stats.shareDenominator??stats.validPlayerAppearances).toLocaleString('zh-CN');
 const shareLabel=stats.shareLabel||'对局结算持有占比';
 const basis=pickShare
  ?`选取份额以当前可见有效样本中的 ${denominator} 次选取为分母。该数据仅衡量已选样本。`
  :`结算持有占比以 ${denominator} 次有效玩家出场为分母。`;
 const historyWindow=stats.windowStart&&stats.windowEndExclusive
  ?`；${stats.windowStart.slice(5,16).replace('T',' ')}至${stats.windowEndExclusive.slice(5,16).replace('T',' ')}`:'';
 const windowDetails=pickShare?'':` · ${stats.validMatches.toLocaleString('zh-CN')} 局${historyWindow}；结算时持有强化的玩家胜率，不是三选一选择率或可选资格。`;
 const details=`${stats.regionScope} · ${stats.patch}${windowDetails}`;
 const rateLabel=pickShare?'选取样本胜率':'结算持有胜率';
 return `<section class="hex-augment-ranking" aria-label="全英雄强化胜率榜"><header class="companion-section-head"><h3>强化胜率</h3>${coverage?`<small>${e(coverage)}</small>`:''}<details class="hex-ranking-source"><summary aria-label="强化统计来源" title="统计口径与来源">ⓘ</summary><div>${e(details)}<br>${e(basis)}<br>${e(stats.attribution)} ${button('link','来源 ↗','','quiet small',`data-url="${e(stats.sourceUrl)}"`)}${stats.licenseUrl&&stats.licenseUrl!==stats.sourceUrl?' '+button('link','许可','','quiet small',`data-url="${e(stats.licenseUrl)}"`):''}</div></details></header><div class="hex-augment-ranking-grid">${stats.rows.map(row=>{const rate=(row.winRate*100).toFixed(1)+'%',brief=`${rateLabel} ${rate} · ${row.games.toLocaleString('zh-CN')} 场 · ${shareLabel} ${(row.holdingShare*100).toFixed(2)}%；不代表出现概率或三选一选择率。`;return `<button type="button" class="hex-augment-ranking-entry" data-game-tooltip-kind="augment" data-game-tooltip-id="${row.id}" data-action="augment-detail" data-id="${row.id}" data-hex-brief="${e(brief)}" data-game-tooltip-compact aria-label="${e(row.name+' · '+brief)}" title="${e(row.name+' · '+brief)}">${asset('augment',row.id,row.name)}<span>${rate}</span></button>`;}).join('')}</div></section>`;
}
