import {skillSummary} from './core/skill-summary.mjs';
import {windowResizeGrip,installWindowResize} from './window-resize.mjs';
import {escape as e} from './ui.mjs';import {applyPresentation} from './presentation-view.mjs';
import {holdRenderDuringPointer} from './pointer-render.mjs';
import {guideRenderContext} from './guide-render-context.mjs';
const root=document.getElementById('skill-root'),api=window.skillWidget;
let latest,context=null,lastMarkup='';
const interaction=holdRenderDuringPointer({document,root,render:()=>render(latest),selector:'button[data-action]'});
function render(value){latest=value;const nextContext=guideRenderContext(value);if(context!==nextContext){interaction.invalidate();lastMarkup='';}else if(interaction.defer())return;context=nextContext;
 applyPresentation(value?.presentation);const m=value?.model,wrong=['champion','mode','role','combo'].includes(m?.live?.kind);
 const summary=skillSummary(m,{wrong});
 const markup=`<header><b class="skill-content" title="${e(summary.detail)}">${e(summary.text)}</b><div class="skill-actions"><button data-action="fold" title="暂时收起" aria-label="暂时收起加点提示">‹</button><button data-action="hide" title="关闭加点提示" aria-label="关闭加点提示">×</button></div></header>${windowResizeGrip}`;
 if(markup!==lastMarkup){lastMarkup=markup;root.innerHTML=markup;}
}
root.addEventListener('click',async event=>{const button=event.target.closest('[data-action]');if(button&&root.contains(button)&&!button.disabled)try{await api.control(button.dataset.action);}catch{lastMarkup='';button.title='操作未完成，请从本局指引恢复';}});
installWindowResize(root,(action,value)=>api.control(action,value));
api.onUpdate(render);render(await api.bootstrap());
