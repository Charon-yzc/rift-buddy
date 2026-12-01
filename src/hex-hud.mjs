import {escape as e} from './ui.mjs';
const api=window.hexHud,root=document.getElementById('hex-hud-root');
let state=null;

const tierCls=t=>t==='S'?'tier-s':t==='A'?'tier-a':t==='C'?'tier-c':'tier-b';
const rarityCls=r=>r==='kPrismatic'?'r-prismatic':r==='kGold'?'r-gold':'r-silver';
const imgSrc=(kind,id)=>state?.images?.[kind+'/'+id]||`../data/images/${kind}/${id}.png`;

function reportRegions(){
 const augs=root.querySelector('.hud-augs');
 const controls=[...root.querySelectorAll('[data-remove-id], [data-action="clear"]')];
 if(augs?.scrollHeight>augs.clientHeight)controls.push(augs);
 const viewport=augs?.getBoundingClientRect();
 const rows=controls.map(el=>{
  const {x,y,width,height,bottom}=el.getBoundingClientRect();
  if(!el.hasAttribute('data-remove-id'))return {x,y,width,height};
  const top=Math.max(y,viewport.top);
  return {x,y:top,width,height:Math.min(bottom,viewport.bottom)-top};
 }).filter(row=>row.height>0);
 api.regions(rows).catch(()=>{});
}

function render(value){
 state=value;
 const owned=value?.ownedAugments||[];
 if(!owned.length){root.innerHTML='';reportRegions();return;}
 const scrollTop=root.querySelector('.hud-augs')?.scrollTop||0;
 const augsHtml=owned.map(a=>`<div class="hud-aug ${rarityCls(a.rarity)}" title="${e(a.name)}">
  <img src="${e(imgSrc('augment',a.id))}" alt="${e(a.name)}">
  <span class="hud-aug-name">${e(a.name)}</span>
  ${a.tier&&a.tier!=='—'?`<span class="hud-aug-tier ${tierCls(a.tier)}">${e(a.tier)}</span>`:''}
  <button type="button" class="hud-control hud-remove" data-remove-id="${a.id}" aria-label="移除${e(a.name)}">×</button>
 </div>`).join('');
 const itemsHtml=(value.items||[]).map(item=>`<div class="hud-item ${item.signature?'is-sig':''}" title="${e(item.name)}${item.fromAugmentName?' · 适配 '+e(item.fromAugmentName):''}">
  <img src="${e(imgSrc('item',item.id))}" alt="${e(item.name)}">
 </div>`).join('');
 const next=value.nextItem;
 const firstItemStats=Number.isFinite(next?.winRate)&&Number.isSafeInteger(next?.games)
  ?`首件 ${next.winRate.toFixed(1)}% · ${next.games.toLocaleString('zh-CN')} 局`:'';

 root.innerHTML=`<section class="hud-card">
  <header class="hud-head"><span>已选海克斯 · ${owned.length}</span><button type="button" class="hud-control" data-action="clear">清空</button></header>
  <div class="hud-augs">${augsHtml}</div>
  ${next||value.cue?`<div class="hud-hints">
   ${next?`<div class="hud-next" title="${e(next.reason)}"><span>${value.inventoryKnown?'下一件推荐':'首件参考'}</span><img src="${e(imgSrc('item',next.id))}" alt=""><b>${e(next.name)}</b>${firstItemStats?`<small>${e(firstItemStats)}</small>`:''}</div>`:''}
   ${value.cue?`<p class="hud-cue" title="${e(value.cue)}">${e(value.cue)}</p>`:''}
  </div>`:''}
  ${itemsHtml?`<div class="hud-gear">
   <span class="hud-gear-label">适配装备</span>
   <div class="hud-items">${itemsHtml}</div>
  </div>`:''}
 </section>`;
 root.querySelector('.hud-augs').scrollTop=scrollTop;
 reportRegions();
}

root.addEventListener('click',event=>{
 const remove=event.target.closest('[data-remove-id]');
 if(remove)api.remove(Number(remove.dataset.removeId)).catch(()=>{});
 else if(event.target.closest('[data-action="clear"]'))api.clear().catch(()=>{});
});
window.addEventListener('resize',reportRegions);
root.addEventListener('scroll',reportRegions,true);
api.onUpdate(render);
api.bootstrap().then(render).catch(()=>{});
