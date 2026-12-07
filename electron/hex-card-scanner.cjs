const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {hexCatalogDisabled}=require('../src/core/hex-catalog.mjs');
const {hexMicroOffset}=require('../src/core/hex-micro.mjs');
const {normalizePresentation}=require('../src/core/presentation.mjs');
const VIEW_ROUNDING_TOLERANCE=4;
const MAX_PROBE_FRAMES=6;
const INITIAL_OCR_RETRY_MS=500;
const MAX_OCR_RETRY_MS=2500;

// Zero-touch automatic ARAM: Mayhem augment overlay & owned-augment HUD:
// - Passively watches the foreground Hex game window (420ms idle / 320ms while selecting).
// - Floats 3 click-through per-card supplement panels aligned to the 3 in-game augment
//   windows with tier, standalone win rate, combo win rate with owned augments, and paired items.
// - Detects individual or full card rerolls and immediately re-recognizes changed slot(s).
// - Displays a compact, draggable HUD of owned augments and equipment.
// - Zero memory reading, zero DLL injection, zero automated game inputs.
module.exports=function createHexCardScanner({root,getData,getHero,getOwned,getLiveInventory=()=>null,getPresentation=()=>undefined,
 getScanPosition=()=>'bottom',getGameBounds=()=>null,getMicroWindows=()=>undefined,getHudOffset=()=>null,isQuitting,
 onSaveHudOffset=async()=>{},onPick=async()=>{},onRemove=async()=>{},onClear=async()=>{},onResult=()=>{},diagnostic=()=>{},probeStaticFrames=false}){
 const {BrowserWindow,ipcMain,screen,desktopCapturer,nativeImage}=require('electron');
 let win=null,ready=false,hudWin=null,hudReady=false;
 let overlayWanted=false,overlayManual=false,overlayDiagnostic=false;
 let scanPageUrl=null,hudPageUrl=null;
 const preferIdsCache=new WeakMap();
 let templates=null,templateVersion=null,lastResult=null,lastHud=null,lastHudKey='null',lastGeometry=null,scanning=false;
 let offerRevision=0,scanLayoutVersion=0,scanMeasurement=null,lastScanPresentation=null;
 let hudLayoutVersion=0;
 let hudAdjusting=false,hudExpectedBounds=null,hudMoveTimer=null,hudOffsetSave=null,hudResetting=0;
 let depsCache=null,ocrWorker=null,autoSession=null,watchTimer=null,warmupTimer=null;
 let lastScanInventoryKey=null;
 let lastBandSig=null,lastBandVisible=false,lastProbeSig=null,probeFrames=0,ocrRetryDelay=0;
 let windowGeometryKey=null;
 let destroyed=false;
 let ctxVersion=0;
 let ctx={active:false,foreground:false,gameId:null,hero:null};
 const hitRegions=new Map();
 let pointerTimer=null;

 function withPresentation(value){
  const presentation=getPresentation();
  return value&&presentation?{...value,presentation}:value;
 }
 function scanPayload(){
  const visible=depsCache?.hexOverlayState?.(lastResult);
  return visible?{...withPresentation(visible),layoutVersion:scanLayoutVersion}:null;
 }
 const hudPayload=()=>lastHud?{...withPresentation(lastHud),layoutVersion:hudLayoutVersion}:null;
 const scanPosition=()=>getScanPosition()==='top'?'top':'bottom';
 function scanPresentationKey(value){
  const {theme,textScale}=normalizePresentation(value);
  return theme+'/'+textScale+'/'+scanPosition();
 }
 function publishScanLayout(){
  // A same-offer update may move a button or change its action. Retire its
  // old geometry before either changing native bounds or sending new markup.
  scanLayoutVersion++;
  if(!win||win.isDestroyed()||!lastResult)return;
  resetRegions(win);
  win.setBounds(overlayBounds(lastGeometry,lastResult));
  if(!ready||!depsCache?.hexOverlayState)return;
  const payload=scanPayload();
  lastScanPresentation=scanPresentationKey(payload?.presentation);
  win.webContents.send('hex-scan-update',payload);
 }
 function syncGeometry(){
  if(!screen?.getDisplayMatching)return;
  const game=getGameBounds();
  const display=screen.getDisplayMatching(game||screen.getPrimaryDisplay().bounds);
  const rectKey=r=>r?`${r.x},${r.y},${r.width},${r.height}`:'null';
  const key=`${rectKey(game)}|${display.id}|${display.scaleFactor}|${rectKey(display.bounds)}|${rectKey(display.workArea)}`;
  if(windowGeometryKey===key)return;
  windowGeometryKey=key;
  lastProbeSig=null;probeFrames=MAX_PROBE_FRAMES;
  if(overlayWanted&&!overlayDiagnostic&&ctx.foreground)publishScanLayout();
 }
 const displayEvents=['display-added','display-removed','display-metrics-changed'];
 for(const event of displayEvents)screen?.on?.(event,syncGeometry);
 function publishPresentation(){
  if(ready&&win?.isVisible()&&lastResult&&depsCache?.hexOverlayState&&lastScanPresentation!==scanPresentationKey(getPresentation())){
   publishScanLayout();
  }
  if(hudReady&&hudWin?.isVisible()&&lastHud){
   hudLayoutVersion++;
   resetRegions(hudWin);
   if(!hudMoveTimer&&!hudOffsetSave&&!hudResetting)setHudBounds(ownedHudBounds(lastHud));
   hudWin.webContents.send('hex-hud-update',hudPayload());
  }
 }

 function hitTest(){
  const cursor=screen.getCursorScreenPoint();
  for(const [window,entry] of hitRegions){
   if(!window.isVisible())continue;
   const bounds=window.getContentBounds();
   const x=cursor.x-bounds.x,y=cursor.y-bounds.y;
   const inside=x>=0&&y>=0&&x<bounds.width&&y<bounds.height;
   const interactive=inside&&entry.rows.some(r=>x>=r.x&&x<r.x+r.width&&y>=r.y&&y<r.y+r.height);
   if(entry.interactive===interactive)continue;
   if(interactive)window.setIgnoreMouseEvents(false);
   else window.setIgnoreMouseEvents(true,{forward:true});
   entry.interactive=interactive;
  }
 }

 function syncPointerTimer(){
  if([...hitRegions.keys()].some(window=>window.isVisible())){
   if(!pointerTimer){pointerTimer=setInterval(hitTest,60);pointerTimer.unref?.();}
  }else{
   clearInterval(pointerTimer);pointerTimer=null;
  }
 }

 function resetRegions(window){
  const entry=hitRegions.get(window);
  if(!entry)return;
  entry.rows=[];
  if(entry.interactive&&!window.isDestroyed())window.setIgnoreMouseEvents(true,{forward:true});
  entry.interactive=false;
 }

 function trackPointer(window){
  const entry={rows:[],interactive:false};
  hitRegions.set(window,entry);
  window.setIgnoreMouseEvents(true,{forward:true});
  window.on('show',syncPointerTimer);
  window.on('hide',()=>{
   resetRegions(window);
   syncPointerTimer();
  });
  window.on('closed',()=>{hitRegions.delete(window);syncPointerTimer();});
 }

 function isSender(event,window){
  return !!window&&!window.isDestroyed()&&event.sender===window.webContents&&event.senderFrame===window.webContents.mainFrame;
 }

 function setRegions(event,window,rows){
  if(!isSender(event,window)||!Array.isArray(rows))return false;
  const entry=hitRegions.get(window);
  if(!entry)return false;
  entry.rows=rows.slice(0,256).filter(r=>r&&[r.x,r.y,r.width,r.height].every(Number.isFinite)&&r.width>0&&r.height>0);
  if(window.isVisible())hitTest();
  return true;
 }

 function setScanRegions(event,rows,view){
  if(!isSender(event,win)||!lastResult||!Array.isArray(rows)||rows.length>3)return false;
  const scale=normalizePresentation(getPresentation()).textScale;
  if(!view||view.layoutVersion!==scanLayoutVersion||view.offerRevision!==lastResult.offerRevision||view.scale!==scale)return false;
  const before=win.getContentBounds();
  if(!Number.isFinite(view.width)||Math.abs(view.width-before.width)>VIEW_ROUNDING_TOLERANCE||!Number.isFinite(view.height)||view.height<=0)return false;
  scanMeasurement={revision:view.offerRevision,width:before.width,scale,height:Math.ceil(view.height)};
  const next=overlayBounds(lastGeometry,lastResult);
  if(next.height!==before.height||next.y!==before.y)win.setBounds(next);
  const bounds=win.getContentBounds();
  const maxRight=Math.max(bounds.width,next.width)+2,maxBottom=Math.max(bounds.height,next.height)+2;
  const buttons=overlayDiagnostic?[]:rows.filter(r=>r&&r.x>=0&&r.y>=0&&r.width<=96*scale&&r.height<=34*scale&&
   r.x+r.width<=maxRight&&r.y+r.height<=maxBottom);
  return setRegions(event,win,buttons);
 }

 async function loadDeps(){
  if(depsCache)return depsCache;
  const [matcher,ocr,tiers,autoMod,hudLayout,overlay]=await Promise.all([
   import('../services/hex-card-matcher.mjs'),
   import('../services/hex-card-ocr.mjs'),
   import('../src/core/hex-augment-tiers.mjs'),
   import('../src/core/hex-auto-session.mjs'),
   import('../src/core/hex-hud-layout.mjs'),
   import('../src/hex-overlay.mjs'),
  ]);
  if(destroyed)throw Error('Hex scanner destroyed');
  depsCache={matcher,ocr,tiers,autoMod,...hudLayout,hexOverlayState:overlay.hexOverlayState};
  if(!ocrWorker)ocrWorker=ocr.createPersistentOcrWorker({root});
  if(!autoSession)autoSession=autoMod.createHexAutoSession({closeConfirmFrames:3,autoCommitPick:false});
  return depsCache;
 }

 async function ensureTemplates(matcher,data){
  if(templates&&templateVersion===data.version)return templates;
  templates=await matcher.loadAugmentTemplates({imageDir:path.join(root,'data/images/augment'),augments:data.augments||[]});
  templateVersion=data.version;
  return templates;
 }

 function overlayBounds(geometry=null,result=null){
  const game=getGameBounds();
  const display=screen.getDisplayMatching(game||screen.getPrimaryDisplay().bounds);
  const area=display.workArea;
  const anchor=game||area;
  const hasNotes=result?.verdict?.incompleteOffers||result?.verdict?.cards.some(card=>card.radarMatch);
  const scale=normalizePresentation(getPresentation()).textScale;
  const baseHeight=Math.min(182,Math.max(134,Math.round(anchor.height*.16)))+(hasNotes?64:0);
  const initialHeight=Math.max(baseHeight,Math.ceil((hasNotes?236:170)*scale));
  const heightFor=width=>{
   const measurement=scanMeasurement;
   // Windows can report a different content width than requested at fractional DPI.
   const current=measurement&&measurement.revision===result?.offerRevision&&Math.abs(measurement.width-width)<=8&&measurement.scale===scale;
   return Math.min(Math.max(1,area.height-16),current?measurement.height:initialHeight);
  };
  let width,x;
  const hasCardCenters=geometry?.normCentersX?.length===3&&geometry.normCentersX.every(Number.isFinite);
  if(hasCardCenters){
   const c0=geometry.normCentersX[0]*anchor.width;
   const c1=geometry.normCentersX[1]*anchor.width;
   const c2=geometry.normCentersX[2]*anchor.width;
   const spacing=Math.max(180,(c2-c0)/2);
   // 3 equal CSS grid columns have centers at W/6, W/2, 5W/6 -> spacing = W/3 -> W = 3 * spacing.
   width=Math.min(area.width-20,Math.max(540,Math.round(spacing*3)));
   x=Math.max(area.x+10,Math.min(area.x+area.width-width-10,Math.round(anchor.x+c1-width/2)));
  }else{
   width=Math.min(area.width-24,Math.max(660,Math.round(anchor.height*0.92)));
   x=Math.max(area.x+12,Math.min(area.x+area.width-width-12,Math.round(anchor.x+(anchor.width-width)/2)));
  }
  const height=heightFor(width);
  if(scanPosition()==='bottom'){
   const bottomEdge=Math.min(area.y+area.height-6,anchor.y+anchor.height-6);
   const y=Math.max(area.y+6,Math.min(area.y+area.height-height-6,Math.round(bottomEdge-height)));
   return {x,y,width,height};
  }
  // Card circular icon & top border sit roughly ~16.5% H above the title center.
  const hasTitle=hasCardCenters&&Number.isFinite(geometry.normTitleY);
  const cardTopY=anchor.y+anchor.height*(hasTitle?Math.max(0.10,geometry.normTitleY-0.17):0.24);
  const y=Math.max(area.y+6,Math.min(area.y+area.height-height-(hasTitle?10:12),Math.round(cardTopY-height)));
  return {x,y,width,height};
 }

 function inventoryFor(hero){
  const liveInv=getLiveInventory(hero);
  const bag=Array.isArray(liveInv)?liveInv:liveInv?.inventory;
  const inventoryKnown=Array.isArray(bag)&&liveInv?.inventoryKnown!==false;
  return {liveInventory:inventoryKnown?bag:null,inventoryKnown};
 }

 function showOverlay(result,geometry=null,{manual=false,inventory}={}){
  const diagnosticOnly=result.diagnosticOnly===true;
  // Delayed IPC from a diagnostic window must never act on a live scan.
  if(win&&!win.isDestroyed()&&overlayDiagnostic!==diagnosticOnly){
   const previous=win;
   win=null;ready=false;lastGeometry=null;
   hitRegions.delete(previous);
   syncPointerTimer();
   previous.destroy();
  }
  overlayDiagnostic=diagnosticOnly;
  overlayWanted=true;overlayManual=!!manual;
  result.offerRevision=++offerRevision;
  scanMeasurement=null;
  lastResult=result;
  lastScanInventoryKey=JSON.stringify(inventory?.liveInventory??null);
  lastGeometry=geometry;
  if(!win||win.isDestroyed()){
   publishScanLayout();
   const bounds=overlayBounds(lastGeometry,result);
   win=new BrowserWindow({
    ...bounds,frame:false,show:false,alwaysOnTop:true,skipTaskbar:true,focusable:false,resizable:false,transparent:true,
    backgroundColor:'#00000000',title:'开黑搭子 · 海克斯三选一',icon:path.join(root,'assets/icon.png'),
    webPreferences:{preload:path.join(root,'electron/hex-scan-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true},
   });
   ready=false;
   win.setAlwaysOnTop(true,'screen-saver');
   trackPointer(win);
   win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
   scanPageUrl??=pathToFileURL(path.join(root,'src/hex-scan.html')).href;
   win.webContents.on('will-navigate',(event,next)=>{if(next!==scanPageUrl)event.preventDefault();});
   const created=win;
   created.once('ready-to-show',()=>{
    if(created!==win||created.isDestroyed())return;
    ready=true;
    if(overlayWanted&&lastResult&&depsCache?.hexOverlayState&&!isQuitting()&&(overlayDiagnostic||(ctx.foreground&&(overlayManual||ctx.active)))){
     created.setAlwaysOnTop(true,'screen-saver');
     publishScanLayout();
     created.showInactive();
    }
   });
   created.on('close',event=>{if(created===win&&!isQuitting()){event.preventDefault();hideOverlay();}});
   created.on('closed',()=>{if(created===win){win=null;ready=false;}});
   win.loadFile(path.join(root,'src/hex-scan.html'));
   return;
  }
  publishScanLayout();
  win.setAlwaysOnTop(true,'screen-saver');
  if(ready&&depsCache?.hexOverlayState)win.showInactive();
 }

 function hideOverlay(){
  overlayWanted=false;overlayManual=false;lastResult=null;lastGeometry=null;
  if(win&&!win.isDestroyed())win.hide();
 }
 function hideHud(){lastHud=null;lastHudKey='null';if(hudWin&&!hudWin.isDestroyed())hudWin.hide();}
 function hide(){hideOverlay();hideHud();}

 function ownedHudBounds(plan,offset=getHudOffset()){
  const game=getGameBounds();
  const area=screen.getDisplayMatching(game||screen.getPrimaryDisplay().bounds).workArea;
  const scale=normalizePresentation(getPresentation()).textScale;
  return depsCache.computeHexHudBounds(plan.ownedAugments.length,plan.items.length,game,area,
   {scale,nextItem:plan.nextItem,cue:plan.cue,microWindows:getMicroWindows(),offset});
 }

 function setHudBounds(bounds){
  hudAdjusting=true;
  hudExpectedBounds=bounds;
  try{hudWin.setBounds(bounds);}finally{hudAdjusting=false;}
 }

 const nearHudPosition=bounds=>hudExpectedBounds&&['x','y'].every(key=>Math.abs(bounds[key]-hudExpectedBounds[key])<=2);
 async function rememberHudOffset(window){
  hudMoveTimer=null;
  if(window!==hudWin||window.isDestroyed()||hudResetting||isQuitting())return;
  const bounds=window.getBounds();
  if(nearHudPosition(bounds))return;
  const game=getGameBounds();
  const area=screen.getDisplayMatching(game||screen.getPrimaryDisplay().bounds).workArea;
  hudExpectedBounds=bounds;
  const offset=hexMicroOffset(bounds,area,game);
  const save=(hudOffsetSave||Promise.resolve()).catch(()=>{}).then(()=>onSaveHudOffset(offset));
  hudOffsetSave=save;
  try{await save;}catch(error){diagnostic(`hex-hud placement not saved: ${error.message}`);}
  finally{
   if(hudOffsetSave===save){
    hudOffsetSave=null;
    if(hudWin?.isVisible()&&!hudMoveTimer&&!hudResetting)await syncHud();
   }
  }
 }

 async function resetHudPlacement(clear=()=>{}){
  hudResetting++;
  clearTimeout(hudMoveTimer);hudMoveTimer=null;
  let result;
  try{
   if(hudOffsetSave)await hudOffsetSave.catch(()=>{});
   result=await clear();
  }finally{hudResetting--;}
  hudExpectedBounds=null;
  if(!hudResetting&&hudWin&&!hudWin.isDestroyed()&&lastHud){
   hudLayoutVersion++;
   resetRegions(hudWin);
   setHudBounds(ownedHudBounds(lastHud,null));
   if(hudReady&&hudWin.isVisible())hudWin.webContents.send('hex-hud-update',hudPayload());
  }
  return result;
 }

 async function syncHud(){
  if(isQuitting()||!ctx.active||!ctx.foreground){hideHud();return;}
  try{
   const hudVersion=ctxVersion;
   const {tiers}=await loadDeps();
   if(hudVersion!==ctxVersion||!ctx.active||!ctx.foreground||isQuitting())return;
   const hero=ctx.hero||getHero();
   const owned=getOwned(hero)||[];
   const inventory=inventoryFor(hero);
   if(hero)refreshScanOwned(hero,inventory);
   if(!hero||!owned.length){hideHud();return;}
   const data=getData();
   const plan=tiers.buildHexOwnedEquipmentPlan({data,hero,owned,...inventory});
   if(!plan.ownedAugments.length){hideHud();return;}
   const nextHud={...plan,images:data.imageOverrides||{}};
   const nextHudKey=JSON.stringify(nextHud);
   const changed=nextHudKey!==lastHudKey;
   lastHudKey=nextHudKey;
   lastHud=nextHud;
   const previous=hudWin&&!hudWin.isDestroyed()?hudWin.getBounds():null;
   // Keep the native drag position while the debounced save catches up.
   const bounds=previous&&(hudMoveTimer||hudOffsetSave||hudResetting)?previous:ownedHudBounds(plan);
   const resized=!previous||bounds.width!==previous.width||bounds.height!==previous.height;
   if(changed||resized){hudLayoutVersion++;resetRegions(hudWin);}
   if(!hudWin||hudWin.isDestroyed()){
    hudWin=new BrowserWindow({
     ...bounds,frame:false,show:false,alwaysOnTop:true,skipTaskbar:true,focusable:false,resizable:false,transparent:true,
     backgroundColor:'#00000000',title:'开黑搭子 · 已选海克斯',icon:path.join(root,'assets/icon.png'),
     webPreferences:{preload:path.join(root,'electron/hex-hud-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true},
    });
    const created=hudWin;
    hudReady=false;
    hudExpectedBounds=bounds;
    hudWin.setAlwaysOnTop(true,'screen-saver');
    trackPointer(hudWin);
    hudWin.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    hudPageUrl??=pathToFileURL(path.join(root,'src/hex-hud.html')).href;
    hudWin.webContents.on('will-navigate',(event,next)=>{if(next!==hudPageUrl)event.preventDefault();});
    hudWin.once('ready-to-show',()=>{
     if(created!==hudWin||created.isDestroyed())return;
     hudReady=true;
     if(hudWin&&!hudWin.isDestroyed()&&lastHud&&ctx.active&&ctx.foreground&&!isQuitting()){
      hudWin.setAlwaysOnTop(true,'screen-saver');
      hudWin.webContents.send('hex-hud-update',hudPayload());
      hudWin.showInactive();
     }
    });
    hudWin.on('move',()=>{
     if(created!==hudWin||hudAdjusting||!hudReady||hudResetting||nearHudPosition(created.getBounds()))return;
     clearTimeout(hudMoveTimer);
     hudMoveTimer=setTimeout(()=>rememberHudOffset(created),350);
    });
    hudWin.on('close',event=>{if(!isQuitting()){event.preventDefault();hudWin.hide();}});
    hudWin.on('closed',()=>{
     if(created!==hudWin)return;
     clearTimeout(hudMoveTimer);hudMoveTimer=null;
     hudExpectedBounds=null;hudWin=null;hudReady=false;
    });
    hudWin.loadFile(path.join(root,'src/hex-hud.html'));
    return;
   }
   if(['x','y','width','height'].some(key=>bounds[key]!==previous[key]))setHudBounds(bounds);
   hudWin.setAlwaysOnTop(true,'screen-saver');
   if(hudReady){
    if(changed||resized||!hudWin.isVisible())hudWin.webContents.send('hex-hud-update',hudPayload());
    if(!hudWin.isVisible())hudWin.showInactive();
   }
  }catch(error){
   diagnostic(`hex-hud sync skipped: ${error.message}`);
  }
 }

 async function captureGameImage(imagePath=null,{probe=false}={}){
  if(imagePath){
   const img=nativeImage.createFromPath(imagePath);
   if(img.isEmpty())throw Error('无法读取所选截图文件');
   return {image:img,displayId:null,captureBounds:null,gameBounds:null};
  }
  const game=getGameBounds();
  const display=screen.getDisplayMatching(game||screen.getPrimaryDisplay().bounds);
  const sf=display.scaleFactor||1;
  const {x:displayX,y:displayY,width:displayW,height:displayH}=display.bounds;
  const rawW=Math.max(1,Math.round(displayW*sf)),rawH=Math.max(1,Math.round(displayH*sf));
  let crop=null,cap=Math.min(1,1920/rawW,1080/rawH);
  if(game){
   const x=Math.max(displayX,game.x),y=Math.max(displayY,game.y);
   const width=Math.min(displayX+displayW,game.x+game.width)-x;
   const height=Math.min(displayY+displayH,game.y+game.height)-y;
   if(width<320||height<200)return null;
   crop={x:x-displayX,y:y-displayY,width,height};
   const gameRawW=Math.max(1,Math.round(game.width*sf)),gameRawH=Math.max(1,Math.round(game.height*sf));
   cap=Math.min(1,1920/gameRawW,1080/gameRawH,3840/rawW,2160/rawH);
  }
  if(probe)cap=Math.min(cap,480/rawW,270/rawH);
  const targetSize={width:Math.max(1,Math.round(rawW*cap)),height:Math.max(1,Math.round(rawH*cap))};
  const sources=await desktopCapturer.getSources({types:['screen'],thumbnailSize:targetSize});
  const source=sources.find(s=>String(s.display_id)===String(display.id))||(sources.length===1?sources[0]:null);
  if(!source&&sources.length>1)return null;
  if(!source||source.thumbnail.isEmpty())throw Error('屏幕捕获失败，请确认游戏处于无边框或窗口模式');
  const full=source.thumbnail;
  const displayId=source.display_id||display.id;
  if(!crop)return {image:full,displayId,captureBounds:{...display.bounds},gameBounds:null};
  const fullSize=full.getSize();
  const scaleX=fullSize.width/displayW,scaleY=fullSize.height/displayH;
  const rx=Math.round(crop.x*scaleX),ry=Math.round(crop.y*scaleY);
  const rw=Math.round((crop.x+crop.width)*scaleX)-rx;
  const rh=Math.round((crop.y+crop.height)*scaleY)-ry;
  if(rw<=0||rh<=0)throw Error('屏幕捕获失败，请确认游戏处于无边框或窗口模式');
  const captureBounds={x:displayX+rx/scaleX,y:displayY+ry/scaleY,width:rw/scaleX,height:rh/scaleY};
  return {image:full.crop({x:rx,y:ry,width:rw,height:rh}),displayId,captureBounds,gameBounds:{...game}};
 }

 async function recognizeFallbackIconSlots(img,{matcher,ocr,data,preferIds,tmpl,rawImage}){
  const size=img.getSize();
  const defaultSlots=matcher.defaultHexCardSlots(size.width,size.height);
  const iconMatches=[0,1,2].map(i=>matcher.matchSingleHexCardSlot(rawImage,tmpl,defaultSlots[i]));
  const titlePngs=iconMatches.map(m=>{
   const r=m.titleRect;
   const x=Math.max(0,Math.min(size.width-4,r.x)),y=Math.max(0,Math.min(size.height-4,r.y));
   const width=Math.max(4,Math.min(size.width-x,r.width)),height=Math.max(4,Math.min(size.height-y,r.height));
   return img.crop({x,y,width,height}).toPNG();
  });
  const ocrTexts=await ocr.recognizeCardTitlesWindows(titlePngs).catch(()=>titlePngs.map(()=>''));
  return [0,1,2].map(i=>matcher.fuseCardRecognition(iconMatches[i],ocrTexts[i]||'',data.augments||[],{preferIds}));
 }

 function cropTitleBand(img){
  const {width:W,height:H}=img.getSize();
  const cropX=Math.round(W*0.08),cropW=Math.max(1,Math.round(W*0.84));
  const cropY=Math.round(H*0.24),cropH=Math.max(1,Math.round(H*0.36));
  const image=img.crop({x:cropX,y:cropY,width:cropW,height:cropH});
  return {image,cropX,cropY,cropW,cropH};
 }

 async function detectFromImage(capture,{hero,owned,forceFallback=false,titleBand=null}){
  const {image:img,captureBounds,gameBounds}=capture;
  const {matcher,ocr,tiers}=await loadDeps();
  const data=getData();
  const size=img.getSize();
  const W=size.width,H=size.height;
  const ref=hero?data.hexBuilds?.[hero]:null;
  let preferIds;
  if(ref&&typeof ref==='object'){
   const rows=ref.augmentStats?.rows||ref.poolEvidence?.rows||null;
   const cached=preferIdsCache.get(ref);
   if(cached&&cached.augmentIds===ref.augmentIds&&cached.augLen===(ref.augmentIds?.length||0)&&cached.rows===rows&&cached.rowsLen===(rows?.length||0)){
    preferIds=cached.set;
   }else{
    preferIds=new Set(ref.augmentIds||[]);
    if(Array.isArray(rows))for(let i=0;i<rows.length;i++)if(rows[i]?.games>0)preferIds.add(rows[i].id);
    preferIdsCache.set(ref,{augmentIds:ref.augmentIds,augLen:ref.augmentIds?.length||0,rows,rowsLen:rows?.length||0,set:preferIds});
   }
  }else{
   preferIds=new Set();
  }

  // 1. Primary path: persistent Windows WinRT OCR on the title band.
  // Resolution-, DPI-, aspect-ratio- and HUD-scale-independent; returns exact card pixel geometry.
  let detected={visible:false,slots:[],missingSlots:[0,1,2],geometry:null};
  let ocrStatus='unavailable';
  if(ocrWorker&&W>=320&&H>=200){
   const {image:band,cropX,cropY,cropW,cropH}=titleBand||cropTitleBand(img);
   const ocrWidth=cropW>1680?1600:cropW<920?Math.min(1280,Math.round(cropW*1.35)):cropW;
   const resized=ocrWidth===cropW?band:band.resize({width:ocrWidth,quality:'best'});
   const rSize=resized.getSize();
   const sx=cropW/Math.max(1,rSize.width),sy=cropH/Math.max(1,rSize.height);
   let rawLines=[];
   try{
    let usedGray8=false;
    if(ocrWorker.supportsGray8?.()&&ocrWorker.recognizeGray8&&ocr?.bgraToGray8&&typeof resized.toBitmap==='function'){
     const gray=ocr.bgraToGray8(resized.toBitmap(),rSize.width,rSize.height);
     if(gray){
      const frame=await ocrWorker.recognizeGray8(gray,rSize.width,rSize.height);
      if(frame.status!=='unavailable'&&frame.status!=='decode_error'){
       rawLines=frame.rows;ocrStatus=frame.status;usedGray8=true;
      }
     }
    }
    if(!usedGray8){
     if(ocrWorker.recognizeFrame){
      const frame=await ocrWorker.recognizeFrame(resized.toPNG());
      rawLines=frame.rows;ocrStatus=frame.status;
     }else{
      rawLines=await ocrWorker.recognizeLines(resized.toPNG());
      ocrStatus=rawLines.length?'ok':'empty';
     }
    }
   }catch{ocrStatus='unavailable';}
   const mappedLines=rawLines.map(l=>({
    text:l.text,
    x:cropX+l.x*sx,y:cropY+l.y*sy,
    width:l.width*sx,height:l.height*sy,
   }));
   detected=matcher.detectAugmentOffersFromOcrLines(mappedLines,data.augments||[],{imageWidth:W,imageHeight:H,preferIds});
  }

  let slots=detected.slots;
  const geometry=detected.geometry;
  let visible=detected.visible;

  // 2. Use inferred geometry to rescue missing cards and cross-check medium-confidence text.
  const iconSlots=slots.flatMap((slot,idx)=>!slot||slot.ocrScore<0.85?[idx]:[]);
  if(visible&&geometry&&iconSlots.length){
   const tmpl=await ensureTemplates(matcher,data);
   const rawImage={width:W,height:H,data:img.toBitmap(),format:'bgra'};
   const iconSize=Math.max(24,Math.round(H*0.095));
   const iconCenterY=Math.max(iconSize,Math.round(geometry.titleY-H*0.105));
   for(const idx of iconSlots){
    const ocrSlot=slots[idx];
    const cx=geometry.centersX[idx];
    const slotSpec={
     slot:idx,
     iconRect:{
      x:Math.max(0,Math.min(W-iconSize,Math.round(cx-iconSize/2))),
      y:Math.max(0,Math.min(H-iconSize,Math.round(iconCenterY-iconSize/2))),
      width:iconSize,height:iconSize,
     },
     titleRect:{
      x:Math.max(0,Math.round(cx-H*0.13)),y:Math.max(0,Math.round(geometry.titleY-H*0.04)),
      width:Math.round(H*0.26),height:Math.round(H*0.08),
     },
    };
    const iconMatch=matcher.matchSingleHexCardSlot(rawImage,tmpl,slotSpec,{searchGrid:detected.missingSlots.includes(idx)});
    slots[idx]=matcher.fuseCardRecognition(iconMatch,ocrSlot?.ocrText||'',data.augments||[],{preferIds});
   }
  }

  // 3. Fallback icon template detection only on explicit manual scan or when WinRT OCR is unavailable.
  const noOcrLanguage=ocrStatus==='no_language_pack'||ocrWorker?.engineInfo?.()?.engine===false;
  const ocrEngineUnavailable=noOcrLanguage||ocrStatus==='unavailable';
  if(!visible&&(forceFallback||ocrEngineUnavailable)){
   const tmpl=await ensureTemplates(matcher,data);
   const rawImage={width:W,height:H,data:img.toBitmap(),format:'bgra'};
   const probe=matcher.quickDetectHexCards(rawImage,tmpl);
   if(probe.visible||forceFallback){
    visible=probe.visible||forceFallback;
    slots=await recognizeFallbackIconSlots(img,{matcher,ocr,data,preferIds,tmpl,rawImage});
   }
  }

  const champ=data.champions?.find(c=>c.id===hero)||null;
  const offers=(slots||[]).map(s=>s?.id).filter(Boolean);
  const inventory=inventoryFor(hero);
  const verdict=hero&&offers.length?tiers.evaluateHexOffers({data,hero,offers,owned,...inventory}):null;
  // Convert from the actual captured DIP rectangle to game-relative coordinates.
  // Keeping those ratios lets a cached result follow a moved game window.
  const gameGeometry=geometry?.normCentersX?.length===3&&captureBounds&&gameBounds?{
   ...geometry,
   normCentersX:geometry.normCentersX.map(x=>(captureBounds.x+x*captureBounds.width-gameBounds.x)/gameBounds.width),
   normTitleY:(captureBounds.y+geometry.normTitleY*captureBounds.height-gameBounds.y)/gameBounds.height,
  }:geometry;
  return {
   visible,geometry:gameGeometry,inventory,ocrFailed:ocrStatus!=='ok'&&ocrStatus!=='empty'&&!noOcrLanguage,
   result:{
    kind:'cards',hero:hero||null,heroName:champ?.name||'当前英雄',owned:[...(owned||[])],
    slots:slots||[],verdict,changedSlots:[],
    images:data.imageOverrides||{},scannedAt:new Date().toISOString(),
   },
  };
 }

 async function scan({hero=getHero(),owned=getOwned(hero),imagePath=null,diagnosticOnly=Boolean(imagePath),show=true}={}){
  if(destroyed||scanning||isQuitting()||(!diagnosticOnly&&!ctx.foreground))return null;
  const {gameId,hero:contextHero}=ctx;
  const scanVersion=ctxVersion;
  scanning=true;
  try{
   const capture=await captureGameImage(imagePath);
   const stillCurrent=()=>!destroyed&&!isQuitting()&&(diagnosticOnly||(
    ctx.foreground&&ctxVersion===scanVersion&&ctx.gameId===gameId&&ctx.hero===contextHero));
   if(!capture||!stillCurrent())return null;
   const {result,geometry,inventory}=await detectFromImage(capture,{hero,owned,forceFallback:true});
   if(!stillCurrent())return null;
   Object.assign(result,{diagnosticOnly:Boolean(diagnosticOnly),gameId:gameId||null});
   if(show)showOverlay(result,geometry,{manual:true,inventory});
   onResult(result);
   return result;
  }catch(error){
   diagnostic(`hex-scan failed: ${error.message}`);
   return {error:error.message};
  }finally{
   scanning=false;
  }
 }

 async function autoTick(){
  if(scanning||!ctx.active||!ctx.foreground||isQuitting()||(overlayWanted&&overlayDiagnostic))return;
  const game=getGameBounds();
  if(!game||game.width<320||game.height<200)return;
  const tickVersion=ctxVersion;
  const {gameId,hero:contextHero}=ctx;
  const hero=contextHero||getHero();
  const stillCurrent=()=>!destroyed&&ctxVersion===tickVersion&&ctx.active&&ctx.foreground&&!isQuitting()
   &&ctx.hero===contextHero&&ctx.gameId===gameId&&(ctx.hero||getHero())===hero;
  scanning=true;
  try{
   const {matcher}=await loadDeps();
   if(!stillCurrent())return;
   const phase=autoSession.snapshot().phase;
   const confirmInvisible=()=>{
    if(!lastBandVisible&&phase==='selecting'&&autoSession.onDetection({visible:false}).action==='hide')hideOverlay();
   };
   const signature=({image})=>{
    const tiny=image.resize({width:24,height:8,quality:'good'});
    const {width,height}=tiny.getSize();
    return matcher.computeBandSignature(tiny.toBitmap(),width,height);
   };
   // Periodic full frames cover subtle changes that a small thumbnail may miss.
   if(probeStaticFrames&&lastBandSig&&phase!=='paused'&&!ocrRetryDelay&&probeFrames<MAX_PROBE_FRAMES){
    probeFrames++;
    const probe=await captureGameImage(null,{probe:true});
    if(!probe||!stillCurrent())return;
    const sig=signature(cropTitleBand(probe.image));
    const changed=matcher.bandSignatureChanged(lastProbeSig||lastBandSig,sig);
    lastProbeSig=sig;
    if(!changed){confirmInvisible();return;}
   }
   const capture=await captureGameImage(null);
   if(!capture||!stillCurrent())return;
   probeFrames=0;
   const titleBand=cropTitleBand(capture.image);
   const sig=signature(titleBand);
   if(phase!=='paused'&&!ocrRetryDelay&&!matcher.bandSignatureChanged(lastBandSig,sig)){
    confirmInvisible();return;
   }
   const owned=getOwned(hero);
   const {visible,geometry,result,inventory,ocrFailed}=await detectFromImage(capture,{hero,owned,titleBand});
   if(!stillCurrent())return;
   Object.assign(result,{diagnosticOnly:false,gameId:gameId||null});
   if(ocrFailed){
    ocrRetryDelay=Math.min(MAX_OCR_RETRY_MS,ocrRetryDelay?ocrRetryDelay*2:INITIAL_OCR_RETRY_MS);
    if(!visible)return;
   }else{
    ocrRetryDelay=0;
    lastBandSig=sig;
    lastBandVisible=visible;
   }

   if(visible){
    const action=autoSession.onDetection({visible:true,slots:result.slots,foreground:true});
    if(action.action==='show'||action.action==='update'){
     result.changedSlots=action.changedSlots||[];
     showOverlay(result,geometry,{inventory});
     onResult(result);
    }else if(overlayWanted&&!overlayDiagnostic&&geometry){
     const previous=overlayBounds(lastGeometry,lastResult),next=overlayBounds(geometry,lastResult);
     if(!lastGeometry||['x','y','width','height'].some(key=>Math.abs(next[key]-previous[key])>2)){
      lastGeometry=geometry;
      publishScanLayout();
     }
    }
   }else{
    const action=autoSession.onDetection({visible:false,foreground:true});
    if(action.action==='hide'){
     hideOverlay();
    }
   }
  }catch(error){
   diagnostic(`hex auto-watch tick skipped: ${error.message}`);
  }finally{
   scanning=false;
  }
 }

 function scheduleWatch(){
  clearTimeout(watchTimer);watchTimer=null;
  if(destroyed||!ctx.active||!ctx.foreground||isQuitting())return;
  const interval=Math.max(ocrRetryDelay,autoSession?.snapshot().phase==='selecting'?320:420);
  watchTimer=setTimeout(async()=>{
   await autoTick().catch(()=>{});
   scheduleWatch();
  },interval);
  watchTimer.unref?.();
 }

 function syncTimers(){
  const shouldRun=ctx.active&&ctx.foreground&&!isQuitting();
  if(shouldRun){
   if(!watchTimer)scheduleWatch();
  }else{
   clearTimeout(watchTimer);watchTimer=null;
   if(!ctx.active||isQuitting())ocrWorker?.stop?.();
  }
 }

 function setContext(next={}){
  if(destroyed)return;
  const gameIdChanged=(next.gameId||null)!==ctx.gameId;
  const heroChanged=(next.hero||null)!==ctx.hero;
  const deactivated=ctx.active&&!next.active;
  if(gameIdChanged||heroChanged||ctx.active!==!!next.active||ctx.foreground!==!!next.foreground){
   ctxVersion++;
   clearTimeout(warmupTimer);warmupTimer=null;
   lastBandSig=null;
   lastProbeSig=null;probeFrames=0;ocrRetryDelay=0;
   hideHud();
  }
  ctx={active:!!next.active,foreground:!!next.foreground,gameId:next.gameId||null,hero:next.hero||null};
  if(gameIdChanged||heroChanged||deactivated){
   autoSession?.reset();
   if(!overlayDiagnostic)hideOverlay();
   if(!ctx.active)hideHud();
  }else if(!ctx.foreground){
   autoSession?.onDetection({visible:false,foreground:false});
   if(!overlayDiagnostic)hideOverlay();
   hideHud();
  }
  syncGeometry();
  if(ctx.active&&ctx.foreground){
   if(!warmupTimer&&!ocrWorker?.isReady?.()){
    const warmupVersion=ctxVersion;
    warmupTimer=setTimeout(()=>{
     warmupTimer=null;
     loadDeps().then(()=>{
      if(!destroyed&&warmupVersion===ctxVersion&&!isQuitting())return ocrWorker?.warmup?.();
     }).catch(()=>{});
    },250);
    warmupTimer.unref?.();
   }
   syncHud().catch(()=>{});
  }
  syncTimers();
 }

 function destroy(){
  if(destroyed)return;
  destroyed=true;
  for(const event of displayEvents)screen?.removeListener?.(event,syncGeometry);
  clearTimeout(warmupTimer);warmupTimer=null;
  for(const name of ['hex-scan-bootstrap','hex-hud-bootstrap','hex-scan-close','hex-scan-rescan','hex-scan-regions','hex-hud-regions','hex-scan-pick','hex-hud-remove','hex-hud-clear','hex-scan-override'])ipcMain.removeHandler(name);
  clearTimeout(watchTimer);watchTimer=null;
  clearTimeout(hudMoveTimer);hudMoveTimer=null;hudOffsetSave=null;
  clearInterval(pointerTimer);pointerTimer=null;
  ocrWorker?.destroy?.();ocrWorker=null;
  if(win&&!win.isDestroyed())win.destroy();
  if(hudWin&&!hudWin.isDestroyed())hudWin.destroy();
  win=null;ready=false;hudWin=null;hudReady=false;
 }

 ipcMain.handle('hex-scan-bootstrap',event=>isSender(event,win)&&lastResult?scanPayload():null);
 ipcMain.handle('hex-hud-bootstrap',event=>isSender(event,hudWin)?hudPayload():null);
 ipcMain.handle('hex-scan-close',event=>{if(!isSender(event,win))return false;hideOverlay();return true;});
 ipcMain.handle('hex-scan-rescan',event=>isSender(event,win)&&!overlayDiagnostic?scan({show:true}):null);
 ipcMain.handle('hex-scan-regions',setScanRegions);
 ipcMain.handle('hex-hud-regions',(event,rows,view)=>{
  if(!isSender(event,hudWin)||!lastHud||view?.layoutVersion!==hudLayoutVersion)return false;
  const {width,height}=hudWin.getContentBounds();
  if(!Number.isFinite(view.width)||!Number.isFinite(view.height)||
   Math.abs(view.width-width)>VIEW_ROUNDING_TOLERANCE||Math.abs(view.height-height)>VIEW_ROUNDING_TOLERANCE)return false;
  return setRegions(event,hudWin,rows);
 });
 function refreshScanOwned(hero,inventory=inventoryFor(hero)){
  if(!lastResult||lastResult.diagnosticOnly||lastResult.hero!==hero)return;
  const owned=[...(getOwned(hero)||[])];
  const prevOwned=lastResult.owned||[];
  const inventoryKey=JSON.stringify(inventory.liveInventory);
  if(inventoryKey===lastScanInventoryKey&&owned.length===prevOwned.length&&owned.every((id,idx)=>id===prevOwned[idx]))return;
  const offers=(lastResult.slots||[]).map(s=>s?.id).filter(Boolean);
  const verdict=depsCache?.tiers&&hero&&offers.length
   ?depsCache.tiers.evaluateHexOffers({data:getData(),hero,offers,owned,...inventory})
   :lastResult.verdict;
  lastResult={...lastResult,owned,verdict};
  lastScanInventoryKey=inventoryKey;
  if(win&&depsCache?.hexOverlayState)publishScanLayout();
 }
 ipcMain.handle('hex-scan-pick',async(event,id,layoutVersion)=>{
  if(!isSender(event,win)||!win.isVisible()||overlayDiagnostic||layoutVersion!==scanLayoutVersion||!lastResult?.verdict?.cards?.some(card=>card.id===id))return false;
  const hero=lastResult.hero;
  if((getOwned(hero)||[]).includes(id))await onRemove(id,hero);
  else await onPick(id,hero);
  await syncHud();
  refreshScanOwned(hero);
  return true;
 });
 async function editHud(event,action){
  if(!isSender(event,hudWin)||!hudWin.isVisible()||!lastHud||!ctx.active||!ctx.foreground)return false;
  const hero=lastHud.hero.id;
  await action(hero);
  await syncHud();
  refreshScanOwned(hero);
  return true;
 }
 ipcMain.handle('hex-hud-remove',(event,id)=>{
  if(!lastHud?.ownedAugments.some(augment=>augment.id===id))return false;
  return editHud(event,hero=>onRemove(id,hero));
 });
 ipcMain.handle('hex-hud-clear',event=>editHud(event,hero=>onClear(hero)));
 ipcMain.handle('hex-scan-override',(event,payload)=>{
  if(!isSender(event,win))return null;
  if(payload===undefined)return lastResult;
  if(!lastResult||!depsCache?.tiers||!payload||typeof payload!=='object')return null;
  const {slot,id,offerRevision:expectedRevision}=payload;
  if(!Number.isSafeInteger(expectedRevision)||expectedRevision!==offerRevision)return null;
  if(!Number.isInteger(slot)||slot<0||slot>2||!Number.isSafeInteger(id)||id<=0)return null;
  const data=getData(),augment=Array.isArray(data?.augments)?data.augments.find(row=>row?.id===id):null;
  if(!augment||augment.catalogEnabled===false||hexCatalogDisabled(data,augment))return null;
  const slots=Array.from({length:3},(_,index)=>lastResult.slots?.[index]??null);
  slots[slot]={slot,id:augment.id,name:augment.name,confidence:1,manualOverride:true};
  const offers=slots.map(card=>card?.id).filter(Boolean);
  const inventory=inventoryFor(lastResult.hero);
  const verdict=depsCache.tiers.evaluateHexOffers({data,hero:lastResult.hero,offers,owned:lastResult.owned,...inventory});
  lastResult={...lastResult,slots,verdict,changedSlots:[slot]};
  lastScanInventoryKey=JSON.stringify(inventory.liveInventory);
  publishScanLayout();
  if(!overlayDiagnostic)onResult(lastResult);
  return lastResult;
 });

 return {scan,setContext,syncHud,publishPresentation,resetHudPlacement,hide,destroy};
};
