import {fitWindow} from './window-placement.mjs';
import {hexMicroPlacement} from './hex-micro.mjs';
const scaleOf=value=>[1,1.1,1.25].includes(value)?value:1;
const scaled=(value,scale)=>Math.ceil(value*Math.round(scaleOf(scale)*100)/100);
const overlaps=(a,b)=>a.x<b.x+b.width&&a.x+a.width>b.x&&a.y<b.y+b.height&&a.y+a.height>b.y;
export const compactGuideSize=scale=>({width:scaled(392,scale),height:scaled(172,scale)});
// Match the rounded 34px renderer bar, independent of the Windows backing height.
const skillBarHeight=scale=>scaled(34,scale);
export function guideWindowLimits(kind,area,scale=1){
 if(kind==='skill'){
  const height=Math.min(skillBarHeight(scale),area.height);
  // Four keycaps, the longest priority and stale reference, and two controls.
  return {minWidth:Math.min(scaled(464,scale),area.width),minHeight:height,maxWidth:Math.min(640,area.width),maxHeight:height};
 }
 const [w,h]=kind==='jungle'?[256,164]:kind==='compact'?[350,166]:kind==='strip'?[280,160]:[360,480];
 return {minWidth:Math.min(scaled(w,scale),area.width),minHeight:Math.min(scaled(h,scale),area.height),maxWidth:Math.min(kind==='compact'?scaled(400,scale):1000,area.width),maxHeight:Math.min(kind==='compact'?scaled(320,scale):1200,area.height)};
}
export function compactGuidePlacement(saved,area,game,scale=1){
 const size=compactGuideSize(scale),anchor=game||area;
 return fitWindow({...size,...saved,x:saved?.x??anchor.x+anchor.width-(saved?.width||size.width)-12,y:saved?.y??anchor.y+56},area,{...size,...guideWindowLimits('compact',area,scale)});
}
export function skillWidgetPlacement(offset,area,game,scale=1,size){
 const limits=guideWindowLimits('skill',area,scale),height=limits.minHeight,anchor=game||area;
 const width=Math.min(limits.maxWidth,Math.max(limits.minWidth,size?.width||scaled(472,scale)));
 const next=fitWindow({width,height,x:anchor.x+anchor.width/2+(offset?.x??-width/2),y:anchor.y+anchor.height+(offset?.y??-anchor.height*.15-height)},area,limits);
 if(offset)return next;
 const jungle=jungleWidgetPlacement(null,area,game,scale),equipment=compactGuidePlacement(null,area,game,scale);
 const clears=b=>!overlaps(b,jungle)&&!overlaps(b,equipment);
 if(clears(next))return next;
 const alternatives=[
  {...next,x:jungle.x+jungle.width+12},
  {...next,x:jungle.x-next.width-12},
  {...next,y:jungle.y+jungle.height+12},
  {...next,y:Math.min(jungle.y,equipment.y)-next.height-12},
 ];
 for(const candidate of alternatives){
  const fitted=fitWindow(candidate,area,limits);
  if(clears(fitted))return fitted;
 }
 return next;
}
export function skillWidgetOffset(bounds,area,game){const anchor=game||area;return {x:Math.round(bounds.x-anchor.x-anchor.width/2),y:Math.round(bounds.y-anchor.y-anchor.height)};}
export function jungleWidgetPlacement(offset,area,game,scale=1,size){
 const limits=guideWindowLimits('jungle',area,scale),anchor=game||area;
 const width=Math.min(limits.maxWidth,Math.max(limits.minWidth,size?.width||scaled(274,scale)));
 const height=Math.min(limits.maxHeight,Math.max(limits.minHeight,size?.height||scaled(248,scale)));
 const equipment=compactGuidePlacement(null,area,game,scale),defaultY=Math.max(anchor.y+anchor.height*.75-height-16,equipment.y+equipment.height+12);
 const next=fitWindow({width,height,x:anchor.x+anchor.width+(offset?.x??-width-12),y:offset?.y!==undefined?anchor.y+anchor.height+offset.y:defaultY},area,limits);
 if(offset||!overlaps(next,equipment))return next;
 const below=equipment.y+equipment.height+4,space=area.y+area.height-below;
 if(space>=limits.minHeight)return fitWindow({...next,y:below,height:Math.min(height,space)},area,limits);
 const economy=hexMicroPlacement('economy',null,area,game,scale);
 const left=fitWindow({...next,x:economy.x,y:economy.y+economy.height+12},area,limits);
 return !overlaps(left,equipment)&&!overlaps(left,economy)?left:next;
}
export function jungleWidgetOffset(bounds,area,game){const anchor=game||area;return {x:Math.round(bounds.x-anchor.x-anchor.width),y:Math.round(bounds.y-anchor.y-anchor.height)};}
