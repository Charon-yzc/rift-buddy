import {skillSummary} from './core/skill-summary.mjs';
import {windowResizeGrip,installWindowResize} from './window-resize.mjs';
import {escape as e} from './ui.mjs';
import {applyPresentation} from './presentation-view.mjs';
import {holdRenderDuringPointer} from './pointer-render.mjs';
import {guideRenderContext} from './guide-render-context.mjs';
const root=document.getElementById('skill-root'),api=window.skillWidget;
let latest,context=null,lastMarkup='';
const keys=['Q','W','E','R'];
const interaction=holdRenderDuringPointer({document,root,render:()=>render(latest),selector:'button[data-action]'});

function skillBar(model,wrong){
 const summary=skillSummary(model,{wrong});
 const detail=e(summary.detail);
 if(wrong)return `<span class="skill-content" title="${detail}">加点待核对</span>`;
 if(model?.attributePlan?.priority?.length){
  return `<span class="skill-content" title="${detail}"><b>属性优先</b> ${e(summary.text)}</span>`;
 }

 const next=keys.includes(model?.nextSkill)?model.nextSkill:null;
 const priority=[...new Set(String(model?.skillAdvice?.priority||model?.priority||'').replace(/[^QWER]/g,''))];
 const opening=String(model?.skillOrder||model?.first||'').slice(0,3);
 const openingLabel=/^[QWER]{3}$/.test(opening)?[...opening].join('→'):'';
 const level=model?.live?.level;
 const levelLabel=Number.isInteger(level)&&level>0?`${level}级`:'';
 const prompt=next?`${levelLabel?levelLabel+'点':'当前点'} <strong>${next}</strong>`:[levelLabel,openingLabel].filter(Boolean).join(' ');
 const order=priority.join(model?.skillStale?'›':' › ');
 const label=[prompt,order?`主 ${order}`:'',model?.skillStale?'旧版参考':''].filter(Boolean).join(' · ');
 const fullDetail=[openingLabel?`前三级 ${[...opening].join(' → ')}`:'',summary.detail].filter(Boolean).join('；');
 return `<div class="skill-keycaps" aria-hidden="true">${keys.map(key=>`<kbd class="skill-keycap${key===next?' is-next':''}">${key}</kbd>`).join('')}</div>
  <span class="skill-content" title="${e(fullDetail)}">${label||e(summary.text)}</span>`;
}

function render(value){latest=value;const nextContext=guideRenderContext(value);if(context!==nextContext){interaction.invalidate();lastMarkup='';}else if(interaction.defer())return;context=nextContext;
 applyPresentation(value?.presentation);const m=value?.model,wrong=['champion','mode','role','combo'].includes(m?.live?.kind);
 const markup=`<header class="hud-bar hud-numbers"><span class="skill-drag hud-stripe" aria-hidden="true"></span>${skillBar(m,wrong)}<div class="skill-actions"><button type="button" data-action="fold" title="暂时收起" aria-label="暂时收起加点提示">‹</button><button type="button" data-action="hide" title="关闭加点提示" aria-label="关闭加点提示">×</button></div></header>${windowResizeGrip}`;
 if(markup!==lastMarkup){
  const focused=document.activeElement;
  const action=focused&&root.contains(focused)?focused.dataset.action:null;
  lastMarkup=markup;root.innerHTML=markup;
  if(action==='fold'||action==='hide')root.querySelector(`[data-action="${action}"]`)?.focus({preventScroll:true});
 }
}
document.defaultView?.addEventListener('focus',()=>{
 if(!root.contains(document.activeElement))root.querySelector('[data-action="fold"]')?.focus({preventScroll:true});
});
root.addEventListener('click',async event=>{const button=event.target.closest('[data-action]');if(button&&root.contains(button)&&!button.disabled)try{await api.control(button.dataset.action);}catch{lastMarkup='';button.title='操作未完成，请从本局指引恢复';}});
installWindowResize(root,(action,value)=>api.control(action,value));
api.onUpdate(render);
const initial=await api.bootstrap();
if(!latest)render(initial);
