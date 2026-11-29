import {escape as e} from './ui.mjs';
const api=window.hexHud,root=document.getElementById('hex-hud-root');
let state=null;

const tierCls=t=>t==='S'?'tier-s':t==='A'?'tier-a':t==='C'?'tier-c':'tier-b';
const rarityCls=r=>r==='kPrismatic'?'r-prismatic':r==='kGold'?'r-gold':'r-silver';
const imgSrc=(kind,id)=>state?.images?.[kind+'/'+id]||`../data/images/${kind}/${id}.png`;

function render(value){
 state=value;
 if(!value||!value.ownedAugments?.length){root.innerHTML='';return;}
 const augsHtml=value.ownedAugments.map(a=>`<div class="hud-aug ${rarityCls(a.rarity)}" title="${e(a.name)}">
  <img src="${e(imgSrc('augment',a.id))}" alt="${e(a.name)}">
  <span class="hud-aug-name">${e(a.name)}</span>
  ${a.tier&&a.tier!=='—'?`<span class="hud-aug-tier ${tierCls(a.tier)}">${e(a.tier)}</span>`:''}
 </div>`).join('');
 const itemsHtml=(value.items||[]).map(item=>`<div class="hud-item ${item.signature?'is-sig':''}" title="${e(item.name)}${item.fromAugmentName?' · 适配 '+e(item.fromAugmentName):''}">
  <img src="${e(imgSrc('item',item.id))}" alt="${e(item.name)}">
 </div>`).join('');

 root.innerHTML=`<section class="hud-card">
  <div class="hud-augs">${augsHtml}</div>
  ${itemsHtml?`<div class="hud-gear">
   <span class="hud-gear-label">适配装备</span>
   <div class="hud-items">${itemsHtml}</div>
  </div>`:''}
 </section>`;
}

api.onUpdate(render);
api.bootstrap().then(render).catch(()=>{});
