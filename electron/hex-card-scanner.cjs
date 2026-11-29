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
 let templates=null,templateVersion=null,lastResult=null,lastHud=null,scanning=false;
 let depsCache=null,autoSession=null,watchTimer=null,cursorTimer=null,toastTimer=null;
 let ctx={active:false,foreground:false,gameId:null,hero:null};
 let lastQuickIds=[];

 async function loadDeps(){
  if(depsCache)return depsCache;
  const [matcher,ocr,tiers,autoMod]=await Promise.all([
   import('../services/hex-card-matcher.mjs'),
   import('../services/hex-card-ocr.mjs'),
   import('../src/core/hex-augment-tiers.mjs'),
   import('../src/core/hex-auto-session.mjs'),
  ]);
  depsCache={matcher,ocr,tiers,autoMod};
  if(!autoSession)autoSession=autoMod.createHexAutoSession({closeConfirmFrames:3});
  return depsCache;
 }

 async function ensureTemplates(matcher,data){
  if(templates&&templateVersion===data.version)return templates;
  templates=await matcher.loadAugmentTemplates({imageDir:path.join(root,'data/images/augment'),augments:data.augments||[]});
  templateVersion=data.version;
  return templates;
 }

 function overlayBounds(kind='cards'){
  const game=getGameBounds();
  const display=screen.getDisplayMatching(game||screen.getPrimaryDisplay().bounds);
  const area=display.workArea;
  const anchor=game||area;
  if(kind==='picked'){
   const width=340,height=52;
   return {x:Math.round(anchor.x+(anchor.width-width)/2),y:Math.max(area.y+12,Math.round(anchor.y+anchor.height*0.04)),width,height};
  }
  // Span the exact 3 in-game card columns (centers at cx +/- 0.345*H, card width ~0.295*H)
  // docked snugly right above the 3 card borders (icons sit at y=26.8%..36.2%) with zero overlap.
  const width=Math.min(area.width-24,Math.max(680,Math.round(anchor.height*0.995)));
  const height=Math.min(182,Math.max(136,Math.round(anchor.height*0.165)));
  const x=Math.max(area.x+12,Math.min(area.x+area.width-width-12,Math.round(anchor.x+(anchor.width-width)/2)));
  const y=Math.max(area.y+6,Math.min(area.y+area.height-height-12,Math.round(anchor.y+anchor.height*0.22-height)));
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

 function showOverlay(result,kind='cards'){
  clearTimeout(toastTimer);toastTimer=null;
  lastResult=result;
  const bounds=overlayBounds(kind);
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
    if(win&&!win.isDestroyed()&&lastResult){win.webContents.send('hex-scan-update',lastResult);win.showInactive();}
   });
   win.on('close',event=>{if(!isQuitting()){event.preventDefault();win.hide();}});
   win.on('closed',()=>{win=null;ready=false;});
   win.loadFile(path.join(root,'src/hex-scan.html'));
   return;
  }
  win.setBounds(bounds);
  win.setIgnoreMouseEvents(true,{forward:true});
  if(ready){win.webContents.send('hex-scan-update',lastResult);win.showInactive();}
 }

 function hideOverlay(){clearTimeout(toastTimer);toastTimer=null;if(win&&!win.isDestroyed())win.hide();}
 function hideHud(){if(hudWin&&!hudWin.isDestroyed())hudWin.hide();}
 function hide(){hideOverlay();hideHud();}

 async function syncHud(){
  if(isQuitting()||!ctx.active||!ctx.foreground){hideHud();return;}
  const owned=getOwned()||[];
  const hero=ctx.hero||getHero();
  if(!hero||!owned.length){hideHud();return;}
  try{
   const {tiers}=await loadDeps();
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
     if(hudWin&&!hudWin.isDestroyed()&&lastHud&&ctx.active&&ctx.foreground){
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

 async function recognizeFromImage(img,{hero,owned,onlySlots=null,previousSlots=null}){
  const {matcher,ocr,tiers}=await loadDeps();
  const data=getData();
  const tmpl=await ensureTemplates(matcher,data);
  const size=img.getSize();
  const rawImage={width:size.width,height:size.height,data:img.toBitmap(),format:'bgra'};
  const defaultSlots=matcher.defaultHexCardSlots(size.width,size.height);
  const targetIndices=Array.isArray(onlySlots)&&onlySlots.length&&previousSlots?.length===3
   ?onlySlots.filter(i=>i>=0&&i<3)
   :[0,1,2];
  const iconMatches=targetIndices.map(i=>matcher.matchSingleHexCardSlot(rawImage,tmpl,defaultSlots[i]));
  const titlePngs=iconMatches.map(m=>{
   const r=m.titleRect;
   const x=Math.max(0,Math.min(size.width-4,r.x)),y=Math.max(0,Math.min(size.height-4,r.y));
   const width=Math.max(4,Math.min(size.width-x,r.width)),height=Math.max(4,Math.min(size.height-y,r.height));
   return img.crop({x,y,width,height}).toPNG();
  });
  const ocrTexts=await ocr.recognizeCardTitlesWindows(titlePngs).catch(()=>titlePngs.map(()=>''));
  const ref=hero?data.hexBuilds?.[hero]:null;
  const preferIds=new Set([...(ref?.augmentIds||[]),...((ref?.augmentStats?.rows||ref?.poolEvidence?.rows||[]).filter(r=>r.games>0).map(r=>r.id))]);
  const slots=previousSlots?.length===3&&targetIndices.length<3?[...previousSlots]:[null,null,null];
  targetIndices.forEach((slotIdx,k)=>{
   slots[slotIdx]=matcher.fuseCardRecognition(iconMatches[k],ocrTexts[k]||'',data.augments||[],{preferIds});
  });
  const champ=data.champions?.find(c=>c.id===hero)||null;
  const offers=slots.map(s=>s?.id).filter(Boolean);
  const verdict=hero?tiers.evaluateHexOffers({data,hero,offers,owned}):null;
  return {
   kind:'cards',hero:hero||null,heroName:champ?.name||'当前英雄',owned:[...(owned||[])],
   slots,verdict,changedSlots:targetIndices.length<3?targetIndices:[],
   images:data.imageOverrides||{},scannedAt:new Date().toISOString(),
  };
 }

 async function scan({hero=getHero(),owned=getOwned(),imagePath=null,show=true}={}){
  if(scanning)return lastResult;
  scanning=true;
  try{
   const img=await captureGameImage(imagePath);
   const result=await recognizeFromImage(img,{hero,owned});
   if(show)showOverlay(result,'cards');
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
  scanning=true;
  try{
   const {matcher}=await loadDeps();
   const data=getData();
   const tmpl=await ensureTemplates(matcher,data);
   const img=await captureGameImage(null);
   const size=img.getSize();
   const rawImage={width:size.width,height:size.height,data:img.toBitmap(),format:'bgra'};
   const probe=matcher.quickDetectHexCards(rawImage,tmpl);
   const quickIds=probe.slotScores.map(s=>s.id||0);
   const snap=autoSession.snapshot();

   if(probe.visible){
    const diffSlots=snap.phase==='selecting'&&lastQuickIds.length===3
     ?quickIds.map((id,i)=>id!==lastQuickIds[i]?i:-1).filter(i=>i>=0)
     :[0,1,2];
    if(snap.phase!=='selecting'||diffSlots.length>0){
     const hero=ctx.hero||getHero();
     const owned=getOwned();
     const prevSlots=snap.phase==='selecting'&&lastResult?.kind==='cards'?lastResult.slots:null;
     const result=await recognizeFromImage(img,{hero,owned,onlySlots:diffSlots,previousSlots:prevSlots});
     const action=autoSession.onDetection({visible:true,slots:result.slots,foreground:true});
     lastQuickIds=quickIds;
     if(action.action==='show'||action.action==='update'){
      showOverlay({...result,changedSlots:action.changedSlots||result.changedSlots||[]},'cards');
      onResult(result);
     }
    }else{
     autoSession.onDetection({visible:true,slots:snap.activeSlots,foreground:true});
    }
   }else{
    lastQuickIds=[];
    const action=autoSession.onDetection({visible:false,foreground:true});
    if(action.action==='picked'){
     const hero=ctx.hero||getHero();
     await onPick(action.id,hero);
     await syncHud();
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
  const interval=autoSession?.snapshot().phase==='selecting'?500:750;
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
     if(game)autoSession.noteCursor(screen.getCursorScreenPoint(),game);
    },70);
    cursorTimer.unref?.();
   }
  }else{
   clearTimeout(watchTimer);watchTimer=null;
   clearInterval(cursorTimer);cursorTimer=null;
  }
 }

 function setContext(next={}){
  const changedGame=next.gameId!==ctx.gameId||next.active!==ctx.active;
  ctx={active:!!next.active,foreground:!!next.foreground,gameId:next.gameId||null,hero:next.hero||null};
  if(changedGame&&!ctx.active){
   autoSession?.reset();lastQuickIds=[];hide();
  }else if(autoSession&&!ctx.foreground){
   const action=autoSession.onDetection({visible:false,foreground:false});
   if(action.action==='hide')hideOverlay();
   hideHud();
  }else if(ctx.active&&ctx.foreground){
   syncHud().catch(()=>{});
  }
  syncTimers();
 }

 function destroy(){
  clearTimeout(watchTimer);watchTimer=null;
  clearInterval(cursorTimer);cursorTimer=null;
  clearTimeout(toastTimer);toastTimer=null;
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
