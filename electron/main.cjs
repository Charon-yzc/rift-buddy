const {app,BrowserWindow,ipcMain,Menu,Tray,nativeImage,globalShortcut,clipboard,shell,dialog,session,screen}=require('electron');
const path=require('node:path');
const fs=require('node:fs/promises');
const {renameSync}=require('node:fs');
const os=require('node:os');
const {isDeepStrictEqual}=require('node:util');
const {pathToFileURL}=require('node:url');
const root=path.join(__dirname,'..');
function diagnostic(message){if(process.env.RIFT_BUDDY_DIAGNOSTICS)fs.appendFile(process.env.RIFT_BUDDY_DIAGNOSTICS,`${new Date().toISOString()} ${message}\n`).catch(()=>{});}
let postgame,postgameLifecycle,lcuEvents;
let win,tray,state,data,storeRoot,dataService,storage,lcu,helper,guide,guideCore,hexScanner,companion,roomService,roomUsagePublisher,windowObserver,usageCollector,usageCache,latestHistoryTransport,updating=false,quitting=false,applyingRunes=false,cleanupDone=false,cleaningUp=false,hotkeyAvailable=false,guideHotkeyAvailable=false,hexScanHotkeyAvailable=false;
let latestClient={connected:false,phase:'Offline',message:'正在检查客户端…'},latestLive=null,statusTask=null,liveTask=null,lastStatus=0,statusTimer,liveTimer,dataFeedTimer,dataFeedStartup,rendererReady=false,pendingBuild=null,pendingMainPage=null,elevatedReadAttempted=false;
let observedWindows=null,observedAt=0,clientWakePending=false;
let saveTask=Promise.resolve();
let stateRevision=0,dataRevision=0,latestNoticeOperation=null,selectionWriteRevision=0;
const {createPreparationLedger,preservePreparationResult}=require('./preparation-ledger.cjs');
const {shouldRequestElevatedRead,shouldWakeClientRead,OBSERVATION_MAX_AGE_MS}=require('./elevated-read-gate.cjs');
const preparationLedger=createPreparationLedger();
const sharedDataFields=new Map();
function appWindows(){return [win,companion?.getWindow()].filter(w=>w&&!w.isDestroyed());}
function publishWindows(channel,value,exclude){for(const window of appWindows())if(window.webContents!==exclude)window.webContents.send(channel,value);}
function publishPreparation(event){if(event)for(const window of appWindows())try{window.webContents.send('preparation-update',event);}catch{diagnostic('preparation result notification unavailable');}return event;}
function observePreparation(){publishPreparation(preparationLedger.observe(latestClient));}
function beginPreparation(kind,payload){observePreparation();const operation=preparationLedger.begin(kind,payload);publishPreparation(operation.event);if(kind!=='items')latestNoticeOperation=operation.token.operationId;return operation.token;}
function finishPreparation(token,payload){return publishPreparation(preparationLedger.finish(token,payload));}
function publishData(keys,replace=false){
 if(replace)sharedDataFields.clear();
 const changes={};for(const key of keys)if(replace||sharedDataFields.get(key)!==data[key]){changes[key]=data[key];sharedDataFields.set(key,data[key]);}
 if(Object.keys(changes).length)publishWindows('data-update',{changes,replace,revision:++dataRevision});
}
const {installClientDictionary}=require('../src/core/client-dictionary.mjs');
let dictionaryRevision=0;
function mergeLiveGameData(live){if(live&&installClientDictionary(data,live))publishData(['clientDictionary']);}
let importingItemSet=false,clientWriteWaiters=[];
function notifyClientWriteDone(){for(const wake of clientWriteWaiters.splice(0))wake();}
const waitClientWriteDone=()=>new Promise(resolve=>clientWriteWaiters.push(resolve));
let mainExplicitInGame=false,mainDismissed=false,mainBootReady=false,mainHeldForGame=false;
const mainRequests=new Map(),inGame=()=>latestClient.connected&&['GameStart','InProgress','Reconnect'].includes(latestClient.phase);
const shouldHideMainForGame=()=>{const age=Date.now()-observedAt;return inGame()||!latestClient.connected&&!!observedWindows?.game&&age>=0&&age<OBSERVATION_MAX_AGE_MS;};
const mainRelease=require('./main-window-release.cjs')({getWindow:()=>win,canRelease:()=>shouldHideMainForGame()&&!mainExplicitInGame&&!!tray&&!quitting,isBusy:window=>!!mainRequests.get(window.webContents.id)||applyingRunes||importingItemSet||updating,getSaveTask:()=>saveTask,release:window=>{rendererReady=false;diagnostic('released hidden main renderer for game');window.destroy();},diagnostic});
let synchronizeSavedState=()=>{},observeRoomPreferences=()=>{};
function mergeSavedFields(current,previous,next,message){
 const merged={...current};for(const field of new Set([...Object.keys(previous),...Object.keys(next)])){if(isDeepStrictEqual(next[field],previous[field]))continue;if(!isDeepStrictEqual(current[field],previous[field])&&!isDeepStrictEqual(current[field],next[field]))throw Error(message);if(next[field]===undefined)delete merged[field];else merged[field]=next[field];}return merged;
}
function mergeSavedPreparations(before,next,current,{preparationIdentity,validatePreparation,PREPARATION_LIMIT}){
 const firstById=values=>{
  const index=new Map();
  for(const value of values){
   const identity=preparationIdentity(value);
   if(!index.has(identity))index.set(identity,value);
  }
  return index;
 };
 const beforeById=firstById(before),nextById=firstById(next),currentById=new Map();
 const positionsById=new Map(),entries=new Map();
 let position=0,modified=false;
 for(const value of current){
  const identity=preparationIdentity(value);
  if(!currentById.has(identity))currentById.set(identity,value);
  if(!positionsById.has(identity))positionsById.set(identity,[]);
  positionsById.get(identity).push(position);
  entries.set(position++,value);
 }
 // Advance one cursor across the original entries and appended changes.
 const oldest=entries.keys(),message='这位英雄的配置同时发生变化，请刷新后重新保存',same=isDeepStrictEqual;
 for(const identity of new Set([...beforeById.keys(),...nextById.keys()])){
  const previous=beforeById.get(identity),changed=nextById.get(identity);
  if(same(previous,changed))continue;
  const accepted=currentById.get(identity);
  if((!changed||!accepted)&&!same(accepted,previous)&&!same(accepted,changed))throw Error(message);
  const value=changed&&validatePreparation(accepted?mergeSavedFields(accepted,previous||{},changed,message):changed);
  const key=value?preparationIdentity(value):identity;
  for(const index of positionsById.get(key)||[])entries.delete(index);
  positionsById.delete(key);
  if(value){
   positionsById.set(key,[position]);
   entries.set(position++,value);
   while(entries.size>PREPARATION_LIMIT)entries.delete(oldest.next().value);
  }
  modified=true;
 }
 return modified?[...entries.values()]:current;
}
function saveCurrentState(update,exclude,onCommitted){
 saveTask=saveTask.catch(()=>{}).then(async()=>{const snapshot=structuredClone(update?update(structuredClone(state)):state);await storage.saveState(storeRoot,snapshot);const previous=state.preferences;state=snapshot;observeRoomPreferences(previous,state.preferences);if(onCommitted)onCommitted(state);synchronizeSavedState(previous);publishWindows('state-update',{state,revision:++stateRevision},exclude);return state;});return saveTask;
}
app.setName('开黑搭子');
if(process.platform==='win32')app.setAppUserModelId('local.rift-buddy');
if(process.env.RIFT_BUDDY_USER_DATA)app.setPath('userData',process.env.RIFT_BUDDY_USER_DATA);
const helperFlag=process.argv.find(arg=>arg.startsWith('--lcu-helper='));
if(helperFlag){
 const helperData=process.argv.find(arg=>arg.startsWith('--buddy-data='));if(helperData)app.setPath('userData',helperData.slice('--buddy-data='.length));
 const helperStatus=stage=>fs.writeFile(path.join(app.getPath('userData'),'client-helper-status.json'),JSON.stringify({at:new Date().toISOString(),stage})).catch(()=>{});
 helperStatus('starting');
 app.disableHardwareAcceleration();
 app.whenReady().then(()=>import('../services/client-helper.mjs')).then(m=>m.startHelper(helperFlag.slice('--lcu-helper='.length),{userData:app.getPath('userData'),bundleRoot:root,quit:()=>app.quit()})).then(()=>helperStatus('ready')).catch(async error=>{await helperStatus(error.message);app.quit();});
 return;
}
const quitRequested=process.argv.includes('--quit');
const lock=app.requestSingleInstanceLock();if(!lock||quitRequested)app.quit();
if(quitRequested)return;
const mainPeek=require('./window-peek.cjs')({root,getWindow:()=>win,getArea:()=>screen.getDisplayMatching(win?.getBounds()||screen.getPrimaryDisplay().bounds).workArea,title:'完整助手',onRestore:()=>showMainWindow()});
function showMainWindow(){mainDismissed=false;mainExplicitInGame=shouldHideMainForGame();mainRelease.cancel();mainPeek.unfold();if(!win){if(mainBootReady)createWindow();}else{if(win.isMinimized())win.restore();win.show();win.focus();}diagnostic(`show-main-window ${!!win?.isVisible()}`);}
app.on('second-instance',(_event,argv)=>{if(argv.includes('--quit')){quitting=true;app.quit();}else if(argv.includes('--show-guide'))guide?.show();else showMainWindow();});
function createWindow({automatic=false}={}){
 rendererReady=false;
 const placement=require('../src/core/window-placement.mjs'),saved=state?.preferences?.mainBounds,area=screen.getDisplayMatching(saved||screen.getPrimaryDisplay().bounds).workArea,bounds=placement.fitWindow(saved,area,{width:1460,height:980,minWidth:Math.min(1050,area.width),minHeight:Math.min(720,area.height),maxWidth:area.width,maxHeight:area.height});
 win=new BrowserWindow({...bounds,minWidth:Math.min(1050,area.width),minHeight:Math.min(720,area.height),backgroundColor:'#10151e',title:'开黑搭子',
  icon:path.join(root,'assets/icon.png'),show:false,autoHideMenuBar:true,
  webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:true}});
 const window=win,windowId=window.webContents.id;
 window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 window.webContents.on('will-navigate',(event,url)=>{if(url!==pathToFileURL(path.join(root,'src/index.html')).href)event.preventDefault();});
 window.loadFile(path.join(root,'src/index.html'));
 window.once('ready-to-show',()=>{if(shouldHideMainForGame()&&!mainExplicitInGame){window.hide();mainRelease.request(window);}else if(automatic||latestClient.phase==='ChampSelect'&&state.preferences.clientCompanion!==false)window.showInactive();else window.show();companion?.sync();diagnostic(`ready-to-show visible=${window.isVisible()} bounds=${JSON.stringify(window.getBounds())}`);});
 window.webContents.on('did-fail-load',(_e,code,desc)=>diagnostic(`load failed ${code} ${desc}`));
 window.webContents.on('render-process-gone',(_e,detail)=>diagnostic(`renderer gone ${detail.reason}`));
 window.webContents.on('did-finish-load',async()=>{
  diagnostic('did-finish-load');
  if(process.env.RIFT_BUDDY_SCREENSHOT){setTimeout(async()=>{try{const image=await window.webContents.capturePage();await fs.writeFile(process.env.RIFT_BUDDY_SCREENSHOT,image.toPNG());diagnostic('screenshot saved');}catch(e){diagnostic(e.message);}},2200);}
 });
 companion?.bindWindow();
 window.on('close',()=>{if(!quitting)mainDismissed=true;});
 window.on('closed',()=>{mainRequests.delete(windowId);if(win===window){mainPeek.destroy();win=null;rendererReady=false;}});
}
const guard=(name,handler,withContext=false)=>ipcMain.handle(name,async(event,...args)=>{
 const sender=appWindows().find(window=>event.sender===window.webContents&&event.senderFrame===window.webContents.mainFrame);
 if(!sender)throw new Error('不允许此操作');
 const context={surface:sender===win?'main':'companion',window:sender,sender:event.sender};
 const id=sender.webContents.id;if(context.surface==='main'){mainRequests.set(id,(mainRequests.get(id)||0)+1);mainRelease.activity(sender);}
 try{return await (withContext?handler(...args,context):handler(...args));}
 finally{
  if(context.surface==='main'){
   const remaining=(mainRequests.get(id)||1)-1;
   if(remaining)mainRequests.set(id,remaining);else mainRequests.delete(id);
   mainRelease.activity(sender);
   // Electron serializes the reply after this handler settles.
   const afterReply=()=>{if(!sender.isDestroyed()&&sender===win)mainRelease.activity(sender);};
   globalThis.setImmediate?.(afterReply);
   if(name==='bootstrap'||name==='data-snapshot')globalThis.setTimeout?.(afterReply,0)?.unref?.();
  }
 }
});
const dialogParent=(senderWin=null)=>{
 if(senderWin&&!senderWin.isDestroyed()&&senderWin.isVisible())return senderWin;
 return win&&!win.isDestroyed()&&win.isVisible()?win:null;
};
const openDialog=(options,senderWin)=>{
 const parent=dialogParent(senderWin);
 return parent?dialog.showOpenDialog(parent,options):dialog.showOpenDialog(options);
};
const saveDialog=(options,senderWin)=>{
 const parent=dialogParent(senderWin);
 return parent?dialog.showSaveDialog(parent,options):dialog.showSaveDialog(options);
};
async function boot(){
 diagnostic('boot');
 [dataService,storage,lcu]=await Promise.all([import('../services/data.mjs'),import('../services/storage.mjs'),import('../services/lcu.mjs')]);
 guideCore=await import('../src/core/guide.mjs');
 const {createFeedbackClient}=await import('../services/feedback.mjs');
 const {feedbackImageDimensions}=await import('../services/feedback-images.mjs');
 const feedback=createFeedbackClient({version:app.getVersion(),chooseFiles:async()=>{const result=await openDialog({title:'选择反馈截图',properties:['openFile','multiSelections'],filters:[{name:'截图',extensions:['png','jpg','jpeg']}]});return result.canceled?null:result.filePaths;},encodeImage:async bytes=>{const dimensions=feedbackImageDimensions(bytes),image=nativeImage.createFromBuffer(bytes);if(image.isEmpty())throw Error('无法读取这张图片');const size=image.getSize();if(size.width!==dimensions.width||size.height!==dimensions.height)throw Error('图片尺寸无法确认');const ratio=Math.min(1,2560/size.width,2560/size.height),resized=ratio<1?image.resize({width:Math.round(size.width*ratio),height:Math.round(size.height*ratio)}):image;return {bytes:resized.toPNG(),preview:resized.resize({width:160}).toDataURL()};}});
 guard('feedback-images',context=>{if(context.surface!=='main')throw Error('请在完整助手中反馈');return feedback.choose();},true);
 guard('feedback-send',(value,context)=>{if(context.surface!=='main')throw Error('请在完整助手中反馈');return feedback.send(value);},true);
 guard('feedback-clear',context=>{if(context.surface!=='main')throw Error('请在完整助手中反馈');feedback.clear();return true;},true);
 guard('feedback-status',context=>{if(context.surface!=='main')throw Error('请在完整助手中反馈');return feedback.status();},true);
 const itemSetCore=await import('../src/core/item-sets.mjs'),itemSetService=await import('../services/item-sets.mjs');
 const {changeCompanionPlan}=await import('../src/core/companion-plan.mjs');
 const {pregamePhase,validatePregameIntent,pregameIntentChoice,restoredRoleClaim,partyWithPregameIntents}=await import('../src/core/pregame-intent.mjs');
 const {rankedDraftPolicy}=await import('../src/core/ranked-draft.mjs');
 const {currentEnemyRoles,changeEnemyRole}=await import('../src/core/enemy-roles.mjs');
 const {createSlots}=await import('../src/core/recommend.mjs');
 const {initialPartyCount,selectionPartyCount,validPartyCount,markedPartyCount,partyRangeMode,partyRangeCount,reconcilePartyRange,editPartyRange}=await import('../src/core/party-range.mjs');
 storeRoot=app.getPath('userData');state=await storage.readState(storeRoot);
 // A saved legacy ball must not trap the upgraded app in an icon-only view.
 if(state.guide?.ball){state.guide={...state.guide,ball:false,collapsed:false};if(state.recovery?.backedUp!==false)await saveCurrentState();}
 const {createHelperManager}=await import('../services/client-helper.mjs');
 const helperRoot=path.join(process.resourcesPath,'connection');
  helper=createHelperManager({userData:storeRoot,bundleRoot:root,executable:process.execPath,isPackaged:app.isPackaged,getInstallPath:()=>state.preferences?.installPath,
  ...(app.isPackaged?{helperExecutable:path.join(helperRoot,'node.exe'),helperEntry:path.join(helperRoot,'electron/client-helper-entry.mjs'),helperBundleRoot:helperRoot,launcherExecutable:path.join(helperRoot,'connection-launcher.exe')}:{}) ,
   onProgress:message=>{usageCollector?.observe({connected:false},null);publishWindows('client-update',{connected:false,connecting:true,phase:'Offline',message});}});
 const directClientEventsEnabled=()=>!quitting&&state.preferences.autoSync!==false&&!helper.active();
 let eventAuthRevision=0;
 const syncClientEvents=async(read,installPath)=>{
  const revision=++eventAuthRevision;
  if(!lcuEvents||!read?.client.connected||!directClientEventsEnabled()){lcuEvents?.disconnect();return;}
  const auth=await lcu.discoverClient(installPath,{reuseSnapshot:true}).catch(()=>null);
  if(revision===eventAuthRevision){
   lcuEvents.sync(directClientEventsEnabled()&&helper.transportCurrent(read.transport)?auth:null);
  }
 };
 const readClientStatus=async()=>{
  const installPath=state.preferences?.installPath;
  try{
   const read=await helper.statusWithTransport(installPath,state.preferences?.partyIds);
   latestHistoryTransport=read.transport;
   syncClientEvents(read,installPath).catch(()=>{});
   return read.client;
  }catch(error){syncClientEvents(null).catch(()=>{});throw error;}
 };
 const {canSetGameDisplay,readGameDisplayMode,saveBorderless}=await import('../services/game-display.mjs');
 let gameDisplay=null,gameDisplayScan=null,gameDisplaySaving=false,ignoredGameDisplay=null;
 const wantsGameDisplay=client=>client.connected&&canSetGameDisplay(client.phase)&&state.preferences.guideAutoShow!==false&&
  ['guideEquipment','guideEconomy','guideSkills','guideJungle'].some(key=>state.preferences[key]!==false);
 const canReadGameDisplay=client=>wantsGameDisplay(client)&&observedWindows?.gameProcessPresent===false&&!observedWindows.game;
 const showGameDisplay=client=>canReadGameDisplay(client)&&gameDisplay?.mode==='fullscreen'&&gameDisplay.transport===latestHistoryTransport&&
  ignoredGameDisplay!==latestHistoryTransport&&helper.transportCurrent(latestHistoryTransport);
 function scanGameDisplay(){
  const transport=latestHistoryTransport,previous=gameDisplay;
  if(!canReadGameDisplay(latestClient)||!transport||gameDisplayScan||gameDisplaySaving||ignoredGameDisplay===transport||gameDisplay?.transport===transport&&Date.now()-gameDisplay.at<8000)return;
  gameDisplayScan=(async()=>{
   let mode='unknown',directory;
   try{
    const current=await helper.displayContext(transport,true);
    if(canSetGameDisplay(current.phase)&&current.directory){directory=current.directory;mode=await readGameDisplayMode(directory);}
   }catch{}
   if(gameDisplaySaving||gameDisplay!==previous||ignoredGameDisplay===transport||transport!==latestHistoryTransport||!helper.transportCurrent(transport)||!canReadGameDisplay(latestClient))return;
   gameDisplay={mode,transport,directory,at:Date.now()};
   publishWindows('client-update',forRenderer(latestClient));
  })().finally(()=>gameDisplayScan=null);
 }
 function assertGameDisplayWritable(transport){
  if(transport!==latestHistoryTransport||!helper.transportCurrent(transport)||!wantsGameDisplay(latestClient))throw Error('当前已无法切换，下一局开始前可以重试');
  const age=Date.now()-observedAt;
  if(age<0||age>=OBSERVATION_MAX_AGE_MS||observedWindows?.gameProcessPresent!==false||observedWindows.game)throw Error('请在进局前切换，游戏运行时无法应用');
 }
  guard('match-history',async(operation,payload)=>{
   if(!['page','search','roster','detail','timeline','profile','challenges','replay','replay-status','clear'].includes(operation))throw Error('不支持此战绩操作');
   return helper.history(operation,payload);
  });
 data=await dataService.loadSnapshot(path.join(storeRoot,'data'),path.join(root,'data'));
 const {createChampionUsageCollector}=await import('../services/champion-usage-collector.mjs');
 const {createChampionUsageCache}=await import('../services/champion-usage-cache.mjs');
 usageCache=await createChampionUsageCache({root:storeRoot});
 usageCollector=createChampionUsageCollector({cache:usageCache,request:(transport,operation,payload)=>helper.history(operation,payload,transport),champions:()=>data.champions,transportCurrent:token=>helper.transportCurrent(token),onChange:value=>{if(!quitting){publishWindows('champion-usage',value);roomUsagePublisher?.sync();}}});
 const {createRoomUsagePublisher}=await import('../services/room-champion-usage.mjs');
 roomUsagePublisher=createRoomUsagePublisher({getService:()=>roomService,getSummary:()=>usageCollector.snapshot(),getMass:()=>state.preferences.familiarityMass});
 guard('champion-usage',()=>usageCollector.snapshot());
 guard('champion-usage-refresh',()=>{usageCollector.observe(latestClient,latestHistoryTransport,{refresh:true}).catch(()=>{});return usageCollector.snapshot();});
 guard('champion-usage-import',async({window})=>{
  const selected=await openDialog({title:'导入当前账号的英雄场次统计',properties:['openFile'],filters:[{name:'英雄统计 JSON',extensions:['json']}]},window);if(selected.canceled)return null;
  let value;try{const file=await fs.open(selected.filePaths[0],'r');try{if((await file.stat()).size>32000)throw Error('oversized');const bytes=Buffer.alloc(32001),{bytesRead}=await file.read(bytes,0,bytes.length,0);if(bytesRead>32000)throw Error('oversized');value=JSON.parse(bytes.subarray(0,bytesRead).toString('utf8'));}finally{await file.close();}}catch{throw Error('无法读取英雄统计文件，请选择有效的小型 JSON 文件');}
  return usageCollector.importUsage(value);
 },true);
 const catalogCore=await import('../src/core/catalog.mjs');
 const {createCatalogStore}=await import('../services/catalog-store.mjs');
 const catalogStore=await createCatalogStore({root:storeRoot,getData:()=>data});
 const dataResult=result=>({...result,dataRevision});
 const useCatalog=result=>{data.catalog=catalogCore.configureCatalog(result.catalog);data.catalogInfo=result.info;publishData(['catalog','catalogInfo']);guide?.publish();return dataResult(result);};
 const refreshCatalogAvailability=()=>{
  try{data.catalogInfo=catalogStore.summary(data).info;}
  catch{const status=Object.fromEntries(Object.entries(data.catalogInfo?.status||{}).map(([id,value])=>{const next={...value};delete next.optionalEvidence;delete next.optionalCompatible;delete next.optionalMissing;delete next.historicalEvidence;delete next.historicalCompatible;delete next.historicalPatch;return [id,next];}));data.catalogInfo={...data.catalogInfo,status};}
 };
 const refreshReference=(refresh,keys)=>async(...args)=>{
  const before=data,patch=data.patch,version=data.version,result=await refresh(...args);
  if(data!==before||data.patch!==patch||data.version!==version)throw Error('基础资料已更新，请重新刷新参考');
  if(keys.includes('buildSources')&&sharedDataFields.get('buildSources')!==data.buildSources){refreshCatalogAvailability();publishData([...keys,'catalogInfo']);}
  else publishData(keys);return result;
 };
 const {createBuildCache}=await import('../services/build-cache.mjs');
 const {createOpponentBuildCache}=await import('../services/opponent-build-cache.mjs');
 const opponentCache=createOpponentBuildCache({root:path.join(storeRoot,'data'),getData:()=>data});
 const refreshOpponentBuild=refreshReference(opponentCache,['opponentBuildSources']);
 const {selectBuildSource,buildSourcePendingKey,normalizeBuildSource,requireBuildSource}=await import('../src/core/build-source.mjs');
 const windowSources=new WeakMap();
 const noteWindowSource=(sender,source,epoch,{saveFallback=false}={})=>{
  const selected=requireBuildSource(source);let entry=windowSources.get(sender);
  if(epoch!==undefined&&(!Number.isSafeInteger(epoch)||epoch<0))throw Error('配置来源状态格式不正确');
  if(entry?.helperLocked&&(epoch!==undefined&&epoch!==entry.epoch||!isDeepStrictEqual(entry.source,selected)))throw Error('连接助手正在应用该窗口的配置，请完成后再切换来源');
  if(!entry){entry={source:selected,epoch:epoch??0,destroyed:false};windowSources.set(sender,entry);const invalidate=()=>{entry.destroyed=true;windowSources.delete(sender);};const onNavigation=(_event,_url,inPlace,mainFrame)=>{if(mainFrame&&!inPlace){invalidate();sender.removeListener('did-start-navigation',onNavigation);}};sender.on('did-start-navigation',onNavigation);sender.once('destroyed',invalidate);}
  else if(epoch===undefined){if(!isDeepStrictEqual(entry.source,selected)){if(!saveFallback)throw Error('配置来源已变化，请重新选择');entry.source=selected;entry.epoch++;}}
  else if(epoch<entry.epoch||epoch===entry.epoch&&!isDeepStrictEqual(entry.source,selected))throw Error('配置来源已变化，请重新选择');
  else if(epoch>entry.epoch){entry.source=selected;entry.epoch=epoch;}
  return {sender,entry,epoch:entry.epoch};
 };
 const sourceBindingCurrent=binding=>!!binding&&!binding.entry.destroyed&&binding.entry.epoch===binding.epoch;
 const setHelperSourceLock=(binding,locked,source)=>{if(!binding)return;if(locked)binding.entry.helperLocked=true;else delete binding.entry.helperLocked;if(!binding.entry.destroyed)try{binding.sender.send('build-source-lock',locked?{locked:true,source:requireBuildSource(source)}:{locked:false});}catch{}};
 guard('note-build-source',(value,{sender})=>{noteWindowSource(sender,value?.source,value?.epoch);return true;},true);
 const guideFeatureSignature=()=>JSON.stringify(['guideEconomy','guideEquipment','guideSkills','guideJungle'].map(key=>state.preferences[key]!==false));let lastGuideFeatures=guideFeatureSignature();
 synchronizeSavedState=previous=>{if((previous?.ongoing?.streamer===true)!==(state.preferences?.ongoing?.streamer===true))postgame?.refreshPrivacy();if(JSON.stringify(data.buildSource)!==JSON.stringify(normalizeBuildSource(state.preferences.buildSource))){selectBuildSource(data,state.preferences.buildSource);refreshCatalogAvailability();publishData(['buildSource','builds','catalogInfo']);}if(state.preferences.autoLive===false)latestLive=null;roomUsagePublisher?.sync();postgameLifecycle?.observe();const signature=guideFeatureSignature();if(signature!==lastGuideFeatures){lastGuideFeatures=signature;guide?.publish();}};
 const {createPairStatisticsCache}=await import('../services/pair-statistics-cache.mjs');
 const pairCache=createPairStatisticsCache({root:path.join(storeRoot,'data'),getData:()=>data});
 const refreshPairs=refreshReference(pairCache,['pairStatistics']);
 const {createRankingsCache}=await import('../services/rankings-cache.mjs');
 const rankingsCache=createRankingsCache({root:path.join(storeRoot,'data'),getData:()=>data});
 const refreshRankings=refreshReference(rankingsCache,['rankings']);
 const {createNationalReferenceCache}=await import('../services/national-reference.mjs');
 let bundledNational=null;
 try{const bytes=await fs.readFile(path.join(root,'data/national-feed.json'));if(bytes.length<=1000000)bundledNational=JSON.parse(bytes);}catch{}
 const nationalReference=createNationalReferenceCache({root:path.join(storeRoot,'data'),getData:()=>data,bundled:bundledNational});
 guard('national-reference',input=>nationalReference(input));
 const {createGameDataPreparer,readManualBase}=await import('../services/game-data-prepare.mjs');
 const {pureGameSnapshot,generationBaseIdentity,validateGenerationGame}=await import('../services/data-generation.mjs');
 const {feedHash}=await import('../services/data-feed.mjs');
 const {createDataGenerationCache,preserveGameContext}=await import('../services/data-generation-cache.mjs');
 const prepareBaseData=await createGameDataPreparer({bundleRoot:path.join(root,'data'),localRoot:path.join(storeRoot,'data'),catalogSummary:next=>catalogStore.summary(next),buildSource:()=>state.preferences.buildSource,progress:message=>publishWindows('data-progress',message)});
 const [startupData,manualBase]=await Promise.all([prepareBaseData(data,{restore:true}),readManualBase(path.join(storeRoot,'data'))]);
 data=startupData.data;
 data.gameBaseIdentity=generationBaseIdentity(data);
 const {createDataFeedCache}=await import('../services/data-feed-cache.mjs');
 const {createDataFeedActivationGate}=await import('../services/data-feed.mjs');
 // Automatic statistics must wait for confirmed idle after restart. Explicit
 // base-data refresh retains its existing initial-offline phase policy.
 const observeFeedPhase=createDataFeedActivationGate(),observeSignedFeedPhase=createDataFeedActivationGate({requireIdleConfirmation:true});let feedIdle=false;
 let publishedBase=data,afterBaseChange=()=>{},communityFeed=null,communityChanged=false;
 const generation=await createDataGenerationCache({root:path.join(storeRoot,'data'),getData:()=>data,getContext:()=>catalogStore.revision(),manualBase,
  prepare:async(bundle,manifest,context)=>(await prepareBaseData(bundle.game,{...context,bundle,manifest})).data,
  replace:next=>{data=next;data.gameBaseIdentity=generationBaseIdentity(data);},canActivate:()=>feedIdle&&!updating&&!applyingRunes&&!importingItemSet&&!catalogStore.isMutating(),
  onChange:info=>{data.dataFeed=info;if(data!==publishedBase){communityFeed?.reconcile({notify:false});if(communityFeed)data.communityFeed=communityFeed.summary();communityChanged=false;catalogCore.installValidatedCatalog?catalogCore.installValidatedCatalog(data.catalog):catalogCore.configureCatalog(data.catalog);publishedBase=data;publishData(Object.keys(data),true);guide?.publish();afterBaseChange();}else publishData(['dataFeed']);}});
 publishedBase=data;catalogCore.installValidatedCatalog?catalogCore.installValidatedCatalog(data.catalog):catalogCore.configureCatalog(data.catalog);
 // Do not discard a new hero's saved guide using the old bundled hero table.
 if(state.guide&&!data.champions.some(c=>c.id===state.guide.selection?.id)){state.guide=null;if(state.recovery?.backedUp!==false)await saveCurrentState();}
 const legacyFeed=generation.hasAccepted()?null:await createDataFeedCache({root:path.join(storeRoot,'data'),getData:()=>data,restoreAtStartup:true,
  canActivate:()=>!generation.hasAccepted()&&feedIdle&&!updating&&!applyingRunes&&!importingItemSet,
  onChange:info=>{if(!generation.hasAccepted()&&['idle','offline'].includes(generation.summary().phase)){data.dataFeed=info;const keys=['dataFeed','rankings','buildSources','builds','hexBuilds'];if(sharedDataFields.get('buildSources')!==data.buildSources){refreshCatalogAvailability();keys.push('catalogInfo');}publishData(keys);}}});
 const {createCommunityFeedCache}=await import('../services/community-feed-cache.mjs');
 const publishCommunity=info=>{data.communityFeed=info;if(communityChanged){communityChanged=false;catalogCore.installValidatedCatalog(data.catalog);publishData(['communityFeed','catalog','catalogInfo','communityHexRoutes']);guide?.publish();}else publishData(['communityFeed']);};
 communityFeed=await createCommunityFeedCache({root:path.join(storeRoot,'data'),getData:()=>data,getContext:()=>catalogStore.revision(),currentVersion:app.getVersion(),restoreAtStartup:true,
  canActivate:()=>feedIdle&&!updating&&!applyingRunes&&!importingItemSet&&!catalogStore.isMutating(),
  prepare:(value,current,{historicalRift=false}={})=>{const staged=catalogStore.prepareCommunity(value?.catalog||null,value?.patch,current,{signedReceipt:true,historicalRift});return ()=>{staged.commit();current.catalog=staged.catalog;current.catalogInfo=staged.info;current.communityHexRoutes=value?.hexRoutes||null;communityChanged=true;};},onChange:publishCommunity});
 publishCommunity(communityFeed.summary());
 const canActivateOptionalFeed=()=>feedIdle&&!updating&&!applyingRunes&&!importingItemSet&&!catalogStore.isMutating();
 const {createHexRankingsCache}=await import('../services/hex-rankings-feed.mjs');
 const hexRankingsCache=createHexRankingsCache({root:path.join(storeRoot,'data'),getData:()=>data,canActivate:canActivateOptionalFeed,onUpdate:()=>publishData(['hexRankings','hexRankingsSource'])});
 const {createHexItemsFeedSync}=await import('../services/hex-items-feed.mjs');
 const hexItemsFeedSync=createHexItemsFeedSync({root:path.join(storeRoot,'data'),getData:()=>data,canActivate:canActivateOptionalFeed,onUpdate:()=>publishData(['hexItemStats'])});
 const {createCommunityRadarFeedSync}=await import('../services/community-radar-feed.mjs');
 const communityRadarFeedSync=createCommunityRadarFeedSync({root:path.join(storeRoot,'data'),getData:()=>data,canActivate:canActivateOptionalFeed,onUpdate:()=>publishData(['communityRadar'])});
 const {createPairsFeedSync}=await import('../services/pairs-feed.mjs');
 const pairsFeedSync=createPairsFeedSync({root:path.join(storeRoot,'data'),getData:()=>data,canActivate:canActivateOptionalFeed,onUpdate:()=>publishData(['pairStatistics'])});
 const {createAbilitiesFeedSync}=await import('../services/abilities-feed.mjs');
 const abilitiesFeedSync=createAbilitiesFeedSync({root:path.join(storeRoot,'data'),getData:()=>data,canActivate:canActivateOptionalFeed,onUpdate:()=>publishData(['abilityReference'])});
 const {createExtraBuildsFeedSync}=await import('../services/extra-builds-feed.mjs');
 const extraBuildsFeedSync=createExtraBuildsFeedSync({root:path.join(storeRoot,'data'),getData:()=>data,canActivate:canActivateOptionalFeed,onUpdate:()=>publishData(['buildSources','builds'])});
 const checkStructuredStatistics=async options=>{const info=await generation.check(options);return !generation.hasAccepted()&&info.phase==='offline'&&legacyFeed?legacyFeed.check(options):info;};
 const dataFeed={summary:()=>!generation.hasAccepted()&&['idle','offline'].includes(generation.summary().phase)?legacyFeed?.summary()||generation.summary():generation.summary(),
  check:async options=>{const [info]=await Promise.all([checkStructuredStatistics(options),communityFeed.check(options),hexRankingsCache.check(options).catch(()=>null),hexItemsFeedSync.check(options).catch(()=>null),communityRadarFeedSync.check(options).catch(()=>null),pairsFeedSync.check(options).catch(()=>null),extraBuildsFeedSync.check(options).catch(()=>null),abilitiesFeedSync.check(options).catch(()=>null)]);return info;},
  activate:async()=>{
   await generation.activate();if(!generation.hasAccepted()&&generation.summary().phase!=='pending')legacyFeed?.activate();communityFeed.activate();
   await Promise.all([hexRankingsCache.flushPending?.(),hexItemsFeedSync.flushPending?.(),communityRadarFeedSync.flushPending?.(),pairsFeedSync.flushPending?.(),extraBuildsFeedSync.flushPending?.(),abilitiesFeedSync.flushPending?.()].map(task=>task?.catch(()=>null)));
  }};
 data.dataFeed=dataFeed.summary();
 for(const [key,value] of Object.entries(data))sharedDataFields.set(key,value);
 const buildCache=createBuildCache({root:path.join(storeRoot,'data'),getData:()=>data});
 const refreshBuild=refreshReference(buildCache,['builds','buildSources','hexBuilds']);
 const liveService=await import('../services/live-client.mjs');
 const {createAppUpdateService}=await import('../services/app-update.mjs');
 const {compareVersions:compareAppVersion,releasePageUrl,isReleaseNotesUrl}=await import('../src/core/app-update.mjs');
 const appUpdateBase={currentVersion:app.getVersion(),installDir:app.isPackaged?path.dirname(process.execPath):'',tempDir:process.env.RIFT_BUDDY_UPDATE_TEMPDIR||(process.env.RIFT_BUDDY_USER_DATA?path.join(storeRoot,'update-tmp'):path.join(app.getPath('temp'),'rift-buddy-update')),storeFile:path.join(storeRoot,'app-update.json'),...(process.env.RIFT_BUDDY_UPDATE_FEED?{feedUrl:process.env.RIFT_BUDDY_UPDATE_FEED,insecureHosts:['127.0.0.1','::1','localhost']}:{}),dryRun:process.env.RIFT_BUDDY_UPDATE_DRY_RUN==='1'};
 const updater=()=>createAppUpdateService({...appUpdateBase,mirrorBase:state.preferences.updateMirror});
 const appUpdater=updater();
 // A freshly installed app can start just before the installer releases its
 // executable. Retry after that handoff, never during an active transfer.
 const appUpdateCleanupTimer=setTimeout(()=>{
  if(appUpdateFlight||appUpdateInstallFlight||appUpdateAbort)return;
  appUpdateFlight=Promise.resolve().then(()=>appUpdater.sweep()).catch(()=>{}).finally(()=>{appUpdateFlight=null;});
 },15000);
 appUpdateCleanupTimer.unref?.();
 let appUpdateStatus={phase:'idle'},appUpdateFlight=null,appUpdateAbort=null,appUpdateInstallFlight=null,appUpdateStop=null;
 let appUpdateStartupSweep=null;
 globalThis.setImmediate?.(()=>{
  if(quitting||appUpdateFlight||appUpdateInstallFlight||appUpdateAbort)return;
  const sweepStartedAt=Date.now();
  appUpdateFlight=Promise.resolve().then(()=>appUpdater.sweep()).catch(()=>{}).finally(()=>{
   appUpdateFlight=null;
   if(!quitting&&Date.now()-sweepStartedAt>=15000){
    // A slow startup sweep can keep the regular cleanup timer from running.
    const retry=setTimeout(()=>{
     if(quitting||appUpdateFlight||appUpdateInstallFlight||appUpdateAbort)return;
     appUpdateFlight=Promise.resolve().then(()=>appUpdater.sweep()).catch(()=>{}).finally(()=>{appUpdateFlight=null;});
    },15000);
    retry.unref?.();
   }
  });
  appUpdateStartupSweep=appUpdateFlight;
  appUpdateStartupSweep.then(()=>{appUpdateStartupSweep=null;});
 })?.unref?.();
 const pendingStartupSweep=()=>appUpdateFlight===appUpdateStartupSweep?appUpdateStartupSweep:null;
 const publishAppUpdate=snapshot=>{appUpdateStatus=snapshot;publishWindows('app-update-progress',snapshot);};
 const {changePresentation}=await import('../src/core/presentation.mjs');
 const setPresentation=async change=>{await saveCurrentState(current=>({...current,preferences:{...current.preferences,presentation:changePresentation(current.preferences.presentation,change)}}));publishWindows('presentation-update',state.preferences.presentation);guide?.publish();return state.preferences.presentation;};
 const {gameReference}=await import('../src/core/game-reference.mjs');
 let guideReferenceBase=data,guideReferenceRevision=1;
 const getGuideReferenceRevision=()=>{if(data!==guideReferenceBase){guideReferenceBase=data;guideReferenceRevision++;}return guideReferenceRevision;};
 const guideRefresh=new Map(),guideRefreshKey=s=>s&&buildSourcePendingKey(data.patch,s.id,s.mode==='hex'?'hex':s.role,data.buildSource);
 const getGuideModel=()=>{
  if(liveOnlyGuide)return guideCore.createGuideModel({...data,flashSlot:state.preferences.flashSlot},liveOnlyGuide,state.preferences.autoLive===false?null:observedGuideActive?observedGuideLive:latestLive,liveOnlyGuide.selection);
  currentGuideSelection();const selection=actualGuideSelection(),unknownRole=!!manualGuideReference&&(!selection||!selection.positionKnown),unbound=!!manualGuideReference&&!publicClientGameId(latestClient)||detachedGuideSelection||state.guide?.progressGameUnknown===true||!!state.guide?.progressGameId||unknownRole,live=unbound?{available:false,reason:'尚不能确认此参考对应的本局身份'}:state.preferences.autoLive===false?{available:false,reason:'局内装备读取已关闭，可手动标记'}:latestLive,guideSource=!!appliedGuideSelection?.source&&!manualGuideReference&&!detachedGuideSelection&&appliedGuideSelection.gameId===publicClientGameId(latestClient)&&state.guide?.selection&&guideCore.guideIdentity(state.guide.selection)===guideCore.guideIdentity(appliedGuideSelection.selection)?appliedGuideSelection.source:null,guideData=guideSource?projectPreparationData(guideSource,state.guide.selection):data,m=guideCore.createGuideModel({...guideData,flashSlot:state.preferences.flashSlot,clientFlashSlot:currentGame.flashSlot()},state.guide,live,selection);if(m){if(m.mode==='hex'){const record=hexGuideRecord(m.selection);m.hexRound=record?{context:record.context,revision:record.revision}:null;}const progress=guideRefresh.get(guideRefreshKey(m.selection));if(progress)m.status.build=progress.pending?'当前配置正在刷新':progress.error?'配置刷新未完成：'+progress.error:m.status.build;if(unbound)m.status.build=unknownRole&&publicClientGameId(latestClient)?'本人位置尚未确认，当前仅供阅读。':'尚不能确认此参考所属对局，当前仅供阅读。';}return m;
 };
 const recommendationCore=await import('../src/core/recommend.mjs');
 const {catalogChoiceCompatible,catalogChoiceMatches,catalogContextRevision,catalogPlanGroups,catalogPlanCurrent}=await import('../src/core/catalog-choice.mjs');
 const {comboMembers}=await import('../src/core/combo-members.mjs');
 const {reviewedCatalogEntry}=await import('../src/core/mechanic-review.mjs');
 const {curatedDescriptor,validateSavedCurated}=await import('../src/core/curated-plan.mjs');
 const {projectCatalogAvailability}=await import('../src/core/catalog-availability.mjs');
 const projectPreparationData=(source,selection,current=state)=>{
  const projected={...data};selectBuildSource(projected,source===undefined?normalizeBuildSource(data.buildSource):requireBuildSource(source));
  const choice=current.draft?.catalogChoice,plan=current.draft?.creativePlan;
  const ids=new Set([choice?.id,selection?.comboId,...catalogPlanGroups(selection?.creativePlan).map(group=>group.id),...catalogPlanGroups(plan).map(group=>group.id)].filter(Boolean));
  if(projected.catalogInfo?.status)projected.catalogInfo={...projected.catalogInfo,status:projectCatalogAvailability(projected,ids)};
  return projected;
 };
 const preparationData=(source,selection)=>{const own=latestClient.session?.myTeam?.find(player=>player.cellId===latestClient.session.localPlayerCellId),flash=Number(data.spells?.SummonerFlash?.key);return {...projectPreparationData(source,selection),flashSlot:state.preferences.flashSlot,clientFlashSlot:own?.spell1Id===flash?'d':own?.spell2Id===flash?'f':undefined};};
 const {confirmedClientDraft}=await import('../src/core/draft-intents.mjs');
 const selectionReviewStamp=(selection,current=state,source,{includeSource=true}={})=>{const projected=projectPreparationData(source,selection,current),choice=current.draft?.catalogChoice,plan=current.draft?.creativePlan,curated=selection?.creativePlan?.curated?.id||plan?.curated?.id;return JSON.stringify([projected.patch,projected.catalog?.version,choice||null,choice?projected.catalogInfo?.status?.[choice.id]||null:null,curated||null,curated?projected.catalogInfo?.status?.[curated]||null:null,plan?.id||'',catalogContextRevision(projected,selection,choice,plan,{includeSource})]);};
 const {publicClientGameId,reconcileClientDraft}=await import('../src/core/draft.mjs');
 const {createHexRoundStore,hexRoundForHero,hexRoundSelection}=await import('../src/core/hex-round.mjs');
 const {isCurrentHexData,isReadableHexData}=await import('../src/core/hex-data-current.mjs');
 const hexRounds=createHexRoundStore({newToken:require('node:crypto').randomUUID});let guideHexContext=null;
 if(state.guide?.selection.mode==='hex')state.guide={...state.guide,selection:hexRoundSelection(state.guide.selection,null)};
 const hexGuideRecord=(selection,context=guideHexContext)=>{
  if(selection?.mode!=='hex')return null;
  const snapshot=hexRounds.snapshot();
  return snapshot.live?.hero===selection.id?snapshot.live:[snapshot.live,snapshot.manual].find(row=>row?.context===context&&row.hero===selection.id)||null;
 };
 const publishHexRound=()=>publishWindows('hex-round',hexRounds.snapshot());
 const {creativeComboContext}=await import('../src/core/creative-plan.mjs');
 const {mergeConfiguration,storedPreparation,upsertPreparation,validatePreparation,preparationIdentity,preparationSnapshotCurrent,CONFIGURATION_FIELDS,PREPARATION_LIMIT}=await import('../src/core/preparation.mjs');let guideRevision=0;
 const {getBuild,isFreshBuildReference,rankedClientRoles}=await import('../src/core/builds.mjs');
 const {clientPreparationPlan}=await import('../src/client-preparation-view.mjs');
 const {createCurrentGameTracker}=await import('../src/core/game-context.mjs');const currentGame=createCurrentGameTracker({flashId:Number(data.spells.SummonerFlash.key)});
 const {liveMatchesGuide}=await import('../src/core/purchase.mjs');
 const liveWindowGame=createCurrentGameTracker();
 let liveOnlyGuide=null,observedGuideLive=null,observedGuideActive=false,observedGuideEnded=false,gameWindowAt=0,gameWindowRevision=0,gameWindowLostAt=0;
 const clientPlaying=()=>latestClient.connected&&['InProgress','Reconnect'].includes(latestClient.phase);
 const confirmedGameExit=()=>latestClient.connected&&['WaitingForStats','PreEndOfGame','EndOfGame'].includes(latestClient.phase);
 const hasGameWindow=()=>gameWindowAt>0&&Date.now()-gameWindowAt>=0&&Date.now()-gameWindowAt<OBSERVATION_MAX_AGE_MS;
 const observeGuidePhase=()=>guide.phase(observedGuideActive&&!clientPlaying()?'InProgress':latestClient.phase,observedGuideActive||latestClient.connected);
 const syncLiveOnlyGuide=(live,windowFallback=false)=>{
  if(!live?.available||!['rift','hex'].includes(live.mode))return false;
  if(!windowFallback&&((!liveOnlyGuide&&!guide.needsAutoShow())||publicClientGameId(latestClient)||!inGame()||latestClient.game?.modeConflict||latestClient.mode?.id&&latestClient.mode.id!==live.mode))return false;
  // The native window and the local Live Client Data API can confirm play
  // before LCU reports it. Do not use stale draft or lobby evidence here.
  const own=(windowFallback?liveWindowGame:currentGame).current(latestClient,live,data.champions,[]);
  if(!own||!liveMatchesGuide(live,own))return false;
  const selection={id:own.id,role:own.role,mode:own.mode,...(own.mode==='rift'?{coreAuto:true}:{})};
  if(liveOnlyGuide&&guideCore.guideIdentity(liveOnlyGuide.selection)===guideCore.guideIdentity(selection))return true;
  // Live data proves the current hero and mode, but cannot own saved progress.
  const {compactBounds,hexWindows,skillWidget,jungleWidget,opacity}=state.guide||{};
  liveOnlyGuide={...guideCore.selectGuide(null,selection),compactBounds,hexWindows,skillWidget,jungleWidget,opacity,liveOnly:true};
  return true;
 };
 const {createOpponentFocusTracker}=await import('../src/core/opponent-focus.mjs');const opponentFocus=createOpponentFocusTracker({newToken:require('node:crypto').randomUUID});
 let appliedGuideSelection=null,manualGuideReference=null,detachedGuideSelection=false;
 const guideConfirmedSlots=()=>latestClient.connected&&latestClient.phase==='ChampSelect'&&latestClient.session&&Array.isArray(state.draft?.slots)?confirmedClientDraft(state.draft.slots,latestClient.session,data.champions).slots:null;
 const guideRosterKey=slots=>slots?JSON.stringify(slots.map(slot=>[slot.role,slot.champion||null])):null;
 const guideManualRole=cell=>{if(!Number.isInteger(cell))return null;return state.draft?.slots?.find(slot=>slot.manualPosition&&slot.clientCellId===cell)?.role||(state.draft?.playerPosition?.cellId===cell?state.draft.playerPosition.role:null)||null;};
 const guideSnapshot=(gameId,selection,previous=null)=>{const cellId=latestClient.session?.localPlayerCellId??previous?.cellId,own=gameId&&latestClient.connected&&publicClientGameId(latestClient)===gameId?actualGuideSelection():null;return {gameId,selection:structuredClone(selection),choiceToken:state.draft?.catalogChoice?.token||null,planId:state.draft?.creativePlan?.id||null,cellId,manualRole:guideManualRole(cellId),ownRole:own?.positionKnown?own.role:previous?.ownRole||null,ownId:own?.id||previous?.ownId||null,ownMode:own?.mode||previous?.ownMode||null};};
 const rememberAppliedGuide=(gameId,selection,source)=>{appliedGuideSelection={...guideSnapshot(gameId,selection),source:requireBuildSource(source)};manualGuideReference=null;detachedGuideSelection=false;};
 const currentGuideSelection=()=>{
  if(manualGuideReference&&!manualGuideReference.gameId){if(publicClientGameId(latestClient)){manualGuideReference=null;detachedGuideSelection=true;}else if(latestClient.connected&&!['ChampSelect','GameStart','InProgress','Reconnect'].includes(latestClient.phase))manualGuideReference=null;else return null;}
  if(!publicClientGameId(latestClient))return null;
  if(manualGuideReference?.gameId&&manualGuideReference.gameId!==publicClientGameId(latestClient)){manualGuideReference=null;detachedGuideSelection=true;}
  const own=actualGuideSelection();if(!own)return null;
  // A public hero pairing identifies an optional recipe, never the player's
  // chosen configuration. Only an explicitly applied/reference selection may
  // carry that recipe identity into the active guide.
  delete own.comboId;
  if(manualGuideReference?.gameId===publicClientGameId(latestClient)){
   const reference=manualGuideReference,chosen=reference.selection,confirmed=guideConfirmedSlots(),manualRole=guideManualRole(reference.cellId),entry=[...(data.catalog?.duos||[]),...(data.catalog?.trios||[])].find(row=>row.id===chosen.comboId),members=chosen.creativePlan?.members||comboMembers(entry);
   if(!reference.ownId){reference.ownId=own.id;reference.ownMode=own.mode;if(own.positionKnown)reference.ownRole=own.role;reference.manualRole=manualRole;}
   if(!reference.manualRole&&!reference.ownRole&&own.positionKnown){reference.ownRole=own.role;reference.manualRole=manualRole;}
   if(confirmed&&reference.referenceRoster===null)reference.referenceRoster=guideRosterKey(confirmed);
   const baselineRole=reference.manualRole||reference.ownRole,roleChanged=baselineRole&&(manualRole?manualRole!==baselineRole:own.positionKnown&&own.role!==baselineRole);
   const conflict=members.length&&confirmed&&!catalogChoiceCompatible({members},confirmed),changed=own.id!==reference.ownId||own.mode!==reference.ownMode||reference.choiceToken!==(state.draft?.catalogChoice?.token||null)||reference.planId!==(state.draft?.creativePlan?.id||null)||roleChanged||conflict&&guideRosterKey(confirmed)!==reference.referenceRoster;
   if(!changed)return {...own,...chosen,name:data.champions.find(c=>c.id===chosen.id)?.name,comboKnown:false};
   manualGuideReference=null;detachedGuideSelection=true;
  }
  // A clicked reference lane may belong to an ally. Keep the configuration
  // actually applied by this player without moving anyone's public position.
  if(appliedGuideSelection?.gameId===publicClientGameId(latestClient)&&appliedGuideSelection.selection.id===own.id&&appliedGuideSelection.selection.mode===own.mode){
   const chosen=appliedGuideSelection.selection,entry=[...(data.catalog?.duos||[]),...(data.catalog?.trios||[])].find(row=>row.id===chosen.comboId),members=chosen.creativePlan?.members||comboMembers(entry);
   const confirmed=guideConfirmedSlots(),manualRole=guideManualRole(appliedGuideSelection.cellId),baselineRole=appliedGuideSelection.manualRole||appliedGuideSelection.ownRole||chosen.role;
   const roleChanged=manualRole&&manualRole!==baselineRole||!manualRole&&appliedGuideSelection.manualRole&&own.positionKnown&&own.role!==appliedGuideSelection.manualRole;
   const conflict=members.length&&confirmed&&!catalogChoiceCompatible({members},confirmed),changed=appliedGuideSelection.choiceToken!==(state.draft?.catalogChoice?.token||null)||appliedGuideSelection.planId!==(state.draft?.creativePlan?.id||null)||roleChanged||conflict;
   if(!changed)return {...own,...chosen,name:data.champions.find(c=>c.id===own.id)?.name,comboKnown:false};
   appliedGuideSelection=null;
  }
  const prepared=state.guide?.selection,gameId=publicClientGameId(latestClient),preparedMatchesGame=!gameId||!state.guide?.match?.gameId||gameId===String(state.guide.match.gameId);if(!own.positionKnown){const bound=latestClient.phase==='ChampSelect'&&state.draft?.slots.find(s=>s.champion===own.id&&s.clientCellId===latestClient.session?.localPlayerCellId);if(bound)own.role=bound.role;else if(state.draft?.scope==='solo'&&state.draft.soloRole)own.role=state.draft.soloRole;else if(preparedMatchesGame&&prepared?.id===own.id&&prepared.mode===own.mode)own.role=prepared.role;}
  const draftSlots=state.draft?.slots||[],observedSlots=latestClient.session&&draftSlots.length===5?recommendationCore.mergeClientSession(draftSlots,latestClient.session,data.champions,{autoArrange:state.preferences.autoArrange!==false,autoParty:state.preferences.autoParty!==false,party:latestClient.party,partyCount:partyRangeCount(state.draft),partyRangeMode:partyRangeMode(state.draft?.partyRangeMode),roleOrder:rankedClientRoles(data)}).slots:draftSlots;
  const choice=state.draft?.catalogChoice,found=own.mode==='rift'?recommendationCore.currentCombo(observedSlots,own.id,own.role,data.catalogInfo?.status,null,state.draft?.creativePlan,{patch:data.patch,catalogChoice:choice}):null,combo=choice&&found?.id!==choice.id?null:found;
  const prior=state.guide?.selection,same=prior&&guideCore.guideIdentity(prior)===guideCore.guideIdentity(own),stalePlan=!!prior?.creativePlan&&!recommendationCore.automaticCreativePlan(prior.creativePlan,data.catalogInfo?.status,data.patch),comboKnown=!!choice||!!combo||stalePlan||own.mode!=='rift'||!!(gameId&&state.guide?.match?.gameId&&gameId!==String(state.guide.match.gameId))||recommendationCore.comboContextKnown(observedSlots,own.id,own.role,same?prior.comboId:null,same?prior.creativePlan:null);
  // A restart loses the in-memory application receipt. A complete saved
  // configuration bound to this same game and explicit plan is still a real
  // player choice; an inferred public pairing alone cannot restore one.
  const boundChoice=same&&own.mode==='rift'&&prior.loadoutId&&prior.comboId===combo?.id&&String(state.guide?.match?.gameId||'')===gameId&&(choice?.id===prior.comboId||state.draft?.creativePlan?.id===prior.comboId)&&storedPreparation(state.preparations,prior);
  if(boundChoice)return {...own,...prior,name:data.champions.find(c=>c.id===own.id)?.name,comboKnown:false};
  const context={id:own.id,role:own.role,mode:own.mode};
  const remembered=storedPreparation(state.preparations,context),previousSameHeroRole=prior&&guideCore.guideIdentity(prior)===guideCore.guideIdentity(own);
  const fresh=!remembered&&!previousSameHeroRole&&own.mode==='rift';
  return {coreIndex:0,conditions:[],...(fresh?{coreAuto:true}:{}),...remembered,...own,name:data.champions.find(c=>c.id===own.id)?.name,comboKnown};
 };
 const actualGuideSelection=()=>{
  const gameId=publicClientGameId(latestClient);if(!gameId)return null;
  const tracked=currentGame.current(latestClient,latestLive,data.champions,[]);if(!tracked)return null;
  const session=latestClient.phase==='ChampSelect'?latestClient.session:null,sameDraft=state.draft?.clientGameId===gameId,position=sameDraft?state.draft?.playerPosition:null,cell=session?.localPlayerCellId??(manualGuideReference?.gameId===gameId?manualGuideReference.cellId:undefined)??(appliedGuideSelection?.gameId===gameId?appliedGuideSelection.cellId:undefined)??position?.cellId;
  const formal=session?guideCore.currentPlayerSelection(session,data.champions,[]):null;
  if(latestClient.phase==='ChampSelect'&&!formal)return null;
  const id=formal?.id||tracked.id,manual=Number.isInteger(cell)&&(session||sameDraft)?state.draft?.slots?.find(slot=>slot.manualPosition&&slot.clientCellId===cell&&slot.champion===id&&(!position||position.cellId!==cell||position.role===slot.role)):null;
  const liveRole=!session&&latestLive?.available&&latestLive.champion===id&&Number.isFinite(latestLive.at)&&Date.now()>=latestLive.at&&Date.now()-latestLive.at<=12000&&['top','jungle','mid','bottom','support'].includes(latestLive.position)?latestLive.position:null;
  const role=manual?.role||formal?.role&&formal.positionKnown&&formal.role||!session&&tracked.formalRole||liveRole,own={...tracked,id,role:role||tracked.role,positionKnown:!!role,...(session?{formalRole:formal.positionKnown?formal.role:undefined}:{})};
  const confirmed=guideConfirmedSlots(),choice=state.draft?.catalogChoice,found=confirmed&&own.mode==='rift'?recommendationCore.currentCombo(confirmed,own.id,own.role,data.catalogInfo?.status,null,state.draft?.creativePlan,{patch:data.patch,catalogChoice:choice}):null,combo=choice&&found?.id!==choice.id?null:found;
  return {...own,comboKnown:!!choice||!!combo,...(combo?{comboId:combo.id}:{})};
 };
 const setGuideState=async(next,base,hexContext,explicitSelection=false,strictBase=false,contextGuard=null,referenceGameId=undefined,clearDetached=false)=>{
  const editPhase=latestClient.phase;
  const progressOwnerAtEdit=state.guide?.progressGameUnknown?null:state.guide?.progressGameId||state.guide?.match?.gameId||null;
  const editContext={connected:latestClient.connected,phase:latestClient.phase,gameId:publicClientGameId(latestClient),cell:latestClient.session?.localPlayerCellId,priorGame:!latestClient.connected?base?.match?.gameId||null:null};
  const valid=guideCore.validateGuideState(next),previous=base?guideCore.validateGuideState(base):null;if(valid)valid.completedItems=guideCore.createGuideModel(data,valid).completedItems;
  const edited=!!(explicitSelection&&valid&&(!previous||!isDeepStrictEqual(previous.selection,valid.selection)));
  const progressBefore=previous||(explicitSelection==='open'?guideCore.validateGuideState(state.guide):null);
  const progressEdited=!!(progressBefore&&valid&&!isDeepStrictEqual(guideCore.guideProgressSnapshot(progressBefore),guideCore.guideProgressSnapshot(valid)));
  const manualProgress=progressEdited&&(explicitSelection===true||explicitSelection==='open'&&!editContext.gameId||!contextGuard);
  if((edited||manualProgress)&&!contextGuard){
   const {connected,phase,gameId,cell,priorGame}=editContext;referenceGameId=gameId||priorGame||null;
   contextGuard=()=>{const now=publicClientGameId(latestClient);if(gameId){if(base?.match?.gameId&&base.match.gameId!==gameId)return false;if(!latestClient.connected)return true;return now===gameId&&(phase!=='ChampSelect'||latestClient.phase!=='ChampSelect'||latestClient.session?.localPlayerCellId===cell);}if(connected)return latestClient.connected&&latestClient.phase===phase&&!now&&(phase!=='ChampSelect'||latestClient.session?.localPlayerCellId===cell);return !latestClient.connected||!!priorGame&&now===priorGame;};
  }
  if(edited)selectionWriteRevision++;
  await saveCurrentState(current=>{
   let accepted=valid;
   if(contextGuard&&!contextGuard()||strictBase&&(!isDeepStrictEqual(guideCore.validateGuideState(current.guide)?.selection||null,previous?.selection||null)||current.guide?.match?.gameId!==previous?.match?.gameId))throw Object.assign(Error('指引或选人已变化，请重新确认'),{code:'GUIDE_CONTEXT_CHANGED'});
   if(explicitSelection==='open'&&!editContext.gameId){
    const progressContext=guide=>guide?{progress:guideCore.guideProgressSnapshot(guide),gameId:guide.match?.gameId||null,owner:guide.progressGameId||null,unknown:guide.progressGameUnknown===true}:null;
    if(!isDeepStrictEqual(progressContext(current.guide),progressContext(progressBefore)))throw Object.assign(Error('本局进度已变化，请同步后重新打开'),{code:'GUIDE_CONTEXT_CHANGED'});
   }
   if(previous){
    if(!valid||!current.guide||guideCore.guideIdentity(current.guide.selection)!==guideCore.guideIdentity(previous.selection)||current.guide.match?.gameId!==previous.match?.gameId)throw Object.assign(Error('本局指引已变化，请核对后重新操作'),{code:'GUIDE_CONTEXT_CHANGED'});
    const message='指引设置同时发生变化，请核对后重新操作',selection=guideCore.validateGuideSelection(current.guide.selection);
    accepted=mergeSavedFields(current.guide,{...previous,selection},{...valid,selection},message);
    accepted.selection=mergeSavedFields(selection,previous.selection,valid.selection,message);
   }
   if(manualProgress){
    const gameId=editContext.gameId;
    // An edit during a missing-id interval cannot safely be attributed to a
    // cached match id. Never promote mixed progress to a newly observed game.
    if(gameId){
     const oldOwner=progressBefore?.progressGameId||progressBefore?.match?.gameId,currentOwner=current.guide?.progressGameId||current.guide?.match?.gameId;
     if(progressBefore?.progressGameUnknown||current.guide?.progressGameUnknown||oldOwner&&oldOwner!==gameId||currentOwner&&currentOwner!==gameId)throw Object.assign(Error('指引进度所属对局尚未确认，请同步后重试'),{code:'GUIDE_CONTEXT_CHANGED'});
     accepted={...accepted,progressGameId:gameId};delete accepted.progressGameUnknown;
    }else {
     const knownProgress=guide=>!!(guide&&!guide.progressGameUnknown&&(guide.progressGameId||guide.match?.gameId)&&guideCore.hasGuideProgress(guide));
     if(knownProgress(progressBefore)||knownProgress(current.guide))throw Object.assign(Error('本局进度暂无法确认，请同步客户端后再修改'),{code:'GUIDE_CONTEXT_CHANGED'});
     accepted={...accepted,progressGameUnknown:true};delete accepted.progressGameId;
    }
   }
   if(accepted?.selection.mode==='hex'){
    const record=hexGuideRecord(accepted.selection,hexContext);accepted={...accepted,selection:hexRoundSelection(accepted.selection,record)};guideHexContext=record?.context||null;
   }else guideHexContext=null;
   // A selection made while the active game has no verified id cannot assign
   // existing progress to a later id, even if reconciliation backfills it.
   if(edited&&!progressEdited&&referenceGameId===null&&['ChampSelect','GameStart','InProgress','Reconnect'].includes(editPhase)){
    if(current.guide?.progressGameUnknown||!progressOwnerAtEdit){accepted={...accepted,progressGameUnknown:true};delete accepted.progressGameId;}
    else {accepted={...accepted,progressGameId:progressOwnerAtEdit};delete accepted.progressGameUnknown;}
   }
   return {...current,guide:accepted,preparations:accepted?upsertPreparation(current.preparations,accepted.selection):current.preparations};
  },undefined,()=>{
   if(clearDetached)detachedGuideSelection=false;
   if(!edited||!state.guide?.selection)return;
   const gameId=referenceGameId!==undefined?referenceGameId:publicClientGameId(latestClient)||(!latestClient.connected?state.guide.match?.gameId:null)||null,previous=manualGuideReference?.gameId===gameId?manualGuideReference:null;
   const detached=!!contextGuard&&!contextGuard()&&(latestClient.connected||!gameId);
   if(!gameId&&latestClient.connected&&!['ChampSelect','GameStart','InProgress','Reconnect'].includes(latestClient.phase)){manualGuideReference=null;detachedGuideSelection=detached;return;}
   manualGuideReference=guideSnapshot(gameId,state.guide.selection,previous);manualGuideReference.referenceRoster=guideRosterKey(guideConfirmedSlots());detachedGuideSelection=detached;
  });
  const revision=++guideRevision;for(const window of appWindows())window.webContents.send('guide-selection',state.guide?.selection||null,{revision});
 };
 const syncHexGuide=binding=>{
  // Round notes are ephemeral. Join the same serialization queue as config
  // writes, but never make accepting a note depend on a settings disk write.
  // Project the guide that exists when the queue runs, not a captured guide.
  saveTask=saveTask.catch(()=>{}).then(()=>{
   if(state.guide?.selection.mode!=='hex')return;
   if(binding&&guideHexContext===binding.from&&state.guide.selection.id===binding.hero)guideHexContext=binding.to;
   const record=hexGuideRecord(state.guide.selection),projected=hexRoundSelection(state.guide.selection,record);
   if(JSON.stringify(projected)===JSON.stringify(state.guide.selection))return;
   guideHexContext=record?.context||null;state={...state,guide:{...state.guide,selection:projected}};
   const revision=++guideRevision;for(const window of appWindows())window.webContents.send('guide-selection',state.guide.selection,{revision});guide.publish();
  });return saveTask;
 };
 guard('hex-round',async value=>{
  if(!value||value.operation==='snapshot')return hexRounds.snapshot();
  if(value.operation==='select')hexRounds.select(value.hero,data);else hexRounds.change(value,data);
  publishHexRound();await syncHexGuide();hexScanner?.syncHud?.().catch(()=>{});return hexRounds.snapshot();
 });
 const observeHexRound=async()=>{
  const own=currentGame.current(latestClient,latestLive,data.champions,state.draft?.slots||[]),before=hexRounds.snapshot().revision;
  hexRounds.observe({connected:latestClient.connected,phase:latestClient.phase,mode:latestClient.mode?.id||own?.mode,gameId:publicClientGameId(latestClient),hero:own?.id},data);
  if(typeof syncHexScannerContext==='function')syncHexScannerContext();
  if(hexRounds.snapshot().revision!==before){publishHexRound();await syncHexGuide();}
 };
 const reconcileKnownGuide=(value,options)=>{
  if(!value)return guideCore.reconcileGuide(value,options);
  if(value.progressGameId&&value.progressGameUnknown!==true){
   if(!options.gameId)return {guide:value,reset:false,changed:false};
   if(String(options.gameId)===value.progressGameId){const match={...value.match,gameId:value.progressGameId,phase:options.phase,...(['InProgress','Reconnect'].includes(options.phase)?{entered:true}:{})};delete match.gameTime;const basis={...value,match};delete basis.progressGameId;const result=guideCore.reconcileGuide(basis,options);return {...result,changed:true};}
   const result=guideCore.reconcileGuide(guideCore.clearUnknownGuideProgress(value),options);return {...result,reset:true,changed:true};
  }
  const unknown=value.progressGameUnknown===true||!!(detachedGuideSelection&&!value.match?.gameId)||!!(manualGuideReference&&!manualGuideReference.gameId&&!value.match?.gameId);
  if(!unknown)return guideCore.reconcileGuide(value,options);
  // Do not infer a new game from a phase transition when progress has no
  // proven owner. Persist that uncertainty through restarts and later polls.
  if(!options.gameId)return {guide:{...value,progressGameUnknown:true},reset:false,changed:value.progressGameUnknown!==true};
  const result=guideCore.reconcileGuide(guideCore.clearUnknownGuideProgress(value),options);
  return {...result,reset:true,changed:true};
 };
 const guideSelectionChanged=(before,after)=>{
  const selection=guide=>guide?.selection?guideCore.validateGuideSelection(guide.selection):null;
  return !isDeepStrictEqual(selection(before),selection(after));
 };
 const prepareCurrentGuide=async({matchingOnly=false}={})=>{
  const own=currentGuideSelection(),previous=state.guide;
  // An ordinary preference save can refresh this hero's role/configuration,
  // but is not a request to replace a deliberately opened manual reference.
  if(!own||own.mode==='hex'&&!isCurrentHexData(data)&&!isReadableHexData(data)||matchingOnly&&previous&&(previous.selection.id!==own.id||previous.selection.mode!==own.mode))return false;
  if(detachedGuideSelection||previous?.progressGameUnknown||previous?.progressGameId||!previous||guideCore.guideIdentity(previous.selection)!==guideCore.guideIdentity(own)||own.comboKnown&&(previous.selection.comboId||'')!==(own.comboId||'')){
   const gameId=publicClientGameId(latestClient),oldGame=previous?.match?.gameId;
   let basis=previous;
   if(previous&&(previous.progressGameUnknown||previous.progressGameId||detachedGuideSelection&&!oldGame)){if(!gameId)return false;basis=reconcileKnownGuide(previous,{phase:latestClient.phase,gameId}).guide;}
   else if(gameId&&oldGame&&gameId!==oldGame){const reconciled=guideCore.reconcileGuide(previous,{phase:latestClient.phase,gameId});if(!reconciled.reset)return false;basis=reconciled.guide;}
   const next=guideCore.selectGuide(basis,own);if(latestClient.connected)next.match={phase:latestClient.phase,...(gameId?{gameId}:{})};
   try{await setGuideState(next,previous,undefined,false,true,()=>publicClientGameId(latestClient)===gameId,undefined,true);}catch(error){if(error.code==='GUIDE_CONTEXT_CHANGED')return false;throw error;}
  }return true;
 };
 const publicEnemyIds=()=>latestClient.connected&&latestClient.phase==='ChampSelect'&&Array.isArray(latestClient.session?.theirTeam)?latestClient.session.theirTeam.map(p=>data.champions.find(c=>c.key===p.championId)?.id).filter(Boolean):undefined;
 const publishOpponentContext=()=>{const focus=opponentFocus.snapshot();latestClient={...latestClient,selectionContext:focus.selectionContext,opponentFocus:focus.focus,opponentFocusNotice:focus.notice};return focus;};
 const observeOpponentContext=()=>{opponentFocus.observe({connected:latestClient.connected,phase:latestClient.phase,gameId:publicClientGameId(latestClient),selection:actualGuideSelection(),enemyIds:publicEnemyIds()});return publishOpponentContext();};
 const bindPendingOpponent=async()=>{const binding=opponentFocus.binding(),own=currentGuideSelection(),previous=state.guide;if(!binding||!own||guideCore.guideIdentity(own)!==guideCore.guideIdentity(binding))return false;try{const basis=reconcileKnownGuide(previous,{phase:latestClient.phase,gameId:binding.gameId}).guide;await setGuideState(guideCore.prepareGuideOpponent(basis,own,binding.opponentId,binding),previous,undefined,false,true,()=>latestClient.connected&&latestClient.phase==='ChampSelect'&&publicClientGameId(latestClient)===binding.gameId&&isDeepStrictEqual(opponentFocus.binding(),binding));}catch(error){if(error.code==='GUIDE_CONTEXT_CHANGED')return false;throw error;}opponentFocus.confirm(binding);publishOpponentContext();return true;};
 const refreshPreparedBuild=()=>{
  const s=state.guide?.selection;if(!s||!['rift','hex'].includes(s.mode)||state.preferences.autoCheck===false)return;
  const role=s.mode==='hex'?'hex':s.role,key=guideRefreshKey(s),ref=s.mode==='hex'?data.hexBuilds?.[s.id]:data.builds?.[s.id+':'+s.role];
  if(isFreshBuildReference(ref,data.patch,s.mode)||guideRefresh.get(key)?.pending||Date.now()-(guideRefresh.get(key)?.attemptedAt||0)<3600000)return;
  guideRefresh.set(key,{pending:true,attemptedAt:Date.now()});guide.publish();
  refreshBuild(s.id,role).then(()=>guideRefresh.set(key,{pending:false,attemptedAt:Date.now()})).catch(error=>guideRefresh.set(key,{pending:false,attemptedAt:Date.now(),error:error.message})).finally(()=>guide.publish());
 };
 afterBaseChange=()=>{
  refreshPreparedBuild();
  hexRankingsCache.check({force:true}).catch(()=>null);
  hexItemsFeedSync.check({force:true}).catch(()=>null);
  communityRadarFeedSync.check({force:true}).catch(()=>null);
  pairsFeedSync.check({force:true}).catch(()=>null);
  extraBuildsFeedSync.check({force:true}).catch(()=>null);
  abilitiesFeedSync.check({force:true}).catch(()=>null);
 };
 const resetHexGuideRound=(current,expected)=>{
  const record=hexGuideRecord(current?.selection);if(!record)return;
  if(expected?.context!==record.context||expected?.revision!==record.revision)throw Error('本局强化记录已变化，请按当前页面重试');
  const next=hexRounds.reset(expected);publishHexRound();syncHexGuide({from:record.context,to:next.context,hero:record.hero}).catch(error=>diagnostic('hex guide projection unavailable: '+error.message));return next.context;
 };
 const activeHexLive=()=>state.preferences?.autoLive===false?null:clientPlaying()&&latestLive?.available?latestLive:
  !clientPlaying()&&!publicClientGameId(latestClient)&&observedGuideLive?.available?observedGuideLive:null;
 const resolveActiveHexHero=(heroOverride=null)=>{
  if(heroOverride&&data.champions.some(c=>c.id===heroOverride))return heroOverride;
  const liveHero=activeHexLive()?.champion;
  const selHero=liveOnlyGuide?.selection?.id||actualGuideSelection()?.id||state.guide?.selection?.id||null;
  const snap=hexRounds.snapshot();
  return liveHero||selHero||snap.live?.hero||snap.manual?.hero||null;
 };
 const addHexOwnedAugment=async(id,heroOverride=null)=>{
  const hero=resolveActiveHexHero(heroOverride);if(!hero)return false;
  const snap=hexRounds.snapshot();
  let rec=snap.live?.hero===hero?snap.live:snap.manual?.hero===hero?snap.manual:null;
  if(!rec){hexRounds.select(hero,data);rec=hexRounds.snapshot().manual;}
  if(!rec.owned.includes(id))hexRounds.change({...rec,operation:'own',id},data);
  const cur=hexRounds.snapshot(),activeRec=cur.live?.context===rec.context?cur.live:cur.manual;
  if(activeRec?.options?.length)hexRounds.change({...activeRec,operation:'clear'},data);
  publishHexRound();await syncHexGuide();return true;
 };
 const removeHexOwnedAugments=async(hero,onlyId)=>{
  let record=hexRoundForHero(hexRounds.snapshot(),hero);
  if(!record)return;
  for(const id of [...record.owned]){
   if(onlyId!==undefined&&id!==onlyId)continue;
   if(!record)break;
   const next=hexRounds.change({...record,operation:'remove',id},data);
   record=hexRoundForHero(next,hero);
  }
  publishHexRound();
  await syncHexGuide();
 };
 const syncHexScannerContext=()=>{
  if(!hexScanner)return;
  const gameId=publicClientGameId(latestClient);
  const own=currentGame.current(latestClient,latestLive,data.champions,state.draft?.slots||[]);
  const activeLive=activeHexLive();
  const hero=activeLive?.champion||own?.id||(!gameId?resolveActiveHexHero():null);
  const snap=hexRounds.snapshot();
  const mode=activeLive?.mode||latestClient.mode?.id||own?.mode||actualGuideSelection()?.mode||(snap.live?.hero?'hex':null);
  // With elevated WeGame and disconnected LCU, Live Client can report Mayhem as ARAM/map 12.
  // Passive OCR only triggers when at least two aligned augment titles appear.
  const maybeMayhemMap=!mode&&!latestClient.connected&&activeLive?.mapId===12;
  const inPlay=['GameStart','InProgress','Reconnect'].includes(latestClient.phase)||!!activeLive||observedGuideActive===true;
  const inHexGame=(mode==='hex'||maybeMayhemMap)&&inPlay&&(!gameId||!!hero);
  const foreground=!!(observedWindows?.game&&!observedWindows.game.minimized&&observedWindows.game.foreground);
  hexScanner.setContext({active:inHexGame,foreground,gameId,hero});
 };
 const syncScannedHexOffers=async(result)=>{
  if(!result?.hero||!Array.isArray(result.slots)||result.gameId&&result.gameId!==publicClientGameId(latestClient))return;
  const ids=result.slots.map(s=>s?.id).filter(id=>Number.isSafeInteger(id)&&id>0).slice(0,3);
  if(!ids.length)return;
  hexRounds.replaceOptions(result.hero,ids,data);
  publishHexRound();await syncHexGuide();
 };
 const triggerHexScan=async(opts={})=>{
  if(!hexScanner)return null;
  const hero=resolveActiveHexHero(opts.hero);
  const snap=hexRounds.snapshot();
  const rec=snap.live?.hero===hero?snap.live:snap.manual?.hero===hero?snap.manual:null;
  return hexScanner.scan({hero,owned:rec?.owned||[],imagePath:opts.imagePath||null,diagnosticOnly:opts.diagnosticOnly===true,show:opts.show!==false});
 };
 guide=require('./guide-window.cjs')({root,getState:()=>liveOnlyGuide||state.guide,getModel:getGuideModel,getGameId:()=>observedGuideActive&&!clientPlaying()?null:publicClientGameId(latestClient),isQuitting:()=>quitting,diagnostic,
  currentSelection:()=>liveOnlyGuide?.selection||actualGuideSelection(),prepareCurrent:()=>!!liveOnlyGuide||prepareCurrentGuide(),
  setState:(next,base,...args)=>{
   if(!base?.liveOnly)return setGuideState(next,base,...args);
   if(base===liveOnlyGuide)liveOnlyGuide={...guideCore.validateGuideState(next),liveOnly:true};
  },resetHexRound:resetHexGuideRound,getReference:(kind,id,mode)=>gameReference(data,kind,id,mode),referenceRevision:getGuideReferenceRevision,getPreferences:()=>state.preferences,setPresentation,adjustPlan:(selection,field,value)=>changeCompanionPlan(data,selection,field,value),
  showHexSource:(id,routeId)=>{pendingBuild=null;pendingMainPage={route:'hex-source',id,routeId};showMainWindow();if(rendererReady){win.webContents.send('main-page',pendingMainPage);pendingMainPage=null;}},
  showMain:selection=>{if(selection)pendingBuild=selection;showMainWindow();if(rendererReady&&pendingBuild){win.webContents.send('open-build',pendingBuild);pendingBuild=null;}}});
 hexScanner=require('./hex-card-scanner.cjs')({
  root,getData:()=>data,getHero:()=>resolveActiveHexHero(),
  getOwned:(hero=resolveActiveHexHero())=>hexRoundForHero(hexRounds.snapshot(),hero)?.owned||[],
  getLiveInventory:(hero=resolveActiveHexHero())=>{
   const live=activeHexLive();
   return live&&live.champion===hero&&hero===resolveActiveHexHero()
    ?{inventory:live.inventory,inventoryKnown:live.inventoryKnown!==false}:null;
  },
  getGameBounds:()=>guide?.getGameBounds?.()||null,isQuitting:()=>quitting,
  onPick:async(id,hero)=>{await addHexOwnedAugment(id,hero);},
  onRemove:(id,hero)=>removeHexOwnedAugments(hero,id),
  onClear:hero=>removeHexOwnedAugments(hero),
  onResult:result=>{if(result?.diagnosticOnly!==true)syncScannedHexOffers(result).catch(()=>{});publishWindows('hex-scan-result',result);},
  diagnostic,
 });
 guard('hex-scan',async value=>triggerHexScan({hero:value?.hero,show:value?.show}));
 guard('hex-scan-file',async(value,{window})=>{
  const selected=await openDialog({title:'选择海克斯三选一截图',properties:['openFile'],filters:[{name:'图片',extensions:['png','jpg','jpeg','webp']}]},window);
  if(selected.canceled||!selected.filePaths?.[0])return null;
  return triggerHexScan({hero:value?.hero,imagePath:selected.filePaths[0],diagnosticOnly:true,show:true});
 },true);
 diagnostic(`loaded data ${data.version}`);
 session.defaultSession.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
 const placement=await import('../src/core/window-placement.mjs');
 companion=require('./client-companion.cjs')({root,getWindow:()=>win,showMain:showMainWindow,getClient:()=>latestClient,getPreferences:()=>state.preferences,savePlacement:patch=>saveCurrentState(current=>{const preferences={...current.preferences};for(const [key,value] of Object.entries(patch)){if(value===undefined)delete preferences[key];else preferences[key]=value;}return {...current,preferences};}),placement,diagnostic});
 let postgameOwner=null,postgameTransport=null;
 const {createPostGameLifecycle}=await import('../services/post-game-lifecycle.mjs');
 postgame=require('./postgame-window.cjs')({root,diagnostic,isStreamer:()=>state.preferences?.ongoing?.streamer===true,onDismiss:gameId=>postgameLifecycle?.dismiss(gameId),onOpenHistory:gameId=>{
  pendingMainPage={route:'history',gameId};showMainWindow();
  if(rendererReady&&pendingMainPage){win.webContents.send('main-page',pendingMainPage);pendingMainPage=null;}
 }});
 postgameLifecycle=createPostGameLifecycle({
  current:()=>({connected:!quitting&&!cleaningUp&&latestClient.connected,phase:latestClient.phase,game:latestClient.game,gameId:publicClientGameId(latestClient),account:postgameOwner?JSON.stringify(postgameOwner):'',transport:helper.transportCurrent(latestHistoryTransport)?latestHistoryTransport:null,enabled:state.preferences.postGamePopup!==false}),
  read:context=>helper.postGame(JSON.parse(context.account),context.game,context.transport),hide:()=>postgame.reset(),
  show:report=>{for(const team of report.teams)for(const player of team.players){const champion=data.champions.find(c=>Number(c.key)===player.championId);player.championKey=champion?.id||'';player.championName=champion?.name||'英雄';}postgame.show(report);}
 });
 // Optional rooms (CHA-31): invited peers share public draft/configuration
 // snapshots over LAN/VPN or their own trusted relay. Never logs credentials.
 const {createRoomService}=await import('../services/room.mjs');
 const {sanitizeNick}=await import('../src/core/room.mjs');
 const {initialRelayUrl}=await import('../src/core/room-relay.mjs');
 const {deriveAutoRoom,autoRoomNick,autoRoomDecision,decorateAutoRoom,AUTO_ROOM_PHASES,AUTO_RETRY_MS}=await import('../src/core/room-auto.mjs');
 const {createBallotRoundObserver}=await import('../src/core/room-ballot.mjs');
 const ballotRoundChanged=createBallotRoundObserver();
 let roomNickInUse='',roomNickSourceRank=0,roomActionRevision=0;
 let roomSessionGen=0;
 let enablingRoomReconnect=null;
 const pendingRoomSwitchOff=new Set();
 const trackRoomSwitchOff=task=>{
  pendingRoomSwitchOff.add(task);
  const finished=()=>pendingRoomSwitchOff.delete(task);
  task.then(finished,finished);
 };
 observeRoomPreferences=(previous,next)=>{
  if(previous.roomAuto===true&&next.roomAuto===false||previous.autoSync!==false&&next.autoSync===false){
   roomActionRevision++;
  }
 };
 // Automatic party room (CHA-71): the lobby identifier the current auto room
 // was derived from, plus the state needed to decide when to stop. Manual
 // rooms never set roomAutoKey and are never touched by the poll below.
 let roomAutoKey=null,roomAutoCode=null,roomAutoPin=null,roomAutoBlockedKey=null,roomAutoCancelledKey=null,roomAutoFailedKey=null,roomAutoFailedUntil=0,roomAutoError='',roomAutoGoneSince=null,roomAutoOfflineSince=null,roomAutoTask=Promise.resolve(),roomAutoRunning=false,roomAutoRequested=false;
 let roomBallot=null,roomPublicShare=null,ballotRoom='',roomBallotRound=0;
 const clearRoomBallot=()=>{roomBallotRound++;roomBallot=null;roomService?.clearBallot();};
 const decorateRoom=snapshot=>{const identity=snapshot?.mode==='idle'?'':snapshot?.room||'';if(identity!==ballotRoom){roomBallot=null;roomPublicShare=null;ballotRoom=identity;}const decorated=decorateAutoRoom(snapshot,{auto:!!roomAutoKey&&!!roomAutoPin,pin:roomAutoPin,error:roomAutoError,retryAt:roomAutoFailedUntil||null});return snapshot&&snapshot.mode!=='idle'?{...decorated,sessionGen:roomSessionGen}:decorated;};
 // The sandboxed renderer never needs the lobby identifier or the raw identity
 // used as the room nickname: only this process derives the room from them.
 const forRenderer=client=>{if(!client)return client;const {own,party,...rest}=client,{key,...cleanParty}=party||{};return {...rest,...(showGameDisplay(client)?{gameDisplay:'fullscreen',...(gameDisplaySaving?{gameDisplayPending:true}:{})}:{}),...(own?.riotId?{playerName:own.riotId}:{}),...(party?{party:cleanParty}:{})};};
 // Closing the auto room always clears the whole auto state, so a later
 // re-enable starts clean instead of inheriting a stale failure or pin. The
 // cancelled key lets an in-flight handshake tell a local close apart from a
 // relay failure instead of reporting "已离开房间" as a connection error.
 const closeAutoRoom=reason=>{
  if(!roomAutoKey)return false;
  roomSessionGen++;
  roomAutoCancelledKey=roomAutoKey;
  // A room the user created by hand inside the claim window is not ours to close.
  const snapshot=roomService?.snapshot();
  if(!snapshot||snapshot.mode==='idle'||snapshot.room===roomAutoCode)try{roomService?.leave();}catch{}
  roomAutoKey=null;roomAutoCode=null;roomAutoPin=null;roomAutoError='';roomAutoFailedKey=null;roomAutoFailedUntil=0;
  diagnostic(`auto room left (${reason})`);
  return true;
 };
 // Either switch (or an imported backup) can revoke the feature; the room has
 // to go even when the poll that would notice is switched off.
 const closeAutoRoomIfRevoked=()=>{
  if(state.preferences.roomAuto===true&&state.preferences.autoSync!==false)return false;
  const had=closeAutoRoom('preference'),hadError=!!roomAutoError;
  roomAutoError='';roomAutoFailedKey=null;roomAutoFailedUntil=0;
  // The panel may still hold the previous snapshot; the promise it shows
  // ("稍后会自动重试") is void once the switch is off.
  if(had||hadError)publishWindows('room-update',decorateRoom(roomService?roomService.snapshot():{mode:'idle',members:[],transport:'relay'}));
  return true;
 };
 const ensureRoom=wanted=>{
  const name=sanitizeNick(wanted);
  const clean=name&&name!=='队友'?name:autoRoomNick({identity:latestClient?.own,savedNick:state.preferences.roomNick});
  if(roomService&&roomNickInUse===clean)return roomService;
  if(roomService){if(roomService.snapshot().mode!=='idle')throw Error('请先离开房间再修改昵称');roomService.dispose();roomService=null;}
  const detected=sanitizeNick(latestClient?.own?.riotId)||sanitizeNick(latestClient?.own?.summonerName);
  roomNickInUse=clean;roomNickSourceRank=clean===detected?(detected.includes('#')?2:1):0;
  roomService=createRoomService({nick:clean,onUpdate:snapshot=>{publishWindows('room-update',decorateRoom(snapshot));roomUsagePublisher?.sync();},diagnostic});
  return roomService;
 };
 guard('room-status',()=>roomService?decorateRoom(roomService.snapshot()):(roomAutoError?decorateAutoRoom({mode:'idle',members:[],transport:'relay'},{error:roomAutoError,retryAt:roomAutoFailedUntil||null}):null));
 // Manual rooms use the same forced nickname as auto rooms: the detected
 // public game id wins whenever the client provides one, and the typed
 // "我的昵称" is only the fallback for when it does not.
 const forcedRoomNick=wanted=>autoRoomNick({identity:latestClient?.own,savedNick:wanted||state.preferences.roomNick});
 const beginManualRoom=nick=>{
  roomActionRevision++;closeAutoRoom('manual-replacement');
  const service=ensureRoom(forcedRoomNick(nick));
  if(service.snapshot().mode==='idle')roomSessionGen++;
  return service;
 };
 guard('room-host',async nick=>decorateRoom(await beginManualRoom(nick).host()));
 guard('room-join',async(target,nick)=>decorateRoom(await beginManualRoom(nick).join(target||{})));
 guard('room-relay',async(target,nick)=>decorateRoom(await beginManualRoom(nick).relay(target||{})));
 guard('room-leave',()=>{
  const pendingParty=enablingRoomReconnect?.key;
  roomActionRevision++;
  if(!roomAutoKey)roomSessionGen++;
  if(!roomAutoKey&&pendingParty)roomAutoBlockedKey=pendingParty;
  // Leaving by hand must not be undone by the next poll: remember the party
  // this auto room came from until the lobby identifier changes.
  if(roomAutoKey){roomAutoBlockedKey=roomAutoKey;closeAutoRoom('manual');}
  else if(roomService){roomService.leave();roomAutoError='';roomAutoFailedKey=null;roomAutoFailedUntil=0;}
  return roomService?decorateRoom(roomService.snapshot()):null;
 });
 guard('room-publish',share=>{const snapshot=roomService?.snapshot();if(share&&Object.hasOwn(share,'sessionGen')&&share.sessionGen!==roomSessionGen||share?.roomId&&share.roomId!==snapshot?.room)throw Error('房间已切换，本次同步已取消');if(!snapshot||snapshot.mode==='idle')throw Error('尚未创建或加入房间');const {ballot,championUsage,sessionGen,roomId,...publicShare}=share||{};const result=roomUsagePublisher.publish({...publicShare,...(roomBallot?{ballot:roomBallot}:{})});roomPublicShare=publicShare;return decorateRoom(result);});
 guard('room-ballot',async raw=>{
  const service=roomService,initial=service?.snapshot(),round=roomBallotRound;if(!initial||initial.mode==='idle')throw Error('请先连接房间');
  const matchesRoom=snapshot=>!raw?.accepted||
   (!Object.hasOwn(raw,'roomId')||raw.roomId===snapshot?.room)&&
   (!Object.hasOwn(raw,'sessionGen')||raw.sessionGen===roomSessionGen);
  if(!matchesRoom(initial))throw Error('房间或对局已变化，请重新选择候选');
  const {sanitizeRoomBallot,proposalKey,ballotVotes}=await import('../src/core/room.mjs');
  const snapshot=roomService?.snapshot();
  if(service!==roomService||snapshot?.mode==='idle'||snapshot?.room!==initial.room||round!==roomBallotRound||!matchesRoom(snapshot))throw Error('房间或对局已变化，请重新选择候选');
  if(!snapshot.ballots)throw Error('当前中继尚未支持投票，更新中继后重新连接即可使用');
  // Apply key-level intents to the latest state after the await. Two windows
  // voting at once must not replace each other's votes with stale snapshots.
  const previous=roomBallot||snapshot.members.find(m=>m.self)?.share?.ballot;
  const input={version:raw?.version,proposal:raw?.proposal===undefined?previous?.proposal||null:raw.proposal,accepted:raw?.accepted===undefined?previous?.accepted:raw.accepted};
  const proposal=sanitizeRoomBallot({...input,vote:null})?.proposal;
  const keys=new Set(snapshot.members.filter(m=>!m.self&&m.online!==false).map(m=>m.share?.ballot?.proposal).filter(Boolean).map(p=>proposalKey(p)));if(proposal)keys.add(proposalKey(proposal));
  const intents=['toggleVote','addVote'].filter(name=>raw?.[name]!==undefined);
  if(intents.length>1||intents.length&&(raw.votes!==undefined||raw.vote!==undefined))throw Error('投票操作格式不正确');
  let votes=ballotVotes(previous);
  if(intents.length){
   const key=raw[intents[0]],removing=intents[0]==='toggleVote'&&votes.includes(key);
   if(typeof key!=='string'||!/^[A-Za-z0-9:|]{1,260}$/.test(key))throw Error('投票操作格式不正确');
   if(!removing&&!keys.has(key))throw Error('该候选已撤回，请重新选择');
   votes=votes.filter(value=>keys.has(value)&&(!removing||value!==key));
   if(!removing&&!votes.includes(key))votes.push(key);
  }else if(raw?.votes!==undefined||raw?.vote!==undefined){
   const supplied=sanitizeRoomBallot({...input,...(raw.votes!==undefined?{votes:raw.votes}:{vote:raw.vote})});
   if(!supplied)throw Error('阵容候选已变化，请重新选择');
   votes=ballotVotes(supplied);if(votes.some(key=>!keys.has(key)))throw Error('该候选已撤回，请重新选择');
  }else votes=votes.filter(key=>keys.has(key));
  const ballot=sanitizeRoomBallot({...input,votes});
  if(!ballot)throw Error('阵容候选已变化，请重新选择');
  if(votes.length>1&&!snapshot.multiVotes)throw Error('当前中继或房主版本只支持单选投票，请更新后重新连接');
  if(raw?.accepted){
   if(!snapshot.adoptions)throw Error('此中继尚未支持采用状态，已采用的本机方案仍保留');
   const proposal=[ballot.proposal,...snapshot.members.map(m=>m.share?.ballot?.proposal)].find(p=>p&&proposalKey(p)===ballot.accepted.key);
   if(!proposal?.lineup.some(s=>s.role===ballot.accepted.role&&s.champion))throw Error('采用的候选或本人分路已变化，请重新选择');
  }
  const publicShare=roomPublicShare||snapshot.members.find(m=>m.self)?.share||{lineup:[],pick:null,mode:'rift'};
  const result=roomUsagePublisher.publish({...publicShare,ballot});roomBallot=ballot;return decorateRoom(result);
 });
 guard('room-scan',()=>ensureRoom(state.preferences.roomNick).scan());
 guard('room-addresses',()=>{const list=[];for(const [name,items] of Object.entries(os.networkInterfaces()))for(const item of items||[])if(item.family==='IPv4'&&!item.internal)list.push({name,address:item.address});return list;});
 // Runs after each client poll, never inside it: a relay handshake can take
 // seconds and must not delay client-status answers. Only the two stopwatches
 // and the decision table decide; this effect never throws into the poll.
 const observeRoomAuto=client=>{
  // Automatic client observation is what makes an automatic room possible:
  // with sync off there is nothing to follow, so the switch is off too.
  const enabled=state.preferences?.roomAuto===true&&state.preferences?.autoSync!==false;
  if(!enabled){roomAutoError='';roomAutoFailedKey=null;roomAutoFailedUntil=0;}
  const inWindow=!!client?.connected&&AUTO_ROOM_PHASES.includes(client.phase);
  if(inWindow&&Number(client.party?.lobbyCount)>=1&&client.party?.key)roomAutoGoneSince=null;
  else if(inWindow)roomAutoGoneSince=roomAutoGoneSince??Date.now();
  else roomAutoGoneSince=null;
  // "标识变化即解除": seeing a different party lifts a manual-leave block.
  if(roomAutoBlockedKey&&client?.party?.key&&client.party.key!==roomAutoBlockedKey)roomAutoBlockedKey=null;
  if(client?.connected)roomAutoOfflineSince=null;else roomAutoOfflineSince=roomAutoOfflineSince??Date.now();
  const now=Date.now();
  return autoRoomDecision({enabled,connected:!!client?.connected,phase:client?.phase||'',
   lobbyKey:client?.party?.key||null,lobbyCount:Number.isFinite(client?.party?.lobbyCount)?client.party.lobbyCount:null,
   activeAutoKey:roomAutoKey,manualRoomActive:!!(roomService&&roomService.snapshot().mode!=='idle'&&!roomAutoKey),
   blockedKey:roomAutoBlockedKey,failedKey:roomAutoFailedKey,failedRetryAt:roomAutoFailedUntil,
   partyGoneForMs:roomAutoGoneSince===null?null:now-roomAutoGoneSince,
   offlineForMs:roomAutoOfflineSince===null?null:now-roomAutoOfflineSince,now});
 };
 const roomAutoStep=async client=>{
  if(roomAutoKey&&roomService&&roomService.snapshot().mode==='idle'){roomAutoKey=null;roomAutoCode=null;roomAutoPin=null;}
  const decision=observeRoomAuto(client);let renamedShare=null;
  // A room joined with a fallback nick upgrades to the detected game id as
  // soon as one is known: rejoin the same key with the new name. Only a
  // steady connected state may do this, never a backoff, a block, a manual
  // room or a dying room, and only toward a detected name, never away from one.
  if(decision.action==='hold'&&decision.key===roomAutoKey&&decision.reason==='connected'){
   const detected=sanitizeNick(client?.own?.riotId)||sanitizeNick(client?.own?.summonerName);
   const rank=detected?(detected.includes('#')?2:1):0;
   if(detected===roomNickInUse)roomNickSourceRank=Math.max(roomNickSourceRank,rank);
   if(detected&&roomNickInUse!==detected&&rank>roomNickSourceRank){renamedShare={ballot:roomBallot,share:roomPublicShare,round:roomBallotRound};decision.action='switch';}
  }
  if(decision.action==='hold')return;
  if(decision.action==='leave'){closeAutoRoom(decision.reason);return;}
  if(pendingRoomSwitchOff.size){
   await Promise.allSettled(pendingRoomSwitchOff);
   roomAutoRequested=true;
   return;
  }
  const key=decision.key;
  roomSessionGen++;
  if(decision.action==='switch'){try{roomService?.leave();}catch{}roomAutoCode=null;roomAutoPin=null;}
  // Claim the key before the (async) derivation so a manual leave or a
  // preference change during it still records the block and aborts this try.
  roomAutoCancelledKey=null;roomAutoKey=key;
  let derived=null;
  try{derived=await deriveAutoRoom(key);}catch{}
  // A manual leave or a preference change during the derivation releases the
  // claim; a failure the player caused is not a failure to report.
  if(roomAutoKey!==key)return;
  // A save can start while room-code derivation is in flight.
  while(pendingRoomSwitchOff.size){
   await Promise.allSettled(pendingRoomSwitchOff);
   if(roomAutoKey!==key)return;
  }
  if(!derived){
   roomAutoKey=null;roomAutoCode=null;roomAutoPin=null;roomAutoFailedKey=key;roomAutoFailedUntil=Date.now()+AUTO_RETRY_MS;roomAutoError='房间码派生失败';
   publishWindows('room-update',decorateRoom(roomService?roomService.snapshot():{mode:'idle',members:[],transport:'relay'}));
   diagnostic('auto room derive failed');
   return;
  }
  // A room the user joined by hand while this step was deriving wins.
  if(roomService&&roomService.snapshot().mode!=='idle'){roomAutoKey=null;roomAutoCode=null;roomAutoPin=null;diagnostic('auto room yielded to a manual room');return;}
  roomAutoError='';roomAutoCode=derived.code;roomAutoPin=derived.pin;
  try{
   await ensureRoom(autoRoomNick({identity:client?.own,savedNick:state.preferences.roomNick})).relay({url:initialRelayUrl(state.preferences.relayUrl),room:derived.code,pin:derived.pin});
   // Revocation already closed this attempt. A later manual room owns the service.
   if(roomAutoKey!==key)return;
   if(renamedShare&&renamedShare.round===roomBallotRound&&latestClient?.party?.key===key){roomBallot=roomBallot||renamedShare.ballot;roomPublicShare=roomPublicShare||renamedShare.share;if(roomPublicShare)roomUsagePublisher.publish({...roomPublicShare,...(roomBallot?{ballot:roomBallot}:{})},{restoring:true});}
   roomAutoFailedKey=null;roomAutoFailedUntil=0;
   diagnostic(`auto room joined ${derived.code} (${decision.reason})`);
  }catch(error){
   if(roomAutoKey!==key)return;
   roomAutoKey=null;roomAutoCode=null;roomAutoPin=null;
   // A manual leave, a preference change or a replacement room explains the
   // failure by itself: only a real relay problem earns a retry and a notice.
   if(roomAutoBlockedKey!==key&&roomAutoCancelledKey!==key){
    roomAutoFailedKey=key;roomAutoFailedUntil=Date.now()+AUTO_RETRY_MS;
    roomAutoError=error?.message||'自动连接失败';
    // The service already emitted its idle snapshot before this error
    // existed; the panel needs the decorated one to show why nothing came up.
    publishWindows('room-update',decorateRoom(roomService?roomService.snapshot():{mode:'idle',members:[],transport:'relay'}));
   }
   diagnostic(`auto room join failed: ${error?.message||'unknown'}`);
  }
 };
 const queueRoomAuto=()=>{
  // Observe revocation immediately, even while a slow relay is handshaking.
  const decision=observeRoomAuto(latestClient);
  if(decision.action==='leave'||decision.action==='switch')closeAutoRoom(decision.reason);
  roomAutoRequested=true;if(roomAutoRunning)return roomAutoTask;
  roomAutoRunning=true;
  roomAutoTask=(async()=>{try{while(roomAutoRequested){roomAutoRequested=false;await roomAutoStep(latestClient);}}catch(error){diagnostic(`auto room step failed: ${error?.message||'unknown'}`);}finally{roomAutoRunning=false;}})();
  return roomAutoTask;
 };
 guard('room-reconnect',async()=>{
  const roomAction=++roomActionRevision;
  const requireCurrent=()=>{if(roomAction!==roomActionRevision)throw Error('房间操作已变化，已取消重新连接');};
  await status(true);requireCurrent();
  await roomAutoTask;requireCurrent();
  await saveTask.catch(()=>{});requireCurrent();
  const party=latestClient.party;
  if(!latestClient.connected)throw Error('请先连接游戏客户端，再连接组队房间');
  if(!party?.key||Number(party.lobbyCount)<1)throw Error('尚未读取到当前组队标识；请回到组队大厅同步，或使用房间码加入');
  if(state.preferences.roomAuto!==true||state.preferences.autoSync===false){
   const enable={key:party.key};
   try{
    await saveCurrentState(current=>{
     requireCurrent();
     enablingRoomReconnect=enable;
     return {...current,preferences:{...current.preferences,roomAuto:true,autoSync:true}};
    });
    await saveTask.catch(()=>{});requireCurrent();
   }finally{if(enablingRoomReconnect===enable)enablingRoomReconnect=null;}
  }
  // Explicit reconnect chooses the current game party over a manually joined room.
  if(!closeAutoRoom('reconnect'))roomSessionGen++;
  roomService?.leave();roomAutoBlockedKey=null;roomAutoFailedKey=null;roomAutoFailedUntil=0;roomAutoError='';
  await queueRoomAuto();requireCurrent();
  const snapshot=roomService&&decorateRoom(roomService.snapshot());
  if(!snapshot||snapshot.mode==='idle'||snapshot.link!=='connected')throw Error(roomAutoError||'房间暂未连接，请稍后重试');
  return snapshot;
 });
 guard('presentation',setPresentation);
 guard('bootstrap',async({surface})=>{
  // The startup sweep preserves newer checkpoints, so reading one can overlap it.
  const updateStatus=appUpdateStatus;
  const canReadPaused=()=>appUpdateStatus===updateStatus&&updateStatus.phase==='idle'&&!appUpdateAbort&&!appUpdateInstallFlight&&(!appUpdateFlight||appUpdateFlight===appUpdateStartupSweep);
  const paused=canReadPaused()?await updater().partial().catch(()=>null):null;
  if(paused&&canReadPaused()&&compareAppVersion(paused.release.version,app.getVersion())>0)appUpdateStatus={phase:'paused',release:paused.release,received:paused.received,total:paused.total,kind:paused.kind,via:paused.via};
  return {data,state,stateRevision,dataRevision,preparationSnapshot:preparationLedger.snapshot(),hexRound:hexRounds.snapshot(),surface,client:forRenderer(latestClient),championUsage:usageCollector.snapshot(),windowLayout:companion.layout(surface),desktop:true,version:app.getVersion(),dataPath:storeRoot,hotkeyAvailable,guideHotkeyAvailable,appUpdate:appUpdateStatus,appUpdateDownloadDirectory:path.resolve(appUpdateBase.tempDir)};
 },true);
 guard('data-snapshot',()=>({data,revision:dataRevision}));
 const {windowInfo}=await import('../services/window-info.mjs');
 guard('window-info',()=>windowInfo({version:app.getVersion(),dataVersion:data.version,displays:screen.getAllDisplays(),primaryDisplayId:screen.getPrimaryDisplay().id,client:forRenderer(latestClient),companion:companion.layout(),main:win&&!win.isDestroyed()?{bounds:win.getBounds(),visible:win.isVisible(),minimized:win.isMinimized()}:null,guide:guide.windowInfo(),observedAt,observedClient:observedWindows?.client,observedGame:observedWindows?.game,gameProcessPresent:observedWindows?.gameProcessPresent,gameExclusiveFullscreen:observedWindows?.gameExclusiveFullscreen}));
 guard('game-display',async action=>{
  if(!['borderless','dismiss'].includes(action))throw Error('不支持的窗口设置');
  if(gameDisplaySaving||!showGameDisplay(latestClient))throw Error('当前窗口提示已变化');
  const {transport,directory}=gameDisplay;
  if(action==='dismiss'){ignoredGameDisplay=transport;publishWindows('client-update',forRenderer(latestClient));return;}
  const assertWritable=()=>assertGameDisplayWritable(transport);
  assertWritable();gameDisplaySaving=true;
  try{
   publishWindows('client-update',forRenderer(latestClient));
   const current=await helper.displayContext(transport,true);
   if(!canSetGameDisplay(current.phase)||current.directory!==directory)throw Error('客户端状态或游戏目录已变化，请重试');
   await saveBorderless(directory,{confirm:async()=>{
    if(!canSetGameDisplay((await helper.displayContext(transport,false)).phase))throw Error('游戏已开始，请在下一局开始前切换');
   },beforeWrite:assertWritable});
   gameDisplay={mode:'borderless',transport,directory,at:Date.now()};
  }catch(error){gameDisplay.at=0;throw error;}
  finally{gameDisplaySaving=false;publishWindows('client-update',forRenderer(latestClient));}
 });
 guard('companion-mode',(value,{surface})=>{if(typeof value!=='boolean')throw Error('窗口模式格式不正确');const operation=companion.setMode(value);return {...companion.layout(surface),opened:value?operation.docked:undefined,reason:operation.reason};},true);
 guard('open-main-page',destination=>{
  if(!destination||!['settings','reference'].includes(destination.route)||destination.route==='reference'&&(!data.champions.some(c=>c.id===destination.id)||!['skills','changes'].includes(destination.tab)))throw Error('页面不正确');
  pendingMainPage=destination.route==='reference'?{route:'reference',id:destination.id,tab:destination.tab}:{route:'settings'};showMainWindow();
  if(rendererReady&&pendingMainPage){win.webContents.send('main-page',pendingMainPage);pendingMainPage=null;}return true;
 });
 guard('window-layout-control',async(action,{surface})=>{if(action==='fold'){if(surface==='main')mainPeek.fold();else companion.fold();return companion.layout(surface);}if(!['follow','reset-side','reset-all'].includes(action))throw Error('窗口布局操作不正确');if(action==='reset-all'&&mainPeek.active())showMainWindow();await companion.reset(action==='reset-all',action!=='follow');if(action==='reset-all'&&state.guide)await guide.recover(true);return companion.layout(surface);},true);
 guard('recover-guide',async()=>{
  const prepared=await prepareCurrentGuide(),gameId=publicClientGameId(latestClient);
  if(!state.guide||inGame()&&!prepared&&(!gameId||String(state.guide.match?.gameId)!==gameId)){await pollLive(true);return guide.recover();}
  const recovered=await guide.recover();
  pollLive().catch(()=>diagnostic('guide live refresh failed'));
  return recovered;
 });
 guard('catalog-source',url=>catalogStore.setSource(url).then(useCatalog));
 guard('catalog-check',()=>catalogStore.check());
 guard('catalog-preview',async(raw,{window})=>{if(raw!==undefined){if(typeof raw!=='string'||raw.length>catalogCore.CATALOG_LIMIT)throw Error('组合库内容超过限制');return catalogStore.preview(JSON.parse(raw));}
  const selected=await openDialog({title:'选择组合库数据包',properties:['openFile'],filters:[{name:'组合库 JSON',extensions:['json']}]},window);return selected.canceled?null:catalogStore.previewFile(selected.filePaths[0]);},true);
 guard('catalog-apply',token=>catalogStore.apply(token).then(useCatalog));
 guard('catalog-rollback',()=>catalogStore.rollback().then(useCatalog));
 guard('catalog-personal',entry=>catalogStore.savePersonal(entry).then(useCatalog));
 guard('catalog-export',async({window})=>{const selected=await saveDialog({title:'导出完整组合库',defaultPath:`开黑搭子-组合库-${data.catalog.version}.json`,filters:[{name:'组合库 JSON',extensions:['json']}]},window);if(selected.canceled)return false;await fs.writeFile(selected.filePath,JSON.stringify(catalogStore.export(),null,2),'utf8');return true;},true);
 guard('main-ready',({surface})=>{if(surface==='main'){rendererReady=true;if(pendingBuild){win.webContents.send('open-build',pendingBuild);pendingBuild=null;}if(pendingMainPage){win.webContents.send('main-page',pendingMainPage);pendingMainPage=null;}}return {state,revision:stateRevision,preparationSnapshot:preparationLedger.snapshot()};},true);
 guard('save-state',async(next,base,preparationGuard,sourceEpoch,context)=>{
  if(context===undefined&&sourceEpoch?.sender){context=sourceEpoch;sourceEpoch=undefined;}
  const {sender}=context;
  if(sourceEpoch!==undefined&&(!Number.isSafeInteger(sourceEpoch)||sourceEpoch<0))throw Error('配置来源状态格式不正确');
  next=storage.validateState(next);
  // A delayed renderer snapshot cannot restore a binding from an earlier game.
  const gameId=publicClientGameId(latestClient),draftContext=reconcileClientDraft(next.draft,gameId,state.draft?.clientGameId||state.guide?.match?.gameId,{phase:latestClient.phase});
  next.draft=draftContext.newGame&&state.draft?.clientGameId===gameId?structuredClone(state.draft):draftContext.draft;
  // The renderer cannot claim ownership of existing user rune pages.
  const before=base?storage.validateState(base):structuredClone(state),same=isDeepStrictEqual;
  if(!same(next.preferences.buildSource,before.preferences.buildSource)){
   if(sourceEpoch===undefined)noteWindowSource(sender,next.preferences.buildSource,undefined,{saveFallback:true});
   else {const entry=windowSources.get(sender);if(!(entry&&sourceEpoch<entry.epoch&&same(entry.source,next.preferences.buildSource)))noteWindowSource(sender,next.preferences.buildSource,sourceEpoch);}
  }
  // Invalidate an in-flight combination operation as soon as a competing
  // renderer save enters the queue, not only after its disk write completes.
  const preparationsChanged=!same(next.preparations,before.preparations);
  if(!same(next.draft?.catalogChoice,before.draft?.catalogChoice)||!same(next.draft?.creativePlan,before.draft?.creativePlan)||preparationsChanged)selectionWriteRevision++;
  // Enemy-role constraints belong to the main-owned edit operation. A stale
  // ordinary renderer save cannot resurrect a withdrawn/traded hero binding.
  if(next.draft)delete next.draft.enemyRoles;if(before.draft)delete before.draft.enemyRoles;
  const saved=saveCurrentState(current=>{
   if(preparationGuard&&!isDeepStrictEqual(preparationGuard.expected,storedPreparation(current.preparations,preparationGuard.selection)))throw Error('这位英雄的准备已变化，请核对后重新应用');
   const merged={...current,preferences:{...current.preferences}};
   for(const key of Object.keys(next)){if(['preferences','ownedPageId','guide','preparations'].includes(key)||same(next[key],before[key]))continue;if(key==='draft'&&next.draft&&before.draft&&current.draft){
     if(!same(next.draft.catalogChoice,before.draft.catalogChoice)&&!same(current.draft.creativePlan,before.draft.creativePlan)||!same(next.draft.creativePlan,before.draft.creativePlan)&&!same(current.draft.catalogChoice,before.draft.catalogChoice))throw Error('选人配置同时发生变化，请重新同步');
     merged.draft=mergeSavedFields(current.draft,before.draft,next.draft,'选人配置同时发生变化，请重新同步');
     // An explicit same-visible-value click is an intent even when scope
     // itself equals the stale window base. Keep its target atomic.
     if(['party','context'].includes(merged.draft.scopeSelection))merged.draft.scope=merged.draft.scopeSelection;continue;
    }if(!same(current[key],before[key])&&!same(current[key],next[key]))throw Error('配置同时发生变化，请刷新后重新保存');merged[key]=next[key];}
   // Remembering a guide changes preparation recency. Merge actual per-hero
   // changes so that reordering or another hero's update cannot block a save.
   if(preparationsChanged)merged.preparations=mergeSavedPreparations(before.preparations,next.preparations,current.preparations,{preparationIdentity,validatePreparation,PREPARATION_LIMIT});
   // The sidebar preference is optional; restoring automatic mode removes it.
   for(const key of new Set([...Object.keys(next.preferences),'sidebarCollapsed'])){
    if(['presentation','mainBounds','companionBounds'].includes(key)||same(next.preferences[key],before.preferences[key]))continue;
    if(!same(current.preferences[key],before.preferences[key])&&!same(current.preferences[key],next.preferences[key]))throw Error('偏好同时发生变化，请刷新后重新保存');
    if(next.preferences[key]===undefined)delete merged.preferences[key];else merged.preferences[key]=next.preferences[key];
   }
   const gameId=publicClientGameId(latestClient),context=reconcileClientDraft(merged.draft,gameId,current.draft?.clientGameId||current.guide?.match?.gameId,{phase:latestClient.phase});merged.draft=context.newGame&&current.draft?.clientGameId===gameId?current.draft:context.draft;
   if(merged.draft?.catalogChoice){
    const confirmed=latestClient.connected&&latestClient.session?confirmedClientDraft(merged.draft.slots,latestClient.session,data.champions).slots:merged.draft.slots;
    if(!catalogChoiceCompatible(merged.draft.catalogChoice,confirmed)){
     if(!same(next.draft?.catalogChoice,before.draft?.catalogChoice))throw Error('选人配置同时发生变化，请重新同步');
     delete merged.draft.catalogChoice;
    }
   }
   if(merged.draft){const roles=currentEnemyRoles(latestClient,data.champions,current.draft?.enemyRoles);if(roles.length)merged.draft.enemyRoles=roles;else delete merged.draft.enemyRoles;}
   // Protect accepted picks from this game, after the queued merge. A renderer
   // base from the previous game must not block releasing its old lane binding.
   const accepted=reconcileClientDraft(current.draft,gameId,current.guide?.match?.gameId,{phase:latestClient.phase}).draft;
   if(latestClient.connected&&latestClient.phase==='ChampSelect'&&merged.draft)for(const player of latestClient.session?.myTeam||[]){
    // Some blind-pick clients put an unlocked hover in championId. The local
    // player can compare another choice; teammate and locked picks stay fixed.
    const actions=(latestClient.session.actions||[]).flat().filter(a=>a.type==='pick'&&a.actorCellId===player.cellId);
    if(player.cellId===latestClient.session.localPlayerCellId&&player.pickState!=='locked'&&actions.length===1&&actions[0].completed===false)continue;
    const id=data.champions.find(c=>c.key===Number(player.championId))?.id;if(id&&accepted?.slots.some(s=>s.clientCellId===player.cellId&&s.champion===id)&&!merged.draft.slots.some(s=>s.clientCellId===player.cellId&&s.champion===id&&s.locked))throw Error('客户端已选英雄不能移除或解锁，请同步后调整位置。');
   }
   return merged;
  },sender);
  if(['roomAuto','autoSync'].some(key=>before.preferences[key]===true&&next.preferences[key]===false))trackRoomSwitchOff(saved);
  await saved;
   // Turning the switch (or client sync) off must not leave a room behind:
   // with sync off no poll will run to notice the new preference.
   closeAutoRoomIfRevoked();
   if(state.guide&&latestClient.connected&&latestClient.phase==='ChampSelect')await prepareCurrentGuide({matchingOnly:true});
   guide.publish();companion.sync();return {state,revision:stateRevision};
 },true);
 const {createClientSync}=await import('../src/core/async-tasks.mjs');
 let stagedSelectionParty='',stagedSelectionRunning=false,stagedSourceBinding=null;
 async function rememberSelectionHover(value,result,source){
  if(result.steps?.hover?.status!=='done')return;
  const gameId=String(value.sessionGameId),cellId=value.context?.cellId;
  await saveCurrentState(current=>{
   const own=latestClient.session?.myTeam?.find(player=>player.cellId===cellId);
   if(!current.draft||!latestClient.connected||latestClient.phase!=='ChampSelect'||publicClientGameId(latestClient)!==gameId||latestClient.session?.localPlayerCellId!==cellId||Number(own?.championId||own?.championPickIntent)!==value.championId)return current;
   if(value.preselectOnly||value.claimPosition){
    const previous=current.draft.preselection;
    current.draft.preselection={...(value.preselectOnly&&previous?.kind==='hero'&&previous.champion===value.champion&&previous.role===value.role?previous:{}),role:value.role,champion:value.champion,...(source?{buildSource:source}:{}),attemptedGameId:gameId,hoveredCellId:cellId};
   }
   else delete current.draft.preselection;
   return current;
  });
 }
 const stagedPartyIdentity=()=>{
  const party=latestClient.party;if(party?.key)return party.key;
  if(!['lobby','known'].includes(party?.status))return '';
  const own=latestClient.own,identity=own?.puuid||own?.summonerId||own?.riotId;
  return identity?JSON.stringify([identity,party.lobbyCount,party.members.map(member=>member.displayName||'').sort()]):'';
 };
 function stagedCatalogChoice(intent,champion,session=latestClient.session,snapshot=data){
  if(!intent.catalogChoiceToken)return null;
  const choice=state.draft?.catalogChoice,role=intent.role;
  if(!choice||choice.token!==intent.catalogChoiceToken||!snapshot.patch||!snapshot.catalogInfo?.status?.[choice.id]||!Number.isInteger(session?.localPlayerCellId))return null;
  const confirmed=confirmedClientDraft(state.draft.slots,session,snapshot.champions).slots,target=confirmed.find(s=>s.role===role);
  const ownSlot=confirmed.find(s=>s.clientCellId===session.localPlayerCellId);
  if(!target||ownSlot&&ownSlot.role!==role||target.champion&&target.champion!==champion||Number.isInteger(target.clientCellId)&&target.clientCellId!==session.localPlayerCellId)return null;
  const projected=confirmed.map(s=>s===target&&!s.champion?{...s,champion,locked:false}:s);
  const entry=recommendationCore.currentCombo(projected,champion,role,snapshot.catalogInfo.status,null,null,{patch:snapshot.patch,catalogChoice:choice});
  return entry&&catalogChoiceMatches(choice,entry,projected)?entry:null;
 }
 // A frozen plan is evidence only while every referenced catalog group still
 // has its current reviewed definition and the public members are confirmed.
 function derivedCatalogState(selection,session=latestClient.session,snapshot=data){
  if(selection?.loadoutId==='default')return {required:false,current:true};
  const plan=selection?.creativePlan,groups=catalogPlanGroups(plan),catalog=snapshot.catalog,status=snapshot.catalogInfo?.status,patch=snapshot.patch;
  const entries=[...(catalog?.duos||[]),...(catalog?.trios||[])];
  const direct=!plan&&selection?.comboId?entries.find(entry=>entry.id===selection.comboId):null;
  const required=!!groups.length||plan?.archetype==='curated'||!!(!plan&&selection?.comboId);
  if(!required)return {required:false,current:true};
  if(!patch||plan&&!catalogPlanCurrent(plan,catalog,status,patch)||!plan&&(!direct||!comboMembers(direct).some(member=>member.champion===selection.id&&member.role===selection.role)||!status?.[direct.id]||!reviewedCatalogEntry(direct,status,patch)))return {required:true,current:false};
  for(const group of groups){
   const entry=entries.find(row=>row.id===group.id),descriptor=entry&&curatedDescriptor(entry,snapshot);
   if(!descriptor||!isDeepStrictEqual(group,validateSavedCurated(descriptor.curated,descriptor.members)))return {required:true,current:false};
   if(plan.archetype==='curated'&&['name','tempo','members','ordered','why','plan','steps','window','caution','patch'].some(field=>!isDeepStrictEqual(plan[field],descriptor[field])))return {required:true,current:false};
  }
  if(!Number.isInteger(session?.localPlayerCellId)||!Array.isArray(session?.myTeam)||!Array.isArray(state.draft?.slots))return {required:true,current:false};
  const confirmed=confirmedClientDraft(state.draft?.slots,session,snapshot.champions).slots,target=confirmed?.find(slot=>slot.role===selection.role),own=confirmed?.find(slot=>slot.clientCellId===session.localPlayerCellId);
  if(!target||own&&own.role!==selection.role||target.champion&&target.champion!==selection.id||Number.isInteger(target.clientCellId)&&target.clientCellId!==session.localPlayerCellId)return {required:true,current:false};
  const projected=confirmed.map(slot=>slot===target&&!slot.champion?{...slot,champion:selection.id,locked:false}:slot);
  const requiredEntries=direct?[direct]:groups.map(group=>entries.find(entry=>entry.id===group.id));
  return {required:true,current:requiredEntries.every(entry=>entry&&catalogChoiceMatches({id:entry.id,members:comboMembers(entry)},entry,projected))};
 }
 async function applyStagedSelection(){
  const intent=state.draft?.preselection,gameId=publicClientGameId(latestClient),stageSelectionRevision=heroSelectionRevision;
  if(stagedSelectionRunning||applyingRunes||importingItemSet||!intent||intent.attemptedGameId||!gameId||latestClient.phase!=='ChampSelect')return;
  // A committed intent owns its frozen source independently of its window.
  // Once consumption starts, subsequent edits in that same live window can
  // still stop the in-flight write; closing the window does not erase intent.
  const committedBinding=stagedSourceBinding,sourceBinding=committedBinding&&!committedBinding.entry.destroyed?{...committedBinding,epoch:committedBinding.entry.epoch}:null;
  const stageBindingCurrent=()=>stagedSourceBinding===committedBinding&&(!sourceBinding||sourceBinding.entry.epoch===sourceBinding.epoch);
  stagedSelectionRunning=true;
  try{
   // A pregame click belongs to its current local party. Restarting the app
   // does not silently revive an unconsumed choice from another lobby.
   const currentParty=stagedPartyIdentity();
   if(stagedSelectionParty&&!currentParty)return;
   if(stagedSelectionParty!==currentParty||!stagedSelectionParty){await saveCurrentState(current=>{if(isDeepStrictEqual(current.draft?.preselection,intent))delete current.draft.preselection;return current;});return;}
   const choice=pregameIntentChoice(intent,latestClient,data),cellId=latestClient.session?.localPlayerCellId;
   if(choice.waiting)return;
   await saveCurrentState(current=>{
    if(latestClient.phase==='ChampSelect'&&publicClientGameId(latestClient)===gameId&&isDeepStrictEqual(current.draft?.preselection,intent))current.draft.preselection={...intent,champion:choice.champion||intent.champion,attemptedGameId:gameId};
    return current;
   });
   if(state.draft?.preselection?.attemptedGameId!==gameId||!latestClient.connected||publicClientGameId(latestClient)!==gameId||latestClient.phase!=='ChampSelect')return;
   const attemptedIntent=structuredClone(state.draft.preselection);
   if(!choice.champion){publishWindows('preselection-status',{message:choice.reason});return;}
   const [{getBuild},{clientPreparationPlan},{runeWriteContext},service]=await Promise.all([import('../src/core/builds.mjs'),import('../src/client-preparation-view.mjs'),import('../src/core/rune-context.mjs'),import('../services/client-preparation.mjs')]);
   await saveTask;if(stagedSourceBinding!==committedBinding||!isDeepStrictEqual(state.draft?.preselection,attemptedIntent))return;if(!stageBindingCurrent())throw Error('预选执行期间配置来源已变化，请重新选择配置');
   if(latestClient.session?.localPlayerCellId!==cellId)return;
   const requestSource=attemptedIntent.buildSource===undefined?normalizeBuildSource(data.buildSource):requireBuildSource(attemptedIntent.buildSource);
   const baseSelection=intent.kind==='hero'&&intent.selection?intent.selection:{id:choice.champion,role:choice.role,mode:'rift'},hero=data.champions.find(value=>value.id===choice.champion),sourceData=()=>projectPreparationData(requestSource,baseSelection);
   if(intent.reviewStamp&&intent.reviewStamp!==selectionReviewStamp(baseSelection,state,requestSource))throw Error('组合或资料复核状态已变化，请重新选择配置');
   const matched=stagedCatalogChoice(intent,choice.champion,latestClient.session,sourceData()),derived=derivedCatalogState(baseSelection,latestClient.session,sourceData()),helperReady=helper.active();
   const hoverOnly=!!intent.catalogChoiceToken&&(!matched||helperReady)||derived.required&&(!derived.current||helperReady);
   const requested=matched?{...baseSelection,comboId:matched.id}:baseSelection;
   const priorSelection=()=>{const stored=storedPreparation(state.preparations,requested),previous=state.guide?.selection;return stored||(previous&&preparationIdentity(previous)===preparationIdentity(requested)?previous:null);};
   const defaultHero=intent.kind==='hero'&&!intent.selection&&!matched;
   const remembered=defaultHero?null:priorSelection();
   const explicitFields=intent.selection?intent.selectionFields||CONFIGURATION_FIELDS:[];
   const fresh=!remembered&&(!intent.selection||Array.isArray(intent.selectionFields)&&intent.selectionFields.every(field=>['comboId','creativePlan'].includes(field)));
   const selection=hoverOnly?{id:choice.champion,role:choice.role,mode:'rift'}:{...(fresh?{coreAuto:true}:{}),...(defaultHero?{loadoutId:'default'}:{}),...remembered,id:requested.id,role:requested.role,mode:requested.mode};
   if(!hoverOnly){for(const field of explicitFields){if(!CONFIGURATION_FIELDS.includes(field))continue;if(Object.hasOwn(baseSelection,field))selection[field]=baseSelection[field];else delete selection[field];}if(matched)selection.comboId=matched.id;}
   const dispatchStamp=selectionReviewStamp(selection,state,requestSource);
   const buildData=preparationData(requestSource,selection),plan=hoverOnly?{value:{champion:choice.champion,role:choice.role,mode:'rift',preselectOnly:true}}:clientPreparationPlan(buildData,{selection,build:getBuild(hero,choice.role,buildData,selection)});if(!plan)throw Error('预选英雄资料暂不可用，请直接选择英雄');
   // An explicit configuration may have acquired the client while imports
   // loaded. Its lock and newer choice take precedence over this old hover.
   if(!stageBindingCurrent())throw Error('预选执行期间配置来源已变化，请重新选择配置');
   if(stageSelectionRevision!==heroSelectionRevision||applyingRunes||importingItemSet||!latestClient.connected||latestClient.phase!=='ChampSelect'||publicClientGameId(latestClient)!==gameId||state.draft?.preselection?.attemptedGameId!==gameId||state.draft.preselection.champion!==choice.champion)return;
   if(matched&&stagedCatalogChoice(intent,choice.champion,latestClient.session,sourceData())?.id!==matched.id)throw Error('组合成员或资料状态已变化，请重新选择配置');
   if(intent.reviewStamp&&intent.reviewStamp!==selectionReviewStamp(baseSelection,state,requestSource)||dispatchStamp!==selectionReviewStamp(selection,state,requestSource))throw Error('组合或资料复核状态已变化，请重新选择配置');
   const value=service.validateClientPreparation({...plan.value,sessionGameId:gameId,context:runeWriteContext(latestClient),claimPosition:intent.kind!=='hero',preserveExistingPick:true},data);
   const selectionWriteAtDispatch=selectionWriteRevision;
   const stillCurrent=()=>stageBindingCurrent()&&latestClient.connected&&latestClient.phase==='ChampSelect'&&publicClientGameId(latestClient)===gameId&&buildData.flashSlot===state.preferences.flashSlot&&(hoverOnly||stageSelectionRevision===heroSelectionRevision&&selectionWriteAtDispatch===selectionWriteRevision)&&isDeepStrictEqual(state.draft?.preselection,attemptedIntent)&&(!intent.reviewStamp||intent.reviewStamp===selectionReviewStamp(baseSelection,state,requestSource))&&dispatchStamp===selectionReviewStamp(selection,state,requestSource)&&(hoverOnly||defaultHero||isDeepStrictEqual(remembered,priorSelection()))&&(!matched||hoverOnly||stagedCatalogChoice(intent,choice.champion,latestClient.session,sourceData())?.id===matched.id)&&(!derived.required||hoverOnly||derivedCatalogState(baseSelection,latestClient.session,sourceData()).current);
   const guideCurrent=()=>selectionWriteAtDispatch===selectionWriteRevision&&stillCurrent();
   const operation=beginPreparation('selection',{value,selection,context:value.context});applyingRunes=true;importingItemSet=true;
   let hovered;
   try{
    let written;if(helperReady&&sourceBinding)setHelperSourceLock(sourceBinding,true,requestSource);try{written=hoverOnly?await selectHeroOnly(value,{isCurrent:stillCurrent}):helperReady?await helper.request('prepareSelection',{value,operationId:operation.operationId,baseIdentity:generationBaseIdentity(data)}):await service.prepareClientSelection({value,data,installPath:state.preferences?.installPath,ownedPageId:state.ownedPageId},{isCurrent:stillCurrent,isCurrentSession:session=>stageBindingCurrent()&&(!matched||hoverOnly||stagedCatalogChoice(intent,choice.champion,session,sourceData())?.id===matched.id)&&(!derived.required||hoverOnly||derivedCatalogState(baseSelection,session,sourceData()).current)});}finally{if(helperReady&&sourceBinding)setHelperSourceLock(sourceBinding,false);}
    finishPreparation(operation,{result:written});
    if(written.superseded)return;
    if(written.complete&&!hoverOnly&&guideCurrent())rememberAppliedGuide(gameId,selection,requestSource);
    const result=await preservePreparationResult(written,[
     ...(written.steps?.runes?.status==='done'?[['保存已写符文页',()=>saveCurrentState(current=>({...current,ownedPageId:written.steps.runes.pageId}))]]:[]),
     ...(intent.kind==='hero'&&!hoverOnly?[['保存英雄配置',()=>saveCurrentState(current=>stillCurrent()?({...current,preparations:upsertPreparation(current.preparations,selection)}):current)]]:[]),
     ['保存预选位置',async()=>{if(written.steps?.hover?.status==='done'&&publicClientGameId(latestClient)===gameId)await saveCurrentState(current=>{if(current.draft?.preselection?.attemptedGameId===gameId&&Number.isInteger(cellId)&&(!current.draft.playerPosition||current.draft.playerPosition.role===choice.role)){current.draft.playerPosition={role:choice.role,cellId};current.draft.soloRole=choice.role;}return current;});}]
    ]);
    if(result.followUpError!==written.followUpError)finishPreparation(operation,{result});
    if(!stageBindingCurrent())publishWindows('preselection-status',{message:'预选执行期间来源或方案已变化，未完成的步骤已停止，请核对客户端。'});
    if(result.steps?.hover?.status!=='done'){publishWindows('preselection-status',{message:result.steps?.hover?.message||'预选未完成，请直接选择英雄'});return;}
    hovered=result;
   }catch(error){finishPreparation(operation,{result:{complete:false,message:String(error.message)}});throw error;}
   finally{applyingRunes=false;importingItemSet=false;if(typeof notifyClientWriteDone==='function')notifyClientWriteDone();}
   await status(true);
   await rememberSelectionHover(value,hovered,requestSource);
   if(hoverOnly)publishWindows('preselection-status',{message:helperReady&&(matched||derived.current)?'已预选英雄；连接助手暂不支持安全同步组合变更，请确认后手动配置。':'已预选英雄；组合成员尚未确认或资料不可用，未应用组合配置，请确认后手动应用。'});
  }catch(error){if(latestClient.connected&&latestClient.phase==='ChampSelect'&&publicClientGameId(latestClient)===gameId&&state.draft?.preselection?.attemptedGameId===gameId)publishWindows('preselection-status',{message:String(error.message||'预选未完成，请直接选择英雄')});}
  finally{stagedSelectionRunning=false;}
 }
 const automaticReadOptions=(force=false)=>({force,autoSync:state.preferences.autoSync!==false,needsElevation:!!latestClient?.needsElevation,attempted:elevatedReadAttempted,observedWindows,observedAt,explicitInGame:mainExplicitInGame});
 const wakeClientRead=()=>shouldWakeClientRead({...automaticReadOptions(),connected:!!latestClient.connected,clientAppeared:clientWakePending});
 const status=createClientSync(async(force=false)=>{
  if(!force&&!wakeClientRead()&&Date.now()-lastStatus<(latestClient.connected?(latestClient.phase==='ChampSelect'?2000:3000):5000))return latestClient;
  clientWakePending=false;
  statusTask=(async()=>{const previousClient=latestClient,previousPhase=latestClient.phase,previousGame=latestClient.game?.gameId;
   let scanGameId=publicClientGameId(previousClient);
   const refreshScanContext=()=>{
    const gameId=publicClientGameId(latestClient);
    if(!latestClient.connected||!clientPlaying()||(gameId&&gameId!==scanGameId))latestLive=null;
    scanGameId=gameId;
    currentGame.observe(latestClient,data.champions,state.draft?.slots||[]);
    syncHexScannerContext();
   };
   try{latestClient=await readClientStatus();}catch{latestHistoryTransport=null;latestClient={connected:false,phase:'Offline',message:'连接暂不可用，手动选人可用'};}
   // Invalidate old OCR context before permission prompts or queued draft saves.
   refreshScanContext();
   // Reading public client data is automatic. When the client runs with higher
   // privileges, Windows alone decides whether it will let us read it, so ask
   // once per run instead of making the player start an authorization step.
   // A forced/manual read leaves its permission request to the renderer, and
   // electron/elevated-read-gate.cjs holds the conditions for the one ask.
   const allowed=shouldRequestElevatedRead(automaticReadOptions(force));
   if(allowed){
    elevatedReadAttempted=true;
    try{await helper.ensure(state.preferences?.installPath);latestClient=await readClientStatus();}
    catch(error){diagnostic(`automatic permission request failed: ${error?.message||'unknown'}`);}
   }
   usageCollector.observe(latestClient,latestHistoryTransport).catch(()=>{});
   if(allowed)refreshScanContext();
   if(!latestClient.connected||postgameTransport!==latestHistoryTransport)postgameOwner=null;
   postgameTransport=latestHistoryTransport;
   const dictionaryTicket=++dictionaryRevision,dictionaryBase=data,dictionaryTransport=latestHistoryTransport;
   if(latestClient.connected){
    helper.liveDictionary(state.preferences?.installPath,dictionaryTransport).then(live=>{
     if(dictionaryTicket===dictionaryRevision&&latestClient.connected&&data===dictionaryBase&&helper.transportCurrent(dictionaryTransport))mergeLiveGameData(live);
    }).catch(()=>{});
   }else if(installClientDictionary(data,null))publishData(['clientDictionary']);
   if(latestClient.connected&&(latestClient.own?.summonerId||latestClient.own?.puuid))postgameOwner={...(latestClient.own.summonerId?{summonerId:latestClient.own.summonerId}:{}),...(latestClient.own.puuid?{puuid:latestClient.own.puuid}:{})};
   postgameLifecycle.observe();
   if(ballotRoundChanged(latestClient))clearRoomBallot();
   observeFeedPhase(latestClient);feedIdle=observeSignedFeedPhase(latestClient);dataFeed.activate().catch(()=>{});
   observePreparation();lastStatus=Date.now();
   const draftContext=reconcileClientDraft(state.draft,publicClientGameId(latestClient),state.guide?.match?.gameId,{phase:latestClient.phase,previousPhase});if(draftContext.changed)await saveCurrentState(current=>({...current,draft:reconcileClientDraft(current.draft,publicClientGameId(latestClient),current.guide?.match?.gameId,{phase:latestClient.phase,previousPhase}).draft}));
   if(state.draft?.enemyRoles&&!isDeepStrictEqual(state.draft.enemyRoles,currentEnemyRoles(latestClient,data.champions,state.draft.enemyRoles)))await saveCurrentState(current=>{const roles=currentEnemyRoles(latestClient,data.champions,current.draft?.enemyRoles);if(current.draft){if(roles.length)current.draft.enemyRoles=roles;else delete current.draft.enemyRoles;}return current;});
   const claim=state.draft?.preselection;
   if(latestClient.connected&&latestClient.phase==='ChampSelect'&&Number.isInteger(claim?.hoveredCellId)&&!restoredRoleClaim(claim,latestClient,data.champions))await saveCurrentState(current=>{if(isDeepStrictEqual(current.draft?.preselection,claim))delete current.draft.preselection;return current;});
   if(latestClient.connected&&latestClient.phase==='ChampSelect'&&latestClient.session&&!validPartyCount(state.draft?.partyCount)){
    const count=selectionPartyCount(latestClient,previousClient),gameId=publicClientGameId(latestClient);
    // Main captures one quantity before broadcasting the snapshot to either
    // renderer. A newly opened sidebar cannot race to replace it with one.
    await saveCurrentState(current=>{
     if(validPartyCount(current.draft?.partyCount))return current;
     const draft=current.draft||{slots:createSlots(),style:current.preferences.style,soloRole:''};
     const ownRole=draft.playerPosition?.cellId===latestClient.session.localPlayerCellId?draft.playerPosition.role:rankedDraftPolicy(latestClient).ranked?'':draft.preselection?.role||'';
     const ranged=reconcilePartyRange(draft.slots,latestClient.session,data.champions,{count,party:latestClient.party,ownRole,initial:true,mode:'auto'});
     current.draft={...draft,slots:ranged,partyCount:markedPartyCount(ranged),partyAutoCount:count,partyRangeMode:'auto',scope:'party',...(gameId?{clientGameId:gameId}:{})};return current;
    });
   }
   currentGame.observe(latestClient,data.champions,state.draft?.slots||[]);await observeHexRound();
   if(latestClient.connected&&latestClient.phase==='ChampSelect')await prepareCurrentGuide();
   const enemyIds=publicEnemyIds();observeOpponentContext();await bindPendingOpponent();
   const previousGuide=state.guide,reconcileGame=publicClientGameId(latestClient),reconciled=reconcileKnownGuide(previousGuide,{phase:latestClient.phase,gameId:reconcileGame,enemyIds});
   if(guideSelectionChanged(previousGuide,reconciled.guide)){try{await setGuideState(reconciled.guide,previousGuide,undefined,false,true,()=>publicClientGameId(latestClient)===reconcileGame);}catch(error){if(error.code!=='GUIDE_CONTEXT_CHANGED')throw error;}}
   else if(reconciled.changed)await saveCurrentState(current=>({...current,guide:reconcileKnownGuide(current.guide,{phase:latestClient.phase,gameId:publicClientGameId(latestClient),enemyIds}).guide}));
   if((observedGuideActive||typeof observedGuideLive!=='undefined'&&observedGuideLive)&&confirmedGameExit()){
    observedGuideLive=null;
    if(observedGuideActive){guide.hide();observedGuideActive=false;observedGuideEnded=true;liveOnlyGuide=null;}
   }
   if(liveOnlyGuide&&latestClient.connected&&!observedGuideActive){
    if(!inGame()){guide.hide();liveOnlyGuide=null;}
    else if(reconcileGame&&await prepareCurrentGuide())liveOnlyGuide=null;
   }
   const readFirstLive=state.preferences.guideAutoShow!==false&&latestClient.connected&&['InProgress','Reconnect'].includes(latestClient.phase)&&(guide.needsAutoShow()||!['InProgress','Reconnect'].includes(previousPhase)||latestClient.game?.gameId&&latestClient.game.gameId!==previousGame);
   try{await observeGuidePhase();}catch(error){diagnostic(`guide phase failed ${error.message}`);}
   companion.sync();
   const keepMainHidden=shouldHideMainForGame();
   if(keepMainHidden&&!mainHeldForGame&&!mainExplicitInGame&&win){win.hide();mainRelease.request(win);}
   else if(!keepMainHidden){mainExplicitInGame=false;mainRelease.cancel();if(!win&&!mainDismissed)createWindow({automatic:true});}
   mainHeldForGame=keepMainHidden;
   queueRoomAuto();publishWindows('client-update',forRenderer(latestClient));if(typeof syncHexScannerContext==='function')syncHexScannerContext();scanGameDisplay();setImmediate(()=>applyStagedSelection());
   // A confirmed draft can display the plan while the game API is loading.
   // The same read can supply the hero later when the draft wasn't observed.
   if(readFirstLive&&!liveTask)pollLive(true).catch(()=>diagnostic('initial live read failed'));
   return latestClient;})().finally(()=>statusTask=null);
  return statusTask;
 });
 const pollLive=async(force=false)=>{
  while(liveTask){await liveTask;if(!force)return;}
  const windowFallback=()=>!clientPlaying()&&!confirmedGameExit()&&hasGameWindow()&&!observedGuideEnded&&state.preferences.guideAutoShow!==false&&(
   !observedGuideActive||liveOnlyGuide?.selection?.mode==='hex'||observedGuideLive?.mode==='hex'||liveOnlyGuide&&(guide.isVisible()||guide.needsAutoShow())
  );
  const canRead=()=>state.preferences.autoLive!==false&&(force||guide.isVisible()||guide.needsAutoShow()||latestClient.mode?.id==='hex'&&clientPlaying()||windowFallback());
  if(!canRead())return;
  if(observedGuideActive&&!clientPlaying()&&!windowFallback())return;
  const fromWindow=windowFallback(),revision=gameWindowRevision;
  const {phase,connected}=latestClient,gameId=publicClientGameId(latestClient);
  const sameContext=()=>phase===latestClient.phase&&connected===latestClient.connected&&gameId===publicClientGameId(latestClient);
  liveTask=liveService.liveSnapshot(data.champions,fromWindow?{}:latestClient.game||{}).then(async result=>{
   if(!canRead()||!sameContext())return;
   if(fromWindow){
    if(revision!==gameWindowRevision||!windowFallback())return;
    const inventoryChanged=hexInventoryChanged(observedGuideLive,result);
    observedGuideLive=result;
    const autoShow=syncLiveOnlyGuide(result,true);if(autoShow)observedGuideActive=true;
    if(typeof syncHexScannerContext==='function')syncHexScannerContext();
    if(inventoryChanged)hexScanner?.syncHud?.().catch(()=>{});
    if(autoShow)await observeGuidePhase();else guide.publish();
    return;
   }
   const inventoryChanged=hexInventoryChanged(latestLive,result);
   latestLive=result;
   if(inventoryChanged)hexScanner?.syncHud?.().catch(()=>{});
   syncLiveOnlyGuide(result);await observeHexRound();
   if(await prepareCurrentGuide()&&sameContext()){liveOnlyGuide=null;observedGuideActive=false;observedGuideLive=null;}
   if(!sameContext())return;
   const options={phase,gameId,live:result};
   const reconciled=reconcileKnownGuide(state.guide,options);
   if(reconciled.changed)await saveCurrentState(current=>sameContext()?{...current,guide:reconcileKnownGuide(current.guide,options).guide}:current);
   guide.publish();if(guide.needsAutoShow())await observeGuidePhase();
  }).finally(()=>liveTask=null);await liveTask;
 };
 const hexInventoryChanged=(previous,result)=>result?.available&&result.mode==='hex'&&(
  !previous?.available||previous.mode!=='hex'||previous.champion!==result.champion||
  (previous.inventoryKnown!==false)!==(result.inventoryKnown!==false)||
  result.inventoryKnown!==false&&!isDeepStrictEqual(previous.inventory,result.inventory)
 );
 const observeGameWindow=(present,observerLost=false)=>{
  if(present)gameWindowLostAt=0;
  else if(!observerLost&&(observedGuideActive||observedGuideLive)&&gameWindowAt){
   // One missing sample can be a display-mode switch or a minimized game.
   gameWindowLostAt||=Date.now();if(Date.now()-gameWindowLostAt<OBSERVATION_MAX_AGE_MS)return;
  }
  const changed=present!==!!gameWindowAt;
  if(changed)gameWindowRevision++;
  gameWindowAt=present?Date.now():0;
  if(present){if(changed)pollLive().catch(()=>diagnostic('game window live read failed'));return;}
  observedGuideEnded=false;
  const hadObservedLive=!!observedGuideLive;
  observedGuideLive=null;
  if(!observedGuideActive){
   if(hadObservedLive&&typeof syncHexScannerContext==='function')syncHexScannerContext();
   return;
  }
  if(!clientPlaying()){if(liveOnlyGuide)guide.hide();liveOnlyGuide=null;}
  observedGuideActive=false;
  if(typeof syncHexScannerContext==='function')syncHexScannerContext();
  const update=clientPlaying()?observeGuidePhase():guide.phase('EndOfGame',true);
  update.catch(()=>diagnostic('game window guide phase failed'));
 };
 guard('client-status',async force=>forRenderer(await status(force)));
 guard('enemy-role',async value=>{
  await status(true);
  await saveCurrentState(current=>{
   const enemyRoles=changeEnemyRole(latestClient,data,current.draft?.enemyRoles,value);
   if(!current.draft)throw Error('选人已变化，请重新同步');
   if(enemyRoles.length)current.draft={...current.draft,enemyRoles};else delete current.draft.enemyRoles;
   return current;
  });return {state,revision:stateRevision};
 });
 guard('party-range',async value=>{
  const modeEdit=value?.mode!==undefined;
  if(!value||(modeEdit?!['auto','manual'].includes(value.mode):!['top','jungle','mid','bottom','support'].includes(value.role)||typeof value.checked!=='boolean'))throw Error('请确认要调整的开黑位置');
  if(!modeEdit&&value.selectedRoles!==undefined&&(!Array.isArray(value.selectedRoles)||value.selectedRoles.length>5||new Set(value.selectedRoles).size!==value.selectedRoles.length||value.selectedRoles.some(role=>!['top','jungle','mid','bottom','support'].includes(role))||value.selectedRoles.includes(value.role)!==value.checked))throw Error('请确认要调整的开黑位置');
  await status(true);
  const sameSelection=()=>!!value.gameId&&Number.isInteger(value.cellId)&&value.cellId>=0&&value.cellId<30&&latestClient.connected&&latestClient.phase==='ChampSelect'&&publicClientGameId(latestClient)===value.gameId&&latestClient.session?.localPlayerCellId===value.cellId;
  if(!sameSelection())throw Error('选人已变化，请按当前页面重新调整开黑位置');
  await saveCurrentState(current=>{
   if(!sameSelection()||!validPartyCount(current.draft?.partyCount))throw Error('选人已变化，请按当前页面重新调整开黑位置');
   const ownRole=current.draft.playerPosition?.cellId===value.cellId?current.draft.playerPosition.role:current.draft.soloRole||'';
   const party=rankedDraftPolicy(latestClient).ranked?latestClient.party:partyWithPregameIntents(latestClient.party,roomService?.snapshot(),current.draft.preselection);
   let edited;
   if(modeEdit){
    const requested=current.draft.partyAutoCount??current.draft.partyCount,count=requested>0?requested:initialPartyCount(latestClient.party);
    const ranged=reconcilePartyRange(current.draft.slots,latestClient.session,data.champions,{count,party,ownRole,roleOrder:rankedClientRoles(data),mode:value.mode});
    edited={slots:ranged,partyCount:markedPartyCount(ranged),partyAutoCount:count,partyRangeMode:value.mode};
   }else{
    edited=editPartyRange(current.draft.slots,value.role,value.checked,{count:current.draft.partyCount,session:latestClient.session,champions:data.champions,party,ownRole,roleOrder:rankedClientRoles(data),mode:'manual',selectedRoles:partyRangeMode(current.draft.partyRangeMode)==='auto'?value.selectedRoles:undefined});
    edited.partyRangeMode='manual';edited.partyAutoCount=edited.partyCount||current.draft.partyAutoCount||initialPartyCount(latestClient.party);
   }
   current.draft={...current.draft,...edited};
   if(current.draft.scope!=='context'&&edited.partyCount!==1&&current.draft.creativePlan?.members.some(member=>!edited.slots.some(slot=>slot.role===member.role&&slot.party)))delete current.draft.creativePlan;
   return current;
  });return {state,revision:stateRevision};
 });
 guard('stage-selection',async(value,{sender})=>{
  const intent=validatePregameIntent(value);if(intent.champion&&!data.champions.some(champion=>champion.id===intent.champion))throw Error('当前资料没有这位英雄');
  const requestSource=intent.buildSource===undefined?normalizeBuildSource(data.buildSource):requireBuildSource(intent.buildSource),sourceBinding=noteWindowSource(sender,requestSource,value.sourceEpoch);
  const writeRevision=++selectionWriteRevision;
  await status(true);
  if(writeRevision!==selectionWriteRevision)throw Error('选人或组队已变化，请按当前界面重新选择');
  const expectedParty=stagedPartyIdentity();
  if(!latestClient.connected||!pregamePhase(latestClient.phase)||!expectedParty)throw Error('请先连接游戏组队大厅，再设置预选');
  await saveCurrentState(current=>{
   if(writeRevision!==selectionWriteRevision||!pregamePhase(latestClient.phase)||stagedPartyIdentity()!==expectedParty)throw Error('选人或组队已变化，请按当前界面重新选择');
   if(!sourceBindingCurrent(sourceBinding)||typeof value.reviewStamp==='string'&&value.reviewStamp!==selectionReviewStamp(value.selection,current,requestSource))throw Error('组合或资料复核状态已变化，请重新选择配置');
   if(intent.catalogChoiceToken&&intent.catalogChoiceToken!==current.draft?.catalogChoice?.token)throw Error('预选组合已变化，请重新选择配置');
   const draft=current.draft||{slots:createSlots(),scope:'party',soloRole:'',style:current.preferences.style};
   const count=partyRangeCount(draft)??initialPartyCount(latestClient.party),mode=partyRangeMode(draft.partyRangeMode);
   draft.slots=reconcilePartyRange(draft.slots,null,data.champions,{count,party:latestClient.party,ownRole:intent.role,initial:true,mode});
   draft.partyRangeMode=mode;draft.partyAutoCount=draft.partyAutoCount??count;
   if(validPartyCount(draft.partyCount))draft.partyCount=markedPartyCount(draft.slots);
   if(intent.role||intent.champion)draft.preselection={role:intent.role,champion:intent.champion,...(intent.kind?{kind:intent.kind}:{}),...(intent.selection?{selection:intent.selection}:{}),...(intent.selectionFields?{selectionFields:intent.selectionFields}:{}),...(intent.reviewStamp?{reviewStamp:intent.reviewStamp}:{}),...(intent.buildSource?{buildSource:intent.buildSource}:{}),...(intent.catalogChoiceToken?{catalogChoiceToken:intent.catalogChoiceToken}:{})};else delete draft.preselection;
   current.draft=draft;return current;
  });
  stagedSelectionParty=expectedParty;
  stagedSourceBinding=sourceBinding;
  return {state,revision:stateRevision};
 },true);
 guard('cancel-preselection',async expected=>{
  selectionWriteRevision++;
  await saveCurrentState(current=>{
   const intent=current.draft?.preselection;if(!intent?.champion)return current;
   if(expected?.champion&&intent.champion!==expected.champion)return current;
   // Consumption and cancellation share the state queue. Once dispatched,
   // clearing a local intent must not pretend to undo a client selection.
   if(intent.attemptedGameId)throw Error('已进入选人，请在客户端更换英雄');
   if(intent.role)current.draft.preselection={role:intent.role,champion:null,kind:'position',...(intent.buildSource?{buildSource:intent.buildSource}:{})};
   else delete current.draft.preselection;
   return current;
  });return {state,revision:stateRevision};
 });
 guard('authorize-client',async()=>{elevatedReadAttempted=true;await helper.ensure(state.preferences?.installPath);return forRenderer(await status(true));});
 let launchingGame=false;
 guard('launch-game',async()=>{
  if(launchingGame)throw Error('正在启动，请稍候');launchingGame=true;
  try{const current=await status(true);if(current.connected)return {connected:true};
   const {launchGame}=await import('../services/game-launcher.mjs');
   const result=await launchGame(state.preferences);
   if(state.preferences.autoSync===false)await saveCurrentState(s=>({...s,preferences:{...s.preferences,autoSync:true}}));
   return result;
  }finally{launchingGame=false;}
 });
 guard('choose-launch-path',async({window})=>{const result=await openDialog({title:'选择 WeGame 英雄联盟或客户端启动程序',properties:['openFile'],filters:[{name:'启动程序',extensions:['exe']}]},window);return result.canceled?null:result.filePaths[0];},true);
 guard('refresh-build',async(id,role,source)=>{const selected=source===undefined?normalizeBuildSource(data.buildSource):source,key=buildSourcePendingKey(data.patch,id,role,selected),result=await refreshBuild(id,role,selected);guideRefresh.set(key,{pending:false});guide.publish();return dataResult(result);});
 guard('refresh-pairs',async(members,source)=>dataResult(await refreshPairs(members,source)));
 guard('refresh-rankings',async source=>dataResult(await refreshRankings(source)));
 guard('refresh-opponent-build',async(id,role,opponent,source)=>{
  const target=data.champions.find(c=>c.id===opponent);
  if(!latestClient.connected||latestClient.phase!=='ChampSelect'||!target||!latestClient.session?.theirTeam?.some(p=>p.championId===target.key))throw Error('所选对手已不在当前公开选人中，请同步后重试');
  const result=await refreshOpponentBuild(id,role,opponent,source);guide.publish();return dataResult(result);
 });
 guard('open-guide',async selection=>{let hexContext;if(selection?.mode==='hex'){hexContext=hexRounds.select(selection.id,data).context;publishHexRound();}if(selection){const connected=latestClient.connected,phase=latestClient.phase,gameId=publicClientGameId(latestClient),cell=latestClient.session?.localPlayerCellId,referenceGameId=gameId||(!connected?state.guide?.match?.gameId:null)||null,contextCurrent=()=>connected?latestClient.connected&&latestClient.phase===phase&&publicClientGameId(latestClient)===gameId&&(phase!=='ChampSelect'||latestClient.session?.localPlayerCellId===cell):!latestClient.connected||!!referenceGameId&&publicClientGameId(latestClient)===referenceGameId;const previous=connected&&!gameId&&['ChampSelect','GameStart','InProgress','Reconnect'].includes(phase)?state.guide:reconcileKnownGuide(state.guide,{phase,gameId,live:latestLive}).guide,next=guideCore.selectGuide(previous,selection);if(connected&&phase==='ChampSelect'&&!gameId&&next.match){next.match={...next.match};delete next.match.gameId;}if(!next.match&&connected)next.match={phase,...(gameId?{gameId}:{})};await setGuideState(next,undefined,hexContext,'open',false,contextCurrent,referenceGameId);liveOnlyGuide=null;}else await prepareCurrentGuide();const result=guide.show();pollLive().catch(()=>diagnostic('open-guide live refresh failed'));return {...result,selection:state.guide?.selection||null,revision:guideRevision};});
 guard('update-guide',async selection=>{const s=guideCore.validateGuideSelection(selection);if(!state.guide||guideCore.guideIdentity(state.guide.selection)!==guideCore.guideIdentity(s))return {updated:false};const expected=Object.hasOwn(selection,'expectedPreparation')?selection.expectedPreparation:undefined;await setGuideState(guideCore.selectGuide(state.guide,mergeConfiguration(state.guide.selection,s,Array.isArray(selection.changedFields)?selection.changedFields:undefined)),state.guide,undefined,true,false,expected===undefined?null:()=>isDeepStrictEqual(expected,storedPreparation(state.preparations,s)));guide.publish();return {updated:true,selection:state.guide.selection,revision:guideRevision};});
 guard('matchup-focus',async context=>{
  const own=currentGuideSelection();
  if(!latestClient.connected||latestClient.phase!=='ChampSelect'||!own||!context||guideCore.guideIdentity(own)!==guideCore.guideIdentity(context))throw Error('选人上下文已变化，请同步后重新选择对手');
  observeOpponentContext();opponentFocus.choose(context);
  if(!context.opponentId){const previous=state.guide,gameId=publicClientGameId(latestClient),basis=reconcileKnownGuide(previous,{phase:latestClient.phase,gameId}).guide,next=guideCore.selectGuide(basis,own);delete next.selection.threatId;delete next.selection.matchupGameId;await setGuideState(next,previous,undefined,false,true,()=>latestClient.connected&&latestClient.phase==='ChampSelect'&&publicClientGameId(latestClient)===gameId);}else if(opponentFocus.binding()&&!await bindPendingOpponent())throw Error('指引或选人已变化，请重新选择重点对手');
  const focus=publishOpponentContext();guide.publish();return {selection:state.guide?.selection||null,focus:focus.focus,notice:focus.notice};
 });
 guard('update-data',async()=>{
  if(!observeFeedPhase(latestClient))throw Error('请在本局结束后更新基础资料，当前配置保持不变');
  if(applyingRunes||importingItemSet)throw Error('客户端配置正在处理，请完成后再更新资料');
  if(catalogStore.isMutating())throw Error('组合库正在保存，请完成后再更新资料');
  if(updating)throw new Error('资料更新正在进行');updating=true;
  const pendingSnapshot=path.join(storeRoot,'data',`game-update-${process.pid}.pending.json`),original=data,catalogRevision=catalogStore.revision(),contextCurrent=preserveGameContext(()=>data,original);
  try{const next=pureGameSnapshot(await dataService.collectSnapshot(msg=>publishWindows('data-progress',msg),data));
   if(!observeFeedPhase(latestClient))throw Error('已进入选人或对局，基础资料留待本局结束后更新');
   try{validateGenerationGame(next);}catch{throw Error(`新版本 ${next.patch} 资料尚未完整，继续使用 ${data.patch} 本地资料`);}
   await dataService.atomicJSON(pendingSnapshot,next);
   const token=feedHash(await fs.readFile(pendingSnapshot)),prepared=await prepareBaseData(next,{current:original});
   if(!observeFeedPhase(latestClient))throw Error('已进入选人或对局，当前窗口继续使用原资料');
   if(applyingRunes||importingItemSet)throw Error('客户端配置正在处理，基础资料未替换');
   if(catalogStore.isMutating())throw Error('组合库正在保存，基础资料未替换');
   if(!contextCurrent()||catalogStore.revision()!==catalogRevision)throw Error('配置或资料已变化，请重新检查基础资料');
   // Keep disk promotion and the in-memory switch in one turn: an awaited
   // rename could cross into a draft after the final phase check.
   renameSync(pendingSnapshot,path.join(storeRoot,'data/game.json'));
   // The owner's final idle/context checks above authorize this synchronous
   // base replacement. Revalidate only the accepted overlay while updating is
   // still set; a newer pending snapshot keeps its normal activation gate.
   data=prepared.data;data.gameBaseIdentity=generationBaseIdentity(data);generation.noteManual(data,token,{notify:false});data.dataFeed=dataFeed.summary();communityFeed.reconcile({restore:true,notify:false});data.communityFeed=communityFeed.summary();communityChanged=false;catalogCore.configureCatalog(data.catalog);publishedBase=data;
   publishData(Object.keys(data),true);guide.publish();typeof afterBaseChange==='function'?afterBaseChange():refreshPreparedBuild();return {data,imageCache:prepared.imageCache,dataRevision};
  }finally{await fs.unlink(pendingSnapshot).catch(()=>{});updating=false;}
 });
 guard('check-data-feed',async()=>dataResult(await dataFeed.check({force:true})));
 guard('adopt-data-generation',async release=>{if(typeof release!=='string'||!/^[a-f0-9]{64}$/.test(release))throw Error('资料候选已变化，请重新检查');if(!await generation.activate({release,explicit:true}))throw Error('当前无法启用，请在大厅重新检查资料');return dataResult(generation.summary());});
 guard('app-update-open-folder',async()=>{
  const directory=await updater().downloadDirectory();
  const error=await shell.openPath(directory);
  if(error)throw Error('无法打开更新文件夹：'+error);
  return true;
 });
 guard('app-update-check',async(silent=false)=>{
  const startupSweep=pendingStartupSweep();
  if(startupSweep)await startupSweep;
  if(quitting||appUpdateFlight||appUpdateAbort||appUpdateInstallFlight)return appUpdateStatus;
  const prev=appUpdateStatus;
  appUpdateFlight=(async()=>{
   publishAppUpdate({phase:'checking'});
   try{
    const kept=await updater().pending();
    const validKept=kept&&compareAppVersion(kept.version,app.getVersion())>0&&await updater().verify(kept),paused=await updater().partial?.();
    const cachedVersion=validKept&&(!paused||compareAppVersion(kept.version,paused.release.version)>=0)?kept.version:paused?.release.version;
    let result;try{result=await updater().check();}catch(error){if(!cachedVersion)throw error;}
    if(result?.status==='available'&&(!cachedVersion||compareAppVersion(result.release.version,cachedVersion)>0)){
     if(cachedVersion)await updater().cleanup();
     if(silent&&state.preferences.dismissedAppVersion===result.release.tag)publishAppUpdate({phase:'current',release:result.release,dismissed:true});
     else publishAppUpdate({phase:'available',release:result.release});
    }else if(validKept&&cachedVersion===kept.version){publishAppUpdate({phase:'ready',release:{version:kept.version,tag:kept.tag,url:releasePageUrl(kept.tag),publishedAt:null},record:{version:kept.version,bytes:kept.bytes,sha256:kept.sha256,kind:kept.kind,via:kept.via||'direct',fallback:kept.fallback||false}});}
    else if(paused){
     publishAppUpdate({phase:'paused',release:paused.release,received:paused.received,total:paused.total,kind:paused.kind,via:paused.via});
    }else{
     if(silent&&result.status==='available'&&state.preferences.dismissedAppVersion===result.release.tag)publishAppUpdate({phase:'current',release:result.release,dismissed:true});
     else publishAppUpdate({phase:result.status,release:result.release||null});
    }
   }catch(error){if(silent){publishAppUpdate(prev);}else{publishAppUpdate({phase:'error',error:error.message});throw error;}}
   finally{appUpdateFlight=null;}
   return appUpdateStatus;
  })();
  return appUpdateFlight;
 });
 guard('app-update-download',async()=>{
  const startupSweep=pendingStartupSweep();
  if(startupSweep)await startupSweep;
  if(quitting)throw Error('程序正在退出');
  if(appUpdateFlight||appUpdateAbort||appUpdateInstallFlight)throw Error('软件更新正在处理，请等待本次完成');
  const release=appUpdateStatus.release;
  if(!['available','paused','error'].includes(appUpdateStatus.phase)||!release||release.manualOnly)throw Error('没有可下载的新版本，请先检查更新');
  appUpdateAbort=new AbortController();
  appUpdateStop=null;
  let fellBack=false;
  const prev=appUpdateStatus;
  const settleStopped=async record=>{
   let paused;
   try{paused=appUpdateStop==='pause'?await updater().partial?.():null;}
   catch(error){publishAppUpdate({...appUpdateStatus,phase:'paused',release,error:error.message});throw error;}
   // Cancel can supersede pause while the checkpoint is being read.
   if(appUpdateStop==='pause'){
    publishAppUpdate({phase:'paused',release,received:paused?.received||record?.bytes||0,total:paused?.total??record?.bytes??null,kind:paused?.kind||record?.kind||appUpdateStatus.kind,via:paused?.via||record?.via||appUpdateStatus.via});return appUpdateStatus;
   }
   try{await updater().cleanup();}catch(error){publishAppUpdate({...appUpdateStatus,phase:'paused',release,error:error.message});throw error;}
   publishAppUpdate({phase:'available',release,cancelled:true});return appUpdateStatus;
  };
  appUpdateFlight=Promise.resolve().then(async()=>{
   let record;
   try{
    publishAppUpdate({phase:'downloading',release,received:prev.phase==='paused'?prev.received:0,total:prev.phase==='paused'?prev.total:null,kind:prev.kind});
    record=await updater().download(release,{signal:appUpdateAbort.signal,onProgress:p=>{if(appUpdateStop)return;if(p.note==='mirror-fallback')fellBack=true;publishAppUpdate({phase:p.stage==='verifying'?'verifying':'downloading',release,received:p.received,total:p.total,via:p.via||null,kind:p.kind||'full',fallbackNotice:fellBack});}});
   }catch(error){
    if(appUpdateStop)return settleStopped();
    publishAppUpdate({phase:'error',release,error:error.message});throw error;
   }
   if(appUpdateStop)return settleStopped(record);
   publishAppUpdate({phase:'ready',release,record:{version:record.version,bytes:record.bytes,sha256:record.sha256,kind:record.kind,via:record.via||'direct',fallback:fellBack}});
   return appUpdateStatus;
  }).finally(()=>{appUpdateAbort=null;appUpdateStop=null;appUpdateFlight=null;});
  return appUpdateFlight;
 });
 guard('app-update-pause',async()=>{
  if(!appUpdateAbort||appUpdateStop||appUpdateStatus.phase!=='downloading')return false;
  appUpdateStop='pause';publishAppUpdate({...appUpdateStatus,phase:'pausing'});appUpdateAbort.abort('pause');
  await appUpdateFlight;return true;
 });
 guard('app-update-cancel',async()=>{
  const startupSweep=pendingStartupSweep();
  if(startupSweep)await startupSweep;
  if(quitting)return false;
  if(appUpdateAbort){appUpdateStop='cancel';publishAppUpdate({...appUpdateStatus,phase:'cancelling'});appUpdateAbort.abort('cancel');await appUpdateFlight;return true;}
  if(appUpdateStatus.phase!=='paused'||appUpdateFlight||appUpdateInstallFlight)return false;
  const release=appUpdateStatus.release;
  const prev=appUpdateStatus;
  appUpdateFlight=Promise.resolve().then(async()=>{
   publishAppUpdate({...prev,phase:'cancelling'});
   try{await updater().cleanup();publishAppUpdate({phase:'available',release,cancelled:true});return true;}
   catch(error){publishAppUpdate({...prev,error:error.message});throw error;}
  }).finally(()=>{appUpdateFlight=null;});
  return appUpdateFlight;
 });
 guard('app-update-install',async()=>{
  const startupSweep=pendingStartupSweep();
  if(startupSweep)await startupSweep;
  if(appUpdateInstallFlight)return appUpdateInstallFlight;
  if(quitting)throw Error('程序正在退出');
  if(appUpdateFlight||appUpdateAbort||appUpdateStatus.phase!=='ready')throw Error('请等待安装包下载并校验完成');
  const prev=appUpdateStatus;
  appUpdateInstallFlight=Promise.resolve().then(async()=>{
   publishAppUpdate({...prev,phase:'installing',error:''});
   try{
    let latest;try{latest=await updater().check();}catch{}
    if(latest?.status==='available'&&compareAppVersion(latest.release.version,prev.release?.version||prev.record?.version)>0){
     await updater().cleanup();publishAppUpdate({phase:'available',release:latest.release});return {launched:false,newerAvailable:true};
    }
    const record=await updater().install();
    if(record.dryRun){publishAppUpdate(prev);return record;}
    quitting=true;app.quit();return record;
   }catch(error){
    const kept=await updater().pending().catch(()=>null);
    publishAppUpdate(kept?{...prev,error:error.message}:{phase:'error',error:error.message});
    throw error;
   }
  }).finally(()=>{appUpdateInstallFlight=null;});
  return appUpdateInstallFlight;
 });
 guard('app-update-delete',async()=>{
  if(appUpdateFlight||appUpdateAbort||appUpdateInstallFlight)throw Error('软件更新正在处理，请等待本次完成');
  appUpdateFlight=Promise.resolve().then(async()=>{await updater().cleanup();publishAppUpdate({phase:'idle'});return true;}).finally(()=>{appUpdateFlight=null;});
  return appUpdateFlight;
 });
  async function broadcastChampSelectNotice(notice,binding,operation){
   const allowed=()=>state.preferences?.chatNotice===true&&preparationLedger.snapshot().revision>=operation.operationId&&latestNoticeOperation===operation.operationId;
   if(!notice||!allowed())return;
   try{
    const {formatChampSelectAnnouncement,sendChampSelectAnnouncement}=await import('../services/lcu-chat.mjs');
    const text=typeof notice==='string'?notice:formatChampSelectAnnouncement(notice);
    if(!text)return;
    const value={text,...binding,championId:notice.championId,operationId:operation.operationId};
    if(helper.active())await helper.request('chatAnnouncement',value);
    else await sendChampSelectAnnouncement({...value,installPath:state.preferences?.installPath},{allowed});
   }catch(error){
    diagnostic(`champ select chat notice failed ${error?.message||'unknown'}`);
   }
  }
 guard('apply-runes',async(page,context,notice)=>{
  if(applyingRunes||importingItemSet)throw new Error('客户端配置正在处理，请稍后');applyingRunes=true;
   let operation;
   try{const {validateRuneWriteContext}=await import('../src/core/rune-context.mjs');context=validateRuneWriteContext(context);operation=beginPreparation('runes',{context,page:{primaryStyleId:page.primaryStyleId,subStyleId:page.subStyleId,selectedPerkIds:page.selectedPerkIds}});
    const written=helper.active()?await helper.request('applyRunes',{page,context,operationId:operation.operationId,baseIdentity:generationBaseIdentity(data)}):await lcu.writeRunePage({page,context,ownedPageId:state.ownedPageId,installPath:state.preferences?.installPath,trees:data.runes});
    let event=finishPreparation(operation,{result:written});const result=await preservePreparationResult(written,[['保存符文页记录',()=>saveCurrentState(current=>({...current,ownedPageId:written.pageId}))],['刷新客户端',()=>status(true)]]);if(result.followUpError!==written.followUpError)event=finishPreparation(operation,{result});if(written.pageId&&notice)broadcastChampSelectNotice(notice,{context,pageId:written.pageId,page},operation).catch(()=>{});return {...result,preparationRevision:event.revision};}
   catch(error){if(operation)finishPreparation(operation,{result:{complete:false,message:String(error.message||'符文未完成')}});throw error;}
  finally{applyingRunes=false;if(typeof notifyClientWriteDone==='function')notifyClientWriteDone();}
 });
 const {createHexSelectionQueue}=await import('../services/hex-selection-queue.mjs');
 let heroSelectionRevision=0;
 let heroWriter=null;const heroWriterTasks=new Set();
 const hexSelections=createHexSelectionQueue(async(job,control)=>{
  const service=await import('../services/client-preparation.mjs');
  const result=await service.prepareClientSelection({value:job.value,data:job.data,installPath:job.owner.installPath},{isCurrent:()=>control.isCurrent()&&job.current(),isCurrentSession:job.isCurrentSession,signal:control.signal,beforeWrite:control.beforeWrite});
  return result;
 });
 async function selectHeroOnly(value,{isCurrent=()=>true,isCurrentSession=()=>true}={}){
  const revision=++heroSelectionRevision,owner=helper.captureSelection(),selectionData=data;
  const current=()=>revision===heroSelectionRevision&&owner.isCurrent()&&isCurrent();
  const superseded=()=>({complete:false,superseded:true});
  if(heroWriter&&heroWriter!==owner.writer){
   // A transport change cannot bypass unresolved writes owned by another
   // helper/direct process. Same-writer requests remain free to preempt reads.
   await Promise.allSettled([...heroWriterTasks,hexSelections.cancel()]);
  }
  if(!current())return superseded();
  heroWriter=owner.writer;
  // Forward new intent immediately to the actual writer. Waiting for an old
  // helper RPC here would prevent its queue from seeing the replacement.
  // A previous direct write still keeps its place before changing owners.
  const task=owner.helper?owner.request({value,selectionSeq:revision,baseIdentity:generationBaseIdentity(selectionData)}):hexSelections({value,data:selectionData,owner,current,isCurrentSession});
  heroWriterTasks.add(task);
  try{const result=await task;return current()?result:superseded();}
  catch(error){if(!current())return superseded();throw error;}
  finally{heroWriterTasks.delete(task);}
 }
 guard('prepare-selection',async(value,{sender})=>{
  if(value?.preselectOnly===true&&['hex','rift'].includes(value.mode)){
   const service=await import('../services/client-preparation.mjs');
   const selected=service.validateClientPreparation(value,data);return selectHeroOnly(selected);
  }
  const selectionRevision=heroSelectionRevision;
  if(value?.waitForLock===true){
   const deadline=Date.now()+45000;
   while(applyingRunes||importingItemSet){
    if(selectionRevision!==heroSelectionRevision)return {complete:false,superseded:true};
    if(Date.now()>=deadline)throw Error('客户端配置正在处理，请稍后');
    await Promise.race([typeof waitClientWriteDone==='function'?waitClientWriteDone():Promise.resolve(),new Promise(resolve=>setTimeout(resolve,50))]);
   }
   if(selectionRevision!==heroSelectionRevision)return {complete:false,superseded:true};
  }
  if(applyingRunes||importingItemSet)throw Error('客户端配置正在处理，请稍后');
  const requestSource=value?.buildSource===undefined?normalizeBuildSource(data.buildSource):requireBuildSource(value.buildSource),sourceBinding=noteWindowSource(sender,requestSource,value?.sourceEpoch);
  applyingRunes=true;importingItemSet=true;
  let operation;
  try{
   // A second renderer may have accepted a newer group while this click was
   // waiting for its source. Check the authoritative state before dispatch.
   const service=await import('../services/client-preparation.mjs');
   await saveTask;
   if(!sourceBindingCurrent(sourceBinding)||typeof value?.reviewStamp==='string'&&value.reviewStamp!==selectionReviewStamp(value.selection,state,requestSource,{includeSource:false}))throw Error('组合或资料复核状态已变化，请重新选择配置');
   const reviewStamp=value?.reviewStamp,stampedSelection=value?.selection,initialStamp=selectionReviewStamp(value?.selection,state,requestSource,{includeSource:false}),buildData=preparationData(requestSource,value?.selection);
   const expectedPreparation=Object.hasOwn(value,'expectedPreparation')?{value:value.expectedPreparation}:null;
   const selection=value?.selection===undefined?null:guideCore.validateGuideSelection(value.selection);value=service.validateClientPreparation(value,data);
   if(selection&&value.mode!=='hex'&&(selection.id!==value.champion||selection.role!==value.role||selection.mode!==value.mode))throw Error('准备配置与英雄或位置不一致，请重新点击');
   await saveTask;
   if(!sourceBindingCurrent(sourceBinding)||buildData.flashSlot!==state.preferences.flashSlot||initialStamp!==selectionReviewStamp(stampedSelection,state,requestSource,{includeSource:false})||typeof reviewStamp==='string'&&reviewStamp!==selectionReviewStamp(stampedSelection,state,requestSource,{includeSource:false}))throw Error('组合或资料复核状态已变化，请重新选择配置');
   const helperReady=helper.active();
   if(helperReady&&expectedPreparation)throw Error('连接助手暂不能安全校验收藏预览的并发变化，尚未操作，请在客户端手动配置');
   const remembered=selection?storedPreparation(state.preparations,selection):null;
   const preparationFingerprint=choice=>clientPreparationPlan(buildData,{selection:choice,build:getBuild(buildData.champions.find(hero=>hero.id===choice.id),choice.role,buildData,choice)})?.fingerprint;
   if(expectedPreparation&&!isDeepStrictEqual(expectedPreparation.value,remembered))throw Error('准备已在其他窗口变化，尚未操作；请重新核对');
   const selectionWriteAtDispatch=selectionWriteRevision,dispatchStamp=selectionReviewStamp(stampedSelection,state,requestSource,{includeSource:false});
   const stillCurrent=()=>selectionRevision===heroSelectionRevision&&sourceBindingCurrent(sourceBinding)&&buildData.flashSlot===state.preferences.flashSlot&&dispatchStamp===selectionReviewStamp(stampedSelection,state,requestSource,{includeSource:false})&&(!selection||preparationSnapshotCurrent(remembered,storedPreparation(state.preparations,selection),selection,preparationFingerprint));
   const guideCurrent=()=>selectionWriteAtDispatch===selectionWriteRevision&&stillCurrent();
   operation=beginPreparation('selection',{value,selection,context:value.context,...(expectedPreparation?{snapshotPreview:true}:{})});
   let written;if(helperReady)setHelperSourceLock(sourceBinding,true,requestSource);try{written=helperReady?await helper.request('prepareSelection',{value,operationId:operation.operationId,baseIdentity:generationBaseIdentity(data)}):await service.prepareClientSelection({value,data,installPath:state.preferences?.installPath,ownedPageId:state.ownedPageId},{isCurrent:stillCurrent,isCurrentSession:()=>sourceBindingCurrent(sourceBinding)});}finally{if(helperReady)setHelperSourceLock(sourceBinding,false);}
   let event=finishPreparation(operation,{result:written});
   if(written.complete&&selection&&!value.preselectOnly&&guideCurrent())rememberAppliedGuide(String(value.sessionGameId),selection,requestSource);
   // Loading can destroy the sidebar before its IPC reply. Commit the clicked
   // configuration in main so its guide survives that legitimate transition.
   const result=await preservePreparationResult(written,[['保存符文页记录',async()=>{if(written.steps?.runes?.status==='done')await saveCurrentState(current=>({...current,ownedPageId:written.steps.runes.pageId}));}],['刷新客户端',()=>status(true)],['保存预选状态',()=>rememberSelectionHover(value,written,requestSource)],['同步本局指引',async()=>{if(written.complete&&selection&&guideCurrent()&&inGame()&&publicClientGameId(latestClient)===String(value.sessionGameId)){
    const previous=state.guide,basis=reconcileKnownGuide(previous,{phase:latestClient.phase,gameId:String(value.sessionGameId)}).guide,next=guideCore.selectGuide(basis,selection);
    next.match={...(next.match||{}),gameId:String(value.sessionGameId),phase:latestClient.phase};await setGuideState(next,previous,undefined,false,true,()=>guideCurrent()&&inGame()&&publicClientGameId(latestClient)===String(value.sessionGameId));guide.publish();await guide.phase(latestClient.phase,latestClient.connected);
   }}]]);
   if(result.followUpError!==written.followUpError)event=finishPreparation(operation,{result});if(written.complete&&value?.notice)broadcastChampSelectNotice(value.notice,{context:value.context,pageId:written.steps?.runes?.pageId,page:value.page},operation).catch(()=>{});return {...result,preparationRevision:event.revision};
  }catch(error){if(operation)finishPreparation(operation,{result:{complete:false,message:String(error.message||'配置未完成')}});throw error;
  }finally{applyingRunes=false;importingItemSet=false;if(typeof notifyClientWriteDone==='function')notifyClientWriteDone();}
 },true);
 guard('copy',text=>{clipboard.writeText(String(text).slice(0,20000));return true;});
 guard('import-item-set',async value=>{
  if(importingItemSet||applyingRunes)throw Error('客户端配置正在处理，请稍后');importingItemSet=true;
  let operation;
  try{const itemSet=itemSetCore.validateItemSet(value,data);operation=beginPreparation('items',{itemSet});
   const written=helper.active()?await helper.request('importItemSet',{itemSet,baseIdentity:generationBaseIdentity(data)}):await itemSetService.importItemSet({itemSet,data,installPath:state.preferences?.installPath});let event=finishPreparation(operation,{result:written});const result=await preservePreparationResult(written,[['刷新客户端',()=>status(true)]]);if(result.followUpError!==written.followUpError)event=finishPreparation(operation,{result});return {...result,preparationRevision:event.revision};
  }catch(error){if(operation)finishPreparation(operation,{result:{complete:false,message:String(error.message||'装备集未完成')}});throw error;
  }finally{importingItemSet=false;if(typeof notifyClientWriteDone==='function')notifyClientWriteDone();}
 });
 guard('export-item-set',async(value,{window})=>{
  const itemSet=itemSetCore.validateItemSet(value,data),selected=await saveDialog({title:'导出当前装备集',defaultPath:itemSet.uid+'.json',filters:[{name:'装备集 JSON',extensions:['json']}]},window);
  if(selected.canceled)return {exported:false};try{await dataService.atomicJSON(selected.filePath,itemSet,{space:2});}catch{throw Error('未能导出装备集，请选择可写入的位置后重试');}return {exported:true,title:itemSet.title};
 },true);
 guard('toggle-pin',({window})=>{window.setAlwaysOnTop(!window.isAlwaysOnTop());return window.isAlwaysOnTop();},true);
 guard('choose-directory',async({window})=>{const result=await openDialog({title:'选择英雄联盟安装目录',properties:['openDirectory']},window);return result.canceled?null:result.filePaths[0];},true);
 const {hexCommunitySourceURLs}=await import('../src/core/hex-routes.mjs');
 const {isAllowedCommunityUrl}=await import('../src/core/community-radar.mjs');
 const {HEX_CHAMPION_SOURCE}=await import('../src/core/hex-champion-statistics.mjs');
 const {hexHeroPool}=await import('../src/core/hex-pool.mjs');
 const {validHexAugmentStats}=await import('../src/core/hex-pool-evidence.mjs');
 guard('open-link',async url=>{
  const parsed=new URL(url);const allowed=['developer.riotgames.com','www.leagueoflegends.com','lol.qq.com','101.qq.com','www.communitydragon.org','raw.communitydragon.org','ddragon.leagueoflegends.com','game.gtimg.cn','op.gg','www.reddit.com','reddit.com','www.mobafire.com','mobafire.com','botdiff.lol','github.com','gitee.com'];
  // Exact credited statistics source and its pinned license, never arbitrary GitHub paths.
  const augmentStatisticsURLs=['https://github.com/czgreat/aramhex-data','https://github.com/czgreat/aramhex-data/blob/f4d80d48110951b7319ab74ffaa2c351bc7c8652/LICENSE','https://github.com/czgreat/aramhex-data/blob/0e2bc89e7e188da55a56819be39a53e3811023cd/LICENSE'];
  const catalogSources=[...data.catalog.duos,...data.catalog.trios].flatMap(c=>c.sources||[]).map(s=>s.url);
  const communitySource=['www.youtube.com','www.bilibili.com','deeparam.com','expcarry.com','www.douyin.com'].includes(parsed.hostname)&&hexCommunitySourceURLs(data).includes(url);
  const radarSource=(data.communityRadar?.plays||[]).some(p=>p.url===url)&&isAllowedCommunityUrl(url);
  const poolHero=parsed.origin==='https://mayhemmeta.com'?data.champions.find(c=>`/champions/${c.id.toLowerCase()}`===parsed.pathname.replaceAll('-','')):null;
  const poolSource=poolHero&&(validHexAugmentStats(data.hexBuilds?.[poolHero.id]?.augmentStats,poolHero.id,data.patch)?.sourceUrl===url||hexHeroPool({data,hero:poolHero.id}).evidence?.sourceUrl===url);
  if(!catalogCore.safeSourceURL(url)||!allowed.includes(parsed.hostname)&&!catalogSources.includes(url)&&!communitySource&&!poolSource&&!radarSource&&url!==HEX_CHAMPION_SOURCE&&url!=='https://support.riotgames.com/en-us/league-of-legends/events/league-of-legends-aram-mayhem-game-mode')throw new Error('不支持的链接');
  if(['github.com','gitee.com'].includes(parsed.hostname)&&!isReleaseNotesUrl(url)&&!catalogSources.includes(url)&&!augmentStatisticsURLs.includes(url))throw new Error('不支持的链接');await shell.openExternal(parsed.href);return true;
 });
 guard('export-preparation',async(value,{window})=>{
  const {preparationFileText}=await import('../src/core/preparation-file.mjs'),text=preparationFileText(value);
  const selected=await saveDialog({title:'导出当前完整准备',defaultPath:'开黑搭子-准备.json',filters:[{name:'开黑准备 JSON',extensions:['json']}]},window);
  if(selected.canceled)return false;
  try{await dataService.atomicJSON(selected.filePath,JSON.parse(text),{space:2});}catch{throw Error('未能导出准备文件，请选择可写入的位置后重试');}return true;
 },true);
 guard('import-preparation',async({window})=>{
  const selected=await openDialog({title:'打开队友准备文件',properties:['openFile'],filters:[{name:'开黑准备 JSON',extensions:['json']}]},window);if(selected.canceled)return null;
  const {readPreparationFile}=await import('../services/preparation-file.mjs');return readPreparationFile(selected.filePaths[0]);
 },true);
 guard('export-state',async({window})=>{const result=await saveDialog({title:'备份收藏与偏好',defaultPath:'开黑搭子-备份.json',filters:[{name:'JSON',extensions:['json']}]},window);if(result.canceled)return false;
  await fs.writeFile(result.filePath,storage.createBackup(state),'utf8');return true;},true);
 guard('import-state',async(value,context)=>{if(context===undefined&&value?.sender){context=value;value=undefined;}const {sender,window}=context;
  const source=value?.source===undefined?normalizeBuildSource(data.buildSource):requireBuildSource(value.source),epoch=value?.sourceEpoch;
  if(epoch!==undefined&&(!Number.isSafeInteger(epoch)||epoch<0))throw Error('配置来源状态格式不正确');
  if(windowSources.get(sender)?.helperLocked)throw Error('连接助手正在应用该窗口的配置，请完成后再导入');
  const result=await openDialog({title:'导入收藏与偏好',properties:['openFile'],filters:[{name:'JSON',extensions:['json']}]},window);if(result.canceled)return null;
  const incoming=await storage.readBackup(result.filePaths[0]);
  await saveCurrentState(current=>{const entry=windowSources.get(sender);if(entry?.helperLocked)throw Error('连接助手正在应用该窗口的配置，请完成后再导入');if(epoch!==undefined&&entry&&epoch<entry.epoch)throw Error('配置来源已变化，请重新导入');const merged=storage.mergeState(current,incoming,data.champions),previous=entry?.source||source;if(!isDeepStrictEqual(previous,merged.preferences.buildSource))noteWindowSource(sender,merged.preferences.buildSource,epoch,{saveFallback:epoch===undefined});return merged;});closeAutoRoomIfRevoked();publishWindows('presentation-update',state.preferences.presentation);guide.publish();companion.sync();return state;
 },true);
 Menu.setApplicationMenu(null);mainBootReady=true;createWindow();
 try{tray=new Tray(nativeImage.createFromPath(path.join(root,'assets/icon.png')));tray.setToolTip('开黑搭子');tray.setContextMenu(Menu.buildFromTemplate([{label:'打开开黑搭子',click:showMainWindow},{label:'本局指引',click:()=>prepareCurrentGuide().then(()=>guide.show()).catch(()=>guide.show())},{label:'识别海克斯三选一 (Alt+Q)',click:()=>triggerHexScan().catch(()=>{})},{label:'找回指引到当前屏幕',click:()=>prepareCurrentGuide().then(()=>guide.recover()).catch(()=>guide.recover().catch(()=>{}))},{label:'切换指引交互 / 鼠标穿透',click:()=>guide.interact().catch(()=>{})},{label:'退出',click:()=>{quitting=true;app.quit();}}]));tray.on('double-click',showMainWindow);}catch{}
 hotkeyAvailable=globalShortcut.register('Control+Shift+Space',()=>{if(win?.isVisible()&&win.isFocused()){companion?.dismiss();win.hide();}else showMainWindow();});
 guideHotkeyAvailable=globalShortcut.register('Control+Shift+G',()=>guide.toggle());guide.setHotkey(guideHotkeyAvailable);
 guide.setInteractionHotkey(globalShortcut.register('Control+Shift+H',()=>guide.interact().catch(()=>{})));
 hexScanHotkeyAvailable=globalShortcut.register('Alt+Q',()=>triggerHexScan().catch(()=>{}));
 diagnostic(`hex-scan-hotkey-registered ${hexScanHotkeyAvailable}`);
 const {createLcuEventSubscriber}=await import('../services/lcu-events.mjs');
 lcuEvents=createLcuEventSubscriber({onEvent:()=>{
  if(directClientEventsEnabled()&&latestClient.connected)status(true).catch(()=>{});
 }});
 statusTimer=setInterval(()=>{if(state.preferences.autoSync!==false)status().catch(()=>{});else lcuEvents.disconnect();},1000);
 liveTimer=setInterval(()=>{if(state.preferences.autoLive===false&&latestLive){latestLive=null;guide.publish();}else pollLive().catch(()=>{});},3000);
 if(state.preferences.autoSync!==false)status().catch(()=>{});
 const checkStatistics=()=>{if(state.preferences.autoCheck!==false&&!quitting)dataFeed.check().catch(()=>{});};
 dataFeedStartup=setTimeout(checkStatistics,10000);dataFeedTimer=setInterval(checkStatistics,60000);
 diagnostic(`guide-hotkey-registered ${guideHotkeyAvailable}`);
 try{const {observeWindows}=await import('../services/window-observer.mjs');windowObserver=await observeWindows({root,onSnapshot:value=>{const previousObservationAge=Date.now()-observedAt,previousSafeClient=!!observedWindows?.client&&!observedWindows?.game&&previousObservationAge>=0&&previousObservationAge<OBSERVATION_MAX_AGE_MS;const dip=rect=>rect?{...rect,...screen.screenToDipRect(null,rect)}:null;const clientBounds=dip(value.client),gameBounds=dip(value.game);observedWindows={client:value.client?{pixels:value.client,dip:clientBounds,minimized:value.client.minimized,foreground:value.client.foreground}:null,game:value.game?{pixels:value.game,dip:gameBounds,minimized:value.game.minimized,foreground:value.game.foreground}:null,gameProcessPresent:value.gameProcessPresent,gameExclusiveFullscreen:value.gameExclusiveFullscreen};observedAt=Date.now();const safeClient=!!observedWindows.client&&!observedWindows.game;if(!safeClient)clientWakePending=false;else if(!previousSafeClient)clientWakePending=true;mainPeek.sync(true,!!clientBounds?.foreground||!!gameBounds?.foreground);companion.observe(clientBounds);guide.setGameBounds(gameBounds);observeGameWindow(!!gameBounds);if(typeof syncHexScannerContext==='function')syncHexScannerContext();if(wakeClientRead())status().catch(()=>{});},onError:message=>{observedWindows=null;observedAt=0;clientWakePending=false;mainPeek.sync(true,false);companion.observe(null);observeGameWindow(false,true);if(typeof syncHexScannerContext==='function')syncHexScannerContext();diagnostic(message);}});}catch{diagnostic('window observer unavailable');}
 if(process.argv.includes('--show-guide'))guide.show();
 diagnostic(`hotkey-registered ${hotkeyAvailable}`);
}
if(lock)app.whenReady().then(boot).catch(error=>{diagnostic(`startup error ${error.message}`);dialog.showErrorBox('开黑搭子启动失败',error.message);app.quit();});
app.on('window-all-closed',()=>{if(!tray||quitting)app.quit();});
app.on('will-quit',()=>{lcuEvents?.disconnect();postgameLifecycle?.dispose();postgame?.destroy();hexScanner?.destroy();mainRelease.cancel();mainPeek.destroy();clearInterval(statusTimer);clearInterval(liveTimer);clearTimeout(dataFeedStartup);clearInterval(dataFeedTimer);roomUsagePublisher?.dispose();windowObserver?.stop();companion?.destroy();guide?.destroy();try{roomService?.leave();}catch{}globalShortcut.unregisterAll();});
app.on('before-quit',event=>{
 if(cleanupDone||!helper)return;
 event.preventDefault();if(cleaningUp)return;cleaningUp=true;quitting=true;postgameLifecycle?.dispose();
 const stopHelper=Promise.race([helper.shutdown(),new Promise(resolve=>setTimeout(resolve,1500))]);
 Promise.allSettled([stopHelper,saveTask,usageCache?.flush()]).then(results=>{if(results[1].status==='rejected')diagnostic('settings-save-before-quit failed');}).finally(()=>{cleanupDone=true;app.quit();});
});
