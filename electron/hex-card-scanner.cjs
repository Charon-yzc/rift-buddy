const path=require('node:path');
const {pathToFileURL}=require('node:url');

// Zero-touch automatic ARAM: Mayhem augment overlay & top-right owned-augment HUD:
// - Passively watches the foreground Hex game window (~750ms idle / ~500ms while selecting).
// - Floats 3 click-through per-card supplement panels directly above the 3 in-game augment
//   windows with tier, standalone win rate, combo win rate with owned augments, and paired items.
// - Detects individual or full card rerolls and immediately re-recognizes changed slot(s).
// - Auto-syncs picked augments via OS cursor column when selection closes and displays a
//   compact click-through top-right HUD of owned augments + adapted current-patch equipment.
// - Zero memory reading, zero DLL injection, zero automated game inputs.
module.exports=function createHexCardScanner({root,getData,getHero,getOwned,getGameBounds,isQuitting,onPick=async()=>{},onResult=()=>{},diagnostic=()=>{}}){
 const {BrowserWindow,ipcMain,screen,desktopCapturer,nativeImage}=require('electron');
 let win=null,ready=false,hudWin=null,hudReady=false;
 let overlayWanted=false,overlayManual=false;
 let templates=null,templateVersion=null,lastResult=null,lastHud=null,lastGeometry=null,scanning=false;
 let depsCache=null,ocrWorker=null,autoSession=null,watchTimer=null,cursorTimer=null,toastTimer=null;
 let ctxVersion=0;
 let ctx={active:false,foreground:false,gameId:null,hero:null};

 async function loadDeps(){
  if(depsCache)return depsCache;
  const [matcher,ocr,tiers,autoMod]=await Promise.all([
   import('../services/hex-card-matcher.mjs'),
   import('../services/hex-card-ocr.mjs'),
   import('../src/core/hex-augment-tiers.mjs'),
   import('../src/core/hex-auto-session.mjs'),
  ]);
  depsCache={matcher,ocr,tiers,autoMod};
  if(!ocrWorker)ocrWorker=ocr.createPersistentOcrWorker();
  if(!autoSession)autoSession=autoMod.createHexAutoSession({closeConfirmFrames:2});
  return depsCache;
 }

 async function ensureTemplates(matcher,data){
  if(templates&&templateVersion===data.version)return templates;
  templates=await matcher.loadAugmentTemplates({imageDir:path.join(root,'data/images/augment'),augments:data.augments||[]});
  templateVersion=data.version;
  return templates;
 }

 function overlayBounds(kind='cards',geometry=null){
  const game=getGameBounds();
  const display=screen.getDisplayMatching(game||screen.getPrimaryDisplay().bounds);
  const area=display.workArea;
  const anchor=game||area;
  if(kind==='picked'){
   const width=340,height=52;
   return {x:Math.round(anchor.x+(anchor.width-width)/2),y:Math.max(area.y+12,Math.round(anchor.y+anchor.height*0.04)),width,height};
  }
  const height=Math.min(182,Math.max(134,Math.round(anchor.height*0.16)));
  if(geometry?.normCentersX?.length===3&&Number.isFinite(geometry.normTitleY)){
   const c0=geometry.normCentersX[0]*anchor.width;
   const c1=geometry.normCentersX[1]*anchor.width;
   const c2=geometry.normCentersX[2]*anchor.width;
   const spacing=Math.max(180,(c2-c0)/2);
   // 3 equal CSS grid columns have centers at W/6, W/2, 5W/6 -> spacing = W/3 -> W = 3 * spacing.
   const width=Math.min(area.width-20,Math.max(540,Math.round(spacing*3)));
   const x=Math.max(area.x+10,Math.min(area.x+area.width-width-10,Math.round(anchor.x+c1-width/2)));
   // Card circular icon & top border sit roughly ~16.5% H above the title center.
   const cardTopY=anchor.y+Math.max(anchor.height*0.10,(geometry.normTitleY-0.17)*anchor.height);
   const y=Math.max(area.y+6,Math.min(area.y+area.height-height-10,Math.round(cardTopY-height)));
   return {x,y,width,height};
  }
  // Fallback geometry when no OCR bounding boxes are available.
  const width=Math.min(area.width-24,Math.max(660,Math.round(anchor.height*0.92)));
  const x=Math.max(area.x+12,Math.min(area.x+area.width-width-12,Math.round(anchor.x+(anchor.width-width)/2)));
  const y=Math.max(area.y+6,Math.min(area.y+area.height-height-12,Math.round(anchor.y+anchor.height*0.24-height)));
  return {x,y,width,height};
 }

 function hudBounds(ownedCount=1){
  const game=getGameBounds();
  const display=screen.getDisplayMatching(game||screen.getPrimaryDisplay().bounds);
  const area=display.workArea;
  const anchor=game||area;
  const width=Math.min(276,Math.max(236,Math.round(anchor.height*0.245)));
  const rows=Math.max(1,Math.ceil(Math.min(4,ownedCount)/2));
  const height=rows>=2?134:102;
  // Position in top-right corner cleanly below League's KDA / game-clock / ping top strip.
  const x=Math.max(area.x+12,Math.min(area.x+area.width-width-10,Math.round(anchor.x+anchor.width-width-14)));
  const y=Math.max(area.y+36,Math.min(area.y+area.height-height-12,Math.round(anchor.y+Math.max(40,anchor.height*0.044))));
  return {x,y,width,height};
 }

 function showOverlay(result,kind='cards',geometry=null,{manual=false}={}){
  clearTimeout(toastTimer);toastTimer=null;
  overlayWanted=true;overlayManual=!!manual;
  lastResult=result;
  if(kind==='cards'&&geometry)lastGeometry=geometry;
  const bounds=overlayBounds(kind,kind==='cards'?(geometry||lastGeometry):null);
  if(!win||win.isDestroyed()){
   win=new BrowserWindow({
    ...bounds,frame:false,show:false,alwaysOnTop:true,skipTaskbar:true,focusable:false,resizable:false,transparent:true,
    backgroundColor:'#00000000',title:'开黑搭子 · 海克斯三选一',icon:path.join(root,'assets/icon.png'),
    webPreferences:{preload:path.join(root,'electron/hex-scan-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true},
   });
   ready=false;
   win.setAlwaysOnTop(true,'screen-saver');
   win.setIgnoreMouseEvents(true,{forward:true});
   win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
   const url=pathToFileURL(path.join(root,'src/hex-scan.html')).href;
   win.webContents.on('will-navigate',(event,next)=>{if(next!==url)event.preventDefault();});
   win.once('ready-to-show',()=>{
    ready=true;
    if(win&&!win.isDestroyed()&&overlayWanted&&lastResult&&(overlayManual||(ctx.active&&ctx.foreground))){
     win.setAlwaysOnTop(true,'screen-saver');
     win.webContents.send('hex-scan-update',lastResult);
     win.showInactive();
    }
   });
   win.on('close',event=>{if(!isQuitting()){event.preventDefault();hideOverlay();}});
   win.on('closed',()=>{win=null;ready=false;});
   win.loadFile(path.join(root,'src/hex-scan.html'));
   return;
  }
  win.setBounds(bounds);
  win.setAlwaysOnTop(true,'screen-saver');
  win.setIgnoreMouseEvents(true,{forward:true});
  if(ready){win.webContents.send('hex-scan-update',lastResult);win.showInactive();}
 }

 function hideOverlay(){
  clearTimeout(toastTimer);toastTimer=null;
  overlayWanted=false;overlayManual=false;lastResult=null;lastGeometry=null;
  if(win&&!win.isDestroyed())win.hide();
 }
 function hideHud(){lastHud=null;if(hudWin&&!hudWin.isDestroyed())hudWin.hide();}
 function hide(){hideOverlay();hideHud();}

 async function syncHud(){
  if(isQuitting()||!ctx.active||!ctx.foreground){hideHud();return;}
  const owned=getOwned()||[];
  const hero=ctx.hero||getHero();
  if(!hero||!owned.length){hideHud();return;}
  try{
   const hudVersion=ctxVersion;
   const {tiers}=await loadDeps();
   if(hudVersion!==ctxVersion||!ctx.active||!ctx.foreground||isQuitting())return;
   const data=getData();
   const plan=tiers.buildHexOwnedEquipmentPlan({data,hero,owned});
   if(!plan.ownedAugments.length){hideHud();return;}
   lastHud={...plan,images:data.imageOverrides||{}};
   const bounds=hudBounds(plan.ownedAugments.length);
   if(!hudWin||hudWin.isDestroyed()){
    hudWin=new BrowserWindow({
     ...bounds,frame:false,show:false,alwaysOnTop:true,skipTaskbar:true,focusable:false,resizable:false,transparent:true,
     backgroundColor:'#00000000',title:'开黑搭子 · 已选海克斯',icon:path.join(root,'assets/icon.png'),
     webPreferences:{preload:path.join(root,'electron/hex-hud-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true},
    });
    hudReady=false;
    hudWin.setAlwaysOnTop(true,'screen-saver');
    hudWin.setIgnoreMouseEvents(true,{forward:true});
    hudWin.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    const url=pathToFileURL(path.join(root,'src/hex-hud.html')).href;
    hudWin.webContents.on('will-navigate',(event,next)=>{if(next!==url)event.preventDefault();});
    hudWin.once('ready-to-show',()=>{
     hudReady=true;
     if(hudWin&&!hudWin.isDestroyed()&&lastHud&&ctx.active&&ctx.foreground&&!isQuitting()){
      hudWin.setAlwaysOnTop(true,'screen-saver');
      hudWin.webContents.send('hex-hud-update',lastHud);
      hudWin.showInactive();
     }
    });
    hudWin.on('close',event=>{if(!isQuitting()){event.preventDefault();hudWin.hide();}});
    hudWin.on('closed',()=>{hudWin=null;hudReady=false;});
    hudWin.loadFile(path.join(root,'src/hex-hud.html'));
    return;
   }
   hudWin.setBounds(bounds);
   hudWin.setAlwaysOnTop(true,'screen-saver');
   hudWin.setIgnoreMouseEvents(true,{forward:true});
   if(hudReady){hudWin.webContents.send('hex-hud-update',lastHud);hudWin.showInactive();}
  }catch(error){
   diagnostic(`hex-hud sync skipped: ${error.message}`);
  }
 }

 async function captureGameImage(imagePath=null){
  if(imagePath){
   const img=nativeImage.createFromPath(imagePath);
   if(img.isEmpty())throw Error('无法读取所选截图文件');
   return img;
  }
  const game=getGameBounds();
  const display=screen.getDisplayMatching(game||screen.getPrimaryDisplay().bounds);
  const sf=display.scaleFactor||1;
  const targetSize={width:Math.max(1,Math.round(display.bounds.width*sf)),height:Math.max(1,Math.round(display.bounds.height*sf))};
  const sources=await desktopCapturer.getSources({types:['screen'],thumbnailSize:targetSize});
  const source=sources.find(s=>String(s.display_id)===String(display.id))||sources[0];
  if(!source||source.thumbnail.isEmpty())throw Error('屏幕捕获失败，请确认游戏处于无边框或窗口模式');
  const full=source.thumbnail;
  if(!game)return full;
  const fullSize=full.getSize();
  const scaleX=fullSize.width/display.bounds.width,scaleY=fullSize.height/display.bounds.height;
  const rx=Math.max(0,Math.round((game.x-display.bounds.x)*scaleX));
  const ry=Math.max(0,Math.round((game.y-display.bounds.y)*scaleY));
  const rw=Math.min(fullSize.width-rx,Math.round(game.width*scaleX));
  const rh=Math.min(fullSize.height-ry,Math.round(game.height*scaleY));
  if(rw<320||rh<200)return full;
  return full.crop({x:rx,y:ry,width:rw,height:rh});
 }

 async function recognizeFallbackIconSlots(img,{hero,owned,matcher,ocr,data,preferIds}){
  const tmpl=await ensureTemplates(matcher,data);
  const size=img.getSize();
  const rawImage={width:size.width,height:size.height,data:img.toBitmap(),format:'bgra'};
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

 async function detectFromImage(img,{hero,owned,forceFallback=false}){
  const {matcher,ocr,tiers}=await loadDeps();
  const data=getData();
  const size=img.getSize();
  const W=size.width,H=size.height;
  const ref=hero?data.hexBuilds?.[hero]:null;
  const preferIds=new Set([...(ref?.augmentIds||[]),...((ref?.augmentStats?.rows||ref?.poolEvidence?.rows||[]).filter(r=>r.games>0).map(r=>r.id))]);

  // 1. Primary path: Wide-band persistent Windows WinRT OCR on center band.
  // Resolution-, DPI-, aspect-ratio- and HUD-scale-independent; returns exact card pixel geometry.
  let detected={visible:false,slots:[],missingSlots:[0,1,2],geometry:null};
  if(ocrWorker&&W>=320&&H>=200){
   const cropX=Math.max(0,Math.round(W*0.06)),cropY=Math.max(0,Math.round(H*0.16));
   const cropW=Math.max(32,Math.min(W-cropX,Math.round(W*0.88)));
   const cropH=Math.max(32,Math.min(H-cropY,Math.round(H*0.60)));
   const band=img.crop({x:cropX,y:cropY,width:cropW,height:cropH});
   const resized=cropW>1280?band.resize({width:1280,quality:'good'}):band;
   const rSize=resized.getSize();
   const sx=cropW/Math.max(1,rSize.width),sy=cropH/Math.max(1,rSize.height);
   const rawLines=await ocrWorker.recognizeLines(resized.toPNG()).catch(()=>[]);
   const mappedLines=rawLines.map(l=>({
    text:l.text,
    x:cropX+l.x*sx,y:cropY+l.y*sy,
    width:l.width*sx,height:l.height*sy,
   }));
   detected=matcher.detectAugmentOffersFromOcrLines(mappedLines,data.augments||[],{imageWidth:W,imageHeight:H,preferIds});
  }

  let slots=detected.slots;
  let geometry=detected.geometry;
  let visible=detected.visible;

  // 2. Targeted icon rescue when OCR identified 2 of 3 cards and inferred exact geometry for the 3rd.
  if(visible&&detected.missingSlots.length&&geometry){
   const tmpl=await ensureTemplates(matcher,data);
   const rawImage={width:W,height:H,data:img.toBitmap(),format:'bgra'};
   const iconSize=Math.max(24,Math.round(H*0.095));
   const iconCenterY=Math.max(iconSize,Math.round(geometry.titleY-H*0.105));
   const searchRange=Math.max(8,Math.round(H*0.032));
   for(const idx of detected.missingSlots){
    const cx=geometry.centersX[idx];
    const slotSpec={
     slot:idx,
     iconRect:{
      x:Math.max(0,Math.min(W-iconSize,Math.round(cx-iconSize/2))),
      y:Math.max(0,Math.min(H-iconSize,Math.round(iconCenterY-iconSize/2))),
      size:iconSize,
     },
     titleRect:{
      x:Math.max(0,Math.round(cx-H*0.13)),y:Math.max(0,Math.round(geometry.titleY-H*0.04)),
      width:Math.round(H*0.26),height:Math.round(H*0.08),
     },
    };
    const iconMatch=matcher.matchSingleHexCardSlot(rawImage,tmpl,slotSpec,{searchRange,searchStep:Math.max(2,Math.round(H*0.004))});
    slots[idx]=matcher.fuseCardRecognition(iconMatch,'',data.augments||[],{preferIds});
   }
  }

  // 3. Fallback icon template detection (useful for English clients or forced manual scan).
  if(!visible){
   const tmpl=await ensureTemplates(matcher,data);
   const rawImage={width:W,height:H,data:img.toBitmap(),format:'bgra'};
   const probe=matcher.quickDetectHexCards(rawImage,tmpl);
   if(probe.visible||forceFallback){
    visible=probe.visible||forceFallback;
    slots=await recognizeFallbackIconSlots(img,{hero,owned,matcher,ocr,data,preferIds});
   }
  }

  const champ=data.champions?.find(c=>c.id===hero)||null;
  const offers=(slots||[]).map(s=>s?.id).filter(Boolean);
  const verdict=hero&&offers.length?tiers.evaluateHexOffers({data,hero,offers,owned}):null;
  return {
   visible,geometry,
   result:{
    kind:'cards',hero:hero||null,heroName:champ?.name||'当前英雄',owned:[...(owned||[])],
    slots:slots||[],verdict,changedSlots:[],
    images:data.imageOverrides||{},scannedAt:new Date().toISOString(),
   },
  };
 }

 async function scan({hero=getHero(),owned=getOwned(),imagePath=null,show=true}={}){
  if(scanning)return lastResult;
  scanning=true;
  try{
   const img=await captureGameImage(imagePath);
   const {result,geometry}=await detectFromImage(img,{hero,owned,forceFallback:true});
   if(show)showOverlay(result,'cards',geometry,{manual:true});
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
  if(scanning||!ctx.active||!ctx.foreground||isQuitting())return;
  const game=getGameBounds();
  if(!game||game.width<320||game.height<200)return;
  const tickVersion=ctxVersion;
  const stillCurrent=()=>ctxVersion===tickVersion&&ctx.active&&ctx.foreground&&!isQuitting();
  scanning=true;
  try{
   await loadDeps();
   if(!stillCurrent())return;
   const img=await captureGameImage(null);
   if(!stillCurrent())return;
   const hero=ctx.hero||getHero();
   const owned=getOwned();
   const {visible,geometry,result}=await detectFromImage(img,{hero,owned,forceFallback:false});
   if(!stillCurrent())return;

   if(visible){
    if(geometry)lastGeometry=geometry;
    const action=autoSession.onDetection({visible:true,slots:result.slots,foreground:true});
    if(action.action==='show'||action.action==='update'){
     showOverlay({...result,changedSlots:action.changedSlots||[]},'cards',geometry);
     onResult(result);
    }
   }else{
    const action=autoSession.onDetection({visible:false,foreground:true});
    if(action.action==='picked'){
     const pickHero=ctx.hero||getHero();
     await onPick(action.id,pickHero);
     if(!stillCurrent())return;
     await syncHud();
     if(!stillCurrent())return;
     const aug=getData().augments?.find(a=>a.id===action.id);
     if(aug){
      showOverlay({kind:'picked',id:aug.id,name:aug.name,images:getData().imageOverrides||{}},'picked');
      toastTimer=setTimeout(()=>hideOverlay(),2200);
     }else hideOverlay();
    }else if(action.action==='hide'){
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
  if(!ctx.active||!ctx.foreground||isQuitting())return;
  const interval=autoSession?.snapshot().phase==='selecting'?550:800;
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
   if(!cursorTimer){
    cursorTimer=setInterval(()=>{
     if(!autoSession||!ctx.foreground)return;
     const game=getGameBounds();
     if(game)autoSession.noteCursor(screen.getCursorScreenPoint(),game,Date.now(),lastGeometry);
    },70);
    cursorTimer.unref?.();
   }
  }else{
   clearTimeout(watchTimer);watchTimer=null;
   clearInterval(cursorTimer);cursorTimer=null;
   ocrWorker?.stop?.();
  }
 }

 function setContext(next={}){
  const gameIdChanged=(next.gameId||null)!==ctx.gameId;
  const deactivated=ctx.active&&!next.active;
  if(gameIdChanged||ctx.active!==!!next.active||ctx.foreground!==!!next.foreground){
   ctxVersion++;
   hideHud();
  }
  ctx={active:!!next.active,foreground:!!next.foreground,gameId:next.gameId||null,hero:next.hero||null};
  if(gameIdChanged||deactivated){
   autoSession?.reset();
   hideOverlay();
   if(!ctx.active)hideHud();
  }else if(autoSession&&!ctx.foreground){
   const action=autoSession.onDetection({visible:false,foreground:false});
   if(action.action==='hide')hideOverlay();
   hideHud();
  }
  if(ctx.active&&ctx.foreground){
   syncHud().catch(()=>{});
  }
  syncTimers();
 }

 function destroy(){
  clearTimeout(watchTimer);watchTimer=null;
  clearInterval(cursorTimer);cursorTimer=null;
  clearTimeout(toastTimer);toastTimer=null;
  ocrWorker?.destroy?.();ocrWorker=null;
  if(win&&!win.isDestroyed())win.destroy();
  if(hudWin&&!hudWin.isDestroyed())hudWin.destroy();
  win=null;ready=false;hudWin=null;hudReady=false;
 }

 ipcMain.handle('hex-scan-bootstrap',()=>lastResult);
 ipcMain.handle('hex-hud-bootstrap',()=>lastHud);
 ipcMain.handle('hex-scan-close',()=>{hideOverlay();return true;});
 ipcMain.handle('hex-scan-rescan',()=>scan({show:true}));
 ipcMain.handle('hex-scan-pick',async(_,id)=>{if(Number.isSafeInteger(id)&&id>0){await onPick(id,lastResult?.hero||getHero());await syncHud();}hideOverlay();return true;});
 ipcMain.handle('hex-scan-override',()=>lastResult);

 return {scan,setContext,syncHud,hide,destroy};
};
