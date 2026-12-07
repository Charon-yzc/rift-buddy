import {escape as e,portrait,formatNumber} from './ui.mjs';
import {PUBLIC_STAT_GROUPS,publicStatValue} from './core/match-history/public-stats.mjs';
import {championIndex} from './core/client-dictionary.mjs';
import {historyTextTip} from './match-history-hover.mjs';

const num=value=>Number.isFinite(value)?formatNumber(value,2):'未读取';
const format=(value,field)=>value===null?'未读取':field.format==='boolean'?(value?'是':'否'):field.format==='percentage'?num(value*100)+'%':field.format==='seconds'?`${Math.floor(value/60)}:${String(Math.floor(value%60)).padStart(2,'0')}`:num(value);
const folded=value=>String(value??'').normalize('NFKC').toLocaleLowerCase().trim();

const GROUP_CHOICES=[['','全部分组'],...PUBLIC_STAT_GROUPS.map(g=>[g.id,g.label])];
const VALID_GROUP_IDS=new Set(PUBLIC_STAT_GROUPS.map(g=>g.id));
const FOLDED_FIELD_HAYSTACK=new WeakMap();
for(let gi=0;gi<PUBLIC_STAT_GROUPS.length;gi++){
 const g=PUBLIC_STAT_GROUPS[gi];
 for(let fi=0;fi<g.fields.length;fi++){
  const field=g.fields[fi];
  FOLDED_FIELD_HAYSTACK.set(field,folded(`${g.label} ${g.id} ${field.label} ${field.key}`));
 }
}

export function historyPublicStatRows(game,{query='',group=''}={}){
 const rawQuery=String(query??'').slice(0,96);
 const terms=rawQuery.trim()?folded(rawQuery).split(/\s+/).filter(Boolean):[];
 const hasTerms=terms.length>0;
 const participants=(game?.participants||[]).slice(0,30),pLen=participants.length;
 const out=[];
 for(let gi=0;gi<PUBLIC_STAT_GROUPS.length;gi++){
  const g=PUBLIC_STAT_GROUPS[gi];
  if(group&&g.id!==group)continue;
  const rows=[];
  for(let fi=0;fi<g.fields.length;fi++){
   const field=g.fields[fi];
   if(hasTerms){
    const hay=FOLDED_FIELD_HAYSTACK.get(field)||folded(`${g.label} ${g.id} ${field.label} ${field.key}`);
    let matched=true;
    for(let ti=0;ti<terms.length;ti++)if(!hay.includes(terms[ti])){matched=false;break;}
    if(!matched)continue;
   }
   const values=new Array(pLen);
   let hasAnyNonNull=hasTerms;
   for(let pi=0;pi<pLen;pi++){
    const v=publicStatValue(participants[pi],field.key);
    values[pi]=v;
    if(v!==null)hasAnyNonNull=true;
   }
   if(hasAnyNonNull)rows.push({...field,values});
  }
  if(rows.length)out.push({...g,rows});
 }
 return out;
}
export function historyDetailTableView(d,data){
 const game=d.game,participants=(game.participants||[]).slice(0,30),query=String(d.rawStatsQuery??'').slice(0,96),group=VALID_GROUP_IDS.has(d.rawStatsGroup)?d.rawStatsGroup:'',groups=historyPublicStatRows(game,{query,group});
 const chartRows=[];
 for(let gi=0;gi<groups.length;gi++){
  const gRows=groups[gi].rows;
  for(let ri=0;ri<gRows.length;ri++)if(gRows[ri].format!=='boolean')chartRows.push(gRows[ri]);
 }
 const metric=chartRows.find(row=>row.key===d.rawStatsMetric)||chartRows.find(row=>row.key==='totalDamageDealtToChampions')||chartRows[0];
 const control=(key,label,choices,value)=>`<label>${label}<select data-history-chart="${e(game.id)}" data-chart-field="${key}">${choices.map(([id,name])=>`<option value="${e(id)}" ${id===value?'selected':''}>${e(name)}</option>`).join('')}</select></label>`;
 const chart=()=>{
  if(!metric)return '<p class="muted">当前分组没有可绘图的数值字段</p>';
  const known=metric.values.filter(Number.isFinite),min=Math.min(0,...known),max=Math.max(0,...known),range=max-min||1,x=value=>170+(value-min)/range*430,height=participants.length*28+34;
  return `<figure class="history-public-chart"><figcaption>${e(metric.label)} · ${e(metric.key)}</figcaption><div class="history-plot"><svg class="history-chart" height="${height}" viewBox="0 0 760 ${height}" role="img" aria-label="${e(metric.label)}全玩家对比"><title>${e(metric.label)}；未读取的玩家不绘制数值条</title><path d="M${x(0)} 4V${height-20}" stroke="currentColor" opacity=".25"/>${participants.map((p,i)=>{const value=metric.values[i],y=i*28+14;return `<text x="160" y="${y+4}" text-anchor="end" fill="currentColor">${e(p.name||'玩家 '+p.id)}</text>${Number.isFinite(value)?`<rect data-public-stat-player="${e(p.id)}" x="${Math.min(x(0),x(value))}" y="${y-6}" width="${Math.abs(x(value)-x(0))}" height="12" fill="${p.team===game.self?.team?'var(--accent,#8dcab5)':'var(--gold,#cfaa73)'}"><title>${e(p.name||'玩家')} · ${e(metric.label)} ${e(format(value,metric))}</title></rect>`:''}<text x="615" y="${y+4}" fill="currentColor">${e(format(value,metric))}</text>`;}).join('')}</svg></div></figure>`;
 };
 const byKey=Array.isArray(data?.champions)?championIndex(data.champions).byKey:null;
 const header=p=>{const champion=byKey?byKey.get(Number(p.champion)):(data.champions||[]).find(c=>Number(c.key)===p.champion);return `<th scope="col" data-public-player="${e(p.id)}">${champion?portrait(champion):''}<span>${e(p.name||'玩家 '+p.id)}</span><small>${e(p.team||'队伍未读取')}</small></th>`;};
 return `<section class="history-public-stats"><h3>全玩家详细数据</h3><p class="muted">对局 ${e(game.id)} · ${e(game.source||'来源未读取')} · 版本 ${e(game.version||'未读取')}</p><div class="history-chart-controls"><label>搜索统计<input type="search" value="${e(query)}" maxlength="96" placeholder="中文名称 / 字段名" data-history-chart="${e(game.id)}" data-chart-field="rawStatsQuery"></label>${control('rawStatsGroup','统计分组',GROUP_CHOICES,group)}${control('rawStatsMetric','图表统计',chartRows.map(row=>[row.key,row.label]),metric?.key||'')}</div>${chart()}<div class="history-table-scroll"><table class="history-public-matrix"><thead><tr><th scope="col">统计 / 玩家</th>${participants.map(header).join('')}</tr></thead>${groups.map(g=>`<tbody data-public-stat-group="${g.id}"><tr><th colspan="${participants.length+1}" scope="colgroup">${e(g.label)}</th></tr>${g.rows.map(row=>`<tr data-public-stat="${row.key}"><th scope="row" title="${e(row.key)}">${row.format!=='boolean'?`<button type="button" class="btn small quiet" data-history-chart="${e(game.id)}" data-chart-field="rawStatsMetric" data-value="${row.key}" ${historyTextTip(row.label,`${g.label} · ${row.key}\n点击按此项比较玩家。未提供的值不作为零。`)}>${e(row.label)}</button>`:e(row.label)}<small>${e(row.key)}</small></th>${row.values.map((value,index)=>`<td data-public-value-player="${e(participants[index].id)}">${e(format(value,row))}</td>`).join('')}</tr>`).join('')}</tbody>`).join('')||`<tbody><tr><td colspan="${participants.length+1}">没有匹配的公开统计字段</td></tr></tbody>`}</table></div><small>仅展示固定白名单中的公开数值和状态。未读取与零分别显示；默认显示至少一位玩家有记录的字段，搜索可查看缺失字段。不读取或保留未列出的原始字段。</small></section>`;
}
