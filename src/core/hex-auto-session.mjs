// Pure state machine for zero-touch ARAM: Mayhem augment selection detection
// and automatic picked-card synchronization (no memory reads, no input hooks).

// Maps an OS cursor point inside the game window to card column 0 (left), 1 (center), 2 (right), or null.
// When real OCR-detected card geometry is available, uses exact detected card column boundaries!
export function cardSlotAtPoint(point,gameBounds,geometry=null){
 if(!point||!gameBounds||gameBounds.width<320||gameBounds.height<200)return null;
 const {x,y,width,height}=gameBounds;
 const rx=point.x-x,ry=point.y-y;
 if(geometry?.normCentersX?.length===3&&Number.isFinite(geometry.normTitleY)){
  const topY=Math.max(height*0.14,(geometry.normTitleY-0.18)*height);
  const botY=Math.min(height*0.76,(geometry.normTitleY+0.28)*height);
  if(ry<topY||ry>botY)return null;
  const c0=geometry.normCentersX[0]*width,c1=geometry.normCentersX[1]*width,c2=geometry.normCentersX[2]*width;
  const half=Math.max(width*0.06,((c2-c0)/4));
  if(rx>=c0-half&&rx<(c0+c1)/2)return 0;
  if(rx>=(c0+c1)/2&&rx<=(c1+c2)/2)return 1;
  if(rx>(c1+c2)/2&&rx<=c2+half)return 2;
  return null;
 }
 // Fallback nominal card body vertically between ~16% and ~72% of game height;
 // exclude the Reroll button strip (~73%..84%) so clicking Reroll never pollutes the pick slot.
 if(ry<height*0.16||ry>height*0.72)return null;
 const unit=height,cx=width/2;
 const relX=(rx-cx)/unit;
 if(relX>=-0.52&&relX<-0.172)return 0;
 if(relX>=-0.172&&relX<=0.172)return 1;
 if(relX>0.172&&relX<=0.52)return 2;
 return null;
}

const slotSignature=slots=>(slots||[]).map(s=>s?.id||0).join(',');

export function createHexAutoSession({pickWindowMs=4500,closeConfirmFrames=3,autoCommitPick=false}={}){
 let phase='idle'; // 'idle' | 'selecting' | 'paused'
 let activeSlots=[];
 let lastSig='';
 let lastCardSlot=null;
 let lastCardAt=0;
 let missingFrames=0;

 function reset(){
  phase='idle';activeSlots=[];lastSig='';lastCardSlot=null;lastCardAt=0;missingFrames=0;
 }

 function noteCursor(point,gameBounds,now=Date.now(),geometry=null){
  if(phase!=='selecting')return null;
  const slot=cardSlotAtPoint(point,gameBounds,geometry);
  if(slot!==null){lastCardSlot=slot;lastCardAt=now;}
  return slot;
 }

 function onDetection({visible,slots=[],foreground=true,now=Date.now()}={}){
  if(!foreground){
   if(phase==='selecting'){
    phase='paused';missingFrames=0;lastCardSlot=null;lastCardAt=0;
    return {action:'hide',reason:'background'};
   }
   return {action:'noop'};
  }
  if(visible){
   missingFrames=0;
   const sig=slotSignature(slots);
   const validIds=slots.filter(s=>Number.isSafeInteger(s?.id)&&s.id>0);
   if(phase==='idle'||phase==='paused'){
    phase='selecting';
    if(validIds.length){activeSlots=slots;lastSig=sig;}
    return {action:'show',slots:activeSlots};
   }
   // Already selecting: if IDs changed (e.g. player clicked Reroll on 1 or 3 cards),
   // report exact changedSlots and refresh overlay without committing a pick!
   if(validIds.length&&sig!==lastSig){
    const prev=activeSlots;
    const changedSlots=[];
    for(let i=0;i<Math.max(prev.length,slots.length);i++){
     if((prev[i]?.id||0)!==(slots[i]?.id||0))changedSlots.push(i);
    }
    activeSlots=slots;lastSig=sig;
    lastCardSlot=null;lastCardAt=0;
    return {action:'update',slots:activeSlots,changedSlots};
   }
   return {action:'noop'};
  }
  // Not visible while game is in foreground:
  if(phase==='paused'){reset();return {action:'noop'};}
  if(phase==='selecting'){
   missingFrames++;
   if(missingFrames<closeConfirmFrames)return {action:'noop'};
   const picked=autoCommitPick&&lastCardSlot!==null&&(now-lastCardAt)<=pickWindowMs?activeSlots[lastCardSlot]:null;
   const pickedId=Number.isSafeInteger(picked?.id)&&picked.id>0?picked.id:null;
   const slotIndex=lastCardSlot;
   reset();
   if(pickedId)return {action:'picked',id:pickedId,slot:slotIndex};
   return {action:'hide',reason:'closed'};
  }
  return {action:'noop'};
 }

 return {
  reset,noteCursor,onDetection,
  snapshot:()=>({phase,activeSlots,lastCardSlot,lastCardAt}),
 };
}
