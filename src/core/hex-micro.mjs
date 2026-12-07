import {fitWindow} from './window-placement.mjs';

export const HEX_WINDOWS=['economy','routes'];
export const HEX_MICRO_GEOMETRY=Object.freeze({headerHeight:28,lineGripWidth:58,lineGripHeight:40,routeLineHeight:110});
const scaleOf=value=>[1,1.1,1.25].includes(value)?value:1;
export function validateHexWindows(value){
 if(!value||typeof value!=='object')return undefined;
 const result={};
 for(const kind of [...HEX_WINDOWS,'hud']){
  const p=value[kind];
  if(p&&Number.isInteger(p.x)&&Math.abs(p.x)<30000&&Number.isInteger(p.y)&&Math.abs(p.y)<30000)result[kind]={x:p.x,y:p.y};
 }
 return Object.keys(result).length?result:undefined;
}
export function hexMicroPlacement(kind,offset,area,game,scale=1,routes=[],expanded=false,layout='full'){
 const visible=routes.slice(0,expanded?30:3);
 const {lineGripWidth,routeLineHeight}=HEX_MICRO_GEOMETRY;
 const recipeWidth=(r,controls=0)=>{
  const hintCount=Math.max(0,(r.gearGroups?.length||0)-1)+Number(!!r.pendingItems);
  return Math.max(r.augments.length*39+controls,r.items.length*27+hintCount*23)-3;
 };
 // A route has its own full-width caption. The first recipe keeps its native
 // controls beside the augment row, and its viewport scrolls on small screens.
 const lineWidth=routes.length?Math.max(282,17+recipeWidth(routes[0],lineGripWidth)):282;
 const routeWidth=visible.length?Math.max(282,...visible.map(r=>29+recipeWidth(r)+(expanded?16:0))):180;
 const routeHeight=visible.length?33+visible.reduce((height,route)=>height+(route.augments.length?96:56),0)+(visible.length-1)*7+(routes.length>3?20:0):64;
 // The compact team columns stack below 276 DIP. A second team adds its
 // 20px portrait, 16px price line and 3px gap to the 86px base height.
 const s=scaleOf(scale),anchor=game||area;
 const economyLineWidth=380;
 const economyLineHeight=Math.min(economyLineWidth,area.width/s)-lineGripWidth-10<276?125:86;
 const economySize=layout==='line'?[economyLineWidth,economyLineHeight]:[246,198];
 const routeSize=layout==='line'?[lineWidth,routeLineHeight]:[routeWidth,Math.min(routeHeight,480,area.height*.65/s)];
 const [w,h]=kind==='economy'?economySize:routeSize;
 // Native frameless windows can have a 64 DIP minimum. fitWindow caps each
 // size to the working area and the route renderer scrolls when needed.
 const width=Math.ceil(w*s),height=Math.max(64,Math.ceil(h*s));
 return fitWindow({x:anchor.x+(offset?.x??(kind==='economy'?12:anchor.width-width-12)),y:anchor.y+(offset?.y??56),width,height},area,{minWidth:width,minHeight:height,maxWidth:width,maxHeight:height});
}
export function hexMicroOffset(bounds,area,game){const anchor=game||area;return {x:Math.round(bounds.x-anchor.x),y:Math.round(bounds.y-anchor.y)};}
export function hexMicroPayload(value,kind){
 const m=value?.model,session=JSON.stringify([m?.mode,m?.champion?.id,m?.matchId||null,m?.hexRound?.context||null]),context=JSON.stringify([session,value?.referenceRevision]);
 if(!['hex','rift'].includes(m?.mode)||kind==='routes'&&m.mode!=='hex')return {kind,context,active:false};
 const mismatch=['champion','mode','role','combo'].includes(m.live?.kind);
 const side=name=>({value:m.equipment?.[name]?.value??null,players:(m.equipment?.[name]?.players||[]).slice(0,5).map(p=>({id:p.id,name:p.name,known:p.known,value:p.value,...(p.self?{self:true}:{})}))});
 return {kind,context,session,active:true,scale:scaleOf(value?.presentation?.textScale),hero:{id:m.champion?.id,name:m.champion?.name},images:m.imageOverrides||{},
  ...(kind==='economy'?{equipment:{available:m.equipment?.available===true,ally:side('ally'),enemy:side('enemy'),difference:m.equipment?.difference??null}}:{routes:mismatch?[]:m.hexMicroRoutes||[],pending:mismatch?'当前游戏与方案不符，请从完整助手换入当前英雄与模式。':m.hexMicroPending||'配套路线正在核对'})};
}
