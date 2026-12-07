import {windowResizeGrip,installWindowResize} from './window-resize.mjs';
import {escape as e} from './ui.mjs';
import {applyPresentation} from './presentation-view.mjs';
import {jungleRouteMap,routeStepButton} from './jungle-route-view.mjs';
import {holdRenderDuringPointer} from './pointer-render.mjs';
import {guideRenderContext} from './guide-render-context.mjs';
const root=document.getElementById('jungle-root'),api=window.jungleWidget;
let last='',latest,context=null,showMap=false,message='';
const interaction=holdRenderDuringPointer({document,root,render:()=>render(latest),selector:'button[data-action]'});

function campChain(route){
 return `<ol class="camp-chain">${route.steps.map((step,index)=>{
  const current=index===route.index;
  const done=route.manual&&index<route.index;
  const label=`<span class="camp-number hud-numbers">${index+1}</span><span>${e(step.label)}</span>`;
  return `<li>${routeStepButton(route,index,label,'note',`class="camp-step${done?' is-done':''}" aria-current="${current?'step':'false'}" title="手动定位到此营地；请在游戏内确认是否可刷"`)}</li>`;
 }).join('')}</ol>`;
}

function quickActions(jungle,route,recovering,early){
 if(recovering)return `<footer class="jungle-actions is-warning" aria-label="确认中断恢复">
  <button type="button" class="jungle-chip is-adopt" data-action="note" data-value="adopt:${e(route.actionKey)}" ${route.canAdopt?'':'disabled'} title="你已确认入口安全；采用此半区续刷，清除旧抓人条件">安全，采用</button>
  <button type="button" class="jungle-chip" data-action="note" data-value="resume">取消</button>
 </footer>`;
 const halves=[['red','红区'],['blue','蓝区']].map(([id,label])=>`<button type="button" class="jungle-chip" data-action="note" data-value="${early?'start':'half'}:${id}" aria-pressed="${(early?jungle?.start:jungle?.half)===id}" title="${early?'更换首轮起手参考':'更换后续半区参考；请在游戏内确认刷新'}">${label}${early?'开':''}</button>`).join('');
 const interruptions=[['invaded','被入侵'],['recalled','回城']].map(([id,label])=>`<button type="button" class="jungle-chip" data-action="note" data-value="situation:${id}" title="手动确认${label}，取消旧抓人标记；90秒后失效">${label}</button>`).join('');
 return `<footer class="jungle-actions"><div role="group" aria-label="${early?'首轮起手':'后续半区'}">${halves}</div><div role="group" aria-label="路线中断">${interruptions}</div></footer>`;
}

function render(value){
 latest=value;
 const nextContext=value?.interactionContext??guideRenderContext(value);
 if(context!==nextContext){interaction.invalidate();last='';message='';}else if(interaction.defer())return;context=nextContext;
 applyPresentation(value?.presentation);
 const m=value?.model,j=value?.jungle||m?.jungle,time=value?.time??m?.live?.gameTime;
 const early=j?.routeStage?j.routeStage==='opening':!Number.isFinite(time)||time<210;
 const r=j?.route,recovering=!!r&&!!j?.recoveryRoute?.length;
 const heading=recovering?'野区中断恢复':early?'野区首轮':'野区后续轮转';
 const progress=r?.steps.length&&!recovering?` · ${r.index}/${r.steps.length}`:'';
 const nextTitle=r?.complete?'检查营地 / 回城':r?.current?`下步：${r.current.label}`:'路线待确认';
 const nextButton=r&&!recovering&&!r.complete?routeStepButton(r,r.manual?r.index+1:0,r.manual?'下一步 ›':'按此起手','note',`class="jungle-next-btn" title="${r.manual?'手动前进一步；营地是否可刷仍需你确认':'启用手动路线进度'}"`):'';
 const previous=r?.manual&&r.index>0?routeStepButton(r,r.index-1,'‹ 上一步','note','class="jungle-chip"'):'';
 const stageButton=!j||recovering?'':`<button type="button" class="jungle-chip" data-action="note" data-value="stage:${early?'rotation':'opening'}" title="切换路线参考，不标记营地进度">${early?'后续路线':'首轮参考'}</button>`;
 const lines=recovering?j.recoveryRoute:early?j?.compactRoute:j?.rotationRoute;
 const routeTitle=recovering?'入口安全且营地仍在才续刷':early?[j?.routeTitle,j?.finish].filter(Boolean).join(' · '):'按实际存活营地走';
 const textualRoute=`<div class="route" title="${e(routeTitle)}" aria-label="刷野顺序参考">${r&&!recovering?campChain(r):''}${(!r||recovering||j.special||!early)?(lines||[]).map(line=>`<p>${e(line)}</p>`).join(''):''}</div>`;
 const warning=recovering||r?.pause?`<p class="jungle-warning"><b>${e(recovering?'续刷候选 · 确认入口安全':r.pause)}</b>${recovering&&j.lead?.title?`<span>${e(j.lead.title)}</span>`:''}</p>`:'';
 const followUp=j?.ready&&!recovering&&!r?.pause?`<b>${e(j.lead.title)}</b> · `:'';
 const gankGaps=j?.gankGaps?.length?`<p class="action-tip"><b>抓人条件待核对</b> · ${e(j.gankGaps.join('、'))}</p>`:'';
 const markup=`<header class="hud-bar">
   <span class="hud-stripe ally" aria-hidden="true"></span><b class="hud-numbers" title="手动参考进度">${heading}${progress}</b>
   <div class="jungle-toolbar">
    <button type="button" data-action="map" aria-pressed="${showMap}" aria-label="${showMap?'显示文字顺序':'显示己方营地顺序图'}" title="地图与步骤切换">${showMap?'序':'图'}</button>
    <button type="button" data-action="fold" title="暂时收起到屏幕边缘；点翼片展开" aria-label="暂时收起野区规划">‹</button>
    <button type="button" data-action="hide" aria-label="关闭野区规划" title="可从装备指引的野区按钮恢复">×</button>
   </div>
  </header>
  <div class="next-camp"><strong>${e(nextTitle)}</strong>${nextButton}</div>
  ${warning}
  <main class="jungle-body hud-scroll">
   ${showMap&&r?`<div class="jungle-map-box">${jungleRouteMap(r,{hud:true})}</div>`:textualRoute}
   ${showMap&&recovering?textualRoute:''}
   <div class="jungle-route-tools">${previous}${stageButton}</div>
   <p class="jungle-reference" title="${e([r?.caption||routeTitle,j?.caution].filter(Boolean).join(' '))}">${r?.complete?'手动参考已看完':early&&!recovering?'起手参考 · 进度手动标记':'营地参考 · 进度手动标记'}</p>
   <p class="action-tip" title="${e([r?.hint,j?.skillNote].filter(Boolean).join(' · '))}">${followUp}${e(j?.lead?.text||'本局状态暂不可读')}</p>
   ${gankGaps}
   ${message?`<p class="error" role="status">${e(message)}</p>`:''}
  </main>
  ${quickActions(j,r,recovering,early)}${windowResizeGrip}`;
 if(markup!==last){
  const focused=document.activeElement;
  const data=focused&&root.contains(focused)?focused.dataset:null;
  const scroll=root.querySelector?.('main')?.scrollTop||0;
  last=markup;root.innerHTML=markup;
  const main=root.querySelector?.('main');
  if(main)main.scrollTop=scroll;
  if(data?.action)Array.from(root.querySelectorAll('button[data-action]')).find(button=>button.dataset.action===data.action&&button.dataset.value===data.value)?.focus({preventScroll:true});
 }
}
root.addEventListener('click',async event=>{const button=event.target.closest('[data-action]');if(!button||!root.contains(button)||button.disabled)return;if(button.dataset.action==='map'){showMap=!showMap;render(latest);return;}button.disabled=true;message='';try{await api.control(button.dataset.action,button.dataset.value);}catch(error){message=error.message||'操作未完成，请从本局指引恢复';render(latest);}finally{if(button.isConnected)button.disabled=false;}});
installWindowResize(root,(action,value)=>api.control(action,value));
api.onUpdate(render);
const initial=await api.bootstrap();
if(!latest)render(initial);
