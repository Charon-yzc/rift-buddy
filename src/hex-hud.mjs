import {escape as e} from './ui.mjs';
import {applyPresentation} from './presentation-view.mjs';
import {holdRenderDuringPointer} from './pointer-render.mjs';
const api=window.hexHud,root=document.getElementById('hex-hud-root');
let state=null;
let session=null,regionsScheduled=false,lastRegionKey=null;
let shell=null,ownedIds=[],detailsMarkup='';
const rowsById=new Map();
const interaction=holdRenderDuringPointer({document,root,render:()=>render(state),selector:'[data-remove-id], [data-action="clear"]'});

const tierCls=t=>t==='S'?'tier-s':t==='A'?'tier-a':t==='C'?'tier-c':'tier-b';
const rarityCls=r=>({kPrismatic:'r-prismatic',kGold:'r-gold',kSilver:'r-silver'})[r]||'';
const imgSrc=(kind,id)=>state?.images?.[kind+'/'+id]||`../data/images/${kind}/${id}.png`;

function scheduleRegions(){
 if(regionsScheduled)return;
 regionsScheduled=true;
 requestAnimationFrame(()=>{regionsScheduled=false;reportRegions();});
}

function reportRegions(){
 const augs=root.querySelector('.hud-augs');
 const controls=[...root.querySelectorAll('.hud-head, [data-remove-id], [data-action="clear"]')];
 if(augs&&augs.scrollHeight>augs.clientHeight)controls.push(augs);
 const viewport=augs?.getBoundingClientRect();
 const rows=controls.map(el=>{
  const {x,y,width,height,bottom}=el.getBoundingClientRect();
  if(!viewport||!el.hasAttribute('data-remove-id'))return {x,y,width,height};
  const top=Math.max(y,viewport.top);
  return {x,y:top,width,height:Math.min(bottom,viewport.bottom)-top};
 }).filter(row=>row.height>0);
 const view={layoutVersion:state?.layoutVersion,width:window.innerWidth,height:window.innerHeight};
 const key=JSON.stringify([view,rows]);
 if(key===lastRegionKey)return;
 lastRegionKey=key;
 api.regions(rows,view).catch(()=>{if(lastRegionKey===key)lastRegionKey=null;});
}

function reset(nextSession){
 session=nextSession;
 interaction.invalidate();
 if(shell)root.replaceChildren();
 shell=null;
 ownedIds=[];
 detailsMarkup='';
 rowsById.clear();
 lastRegionKey=null;
}

function createShell(){
 root.innerHTML=`<section class="hud-card hud-surface">
  <header class="hud-head hud-bar"><span class="hud-head-title" title="按住顶部可拖动位置，重置布局可恢复默认"><span class="hud-stripe hex" aria-hidden="true"></span><span class="hud-count"></span></span><button type="button" class="hud-control" data-action="clear">清空</button></header>
  <div class="hud-augs hud-scroll"><div class="hud-aug-list"></div><div class="hud-details"></div></div>
 </section>`;
 return {count:root.querySelector('.hud-count'),list:root.querySelector('.hud-aug-list'),details:root.querySelector('.hud-details')};
}

function updateAugment(a){
 let row=rowsById.get(a.id);
 if(!row){
  const el=document.createElement('div');
  el.innerHTML=`<img alt=""><span class="hud-aug-name"></span><span class="hud-aug-tier"></span><button type="button" class="hud-control hud-remove" data-remove-id="${e(a.id)}">×</button>`;
  const [image,name,tier,button]=el.children;
  row={el,image,name,tier,button,key:null};
  rowsById.set(a.id,row);
 }
 const src=imgSrc('augment',a.id),key=JSON.stringify([a.name,a.rarity,a.tier,src]);
 if(key!==row.key){
  row.key=key;
  row.el.className=`hud-aug ${rarityCls(a.rarity)}`;
  row.el.title=a.name;
  if(row.image.style)row.image.style.visibility='';
  row.image.src=src;
  row.name.textContent=a.name;
  row.tier.className=`hud-aug-tier ${tierCls(a.tier)}`;
  row.tier.hidden=!a.tier||a.tier==='—';
  row.tier.textContent=a.tier||'';
  row.button.setAttribute('aria-label',`移除${a.name}`);
 }
 return row.el;
}

function detailView(value){
 const itemsHtml=(value.items||[]).map(item=>`<div class="hud-item ${item.signature?'is-sig':''}" title="${e(item.name)}${item.fromAugmentName?' · 适配 '+e(item.fromAugmentName):''}">
  <img src="${e(imgSrc('item',item.id))}" alt="${e(item.name)}">
 </div>`).join('');
 const next=value.nextItem;
 const firstItemStats=Number.isFinite(next?.winRate)&&Number.isSafeInteger(next?.games)
  ?`首件 ${next.winRate.toFixed(1)}% · ${next.games.toLocaleString('zh-CN')} 局`:'';
 const firstItemSource=['Mayhem:Meta',value.patch].filter(Boolean).join(' · ');

 return `
  ${next||value.cue?`<div class="hud-hints">
   ${next?`<div class="hud-next hud-numbers" title="${e(next.reason)}"><span>${value.inventoryKnown?'下一件推荐':'首件参考'}</span><img src="${e(imgSrc('item',next.id))}" alt=""><b>${e(next.name)}</b>${firstItemStats?`<small>${e(firstItemStats)}</small><small>${e(firstItemSource)}</small>`:''}</div>`:''}
   ${value.cue?`<p class="hud-cue" title="${e(value.cue)}">${e(value.cue)}</p>`:''}
  </div>`:''}
  ${itemsHtml?`<div class="hud-gear">
   <span class="hud-gear-label">适配装备</span>
   <div class="hud-items">${itemsHtml}</div>
  </div>`:''}
 `;
}

function render(value){
 state=value;
 const nextSession=JSON.stringify([value?.gameId,value?.hero?.id??value?.hero]);
 if(session!==nextSession)reset(nextSession);
 const owned=value?.ownedAugments||[];
 if(!owned.length){
  if(shell)reset(nextSession);
  scheduleRegions();
  return;
 }
 const ids=owned.map(a=>a.id);
 const sameOwned=ids.length===ownedIds.length&&ids.every((id,index)=>id===ownedIds[index]);
 if(sameOwned&&interaction.defer()){
  scheduleRegions();
  return;
 }
 if(value.presentation)applyPresentation(value.presentation);
 shell??=createShell();
 if(!sameOwned){
  shell.count.textContent=`已选海克斯 · ${owned.length}`;
  const current=new Set(ids);
  for(const [id,row] of rowsById)if(!current.has(id)){
   row.el.remove();
   rowsById.delete(id);
  }
  ownedIds=ids;
 }
 let next=shell.list.firstElementChild;
 for(const aug of owned){
  const row=updateAugment(aug);
  if(next!==row)shell.list.insertBefore(row,next);
  next=row.nextElementSibling;
 }
 const markup=detailView(value);
 if(markup!==detailsMarkup){
  shell.details.innerHTML=markup;
  detailsMarkup=markup;
 }
 scheduleRegions();
}

root.addEventListener('error',event=>{
 const img=event.target;
 if(img?.tagName!=='IMG')return;
 if(img.dataset.fallback){const url=img.dataset.fallback;delete img.dataset.fallback;img.src=url;return;}
 if(img.style)img.style.visibility='hidden';
},true);

root.addEventListener('click',event=>{
 const remove=event.target.closest('[data-remove-id]');
 if(remove)api.remove(Number(remove.dataset.removeId)).catch(()=>{});
 else if(event.target.closest('[data-action="clear"]'))api.clear().catch(()=>{});
});
window.addEventListener('resize',scheduleRegions);
root.addEventListener('scroll',scheduleRegions,true);
document.addEventListener('visibilitychange',()=>{
 if(document.hidden&&state?.gameId==null)reset(null);
});
if(typeof ResizeObserver==='function')new ResizeObserver(scheduleRegions).observe(root);
let receivedUpdate=false;
api.onUpdate(value=>{receivedUpdate=true;render(value);});
api.bootstrap().then(value=>{if(!receivedUpdate)render(value);}).catch(()=>{});
