import {applyPresentation} from './presentation-view.mjs';

const button=document.getElementById('restore'),api=window.windowPeek;
const label=button.querySelector('.peek-label'),icon=button.querySelector('path');
const identities={
 '本局指引':['gear','装备','M14 5l5-3 3 3-3 5L8 21l-5-5L14 5ZM6 13l5 5'],
 '野区规划':['jungle','野区','M12 22v-8m0 0c-4 0-7-3-7-7 4 0 7 3 7 7Zm0 0c4 0 7-3 7-7-4 0-7 3-7 7Z'],
 '双方经济':['economy','经济','M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM12 8v8m-3-5h6'],
 '选人侧栏':['sidebar','侧栏','M3 4h18v16H3zM15 4v16'],
 '海克斯配置':['hex','助手','m12 2 9 5v10l-9 5-9-5V7zM8 12l4-4 4 4-4 4z'],
 '加点提示':['skill','加点','M3 5h18v14H3zM12 8v8m-4-4h8'],
 '完整助手':['assistant','助手','M4 11a8 8 0 0 1 16 0v6h-4v-6h4M4 11h4v6H4zM16 20h-4'],
};
let lastPresentation,receivedUpdate=false;

function render(value){
 const presentation=value.presentation;
 if(presentation&&(presentation.theme!==lastPresentation?.theme||presentation.textScale!==lastPresentation?.textScale)){
  applyPresentation(presentation);
  lastPresentation=presentation;
 }
 const [kind,text,path]=Object.hasOwn(identities,value.title)?identities[value.title]:identities['完整助手'];
 button.dataset.kind=kind;
 label.textContent=text;
 icon.setAttribute('d',path);
 button.title='展开'+value.title+' · 恢复收起前的大小和位置';
 button.setAttribute('aria-label','展开'+value.title);
 document.body.dataset.side=value.side;
}

button.addEventListener('click',()=>api.restore().catch(error=>{button.title=error.message;}));
api.onUpdate(value=>{receivedUpdate=true;render(value);});
const initial=await api.bootstrap();
if(!receivedUpdate)render(initial);
