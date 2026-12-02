import {hexMicroPlacement} from './hex-micro.mjs';

export function computeHexHudBounds(ownedCount,itemCount,anchor,area,{scale=1,nextItem,cue,microWindows}={}){
 const rows=Math.max(1,ownedCount);
 const width=Math.min(area.width,Math.ceil(256*scale));
 // One column. The header stays pinned and unusually long rows or notes can scroll.
 const listHeight=rows*35+(rows-1)*5;
 const gearHeight=itemCount?32:0;
 const nextHeight=nextItem?(Number.isFinite(nextItem.winRate)?70:26)*scale:0;
 const cueHeight=cue?Math.ceil(36*scale):0;
 const height=Math.min(area.height,Math.max(200,Math.round(area.height*.56)),
  Math.ceil(44+listHeight+gearHeight+nextHeight+cueHeight));
 const economy=hexMicroPlacement('economy',null,area,anchor,scale);
 const windows=microWindows?[microWindows.economy,microWindows.routes]
  .filter(window=>window?.visible&&window.bounds).map(window=>window.bounds):[economy];
 const beside=economy.x+economy.width+12;
 const fitsBeside=beside+width<=Math.min(area.x+area.width,anchor.x+anchor.width);
 const maxX=area.x+area.width-width,maxY=area.y+area.height-height,bottom=area.y+area.height;
 const preferred={x:Math.max(area.x,Math.min(maxX,fitsBeside?beside:economy.x)),
  y:Math.max(area.y,Math.min(maxY,fitsBeside?economy.y:economy.y+economy.height+8)),width,height};

 // Try positions beside, above and below the actual windows. Keep the full
 // content height when possible, then use the tallest available slot and scroll.
 const columns=new Set([preferred.x,area.x,maxX]);
 for(const bounds of windows){
  columns.add(bounds.x-width-12);
  columns.add(bounds.x+bounds.width+12);
 }
 let best=null,distance=Infinity;
 for(const x of columns){
  if(x<area.x||x>maxX)continue;
  const blockers=windows.filter(b=>x<b.x+b.width&&b.x<x+width);
  const starts=new Set([preferred.y,area.y,maxY]);
  for(const b of blockers){
   starts.add(b.y-height-8);
   starts.add(b.y+b.height+8);
  }
  for(const y of starts){
   if(y<area.y||y>=bottom)continue;
   let available=bottom-y;
   for(const b of blockers){
    if(b.y+b.height>y)available=Math.min(available,b.y-y-8);
   }
   const fittedHeight=Math.min(height,available);
   if(fittedHeight<Math.min(64,height))continue;
   const fromPreferred=Math.abs(x-preferred.x)+Math.abs(y-preferred.y);
   if(!best||fittedHeight>best.height||fittedHeight===best.height&&fromPreferred<distance){
    best={x,y,width,height:fittedHeight};distance=fromPreferred;
   }
  }
 }
 return best||preferred;
}
