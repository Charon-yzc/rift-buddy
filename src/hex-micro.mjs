import {escape as e} from './ui.mjs';
import {hexEconomyView,hexMicroRoutesView,hexMicroLineView} from './hex-micro-view.mjs';
import {holdRenderDuringPointer} from './pointer-render.mjs';
import {applyPresentation} from './presentation-view.mjs';
const api=window.hexMicro,root=document.getElementById('hex-micro-root');let state=null,painted=null,context=null,hoverKey='';
let lastMarkup='',lastReportedView=null,regionsScheduled=false,pointer=null;
const interaction=holdRenderDuringPointer({document,root,render:()=>render(state),selector:'button[data-action]'});
function image(kind,id,name){return `<img src="${e(state.images?.[kind+'/'+id]||'../data/images/'+kind+'/'+id+'.png')}" alt="${e(name)}">`;}
function render(value){state=value;if(value?.presentation)applyPresentation(value.presentation);
 const nextContext=JSON.stringify([value?.context,value?.interactionContext,value?.session,value?.active,value?.kind,value?.layout,value?.scale,value?.expanded,value?.hero?.id,value?.routes?.map(route=>route.id)]);
 const sameContext=context===nextContext;
 if(!sameContext){interaction.invalidate();lastMarkup='';}else if(interaction.defer())return;context=nextContext;
 const sameSession=painted?.session===value?.session,sameLayout=painted?.layout===value?.layout;
 const keepHover=value?.kind==='economy'&&sameContext&&painted?.equipment?.available&&value.equipment?.available;
 const resizedHover=value?.presentation&&painted?.presentation?.textScale!==value.presentation.textScale&&
  painted?.active&&value.active&&sameSession&&sameLayout&&painted.context===value.context;
 let resetHover=false;
 if(!keepHover&&!resizedHover&&(!sameContext||painted?.view!==value?.view||painted?.equipment?.available!==value?.equipment?.available)){
  hoverKey='';resetHover=true;api.hover(null).catch(()=>{});
 }
 painted=value;
 if(!value?.active){if(!sameContext)root.innerHTML='';return;}
 const collapsed=value.layout==='line';
 if(!sameContext){
  document.documentElement.style.setProperty('--hex-scale',String(value.scale||1));
  document.documentElement.dataset.layout=value.layout||'full';document.documentElement.dataset.kind=value.kind;
  const line=document.querySelector('[data-action="line"]');line.textContent=collapsed?'▣':'▁';line.title=value.kind==='routes'?(collapsed?'展开配置':'只显示首套配置'):(collapsed?'恢复完整小窗':'收成一行');line.setAttribute('aria-label',line.title);line.setAttribute('aria-pressed',String(collapsed));
 }
 const markup=collapsed?hexMicroLineView(value,image):value.kind==='economy'?hexEconomyView(value.equipment,image):value.routes?.length?hexMicroRoutesView(value.routes,image,{expanded:value.expanded}):`<div class="hex-micro-pending hud-surface" data-micro-pending="true" aria-label="${e(value.pending)}">${image('champion',value.hero?.id,value.hero?.name)}<span aria-hidden="true">—</span></div>`;
 if(sameContext&&markup===lastMarkup){if(value.view!==lastReportedView||(resetHover&&pointer))scheduleRegions();return;}
 const previous=sameSession&&sameLayout?root.querySelector('.hex-micro-route-list,.hex-micro-recipe'):null,scroll={top:previous?.scrollTop||0,left:previous?.scrollLeft||0};
 root.innerHTML=markup;lastMarkup=markup;
 const list=root.querySelector('.hex-micro-route-list,.hex-micro-recipe');if(list){list.scrollTop=scroll.top;list.scrollLeft=scroll.left;}scheduleRegions();
}
function scheduleRegions(){
 if(regionsScheduled)return;
 regionsScheduled=true;requestAnimationFrame(()=>{regionsScheduled=false;reportRegions();});
}
function reportRegions(){
 if(!painted?.active)return;
 const rows=[],list=root.querySelector('.hex-micro-route-list'),viewport=list?.getBoundingClientRect();
 for(const button of document.querySelectorAll('button[data-action]')){
  if(button.disabled)continue;const r=button.getBoundingClientRect(),pin=button.dataset.action==='pin';
  const x=Math.max(r.x,pin?viewport?.x||0:0),right=Math.min(r.right,pin?viewport?.right||innerWidth:innerWidth);
  const y=Math.max(r.y,pin?viewport?.y||0:0),bottom=Math.min(r.bottom,pin?viewport?.bottom||innerHeight:innerHeight);
  if(right<=x||bottom<=y)continue;
  rows.push({action:button.dataset.action,id:button.dataset.id,x,y,width:right-x,height:bottom-y});
 }
 if(list&&(list.scrollHeight>list.clientHeight||list.scrollWidth>list.clientWidth)){const r=list.getBoundingClientRect();rows.push({action:'scroll',x:r.x,y:r.y,width:r.width,height:r.height});}
 const line=root.querySelector('.hex-micro-recipe');
 if(painted.layout==='line'&&line&&(line.scrollWidth>line.clientWidth||line.scrollHeight>line.clientHeight)){
  const {x,y,width,height}=line.getBoundingClientRect();
  rows.push({action:'scroll-line',x,y,width,height});
 }
 lastReportedView=painted.view;api.regions({context:painted.context,view:painted.view,rows}).catch(()=>{});
 // A repaint or a scroll can change the hint under a stationary pointer.
 if(pointer)updateHover(pointer);
}
document.addEventListener('scroll',scheduleRegions,true);
root.addEventListener('wheel',event=>{
 const scroll=event.target.closest('.hex-micro-recipe,.hex-micro-route-list');
 if(scroll&&scroll.scrollHeight<=scroll.clientHeight&&scroll.scrollWidth>scroll.clientWidth&&event.deltaY){
  scroll.scrollLeft+=event.deltaY;
  event.preventDefault();
 }
},{passive:false});
new ResizeObserver(scheduleRegions).observe(root);
api.onMeasure(scheduleRegions);
document.addEventListener('click',event=>{const control=event.target.closest('[data-action]');if(!control||!control.isConnected||control.disabled)return;
 if(['pin','expand'].includes(control.dataset.action)&&(!root.contains(control)||!state?.active||state.layout!=='full'||control.dataset.action==='pin'&&!state.routes?.some(route=>route.id===control.dataset.id)))return;
 if(control.dataset.action==='pin'){const list=root.querySelector('.hex-micro-route-list');if(list){list.scrollTop=0;list.scrollLeft=0;}}api.control(control.dataset.action,{context:state?.context,view:state?.view,id:control.dataset.id}).catch(()=>{});
});
document.addEventListener('keydown',event=>{if(event.key==='Escape'){pointer=null;api.control('tooltip-hide').catch(()=>{});}});
const HOVER_SELECTOR='[data-micro-id],[data-micro-hint],[data-micro-pending],.hex-route-caption';
function updateHover(point,allowRetry=true){
 const target=point?document.elementFromPoint(point.x,point.y)?.closest(HOVER_SELECTOR):null;
 let input=null,price;
 if(target&&state?.active){
  if(state.kind==='economy'){
   const row=target.closest('.ally,.enemy'),side=row?.classList.contains('ally')?'ally':'enemy';
   const index=[...target.parentElement.children].indexOf(target),player=painted?.equipment?.[side]?.players?.[index];
   if(player){input={side,index,id:player.id};price=player.known?player.value:null;}
  }else{
   const route=target.closest('[data-micro-route]')?.dataset.microRoute;
   if(target.classList.contains('hex-route-caption'))input={kind:'caption',route};
   else input=target.dataset.microPending?{kind:'status'}:{kind:target.dataset.microKind,id:target.dataset.microId,route};
  }
  const r=target.getBoundingClientRect(),viewport=target.closest('.hex-micro-route-list,.hex-micro-line')?.getBoundingClientRect();
  const x=Math.max(r.left,viewport?.left??0,0),y=Math.max(r.top,viewport?.top??0,0);
  const width=Math.min(r.right,viewport?.right??innerWidth,innerWidth)-x,height=Math.min(r.bottom,viewport?.bottom??innerHeight,innerHeight)-y;
  input=input&&width>=1&&height>=1?{...input,context:state.context,rect:{x,y,width,height}}:null;
 }
 if(!target&&point&&state?.active&&allowRetry){
  requestAnimationFrame(()=>{
   if(pointer===point&&document.elementFromPoint(pointer.x,pointer.y)?.closest(HOVER_SELECTOR)){hoverKey='';updateHover(pointer,false);}
  });
 }
 const key=JSON.stringify([input,price]);
 if(key===hoverKey)return;
 hoverKey=key;
 const retry=()=>{
  if(!input||hoverKey!==key)return;
  hoverKey='';
  if(allowRetry)requestAnimationFrame(()=>{if(pointer&&hoverKey==='')updateHover(pointer,false);});
 };
 api.hover(input).then(shown=>{if(!shown)retry();},retry);
}
document.addEventListener('visibilitychange',()=>{if(document.hidden){pointer=null;hoverKey='';}});
api.onPointer(point=>{pointer=point;updateHover(point);});
let receivedUpdate=false;
api.onUpdate(value=>{receivedUpdate=true;render(value);});
const initial=await api.bootstrap();
if(!receivedUpdate)render(initial);
