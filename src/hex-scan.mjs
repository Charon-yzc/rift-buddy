import {escape as e} from './ui.mjs';
const api=window.hexScan,root=document.getElementById('hex-scan-root');
let state=null;

const tierCls=t=>t==='S'?'tier-s':t==='A'?'tier-a':t==='C'?'tier-c':'tier-b';
const imgSrc=(kind,id)=>state?.images?.[kind+'/'+id]||`../data/images/${kind}/${id}.png`;
const fmtDelta=d=>d===null||d===undefined?'':(d>=0?'+':'')+d.toFixed(1)+'%';

function reportRegions(){
 const rows=[...root.querySelectorAll('[data-pick-id]')].map(button=>{
  const {x,y,width,height}=button.getBoundingClientRect();
  return {x,y,width,height};
 });
 api.regions(rows).catch(()=>{});
}

function renderComboRow(card,ownedCount){
 const c=card.comboStat;
 if(c){
  const partner=c.scope==='global'?`全英雄·配 ${c.partnerName}`:`配 ${c.partnerName}`;
  return `<div class="scan-rate-row">
   <div class="scan-rate-left">
    <span class="scan-rate-tag is-combo">组合</span>
    <span class="scan-wr">${c.winRate.toFixed(1)}%</span>
    <span class="scan-delta ${c.delta>=0?'pos':'neg'}">${fmtDelta(c.delta)}</span>
   </div>
   <span class="scan-meta" title="${e(partner)}">${e(partner)}</span>
  </div>`;
 }
 const label=ownedCount===0?'首轮选卡':'样本不足';
 return `<div class="scan-rate-row">
  <div class="scan-rate-left"><span class="scan-rate-tag">组合</span><span class="scan-muted">${label}</span></div>
 </div>`;
}

function render(value){
 state=value;
 if(!value){root.innerHTML='';reportRegions();return;}
 if(value.kind==='picked'){
  root.innerHTML=`<div class="scan-toast"><img src="${e(imgSrc('augment',value.id))}" alt="${e(value.name)}"><span>已同步：<b>${e(value.name)}</b></span></div>`;
  reportRegions();return;
 }
 const verdict=value.verdict;
 const slots=value.slots||[];
 const owned=new Set(value.owned||[]);
 const ownedCount=owned.size;
 const refreshed=new Set(value.changedSlots||[]);

 const cardsHtml=slots.map((slot,index)=>{
  const card=slot?.id?verdict?.cards?.find(c=>c.id===slot.id)||null:null;
  const isRef=refreshed.has(index);
  if(!card){
   return `<article class="scan-card ${isRef?'is-refreshed':''}"><p class="scan-note">识别中…</p></article>`;
  }
  const delta=fmtDelta(card.delta);
  const wr=card.winRate!==null?card.winRate.toFixed(1)+'%':'—';
  const sampleText=card.games?`${card.games}局`:card.opggFeatured?'OP.GG推荐':'样本少';
  return `<article class="scan-card ${card.recommended?'is-best':''} ${card.conflicts.length?'is-conflict':''} ${isRef?'is-refreshed':''}">
   <div class="scan-top">
    <div class="scan-badges">
     <span class="scan-tier ${tierCls(card.tier)}">${e(card.tier)} ${e(card.tierLabel)}</span>
     ${card.recommended?'<span class="scan-best-tag">首选</span>':''}
    </div>
    <div class="scan-badges">
     <span class="scan-meta">${e(sampleText)}</span>
     ${value.diagnosticOnly?'<span class="scan-meta">截图诊断</span>':`<button type="button" class="scan-pick" data-pick-id="${card.id}" aria-pressed="${owned.has(card.id)}">${owned.has(card.id)?'已选 ✓':'+ 已选'}</button>`}
    </div>
   </div>
   <div class="scan-rates">
    <div class="scan-rate-row">
     <div class="scan-rate-left">
      <span class="scan-rate-tag">单选</span>
      <span class="scan-wr">${wr}</span>
      ${delta?`<span class="scan-delta ${card.delta>=0?'pos':'neg'}">${delta}</span>`:''}
     </div>
    </div>
    ${renderComboRow(card,ownedCount)}
   </div>
   ${card.conflicts.slice(0,1).map(t=>`<p class="scan-note warn">${e(t)}</p>`).join('')}
   ${!card.conflicts.length&&card.synergies.length?`<p class="scan-note syn">${e(card.synergies[0])}</p>`:''}
   ${card.keyItems?.length?`<div class="scan-gear"><span class="scan-gear-label">配套装备</span><div class="scan-items">${card.keyItems.map(i=>`<img class="${i.signature?'is-sig':''}" src="${e(imgSrc('item',i.id))}" alt="${e(i.name)}" title="${e(i.name)}">`).join('')}</div></div>`:''}
  </article>`;
 }).join('');

 const alertHtml=verdict?.rerollSuggested?`<div class="scan-alert">三张均偏弱或冲突，建议刷新</div>`:'';
 root.innerHTML=`<div class="scan-wrap">${alertHtml}${value.error?`<div class="scan-empty">${e(value.error)}</div>`:`<div class="scan-grid">${cardsHtml}</div>`}</div>`;
 reportRegions();
}

root.addEventListener('click',event=>{
 const button=event.target.closest('[data-pick-id]');
 if(button)api.pick(Number(button.dataset.pickId)).catch(()=>{});
});
window.addEventListener('resize',reportRegions);
api.onUpdate(render);
api.bootstrap().then(render).catch(()=>{});
