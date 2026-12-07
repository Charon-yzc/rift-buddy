const path=require('node:path');const {pathToFileURL}=require('node:url');
const {HEX_WINDOWS,HEX_MICRO_GEOMETRY,hexMicroPlacement,hexMicroOffset,hexMicroPayload}=require('../src/core/hex-micro.mjs');
const {tooltipPlacement}=require('../src/core/window-placement.mjs');
const {hexMicroHint}=require('../src/core/hex-micro-hint.mjs');
const {orderHexCards}=require('../src/core/hex-route-card.mjs');
const {guideRenderContext}=require('../src/guide-render-context.mjs');
const {normalizePresentation}=require('../src/core/presentation.mjs');
const {themeVariables}=require('../src/core/themes.mjs');

function fullRouteScrollRegion(rect,bounds,scale,expandable){
 const left=rect.x/scale,right=(bounds.width-rect.x-rect.width)/scale;
 const top=rect.y/scale,bottom=(bounds.height-rect.y-rect.height)/scale;
 // The title, border and inset place the scroll viewport at 31 DIP.
 const inset=HEX_MICRO_GEOMETRY.headerHeight+3;
 const bottomInset=expandable?22:2;
 return left>=6&&left<=8&&right>=6&&right<=8&&Math.abs(top-inset)<=1&&Math.abs(bottom-bottomInset)<=1;
}

module.exports=function createHexMicroWindows({root,getState,setState,getPayload,getArea,getGameBounds,getScale,isActive,isQuitting,onHide,onChange,diagnostic,getPreferences=()=>({}),tooltipIdleReleaseMs=15000}){
 const {BrowserWindow,ipcMain,screen}=require('electron'),entries=Object.fromEntries(HEX_WINDOWS.map(kind=>[kind,{win:null,requested:false,ready:false,adjusting:false,expectedBounds:null,last:'',timer:null,payload:null,layout:'full',view:0,regions:[],lastIgnore:true,lastPointer:null}]));
 let everShown=false,suspended=true,placementWrites=Promise.resolve(),placementEpoch=0,resetting=0,tooltip=null,tooltipLoaded=null,tooltipPaint=Promise.resolve(false),tooltipReleaseTimer=null,hoverSerial=0,tipKey='',tipKind=null,pointerTimer=null;
 let routeSession=null,expanded=false,pinned=[],tipContent=null;
 const active=()=>isActive();
 const enabled=kind=>kind==='economy'?getPreferences().guideEconomy!==false:getPreferences().guideHexRoutes!==false&&getState()?.selection?.mode==='hex';
 const windowVisible=e=>e.win&&!e.win.isDestroyed()&&e.win.isVisible();
 const visible=()=>Object.values(entries).some(e=>e.peek.visible()||windowVisible(e));
 const requested=()=>Object.values(entries).some(e=>e.requested);
 for(const kind of HEX_WINDOWS){const e=entries[kind];e.peek=require('./window-peek.cjs')({root,getWindow:()=>e.win,getArea,getPresentation:()=>getPreferences().presentation||e.payload?.presentation,title:kind==='economy'?'双方经济':'海克斯配置',level:'screen-saver',onRestore:()=>{if(!suspended&&active()&&enabled(kind)&&e.requested&&e.payload?.active&&e.ready){publish();e.win.showInactive();}syncPointerTimer();}});}
 const cancelTooltipRelease=()=>{clearTimeout(tooltipReleaseTimer);tooltipReleaseTimer=null;};
 function scheduleTooltipRelease(){
  if(!(tooltipIdleReleaseMs>0)||tooltipReleaseTimer||!tooltip||tooltip.isDestroyed()||tipKind!==null)return;
  const idle=tooltip;
  tooltipReleaseTimer=setTimeout(()=>{
   tooltipReleaseTimer=null;
   if(tipKind!==null||tooltip!==idle)return;
   if(active()&&visible()){scheduleTooltipRelease();return;}
   tooltip=null;tooltipLoaded=null;
   if(!idle.isDestroyed())idle.destroy();
  },tooltipIdleReleaseMs);
  tooltipReleaseTimer.unref?.();
 }
 function hideTooltip(){hoverSerial++;tipKey='';tipKind=null;tipContent=null;if(tooltip&&!tooltip.isDestroyed()){tooltip.hide();scheduleTooltipRelease();}}
 function createTooltip(){
  cancelTooltipRelease();
  const win=new BrowserWindow({width:240,height:96,frame:false,show:false,alwaysOnTop:true,skipTaskbar:true,focusable:false,resizable:false,transparent:true,backgroundColor:'#00000000',webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true}});tooltip=win;
  win.setAlwaysOnTop(true,'screen-saver');win.setIgnoreMouseEvents(true);win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  const tooltipFile=path.join(root,'src/hex-tooltip.html');
  const allowedUrl=pathToFileURL(tooltipFile).href;
  win.webContents.on('will-navigate',(event,next)=>{if(next!==allowedUrl)event.preventDefault();});
  win.once('closed',()=>{if(tooltip!==win)return;cancelTooltipRelease();tooltip=null;tooltipLoaded=null;hideTooltip();});
  tooltipLoaded=Promise.resolve(win.loadFile(tooltipFile));
  tooltipLoaded.catch(()=>{if(tooltip===win&&!win.isDestroyed())win.destroy();});
  return win;
 }
 const samePresentation=(a,b)=>a?.theme===b?.theme&&a?.textScale===b?.textScale;
 function paintTooltip(win,content){
  if(!win||win.isDestroyed()||!content)return Promise.resolve(false);
  if(content.pending)return content.pending;
  const {kind,title,text,source,pointer,serial}=content,e=entries[kind];
  const current=()=>serial===hoverSerial&&tooltip===win&&!win.isDestroyed()&&active()&&enabled(kind)&&!!e?.requested&&!!e?.payload&&windowVisible(e);
  const task=tooltipPaint.catch(()=>false).then(async()=>{
   await tooltipLoaded;
   for(let attempt=0;attempt<3&&current();attempt++){
    const presentation=e.payload.presentation;
    const area=getArea(),width=Math.ceil(240*(presentation?.textScale||1));
    const preferredSide=kind==='economy'?'right':'left';
    const slot=tooltipPlacement(source,area,{width,height:64,pointer,prefer:preferredSide});
    if(!slot||slot.height<64)break;
    const previous=win.getBounds();
    if(previous.width!==slot.width)win.setBounds({...previous,width:slot.width});
    const apply=presentation?`
     const root=document.documentElement;
     root.dataset.theme=${JSON.stringify(presentation.theme)};
     for(const [name,value] of ${JSON.stringify(Object.entries(themeVariables(presentation.theme)))})root.style.setProperty(name,value);
     root.style.setProperty('--text-scale',${presentation.textScale});
    `:'';
    const measured=await win.webContents.executeJavaScript(`(() => {
     ${apply}
     document.querySelector('b').textContent = ${JSON.stringify(title)};
     document.querySelector('p').textContent = ${JSON.stringify(text)};
     return Math.ceil(document.body.getBoundingClientRect().height);
    })()`);
    if(!current())break;
    if(!samePresentation(presentation,e.payload.presentation))continue;
    const height=Math.max(64,measured);
    const next=tooltipPlacement(source,area,{width:slot.width,height,pointer,prefer:preferredSide});
    if(!next||next.height<64)break;
    const before=win.getBounds();
    if(['x','y','width','height'].some(key=>before[key]!==next[key]))win.setBounds(next);
    if(!win.isVisible())win.showInactive();
    return true;
   }
   if(serial===hoverSerial)hideTooltip();
   return false;
  }).catch(()=>{if(serial===hoverSerial)hideTooltip();return false;}).finally(()=>{content.pending=null;});
  content.pending=task;
  tooltipPaint=task;
  return task;
 }
 function resetPointer(e){
  if(!e.lastIgnore&&e.win&&!e.win.isDestroyed())e.win.setIgnoreMouseEvents(true,{forward:true});
  e.lastIgnore=true;e.lastPointer=null;
 }
 function hideWindow(e){if(windowVisible(e))e.win.hide();resetPointer(e);}
 function fit(kind,keepTooltip=false){const e=entries[kind];if(!e.win||e.win.isDestroyed()||e.timer)return;const b=hexMicroPlacement(kind,getState()?.hexWindows?.[kind],getArea(),getGameBounds(),getScale(),e.payload?.routes,e.payload?.expanded,e.layout),old=e.win.getBounds();e.expectedBounds=b;if(['x','y','width','height'].some(k=>Math.abs(old[k]-b[k])>2)){if(tipKind===kind&&!keepTooltip){hideTooltip();e.lastPointer=null;}const resized=old.width!==b.width||old.height!==b.height;if(resized)e.regions=[];e.adjusting=true;e.win.setBounds(b);e.adjusting=false;if(resized)e.win.webContents.send('hex-micro-measure');}}
 function remember(kind){const e=entries[kind];clearTimeout(e.timer);e.timer=null;if(resetting||!e.win||e.win.isDestroyed()||!getState())return;const epoch=placementEpoch,offset=hexMicroOffset(e.win.getBounds(),getArea(),getGameBounds());
  e.expectedBounds=e.win.getBounds();
  placementWrites=placementWrites.then(async()=>{if(epoch!==placementEpoch)return;const state=getState();if(!state)return;await setState({...state,hexWindows:{...state.hexWindows,[kind]:offset}},state);onChange();}).catch(error=>diagnostic('hex micro placement not saved '+error.message));return placementWrites;
 }
 async function reset(clear=()=>{}){resetting++;placementEpoch++;for(const e of Object.values(entries)){clearTimeout(e.timer);e.timer=null;e.layout='full';e.peek.unfold();}expanded=false;hideTooltip();try{await placementWrites;await clear();}finally{resetting--;}}
 function publish(value=getPayload()){
  const presentation=value?.presentation?normalizePresentation(value.presentation):null;
  for(const kind of HEX_WINDOWS){const e=entries[kind],previous=e.payload,next={...hexMicroPayload(value,kind),...(kind==='routes'?{interactionContext:guideRenderContext(value)}:{})};
   if(kind==='routes'){
    if(next.session!==routeSession){routeSession=next.session;expanded=false;pinned=[];}
    pinned=pinned.filter(id=>next.routes?.some(r=>r.id===id));
    if(next.active){next.routes=orderHexCards(next.routes,pinned);next.expanded=expanded&&e.layout==='full';}
   }
   next.layout=e.layout;
   const key=JSON.stringify(next),changed=e.last!==key;
   const presentationChanged=!samePresentation(previous?.presentation,presentation);
   const keepTooltip=presentationChanged&&previous?.active&&next.active&&previous.context===next.context&&previous.layout===next.layout;
   const sameEconomy=kind==='economy'&&previous?.active&&next.active&&previous.context===next.context&&previous.layout===next.layout&&previous.scale===next.scale;
   // Economy controls use the current layout. Price changes cannot invalidate
   // a click in progress in the way a changed route or a new layout can.
   next.view=changed&&!sameEconomy?++e.view:e.view;
   if(presentation)next.presentation=presentation;
   e.payload=next;
   if(changed){
    e.last=key;if(!sameEconomy)e.regions=[];
    // The pointer renderer revalidates the hovered player on each inventory
    // update. Keep the tooltip open when a different player buys something.
    if(tipKind===kind&&!keepTooltip&&!(sameEconomy&&previous.equipment?.available&&next.equipment?.available))hideTooltip();
   }
   if((changed||presentationChanged)&&e.win&&!e.win.isDestroyed())e.win.webContents.send('hex-micro-update',next);
   if(presentationChanged)e.peek.refreshPresentation?.();
   const show=!suspended&&active()&&enabled(kind)&&e.requested&&next.active;
   if(e.win&&!e.win.isDestroyed()){fit(kind,keepTooltip);if(!show||e.peek.active()){if(tipKind===kind)hideTooltip();hideWindow(e);}}
   e.peek.sync(show);
   if(keepTooltip&&tipKind===kind&&tipContent&&tooltip&&!tooltip.isDestroyed())paintTooltip(tooltip,tipContent);
  }
  syncPointerTimer();
 }
 function create(kind){const e=entries[kind],bounds=hexMicroPlacement(kind,getState()?.hexWindows?.[kind],getArea(),getGameBounds(),getScale(),e.payload?.routes,e.payload?.expanded,e.layout);
  e.expectedBounds=bounds;const win=new BrowserWindow({...bounds,frame:false,show:false,alwaysOnTop:true,skipTaskbar:true,focusable:false,resizable:false,transparent:true,backgroundColor:'#00000000',title:'开黑搭子 · '+(kind==='economy'?'公开装备价值':'海克斯路线'),icon:path.join(root,'assets/icon.png'),webPreferences:{preload:path.join(root,'electron/hex-micro-preload.cjs'),additionalArguments:['--rift-hex-window='+kind],contextIsolation:true,nodeIntegration:false,sandbox:true}});e.win=win;e.ready=false;
  win.setAlwaysOnTop(true,'screen-saver');win.setIgnoreMouseEvents(true,{forward:true});e.lastIgnore=true;e.lastPointer=null;win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  const url=pathToFileURL(path.join(root,'src/hex-micro.html')).href;win.webContents.on('will-navigate',(event,next)=>{if(next!==url)event.preventDefault();});
  win.once('ready-to-show',()=>{if(e.win!==win||win.isDestroyed())return;e.ready=true;if(!suspended&&active()&&enabled(kind)&&e.payload?.active&&e.requested&&!e.peek.active())win.showInactive();publish();win.webContents.send('hex-micro-measure');});
  win.on('show',syncPointerTimer);
  win.on('hide',()=>{if(e.win===win){resetPointer(e);syncPointerTimer();if(!visible())scheduleTooltipRelease();}});
  win.on('move',()=>{if(e.adjusting||resetting||!e.ready)return;const bounds=win.getBounds();if(e.expectedBounds&&['x','y'].every(key=>Math.abs(bounds[key]-e.expectedBounds[key])<=2))return;if(tipKind===kind)hideTooltip();clearTimeout(e.timer);e.timer=setTimeout(()=>remember(kind),350);});
  win.on('close',event=>{if(!isQuitting()){event.preventDefault();close(kind);}});
  win.on('closed',()=>{clearTimeout(e.timer);e.timer=null;e.peek.unfold();e.win=null;e.ready=false;e.last='';e.regions=[];resetPointer(e);hideTooltip();syncPointerTimer();});win.loadFile(path.join(root,'src/hex-micro.html'));
 }
 function close(kind){const e=entries[kind];e.requested=false;e.peek.unfold();hideWindow(e);hideTooltip();syncPointerTimer();onHide();}
 function show(value=getPayload()){everShown=true;for(const e of Object.values(entries))e.requested=true;resume(value);}
 function resume(value=getPayload()){if(!everShown){show(value);return;}suspended=false;publish(value);if(!active())return;for(const kind of HEX_WINDOWS){const e=entries[kind];if(!e.requested||!enabled(kind)||!e.payload?.active)continue;if(!e.win)create(kind);else if(e.ready&&!e.peek.active()){fit(kind);e.win.showInactive();}}syncPointerTimer();}
 function suspend(){suspended=true;hideTooltip();for(const e of Object.values(entries)){hideWindow(e);e.peek.sync(false);}syncPointerTimer();}
 function hide(){for(const e of Object.values(entries))e.requested=false;suspend();}
 function guard(name,fn){ipcMain.handle(name,(event,kind,...args)=>{const e=entries[kind];if(!e?.win||event.sender!==e.win.webContents||event.senderFrame!==e.win.webContents.mainFrame)throw Error('不允许此操作');return fn(kind,...args);});}
 guard('hex-micro-bootstrap',kind=>{publish();return entries[kind].payload;});
 guard('hex-micro-control',async(kind,action,input)=>{
  if(action==='tooltip-hide'){hideTooltip();return true;}
  const e=entries[kind],p=e.payload;if(!active()||!enabled(kind)||!e.requested)return false;
  if(action==='hide'){close(kind);return true;}
  if(['line','fold'].includes(action)){
   if(!e.win?.isVisible()||!p?.active||input?.context!==p.context||input?.view!==p.view)return false;
   hideTooltip();if(action==='fold'){e.peek.fold();resetPointer(e);syncPointerTimer();return true;}
   const window=e.win,epoch=placementEpoch;if(e.timer)await remember(kind);
   if(e.win!==window||window.isDestroyed()||epoch!==placementEpoch||resetting||suspended||!active()||!enabled(kind)||!e.requested||!window.isVisible()||e.payload?.active!==true||input.context!==e.payload.context||input.view!==e.payload.view)return false;
   e.layout=e.layout==='line'?'full':'line';publish();return true;
  }
  if(['expand','pin'].includes(action)){
   if(kind!=='routes'||e.layout!=='full'||!e.win.isVisible()||!p?.active||input?.context!==p.context||input?.view!==p.view)return false;
   if(action==='expand'){if(p.routes.length<=3)return false;expanded=!expanded;}
   else {if(!expanded||!p.routes.some(r=>r.id===input.id))return false;pinned=[input.id,...pinned.filter(id=>id!==input.id)].slice(0,30);}
   hideTooltip();publish();return true;
  }
  throw Error('不支持此操作');
 });
 // Only bounded control hit areas can interrupt game click-through. The
 // renderer refreshes them after scrolling; only an overflowing list accepts input.
 guard('hex-micro-regions',(kind,input)=>{
  const e=entries[kind],p=e.payload;
  if(!p?.active||input?.context!==p.context||input?.view!==p.view||!Array.isArray(input.rows)||input.rows.length>36)return false;
  const b=e.win.getBounds(),s=p.scale||1;
  const {headerHeight,lineGripHeight,routeLineHeight}=HEX_MICRO_GEOMETRY;
  const gripHeight=e.layout==='line'?lineGripHeight:headerHeight;
  e.regions=input.rows.filter(r=>r&&['x','y','width','height'].every(k=>Number.isFinite(r[k]))&&r.x>=0&&r.y>=0&&r.width>0&&r.height>0&&r.x+r.width<=b.width+1&&r.y+r.height<=b.height+1&&(
   ['line','fold','hide'].includes(r.action)&&r.y+r.height<=gripHeight*s+1&&r.width<=20*s&&r.height<=22*s||
   kind==='routes'&&e.layout==='line'&&r.action==='scroll-line'&&r.x===0&&r.y===0&&Math.abs(r.width-b.width)<=1&&Math.abs(r.height-Math.min(b.height,routeLineHeight*s))<=1||
   kind==='routes'&&e.layout==='full'&&(r.action==='expand'&&p.routes.length>3&&r.width<=26*s&&r.height<=22*s||
   r.action==='pin'&&p.expanded&&p.routes.some(route=>route.id===r.id)&&r.width<=18*s&&r.height<=30*s||
   r.action==='scroll'&&p.routes.length>0&&fullRouteScrollRegion(r,b,s,p.routes.length>3))));
  return true;
 });
 guard('hex-micro-hover',async(kind,input)=>{
  if(!input){if(tipKind===kind)hideTooltip();return false;}
  const e=entries[kind],p=e.payload;if(!active()||!enabled(kind)||!e.requested||!e.win.isVisible()||!p?.active||input.context!==p.context)return false;
  let name,brief;
  if(kind==='economy'){
   if(!p.equipment?.available||!['ally','enemy'].includes(input.side)||!Number.isInteger(input.index)||input.index<0||input.index>=5)return false;
   const player=p.equipment[input.side]?.players?.[input.index];if(!player||player.id!==input.id)return false;
   name=player.name;brief=player.known&&Number.isFinite(player.value)?'公开装备标价 '+Math.floor(player.value)+' 金；不含未花金币。':'装备尚未读全。';
  }else if(input.kind==='status'&&!p.routes.length){name=p.hero?.name;brief=p.pending;}else{
   const route=p.routes.find(row=>row.id===input.route);if(!route)return false;
   if(input.kind==='caption'){
    const card=route.card;
    name=card?.title||route.title;
    const skills=card?.priority||(card?.referencePriority?card.referencePriority+'（英雄参考）':'加点待核');
    brief=[card?.source||'来源待核',skills,card?.priority?card.skillNote:card?.referenceSkillNote].filter(Boolean).join(' · ');
   }
   else if(input.kind==='pending'&&route.pendingItems){name='装备待核';brief='部分装备组待核对。';}
   else if(input.kind==='group'&&/^[1-9]\d*$/.test(input.id||'')){const group=route.gearGroups?.[Number(input.id)];if(!group)return false;name=group.when;brief=group.items.map(item=>item.name).join('、')+'。'+group.why;}
   else{const list=input.kind==='augment'?route.augments:input.kind==='item'?route.items:null,entry=list?.find(row=>String(row.id)===String(input.id));if(!entry)return false;({name,brief}=hexMicroHint(route,entry,input.kind));}
  }
  const r=input.rect,b=e.win.getBounds();if(!r||!['x','y','width','height'].every(k=>Number.isFinite(r[k]))||r.x<0||r.y<0||r.width<1||r.height<1||r.x+r.width>b.width+1||r.y+r.height>b.height+1)return false;
  const identity=JSON.stringify([kind,p.context,input.kind,input.route,input.side,input.index,input.id]);
  const key=JSON.stringify([identity,name,brief,r]);
  if(key===tipKey){
   if(tipContent?.pending)return await tipContent.pending;
   if(tooltip&&!tooltip.isDestroyed()&&tooltip.isVisible())return true;
  }
  if(tipKind&&tipKind!==kind)hideTooltip();
  else hoverSerial++;
  cancelTooltipRelease();tipKey=key;tipKind=kind;
  try{
   const win=tooltip&&!tooltip.isDestroyed()?tooltip:createTooltip();
   tipContent={kind,identity,serial:hoverSerial,title:String(name).slice(0,48),text:String(brief).slice(0,100),source:{x:b.x,y:b.y+r.y,width:b.width,height:r.height},pointer:screen.getCursorScreenPoint()};
   return await paintTooltip(win,tipContent);
  }catch{hideTooltip();return false;}
 });
 // Forward pointer coordinates without intercepting game clicks. Only the
 // drag strip, explicit controls and an overflowing list accept mouse input.
 const shouldPollEntry=kind=>{
  const e=entries[kind];
  return !!(e.win&&!e.win.isDestroyed()&&(e.win.isVisible()||(!suspended&&e.requested&&enabled(kind)&&e.payload?.active&&!e.peek.active())));
 };
 function syncPointerTimer(){
  const polling=active()&&HEX_WINDOWS.some(shouldPollEntry);
  if(polling&&pointerTimer===null){pointerTimer=setInterval(pollPointer,40);pointerTimer.unref?.();}
  else if(!polling&&pointerTimer!==null){clearInterval(pointerTimer);pointerTimer=null;}
  return polling;
 }
 function pollPointer(){
  if(!syncPointerTimer())return;
  const p=screen.getCursorScreenPoint();
  for(const kind of HEX_WINDOWS){
   const e=entries[kind],win=e.win;if(!windowVisible(e))continue;
   const b=win.getBounds(),x=p.x-b.x,y=p.y-b.y,inside=x>=0&&y>=0&&x<b.width&&y<b.height,s=e.payload?.scale||1;
   const {lineGripWidth,lineGripHeight,headerHeight}=HEX_MICRO_GEOMETRY;
   const header=e.layout==='line'?x>=b.width-lineGripWidth*s&&y<lineGripHeight*s:y<headerHeight*s;
   const control=inside&&e.regions.some(r=>x>=r.x&&x<r.x+r.width&&y>=r.y&&y<r.y+r.height);
   const nextIgnore=!(inside&&(header||control)),pointerKey=inside?`${x},${y}`:'out';
   if(nextIgnore!==e.lastIgnore){win.setIgnoreMouseEvents(nextIgnore,{forward:true});e.lastIgnore=nextIgnore;}
   if(pointerKey!==e.lastPointer){win.webContents.send('hex-micro-pointer',inside?{x,y}:null);e.lastPointer=pointerKey;}
  }
 }
 function info(){return Object.fromEntries(HEX_WINDOWS.map(kind=>{
  const {win,peek,requested,layout}=entries[kind];
  const surface=peek.active()?peek.info?.():win&&!win.isDestroyed()?{visible:win.isVisible(),layout,bounds:win.getBounds()}:null;
  return [kind,{...surface,requested}];
 }));}
 return {show,resume,suspend,hide,publish,visible,requested,reset,info,fit:()=>{for(const k of HEX_WINDOWS){fit(k);entries[k].peek.sync(!suspended&&active()&&enabled(k)&&entries[k].requested&&entries[k].payload?.active);}syncPointerTimer();},destroy:()=>{placementEpoch++;suspended=true;syncPointerTimer();cancelTooltipRelease();hideTooltip();cancelTooltipRelease();if(tooltip&&!tooltip.isDestroyed())tooltip.destroy();tooltip=null;tooltipLoaded=null;for(const e of Object.values(entries)){clearTimeout(e.timer);e.peek.destroy();e.win?.destroy();}for(const name of ['hex-micro-bootstrap','hex-micro-control','hex-micro-regions','hex-micro-hover'])ipcMain.removeHandler?.(name);}};
};
