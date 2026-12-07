// Preserve native browser state only around a changed card's HTML boundary.
// Vue owns list identity; this directive does not diff DOM or scan other cards.
import {expandLazyDetails} from '../lazy-details.mjs';
const snapshots=new WeakMap();
const SEP='\u001f';

function summary(detail){
 for(let child=detail.firstElementChild;child;child=child.nextElementSibling){
  if(child.tagName==='SUMMARY')return child.textContent.trim();
 }
 return '';
}

function disclosures(root){
 const details=root.querySelectorAll('details');
 const unique=new Map();
 if(!details.length)return unique;
 const ambiguous=new Set();
 for(let i=0;i<details.length;i++){
  const detail=details[i];
  let parentChain='';
  for(let parent=detail.parentElement;parent&&parent!==root;parent=parent.parentElement){
   if(parent.tagName==='DETAILS')parentChain=summary(parent)+SEP+parentChain;
  }
  const event=detail.closest('.history-event'),build=detail.closest('.history-build'),panel=detail.closest('[role="tabpanel"]');
  const key=(panel?.getAttribute('aria-labelledby')||'')+SEP+(build?.id||'')+SEP+(event?.querySelector('p')?.textContent||'')+SEP+(detail.closest('[data-damage-group]')?.getAttribute('data-damage-group')||'')+SEP+parentChain+SEP+(detail.id||detail.getAttribute('data-disclosure-key')||summary(detail));
  if(ambiguous.has(key))continue;
  if(unique.has(key)){unique.delete(key);ambiguous.add(key);}else unique.set(key,detail);
 }
 return unique;
}

const fields=['id','data-action','data-history-chart','data-chart-field','data-value','data-tip-player','data-history-tip','data-tip-id'];
function controlKey(node){
 let key=node.tagName;
 for(let i=0;i<fields.length;i++)key+=SEP+(node.getAttribute(fields[i])||'');
 return key;
}

export const preserveHistoryCard={
 beforeUpdate(root,binding){
  if(binding.value===binding.oldValue)return;
  const active=root.ownerDocument.activeElement;
  const focused=active&&root.contains(active)&&active.matches('input,textarea,select,button,summary')?active:null;
  const disc=disclosures(root);
  if(!disc.size&&!focused)return;
  const states=new Map();
  for(const [key,node] of disc)states.set(key,node.open);
  const focus=focused?{key:controlKey(focused),start:focused.selectionStart,end:focused.selectionEnd}:null;
  snapshots.set(root,{states,focus});
 },
 updated(root){
  const snapshot=snapshots.get(root);if(!snapshot)return;snapshots.delete(root);
  // An open lazy disclosure is filled as it is restored; rescan so its nested disclosures restore too.
  if(snapshot.states.size){
   const restored=new Set();let filled=true;
   while(filled){
    filled=false;
    for(const [key,node] of disclosures(root)){
     if(restored.has(key)||!snapshot.states.has(key))continue;
     restored.add(key);
     const wantOpen=snapshot.states.get(key);
     if(node.open!==wantOpen)node.open=wantOpen;
     if(wantOpen&&expandLazyDetails(node))filled=true;
    }
   }
  }
  if(snapshot.focus){
   const controls=root.querySelectorAll('input,textarea,select,button,summary');
   let match=null,count=0;
   for(let i=0;i<controls.length;i++){
    if(controlKey(controls[i])===snapshot.focus.key){
     match=controls[i];
     if(++count>1)break;
    }
   }
   if(count===1&&!match.disabled){
    match.focus({preventScroll:true});
    try{match.setSelectionRange(snapshot.focus.start,snapshot.focus.end);}catch{}
   }
  }
 },
};
