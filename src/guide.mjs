import {windowResizeGrip,installWindowResize} from './window-resize.mjs';
import {applyPresentation} from './presentation-view.mjs';
import {renderGuide} from './guide-view.mjs';
import {createGameTooltips,gameTooltipView} from './game-tooltip-view.mjs';
import {gameReference} from './core/game-reference.mjs';
import {escape as e} from './ui.mjs';
import {createGuideModel,selectGuide} from './core/guide.mjs';
import {holdRenderDuringPointer} from './pointer-render.mjs';
import {guideRenderContext} from './guide-render-context.mjs';
const root=document.getElementById('guide-root'),isPreview=!window.guide;
let snapshot,referenceContext=null,lastMarkup='',messageTimer,hoverHeader=false;
const api=window.guide||{
 reference:async(kind,id,mode)=>gameReference(window.previewGuideData,kind,id,mode),
 bootstrap:async()=>{
  const {data,state}=await(await fetch('/api/bootstrap')).json(),params=new URLSearchParams(location.search),mode=params.get('mode')||'rift';
  data.flashSlot=state.preferences?.flashSlot;window.previewGuideData=data;
  window.previewGuideState=selectGuide(state.guide,{id:params.get('hero')||'Ashe',role:params.get('role')||(mode==='hex'?'mid':'bottom'),mode,coreIndex:0,conditions:[],augmentIds:[]});
  return {presentation:state.preferences?.presentation,model:createGuideModel(data,window.previewGuideState),phase:'Offline',connected:false};
 },
 hover:async()=>false,
 control:async(action,value)=>{
  const state=window.previewGuideState;
  if(action==='main'){location.href='/src/index.html';return true;}
  if(action==='hide'||action==='fold'){toast('桌面版可关闭或收起小窗');return true;}
  if(action==='reset')state.completedItems=[];
  if(action==='interaction')return {...snapshot,mousePassThrough:!snapshot.mousePassThrough};
  if(action==='skill-widget')state.skillWidget={...state.skillWidget,enabled:state.skillWidget?.enabled===false};
  if(action==='jungle-widget')state.jungleWidget={...state.jungleWidget,enabled:state.jungleWidget?.enabled===false};
  if(action==='bottom-quest'&&snapshot.model.bottomQuest?.eligible)state.bottomQuestConfirmed=!state.bottomQuestConfirmed;
  if(action==='purchase-target'){state.purchaseTarget=value||undefined;state.purchaseTargetKind=snapshot.model.shoppingTargets.find(i=>i.id===value)?.kind==='局势备选'?'situation':undefined;}
  return {...snapshot,model:createGuideModel(window.previewGuideData,state)};
 }
};
const image=(kind,id,name)=>`<img ${['item','rune','spell'].includes(kind)?`data-game-tooltip-kind="${kind}" data-game-tooltip-id="${e(id)}"`:''} src="${e(snapshot.model?.imageOverrides?.[`${kind}/${id}`]||`../data/images/${kind}/${id}.png`)}" alt="${e(name)}">`;
const tooltips=createGameTooltips({document,observeRoots:[root],getMode:()=>snapshot?.model?.mode||'rift',getContent:async(kind,id,mode)=>{const reference=await api.reference?.(kind,id,mode,snapshot?.referenceRevision);return reference?gameTooltipView(reference,kind,id,{mode,image}):'';}});
const interaction=holdRenderDuringPointer({document,root,render,selector:'button[data-action],summary[data-guide-details]'});
function toast(message){clearTimeout(messageTimer);const el=document.getElementById('guide-toast');el.textContent=message;el.className='visible';messageTimer=setTimeout(()=>el.className='',4000);}
function render(){
 const context=guideRenderContext(snapshot),changedContext=referenceContext!==context;
 if(changedContext){interaction.invalidate();lastMarkup='';tooltips.close();}else if(interaction.defer())return;
 referenceContext=context;
 applyPresentation(snapshot?.presentation);
 if(document.body.className!=='guide-mode compact')document.body.className='guide-mode compact';
 const surfaceClass=snapshot?.mousePassThrough?'hud-surface pass-through':'hud-surface';
 if(root.className!==surfaceClass)root.className=surfaceClass;
 if(root.dataset.workspace!=='overview')root.dataset.workspace='overview';
 const markup=renderGuide(snapshot,'overview',isPreview,image)+windowResizeGrip;
 if(!changedContext&&markup===lastMarkup)return;
 const focused=!changedContext&&root.contains(document.activeElement)?document.activeElement:null;
 const focus=focused?{action:focused.dataset.action,id:focused.dataset.id,reference:focused.dataset.referenceFocus,details:focused.dataset.guideDetails!==undefined}:null;
 const scroll=changedContext?0:root.querySelector('main')?.scrollTop||0;
 const detailsOpen=!changedContext&&root.querySelector('.compact-details')?.open;
 tooltips.repaint(root,()=>{
  root.innerHTML=markup;lastMarkup=markup;
  for(const node of root.querySelectorAll('[data-game-tooltip-kind]')){
   const owner=node.closest('button,a,[tabindex]')||node;
   if(owner===node)node.tabIndex=0;
   const scope=node.closest('[data-reference-scope]')?.dataset.referenceScope;
   owner.dataset.referenceFocus=[scope,node.dataset.gameTooltipKind,node.dataset.gameTooltipId].filter(Boolean).join('/');
  }
  const details=root.querySelector('.compact-details');if(details&&detailsOpen)details.open=true;
  const main=root.querySelector('main');if(main)main.scrollTop=scroll;
  if(focus&&(focus.action||focus.reference)){
   const target=[...root.querySelectorAll('[data-action],[data-reference-focus]')].find(node=>focus.reference?node.dataset.referenceFocus===focus.reference:node.dataset.action===focus.action&&node.dataset.id===focus.id);
   if(target&&!target.disabled)target.focus({preventScroll:true});
  }else if(focus?.details){
   details?.querySelector('summary').focus({preventScroll:true});
  }
 });
}
document.addEventListener('click',async event=>{
 const target=event.target.closest('button[data-action]');if(!target||!root.contains(target)||target.disabled)return;target.disabled=true;
 try{const result=await api.control(target.dataset.action,target.dataset.id);if(result?.model!==undefined){snapshot=result;render();}}
 catch(error){toast(error.message||'操作未完成');}finally{target.disabled=false;}
});
document.addEventListener('click',event=>{
 const summary=event.target.closest?.('summary[data-guide-details]');
 if(!summary||!root.contains(summary))return;
 requestAnimationFrame(()=>{if(summary.parentElement?.open)summary.scrollIntoView({block:'start'});});
});
document.addEventListener('keydown',event=>{
 if(event.defaultPrevented)return;
 if(event.key==='Escape')api.control('hide').catch(error=>toast(error.message));
 if(event.key==='ArrowDown'&&event.target?.closest?.('[data-action="skill-widget"][aria-pressed="true"]')){
  event.preventDefault();api.control('focus-skill').catch(error=>toast(error.message));
 }
});
const hitHeader=node=>!!node?.closest?.('#guide-root>header,[data-window-resize]');
const setHeader=(over,ticket)=>{hoverHeader=over;api.hover?.(over,ticket).catch(()=>{});};
api.onPointer?.(ticket=>setHeader(hitHeader(document.elementFromPoint(ticket.x,ticket.y)),ticket.id));
document.addEventListener('mousemove',event=>{const over=hitHeader(event.target);if(over!==hoverHeader)setHeader(over);});
document.addEventListener('mouseleave',()=>{if(hoverHeader){hoverHeader=false;api.hover?.(false).catch(()=>{});}});
document.addEventListener('error',event=>{const img=event.target;if(img?.tagName!=='IMG')return;if(img.dataset.fallback){const url=img.dataset.fallback;delete img.dataset.fallback;img.src=url;return;}img.classList.add('missing');},true);
installWindowResize(root,(action,value)=>api.control(action,value));
api.onUpdate?.(next=>{snapshot=next;render();});
try{const initial=await api.bootstrap();if(!snapshot){snapshot=initial;render();}}
catch(error){if(!lastMarkup)root.innerHTML=`<header class="compact-header drag hud-bar"><b>指引加载失败</b><button type="button" data-action="hide" aria-label="关闭">×</button></header><main class="compact-guide-main"><p>${e(error.message)}</p></main>`;}
