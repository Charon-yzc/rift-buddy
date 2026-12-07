import {escape as e} from './ui.mjs';
import {applyPresentation} from './presentation-view.mjs';
import {normalizePresentation} from './core/presentation.mjs';
import {formatHexPoints} from './core/hex-format.mjs';

const api=window.hexScan,root=document.getElementById('hex-scan-root');
const sampleNumber=new Intl.NumberFormat('zh-CN');
const tierLabels=Object.freeze({S:'优先',A:'稳健',B:'可用',C:'慎选','—':'样本少'});
let state=null;

const imgSrc=(kind,id)=>state?.images?.[kind+'/'+id]||'../data/images/'+kind+'/'+id+'.png';

function reportRegions(){
 if(!Number.isSafeInteger(state?.layoutVersion))return;
 const rows=[...root.querySelectorAll('[data-pick-id]')].map(button=>{
  const {x,y,width,height}=button.getBoundingClientRect();
  return {x,y,width,height};
 });
 const {width,height}=root.getBoundingClientRect?.()||{};
 const scale=normalizePresentation(state?.presentation).textScale;
 api.regions(rows,{width,height,scale,offerRevision:state.offerRevision,layoutVersion:state.layoutVersion}).catch(()=>{});
}

function statRow(label,rate,delta,missing='—',baseline=''){
 const value=Number.isFinite(rate)?`<b class="scan-wr">${rate.toFixed(1)}%</b>`:`<span class="scan-muted">${e(missing)}</span>`;
 const change=Number.isFinite(delta)?`<b class="scan-delta ${delta>=0?'pos':'neg'}" title="${e(baseline+formatHexPoints(delta))}">(${formatHexPoints(delta,'点')})</b>`:'';
 return `<div class="scan-stat-line">
  <span>${label}</span><span class="scan-stat-value">${value}${change}</span>
 </div>`;
}

function stats(card,ownedCount){
 const combo=card.comboStat;
 const context=combo?.partnerName?
  (combo.scope==='global'?`${combo.heroCount} 英雄估算 · 配 ${combo.partnerName}`:`配 ${combo.partnerName}`):'';
 return `<div class="scan-stats">
  ${statRow('单选胜率',card.winRate,card.delta,'—','较英雄基准 ')}
  ${statRow('组合协同',combo?.winRate,combo?.delta,ownedCount?'样本不足':'首轮选卡')}
  ${context?`<p class="scan-partner">${e(context)}</p>`:''}
 </div>`;
}

function cardNote(card){
 const conflicts=Array.isArray(card.conflicts)?card.conflicts:[],synergies=Array.isArray(card.synergies)?card.synergies:[];
 const conflict=conflicts[0],synergy=synergies[0];
 if(conflict){
  const ultimate=conflict.includes('终极技能');
  const warning=ultimate?(card.id===1004?'禁用大招 R':'大招 R 已禁用'):'机制冲突';
  return `<p class="scan-note warn"><b>${warning}</b>${e(conflict)}</p>`;
 }
 return synergy?`<p class="scan-note syn">${e(synergy)}</p>`:'';
}

function cardFooter(card,verdict,{picked,diagnostic,conflict,layoutVersion}){
 const items=(card.keyItems||[]).map(item=>`<img class="${item.signature?'is-sig':''}" src="${e(imgSrc('item',item.id))}" alt="${e(item.name)}" title="${e(item.name)}">`).join('');
 const samples=Number.isSafeInteger(card.games)&&card.games>0
  ?`${Number.isFinite(card.winRate)?'':'选取 '}${sampleNumber.format(card.games)} 局`
  :card.opggFeatured?'OP.GG 推荐':'样本待核';
 const source=[samples,verdict?.source,verdict?.patch].filter(Boolean).join(' · ');
 return `<footer class="scan-foot">
  <div class="scan-foot-left">
   ${conflict?'<b class="scan-skip">建议跳过</b>':''}
   ${items?`<div class="scan-items" aria-label="配套装备">${items}</div>`:''}
  </div>
  ${diagnostic?'<span class="rb-honest-pill">截图诊断</span>':`<button type="button" class="scan-pick" data-pick-id="${e(card.id)}" data-layout-version="${e(layoutVersion)}" aria-pressed="${picked}" aria-label="${picked?'取消同步 ':'同步已选 '}${e(card.name)}">${picked?'已选 ✓':'+ 已选'}</button>`}
  <p class="scan-source">${e(source)}</p>
 </footer>`;
}

function rerollView(verdict,complete){
 const advice=complete?verdict?.rerollAdvice:null;
 if(!advice)return verdict?.rerollSuggested?'<div class="scan-alert hud-surface">三张均偏弱或冲突，建议刷新</div>':'';
 const action=verdict.rerollSuggested?'三张均偏弱或冲突，建议刷新':advice.shouldReroll?'建议刷新':'可保留当前候选';
 const comparison=advice.allConflict?'以避开冲突计':'较当前推荐候选';
 return `<div class="scan-alert scan-reroll hud-surface${advice.shouldReroll?' recommend':''}">
  <b>${action}</b><span title="${e(advice.label)}">同池刷新期望 ${formatHexPoints(advice.evDelta,'点')} · 改善概率 ${Math.round(advice.upgradeChance*100)}%</span>
  <small>${comparison} · 同池 ${advice.poolSize} 项等权估算</small>
 </div>`;
}

function render(value){
 state=value;
 if(value?.presentation)applyPresentation(value.presentation);
 if(!value){root.innerHTML='';reportRegions();return;}
 if(value.kind==='picked'){
  root.innerHTML=`<div class="scan-toast hud-surface"><img src="${e(imgSrc('augment',value.id))}" alt=""><span>已同步：<b>${e(value.name)}</b></span></div>`;
  reportRegions();
  return;
 }

 const verdict=value.verdict,owned=new Set(value.owned||[]),refreshed=new Set(value.changedSlots||[]);
 const cards=Array.from({length:3},(_,index)=>{
  const id=value.slots?.[index]?.id;
  return id?verdict?.cards?.find(candidate=>candidate.id===id):null;
 });
 const cardsHtml=cards.map((card,index)=>{
  const refreshedClass=refreshed.has(index)?' is-refreshed':'';
  if(!card)return `<article class="scan-card hud-surface${refreshedClass}"><p class="scan-note">识别中…</p></article>`;

  const conflicts=Array.isArray(card.conflicts)?card.conflicts:[];
  const conflict=conflicts.length>0,rawTier=tierLabels[card.tier]?card.tier:'—',tier=conflict?'C':rawTier;
  const tierLabel=conflict?'冲突':card.recommended&&tier==='S'?'首选':tierLabels[tier];
  const cardClass=conflict?' is-conflict':card.recommended?' is-best':'';
  return `<article class="scan-card hud-surface${cardClass}${refreshedClass}">
   <header class="scan-head">
    <img src="${e(imgSrc('augment',card.id))}" alt="">
    <b class="scan-name">${e(card.name||value.slots[index].name||'强化 #'+card.id)}</b>
    <span class="scan-tier" data-tier="${e(tier)}">${e(tier)} ${e(tierLabel)}${card.recommended&&tier!=='S'?'<small>首选</small>':''}</span>
   </header>
   ${stats(card,owned.size)}
   ${cardNote(card)}
   ${cardFooter(card,verdict,{picked:owned.has(card.id),diagnostic:value.diagnosticOnly,conflict,layoutVersion:value.layoutVersion})}
  </article>`;
 }).join('');
 const complete=value.slots?.length===3&&cards.every(Boolean);
 const alert=value.error?'':rerollView(verdict,complete);
 const body=value.error?`<div class="scan-empty hud-surface">${e(value.error)}</div>`:`<div class="scan-grid">${cardsHtml}</div>`;
 root.innerHTML=`<div class="scan-wrap">${alert}${body}</div>`;
 reportRegions();
}

root.addEventListener('error',event=>{
 const img=event.target;
 if(img?.tagName!=='IMG')return;
 if(img.dataset.fallback){const url=img.dataset.fallback;delete img.dataset.fallback;img.src=url;return;}
 if(img.style)img.style.visibility='hidden';
},true);

root.addEventListener('click',event=>{
 const button=event.target.closest('[data-pick-id]');
 if(button)api.pick(Number(button.dataset.pickId),Number(button.dataset.layoutVersion)).catch(()=>{});
});
window.addEventListener('resize',reportRegions);
if(typeof ResizeObserver==='function')new ResizeObserver(reportRegions).observe(root);
let receivedUpdate=false;
api.onUpdate(value=>{receivedUpdate=true;render(value);});
api.bootstrap().then(value=>{if(!receivedUpdate)render(value);}).catch(()=>{});
