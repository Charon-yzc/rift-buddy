import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
import test from 'node:test';
import vm from 'node:vm';

const {mergeSavedFields, mergeSavedPreparations} = createRequire(import.meta.url)('../electron/kernel/state-merge.cjs');

// Main process and startup
const mainPerfSource=await fs.readFile(new URL('../electron/main.cjs',import.meta.url),'utf8');
function mainPerfSlice(from,to,source=mainPerfSource){
 const start=source.indexOf(from),end=source.indexOf(to,start);
 assert.ok(start>=0&&end>start);
 return source.slice(start,end);
}

test('main save-state processes 500 bulk updates with linear identity work and skips unchanged snapshots',async()=>{
 const storage=await import('../services/storage.mjs');
 const {publicClientGameId,reconcileClientDraft}=await import('../src/core/draft.mjs');
 const {isDeepStrictEqual}=await import('node:util');
 const {preparationIdentity,validatePreparation,PREPARATION_LIMIT}=await import('../src/core/preparation.mjs');
 const before=storage.validateState({...storage.defaultState(),preparations:Array.from({length:500},(_,i)=>({id:'Ashe',role:'bottom',mode:'rift',comboId:'configuration-'+i}))});
 let save,calls=0;
 const preparationModule={preparationIdentity(value){calls++;return preparationIdentity(value);},validatePreparation,PREPARATION_LIMIT};
 const context=vm.createContext({mergeSavedFields,mergeSavedPreparations,state:before,stateRevision:0,selectionWriteRevision:0,storage,structuredClone,isDeepStrictEqual,preparationModule,
  publicClientGameId,reconcileClientDraft,latestClient:{connected:false,phase:'None'},guide:{publish(){}},companion:{sync(){}},
  closeAutoRoomIfRevoked(){},guard(name,handler,withContext){assert.equal(name,'save-state');assert.equal(withContext,true);save=handler;}});
 context.saveCurrentState=async update=>{context.state=structuredClone(update(structuredClone(context.state)));context.stateRevision++;};
 const saveHandler=mainPerfSlice(" guard('save-state'"," const {createClientSync}");
 vm.runInContext(`
  (function boot(){
   const {preparationIdentity,validatePreparation,PREPARATION_LIMIT}=preparationModule;
   ${saveHandler}
  })();
 `,context);
 const sender={};
 await save(structuredClone(before),before,undefined,undefined,{sender});
 assert.equal(calls,0);
 assert.equal(context.selectionWriteRevision,0);
 const next={...before,preparations:before.preparations.map(row=>({...row,coreIndex:1}))};
 const result=await save(next,before,undefined,undefined,{sender});
 assert.deepEqual(result.state,storage.validateState(next));
 assert.equal(context.selectionWriteRevision,1);
 assert.ok(calls<=4*before.preparations.length,`Expected linear identity work, saw ${calls} evaluations`);
});

test('main preparation merge preserves first matches, duplicate positions, recency and conflict messages',async()=>{
 const {preparationIdentity,validatePreparation,PREPARATION_LIMIT}=await import('../src/core/preparation.mjs');
 const merge=(before,next,current)=>mergeSavedPreparations(before,next,current,{preparationIdentity,validatePreparation,PREPARATION_LIMIT});
 const make=(comboId,fields)=>validatePreparation({id:'Ashe',role:'bottom',mode:'rift',comboId,...fields});
 const a=make('a'),b=make('b'),laterDuplicate=make('b',{coreIndex:2}),manual=make('a',{sourceOpponent:'Lux'});
 const current=[manual,b,laterDuplicate,make('a',{coreIndex:3})],changed=make('a',{coreIndex:1});
 assert.equal(merge([a,b],[b,a],current),current);
 assert.deepEqual(Array.from(merge([a,make('a',{coreIndex:9}),b],[b,changed,make('a',{coreIndex:4})],current)),
  [b,laterDuplicate,make('a',{coreIndex:1,sourceOpponent:'Lux'})]);
 assert.throws(()=>merge([a,b],[b],current),{message:'这位英雄的配置同时发生变化，请刷新后重新保存'});
 assert.throws(()=>merge([a],[changed],[make('a',{coreIndex:2})]),{message:'这位英雄的配置同时发生变化，请刷新后重新保存'});
 const full=[...Array.from({length:498},(_,i)=>make('old-'+i)),manual,b],added=make('new');
 assert.deepEqual(Array.from(merge([a,b],[added,changed,b],full)),
  [...full.slice(1,498),b,make('a',{coreIndex:1,sourceOpponent:'Lux'}),added]);
});

test('main startup updater sweep is deferred, respects update operations and shares the retry mutex',async()=>{
 const {createRequire}=await import('node:module');
 const {createAppUpdaterCoordinator}=createRequire(import.meta.url)('../electron/kernel/app-updater-coordinator.cjs');
 const pending=Promise.withResolvers();
 let immediate,retry,sweeps=0,unrefs=0,quitting=true;
 const unref=()=>{unrefs++;};
 const coordinator=createAppUpdaterCoordinator({
  guard:()=>{},shell:{openPath:async()=>''},app:{getVersion:()=> '1.0.0',quit:()=>{}},
  updater:()=>({sweep:()=>{sweeps++;return pending.promise;}}),
  compareVersions:()=>1,releasePageUrl:()=>'',getState:()=>({preferences:{}}),
  isQuitting:()=>quitting,markQuitting:()=>{quitting=true;},publishProgress:()=>{},
  scheduleImmediate:callback=>{immediate=callback;return {unref};},
  scheduleTimeout:(callback,ms)=>{assert.equal(ms,15000);retry=callback;return {unref};},
 });
 assert.equal(sweeps,0);
 assert.equal(unrefs,2);
 immediate();
 assert.equal(coordinator.getFlight(),null);
 quitting=false;
 for(const [set,clear] of [
  [()=>coordinator.setFlight({}),()=>coordinator.setFlight(null)],
  [()=>coordinator.setInstallFlight({}),()=>coordinator.setInstallFlight(null)],
  [()=>coordinator.setAbort({}),()=>coordinator.setAbort(null)],
 ]){
  set();
  immediate();
  await Promise.resolve();
  assert.equal(sweeps,0);
  clear();
 }
 immediate();
 const flight=coordinator.getFlight();
 assert.ok(flight);
 await Promise.resolve();
 assert.equal(sweeps,1);
 retry();
 assert.equal(coordinator.getFlight(),flight);
 pending.reject(Error('isolated temporary installer lock'));
 await flight;
 assert.equal(sweeps,1);
 assert.equal(coordinator.getFlight(),null);
});

test('main schedules one detached cleanup retry after a slow startup updater sweep',async()=>{
 const {createRequire}=await import('node:module');
 const {createAppUpdaterCoordinator}=createRequire(import.meta.url)('../electron/kernel/app-updater-coordinator.cjs');
 const startup=Promise.withResolvers(),retry=Promise.withResolvers(),timers=[];
 let immediate,now=0,sweeps=0,quitting=false;
 const coordinator=createAppUpdaterCoordinator({
  guard:()=>{},shell:{openPath:async()=>''},app:{getVersion:()=> '1.0.0',quit:()=>{}},
  updater:()=>({sweep:()=>++sweeps===1?startup.promise:retry.promise}),
  compareVersions:()=>1,releasePageUrl:()=>'',getState:()=>({preferences:{}}),
  isQuitting:()=>quitting,markQuitting:()=>{quitting=true;},publishProgress:()=>{},
  scheduleImmediate:callback=>{immediate=callback;},
  scheduleTimeout:(callback,ms)=>{
   const timer={callback,ms,detached:false,unref(){this.detached=true;}};
   timers.push(timer);
   return timer;
  },
  now:()=>now,
 });
 immediate();
 const startupFlight=coordinator.getFlight();
 await Promise.resolve();
 assert.equal(sweeps,1);
 now=15000;
 timers[0].callback();
 assert.equal(coordinator.getFlight(),startupFlight);
 startup.reject(Error('isolated temporary installer lock'));
 await startupFlight;
 assert.equal(coordinator.getFlight(),null);
 assert.deepEqual(timers.map(({ms,detached})=>({ms,detached})),[
  {ms:15000,detached:true},{ms:15000,detached:true},
 ]);
 now+=15000;
 timers[1].callback();
 const retryFlight=coordinator.getFlight();
 assert.ok(retryFlight);
 await Promise.resolve();
 assert.equal(sweeps,2);
 retry.resolve();
 await retryFlight;
 assert.equal(coordinator.getFlight(),null);
 assert.equal(timers.length,2);
});

for(const [operation,phase,expected] of [
 ['check','idle',['sweep','check']],
 ['download','paused',['sweep','download']],
 ['install','ready',['sweep','check','install']],
 ['cancel','paused',['sweep','cleanup']],
])test(`main ${operation} waits for the active startup updater sweep`,async()=>{
 const {createRequire}=await import('node:module');
 const {createAppUpdaterCoordinator}=createRequire(import.meta.url)('../electron/kernel/app-updater-coordinator.cjs');
 const {compareVersions:compareAppVersion}=await import('../src/core/app-update.mjs');
 const sweep=Promise.withResolvers(),handlers=new Map(),calls=[],snapshots=[],release={version:'2.0.0',tag:'v2.0.0'};
 const service={
  sweep(){calls.push('sweep');return sweep.promise;},
  pending:async()=>null,
  check:async()=>{calls.push('check');return {status:'available',release};},
  download:async selected=>{calls.push('download');assert.equal(selected,release);return {version:release.version,bytes:100};},
  install:async()=>{calls.push('install');return {dryRun:true,launched:false};},
  cleanup:async()=>{calls.push('cleanup');},
 };
 let immediate,quitting=false;
 const coordinator=createAppUpdaterCoordinator({
  guard:(name,handler)=>handlers.set(name,handler),shell:{openPath:async()=>''},
  app:{getVersion:()=> '1.0.0',quit:()=>assert.fail('dry run must not quit')},
  updater:()=>service,compareVersions:compareAppVersion,releasePageUrl:()=>'',
  getState:()=>({preferences:{}}),isQuitting:()=>quitting,markQuitting:()=>{quitting=true;},
  publishProgress:status=>snapshots.push(status),
  scheduleImmediate:callback=>{immediate=callback;},scheduleTimeout:()=>({}),
 });
 if(phase!=='idle')coordinator.setStatus({phase,release,received:20,total:100});
 immediate();await Promise.resolve();
 let settled=false;
 const running=Promise.allSettled([handlers.get('app-update-'+operation)()]).then(([outcome])=>{settled=true;return outcome;});
 await new Promise(resolve=>setImmediate(resolve));
 const whileSweeping=[...calls],settledEarly=settled;
 if(operation==='check')sweep.reject(Error('isolated temporary installer lock'));
 else sweep.resolve();
 const outcome=await running;
 assert.deepEqual(whileSweeping,['sweep']);
 assert.equal(settledEarly,false);
 assert.equal(outcome.status,'fulfilled',outcome.reason?.message);
 assert.deepEqual(calls,expected);
 if(operation==='check')assert.equal(outcome.value.phase,'available');
 if(operation==='download'){
  assert.deepEqual([snapshots[0].phase,snapshots[0].received,snapshots[0].total],['downloading',20,100]);
  assert.equal(outcome.value.phase,'ready');
 }
 if(operation==='install')assert.equal(outcome.value.dryRun,true);
 if(operation==='cancel'){
  assert.equal(outcome.value,true);
  assert.equal(snapshots.at(-1).phase,'available');
 }
});

test('main bootstrap restores newer paused updates during startup sweep and preserves active transfer status',async()=>{
 const {createRequire}=await import('node:module');
 const {createAppUpdaterCoordinator}=createRequire(import.meta.url)('../electron/kernel/app-updater-coordinator.cjs');
 const {compareVersions:compareAppVersion}=await import('../src/core/app-update.mjs');
 const fixture=version=>{
  const sweep=Promise.withResolvers(),checkpoint=Promise.withResolvers(),release={version,tag:'v'+version};
  let immediate,reads=0,quitting=false;
  const coordinator=createAppUpdaterCoordinator({
   guard:()=>{},shell:{openPath:async()=>''},app:{getVersion:()=> '1.0.0',quit:()=>{}},
   updater:()=>({sweep:()=>sweep.promise,partial:()=>{reads++;return checkpoint.promise;}}),
   compareVersions:compareAppVersion,releasePageUrl:()=>'',
   getState:()=>({preferences:{appUpdateCheck:false}}),
   isQuitting:()=>quitting,markQuitting:()=>{quitting=true;},publishProgress:()=>{},
   scheduleImmediate:callback=>{immediate=callback;},scheduleTimeout:()=>({}),
  });
  return {
   coordinator,
   start:()=>{immediate();return coordinator.getFlight();},
   bootstrap:async()=>({appUpdate:await coordinator.readPausedForBootstrap()}),
   reads:()=>reads,
   reveal:()=>checkpoint.resolve({release,received:12,total:100,kind:'full',via:'direct'}),
   finish:()=>sweep.resolve(),
  };
 };
 for(const version of ['2.0.0','1.0.0','0.9.0']){
  const f=fixture(version),flight=f.start();
  f.reveal();
  const {appUpdate}=await f.bootstrap();
  f.finish();
  await flight;
  assert.equal(f.reads(),1);
  assert.equal(appUpdate.phase,version==='2.0.0'?'paused':'idle');
  if(version==='2.0.0')assert.equal(appUpdate.received,12);
 }
 const downloading=fixture('2.0.0');
 downloading.coordinator.setFlight(Promise.resolve());
 downloading.coordinator.setStatus({phase:'downloading',received:30});
 downloading.reveal();
 assert.equal((await downloading.bootstrap()).appUpdate.received,30);
 assert.equal(downloading.reads(),0);

 const starting=fixture('2.0.0');
 starting.coordinator.setFlight(Promise.resolve());
 starting.reveal();
 assert.equal((await starting.bootstrap()).appUpdate.phase,'idle');
 assert.equal(starting.reads(),0);

 const racing=fixture('2.0.0'),booting=racing.bootstrap();
 assert.equal(racing.reads(),1);
 racing.coordinator.setFlight(Promise.resolve());
 racing.coordinator.setStatus({phase:'downloading',received:42});
 racing.reveal();
 assert.equal((await booting).appUpdate.received,42);

 const cleared=fixture('2.0.0'),restoring=cleared.bootstrap();
 cleared.coordinator.setStatus({phase:'idle'});
 cleared.reveal();
 assert.equal((await restoring).appUpdate.phase,'idle');
});

test('main reads the exact manual-base metadata during preparation and installs only prepared catalogs',async()=>{
 const path=await import('node:path');
 const source=mainPerfSlice(' const prepareBaseData=',' // Do not discard a new hero').replace(/^ const .*?=await import\([^\n]+\);\r?\n/gm,'');
 for(const installer of ['installValidatedCatalog','configureCatalog']){
  const prepared=Promise.withResolvers(),started=Promise.withResolvers(),manual={token:'fixture-token'},catalog={},nextCatalog={};
  const installed=[];
  let manualReads=0,generation;
  const catalogCore={configureCatalog:value=>{assert.equal(installer,'configureCatalog');installed.push(value);}};
  if(installer==='installValidatedCatalog')catalogCore[installer]=value=>installed.push(value);
  const initial={catalog:{}},restored={catalog},updated={catalog:nextCatalog};
  const context=vm.createContext({path,root:'bundle',storeRoot:'profile',data:initial,catalogCore,guide:null,publishData(){},
   createGameDataPreparer:async()=>async data=>{assert.equal(data,initial);started.resolve();return prepared.promise;},
   readManualBase:async root=>{assert.equal(root,path.join('profile','data'));manualReads++;return manual;},
   generationBaseIdentity:()=> 'fixture-base',createDataFeedActivationGate:()=>()=>false,
   createDataGenerationCache:async options=>{generation=options;}});
  const booting=vm.runInContext('(async()=>{'+source+'})()',context);
  await started.promise;
  const duringPreparation=manualReads;
  prepared.resolve({data:restored});
  await booting;
  assert.equal(duringPreparation,1);
  assert.equal(manualReads,1);
  assert.equal(generation.manualBase,manual);
  assert.equal(installed[0],catalog);
  generation.replace(updated);
  generation.onChange({phase:'ready'});
  assert.equal(installed[1],nextCatalog);
  assert.equal(installed.length,2);
 }
});

test('game data preparation starts independent bundle and feed reads together and retains missing-feed fallback',async t=>{
 const path=await import('node:path');
 const {fileURLToPath}=await import('node:url');
 const {createGameDataPreparer}=await import('../services/game-data-prepare.mjs');
 const {BUNDLED_CATALOG}=await import('../src/core/catalog.mjs');
 const bundleRoot=fileURLToPath(new URL('../data',import.meta.url)),localRoot=path.join(bundleRoot,'wave2-fixture');
 const gameFile=path.join(bundleRoot,'game.json'),spellFile=path.join(bundleRoot,'spells.json');
 const game=JSON.parse(await fs.readFile(gameFile,'utf8')),readFile=fs.readFile.bind(fs),stat=fs.stat.bind(fs);
 const releaseBundle=Promise.withResolvers(),releaseFeeds=Promise.withResolvers(),feedEntered=Promise.withResolvers();
 const bundles=[],feeds=[];
 const feed=async file=>{feeds.push(path.basename(file));feedEntered.resolve();await releaseFeeds.promise;throw Error('isolated missing cache');};
 t.mock.method(fs,'readFile',async(file,...args)=>{
  if(file===gameFile||file===spellFile){bundles.push(path.basename(file));await releaseBundle.promise;}
  if(file===path.join(localRoot,'hex-rankings-feed.json'))return feed(file);
  return readFile(file,...args);
 });
 t.mock.method(fs,'stat',(file,...args)=>[path.join(localRoot,'hex-items-feed.json'),path.join(localRoot,'community-radar-feed.json')].includes(file)?feed(file):stat(file,...args));
 const initializing=createGameDataPreparer({bundleRoot,localRoot,catalogSummary:()=>({catalog:BUNDLED_CATALOG}),
  images:{imageEntries:()=>[],loadImageOverrides:async()=>({})}});
 const initialReads=[...bundles];
 releaseBundle.resolve();
 const prepare=await initializing,preparing=prepare(game,{restore:true});
 await feedEntered.promise;
 const initialFeeds=[...feeds];
 releaseFeeds.resolve();
 const {data}=await preparing;
 assert.deepEqual(initialReads,['game.json','spells.json']);
 assert.deepEqual(initialFeeds,['hex-rankings-feed.json','hex-items-feed.json','community-radar-feed.json']);
 assert.ok(Object.keys(data.spellbook).length);
 assert.equal(data.hexItemStats,null);
 assert.equal(data.communityRadar,null);
});

test('renderer bootstrap releases its extra data reference on success and failure',async()=>{
 const source=await fs.readFile(new URL('../src/app.mjs',import.meta.url),'utf8');
 const handoff=mainPerfSlice('saved=boot.state;','savedBase=',source);
 const initial={champions:[]},boot={data:initial,dataRevision:7,desktop:true};
 let installed;
 vm.runInNewContext(handoff,{boot,dataState:{bootstrap(value){installed=value;}}});
 assert.equal(installed.data,initial);
 assert.equal(installed.revision,7);
 assert.equal(boot.data,null);
 assert.equal(boot.desktop,true);

 const failedBoot={data:initial},error=Error('bootstrap failed');
 assert.throws(()=>vm.runInNewContext(handoff,{boot:failedBoot,dataState:{bootstrap(){throw error;}}}),e=>e===error);
 assert.equal(failedBoot.data,null);
});

// Capture, micro windows and resize

test('Hex capture bounds fullscreen thumbnails and crops windowed games against the actual thumbnail',async()=>{
 const file=new URL('../electron/hex-card-scanner.cjs',import.meta.url),source=await fs.readFile(file,'utf8'),module={exports:{}};
 let display,game,request,actualSize;
 const full={isEmpty:()=>false,getSize:()=>actualSize,crop:bounds=>({...bounds})},selected={isEmpty:()=>false};
 const electron={
  screen:{getDisplayMatching:()=>display,getPrimaryDisplay:()=>display},
  desktopCapturer:{getSources:async input=>{request=input;return [{display_id:'other'},{display_id:'8',thumbnail:full}];}},
  nativeImage:{createFromPath:path=>{assert.equal(path,'selected.png');return selected;}},
  ipcMain:{handle(){},removeHandler(){}}
 };
 const context={module,require:name=>name==='electron'?electron:{},clearTimeout,clearInterval};
 vm.runInNewContext(source.replace(' async function recognizeFallbackIconSlots',' globalThis.capture=captureGameImage;\n async function recognizeFallbackIconSlots'),context);
 const scanner=module.exports({getGameBounds:()=>game,isQuitting:()=>false});
 try{
  for(const [width,height,scaleFactor,window,expectedSize,shownSize,expectedCrop] of [
   [3840,2160,1,[0,0,3840,2160],[1920,1080],[1920,1080],[0,0,1920,1080]],
   [7680,4320,1,[2560,1440,1280,720],[3840,2160],[1920,1080],[640,360,320,180]],
   [7680,4320,1,[2560,1440,1280,720],[3840,2160],[3840,2160],[1280,720,640,360]],
   [1920,1080,2,[0,0,1920,1080],[1920,1080],[1920,1080],[0,0,1920,1080]],
   [1920,1080,1,[480,270,960,540],[1920,1080],[1920,1080],[480,270,960,540]],
   [2560,1440,1,[640,360,1280,720],[2560,1440],[1920,1080],[480,270,960,540]],
   [3440,1440,1,[-280,-200,2000,920],[3302,1382],[1720,720],[0,0,860,360]],
   [800,600,1,[200,150,400,300],[800,600],[800,600],[200,150,400,300]],
  ]){
   display={id:8,scaleFactor,bounds:{x:-width,y:-40,width,height}};
   const [x,y,gameWidth,gameHeight]=window;
   game={x:-width+x,y:-40+y,width:gameWidth,height:gameHeight};
   actualSize={width:shownSize[0],height:shownSize[1]};
   const {image:crop,displayId,captureBounds,gameBounds}=await context.capture();
   assert.deepEqual(Array.from(request.types),['screen']);
   assert.notEqual(crop,full);
   assert.equal(displayId,'8');
   assert.deepEqual({...gameBounds},game);
   assert.deepEqual([request.thumbnailSize.width,request.thumbnailSize.height],expectedSize);
   assert.deepEqual([crop.x,crop.y,crop.width,crop.height],expectedCrop);
   const [pixelX,pixelY,pixelWidth,pixelHeight]=expectedCrop;
   const xScale=width/shownSize[0],yScale=height/shownSize[1];
   assert.deepEqual({...captureBounds},{x:-width+pixelX*xScale,y:-40+pixelY*yScale,width:pixelWidth*xScale,height:pixelHeight*yScale});
  }
  display={id:8,scaleFactor:1,bounds:{x:0,y:0,width:7680,height:4320}};
  request=null;
  game={x:-500,y:100,width:800,height:600};assert.equal(await context.capture(),null);assert.equal(request,null);
  game=null;
  const fullscreen=await context.capture();
  assert.deepEqual({...fullscreen,captureBounds:{...fullscreen.captureBounds}},{image:full,displayId:'8',captureBounds:display.bounds,gameBounds:null});
  assert.deepEqual([request.thumbnailSize.width,request.thumbnailSize.height],[1920,1080]);
  request=null;
  assert.deepEqual({...await context.capture('selected.png')},{image:selected,displayId:null,captureBounds:null,gameBounds:null});
  assert.equal(request,null);
 }finally{scanner.destroy();}
});

async function microPerfFixture(source){
 const file=new URL('../electron/hex-micro-windows.cjs',import.meta.url);
 const {createRequire}=await import('node:module'),{EventEmitter}=await import('node:events'),{fileURLToPath}=await import('node:url');
 const require=createRequire(file),handlers=new Map(),windows=[],intervals=new Map();
 const area={x:0,y:0,width:1920,height:1040};
 const player={id:'Yasuo',name:'亚索',known:true,value:300};
 const value={model:{mode:'hex',champion:{id:'Yasuo',name:'亚索'},matchId:'5',equipment:{available:true,ally:{players:[player]},enemy:{players:[]}},hexMicroRoutes:[]}};
 let active=true,cursor={x:-100,y:-100},load=()=>Promise.resolve(),timerTicks=0;
 class Window extends EventEmitter{
  constructor(options){
   super();this.options=options;this.bounds={x:options.x||0,y:options.y||0,width:options.width,height:options.height};
   this.visible=false;this.destroyed=false;this.loads=[];this.scripts=[];this.pointer=[];this.ignore=[];
   this.webContents=new EventEmitter();this.webContents.id=windows.length+1;this.webContents.mainFrame={};
   this.webContents.send=(channel,payload)=>{if(channel==='hex-micro-pointer')this.pointer.push(payload&&{...payload});};
   this.webContents.setWindowOpenHandler=()=>{};
   this.webContents.executeJavaScript=async code=>{
    this.scripts.push(code);
    const nodes={b:{},p:{}};
    const height=vm.runInNewContext(code,{document:{querySelector:tag=>nodes[tag],body:{getBoundingClientRect:()=>({height:70})}}});
    this.tooltipContent=[nodes.b.textContent,nodes.p.textContent];return height;
   };
   windows.push(this);
  }
  getBounds(){return this.bounds;}
  setBounds(bounds){this.bounds=bounds;}
  isDestroyed(){return this.destroyed;}
  isVisible(){return this.visible;}
  showInactive(){if(!this.visible){this.visible=true;this.emit('show');}}
  hide(){if(this.visible){this.visible=false;this.emit('hide');}}
  destroy(){this.destroyed=true;this.visible=false;this.emit('closed');}
  setAlwaysOnTop(value){this.onTop=value;}
  isAlwaysOnTop(){return this.onTop;}
  setIgnoreMouseEvents(value){this.ignore.push(value);}
  loadFile(filePath){if(String(filePath).endsWith('hex-tooltip.html')){this.loads.push(filePath);return load();}}
  loadURL(url){this.loads.push(url);return load();}
 }
 const electron={BrowserWindow:Window,ipcMain:{handle:(name,fn)=>handlers.set(name,fn)},screen:{getCursorScreenPoint:()=>cursor}};
 const clock={
  setInterval(fn,ms){const handle={unref(){}};intervals.set(handle,{fn,ms});return handle;},
  clearInterval:handle=>intervals.delete(handle),setTimeout:()=>({unref(){}}),clearTimeout(){}
 };
 function loadCommonJS(code,peek){
  const module={exports:{}};
  vm.runInNewContext(code,{module,...clock,require:name=>name==='electron'?electron:name==='./window-peek.cjs'?peek:require(name)});
  return module.exports;
 }
 const peek=loadCommonJS(await fs.readFile(new URL('../electron/window-peek.cjs',import.meta.url),'utf8'));
 const create=loadCommonJS(source??await fs.readFile(file,'utf8'),peek);
 const micro=create({root:fileURLToPath(new URL('..',import.meta.url)),getState:()=>({selection:{mode:'hex'}}),
  getPayload:()=>value,getArea:()=>area,getGameBounds:()=>null,getScale:()=>1,getPreferences:()=>({guideHexRoutes:false}),
  isActive:()=>active,isQuitting:()=>false,onHide(){},onChange(){},diagnostic(){}});
 const call=(channel,...args)=>{
  const win=channel==='peek-control'?windows.find(w=>w.options.webPreferences.preload?.endsWith('peek-preload.cjs')):windows[0];
  const event={sender:win.webContents,senderFrame:win.webContents.mainFrame};
  return channel==='peek-control'?handlers.get(channel)(event,...args):handlers.get(channel)(event,'economy',...args);
 };
 return {micro,windows,player,call,setLoad:fn=>{load=fn;},setActive:value=>{active=value;},setCursor:point=>{cursor=point;},
  rate:()=>[...intervals.values()].reduce((rate,{ms})=>rate+1000/ms,0),
  tick(count=1){for(let i=0;i<count;i++)for(const {fn} of [...intervals.values()]){timerTicks++;fn();}return timerTicks;}
 };
}

test('Hex micro pointer polling sleeps when inactive or folded and deduplicates stationary IPC',async()=>{
 const f=await microPerfFixture();
 try{
  assert.equal(f.rate(),0);assert.equal(f.tick(25),0);
  f.micro.show();const [win]=f.windows;assert.equal(f.rate(),25);
  const point=()=>({x:win.bounds.x+8,y:win.bounds.y+8});
  f.setCursor(point());f.tick();assert.deepEqual(win.pointer,[]);assert.deepEqual(win.ignore,[true]);
  win.emit('ready-to-show');assert.equal(f.rate(),25);
  f.setCursor(point());f.tick();assert.deepEqual(win.pointer,[{x:8,y:8}]);assert.deepEqual(win.ignore,[true,false]);
  f.tick(25);assert.equal(win.pointer.length,1);assert.equal(win.ignore.length,2);
  const snapshot=()=>f.call('hex-micro-bootstrap');
  let payload=snapshot();
  assert.equal(await f.call('hex-micro-control','line',{context:payload.context,view:payload.view}),true);
  f.setCursor(point());f.tick();assert.equal(win.ignore.at(-1),true);
  const pointerCount=win.pointer.length;
  payload=snapshot();
  const region={action:'hide',x:4,y:4,width:16,height:16};
  assert.equal(f.call('hex-micro-regions',{context:payload.context,view:payload.view,rows:[region]}),true);
  f.tick();assert.equal(win.ignore.at(-1),false);assert.equal(win.pointer.length,pointerCount);
  const ignoreCount=win.ignore.length;
  f.player.value=650;f.micro.publish();f.tick();assert.equal(win.ignore.length,ignoreCount);
  assert.equal(f.call('hex-micro-regions',{context:payload.context,view:payload.view,rows:[]}),true);
  f.tick();assert.equal(win.ignore.at(-1),true);assert.equal(win.pointer.length,pointerCount);
  f.setCursor({x:-100,y:-100});f.tick(25);assert.deepEqual(win.pointer.slice(pointerCount),[null]);
  assert.equal(await f.call('hex-micro-control','fold',{context:payload.context,view:payload.view}),true);
  assert.equal(f.micro.visible(),true,'the edge handle counts as visible');assert.equal(f.rate(),0);
  assert.equal(f.call('peek-control','restore'),true);assert.equal(f.rate(),25);f.tick();assert.equal(win.pointer.length,pointerCount+2);
  f.micro.publish({});assert.equal(win.isVisible(),false);assert.equal(f.rate(),0);
  f.micro.resume();assert.equal(f.rate(),25);
  f.micro.suspend();assert.equal(f.rate(),0);f.micro.resume();assert.equal(f.rate(),25);
  f.setActive(false);f.micro.publish();assert.equal(f.rate(),0);f.setActive(true);f.micro.resume();assert.equal(f.rate(),25);
  assert.equal(await f.call('hex-micro-control','hide'),true);assert.equal(f.rate(),0);
  f.micro.show();assert.equal(f.rate(),25);f.micro.hide();assert.equal(f.rate(),0);
  f.micro.show();assert.equal(f.rate(),25);
 }finally{f.micro.destroy();}
 assert.equal(f.rate(),0);
});

test('Hex economy resumes pointer polling when live data arrives before a silent showInactive',async()=>{
 const f=await microPerfFixture();
 try{
  f.micro.show();const [win]=f.windows;
  win.emit('ready-to-show');
  assert.equal(f.windows.length,1);
  f.micro.publish({});
  assert.equal(win.isVisible(),false);
  assert.equal(f.rate(),0);
  assert.equal(f.tick(),0);

  win.showInactive=()=>{win.visible=true;};
  f.micro.publish();
  assert.equal(win.isVisible(),false);
  assert.equal(f.rate(),25);
  win.showInactive();
  assert.equal(win.isVisible(),true);
  f.tick();assert.deepEqual(win.pointer,[null]);
  f.setCursor({x:win.bounds.x+8,y:win.bounds.y+28});
  f.tick();
  assert.deepEqual(win.pointer,[null,{x:8,y:28}]);
 }finally{f.micro.destroy();}
});

test('Hex economy starts pointer polling when shown while suspended',async()=>{
 const f=await microPerfFixture();
 try{
  f.micro.show();const [economy]=f.windows;
  economy.emit('ready-to-show');
  f.setActive(false);
  f.micro.suspend();
  assert.equal(economy.isVisible(),false);
  assert.equal(f.rate(),0);

  f.setActive(true);
  f.micro.publish();
  assert.equal(economy.isVisible(),false);
  assert.equal(f.rate(),0);
  f.setCursor({x:economy.bounds.x+8,y:economy.bounds.y+28});
  economy.showInactive();
  assert.equal(economy.isVisible(),true);
  assert.equal(f.rate(),25);
  f.tick();
  assert.deepEqual(economy.pointer,[{x:8,y:28}]);

  f.micro.hide();
  assert.equal(economy.isVisible(),false);
  assert.equal(f.rate(),0);
 }finally{f.micro.destroy();}
});

test('Hex tooltip loads one strict shell and treats successive hover strings as text',async()=>{
 const f=await microPerfFixture();
 try{
  f.player.name='a <img src=x onerror="throw 1"> &';
  f.micro.show();f.windows[0].emit('ready-to-show');
  const {context}=f.call('hex-micro-bootstrap');
  const hover=x=>f.call('hex-micro-hover',{side:'ally',index:0,id:'Yasuo',context,rect:{x,y:10,width:18,height:18}});
  const shell=Promise.withResolvers();f.setLoad(()=>shell.promise);
  const older=hover(6),latest=hover(28),tip=f.windows[1];
  assert.equal(tip.loads.length,1);assert.equal(tip.scripts.length,0);
  assert.match(tip.loads[0].replace(/\\/g,'/'),/src\/hex-tooltip\.html$/);
  const html=await fs.readFile(tip.loads[0],'utf8');
  assert.match(html,/default-src 'none'; style-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'/);
  assert.doesNotMatch(html,/unsafe-inline/);
  assert.match(html,/<b><\/b><p><\/p>/);assert.doesNotMatch(html,/<img/);
  shell.resolve();assert.equal(await older,false);assert.equal(await latest,true);
  assert.deepEqual(tip.tooltipContent,[f.player.name,'公开装备标价 300 金；不含未花金币。']);
  assert.equal(tip.scripts.length,1);assert.doesNotMatch(tip.scripts[0],/innerHTML/);
  assert.equal(await hover(28),true);assert.equal(tip.scripts.length,1);
  f.player.value=650;f.micro.publish();assert.equal(await hover(28),true);
  assert.equal(tip.loads.length,1);assert.equal(tip.scripts.length,2);assert.match(tip.tooltipContent[1],/650 金/);
  tip.destroy();
  assert.equal(await hover(28),true,'destroying the shell clears its load promise and hover identity');
  assert.equal(f.windows[2].loads.length,1);
 }finally{f.micro.destroy();}
});

async function resizePerfFixture(control,source){
 const rootEvents=new Map(),windowEvents=new Map();
 const root={addEventListener:(name,fn)=>rootEvents.set(name,fn),setPointerCapture(){}};
 const window={addEventListener:(name,fn)=>windowEvents.set(name,fn)};
 const context={window};
 const code=source??await fs.readFile(new URL('../src/window-resize.mjs',import.meta.url),'utf8');
 vm.runInNewContext(code.replace(/^export /gm,''),context);
 context.installWindowResize(root,control);
 const event={target:{closest:()=>true},button:0,pointerId:1,preventDefault(){}};
 return {root,emit:(name,fields={})=>rootEvents.get(name)({...event,...fields}),blur:()=>windowEvents.get('blur')()};
}
const resizePerfTick=()=>new Promise(resolve=>setImmediate(resolve));

test('window resize drains only two cursor samples for 100 consecutive moves',async()=>{
 const calls=[],first=Promise.withResolvers();
 let cursor=0,inFlight=0,peak=0,blocked=false;
 const f=await resizePerfFixture(async(action,input)=>{
  calls.push([action,input&&{...input},cursor]);peak=Math.max(peak,++inFlight);
  try{if(action==='resize'&&!blocked){blocked=true;await first.promise;}}finally{inFlight--;}
 });
 f.emit('pointerdown');await resizePerfTick();
 f.emit('pointermove');await resizePerfTick();
 for(cursor=1;cursor<100;cursor++)f.emit('pointermove');
 f.emit('pointermove',{pointerId:2});
 f.blur();f.emit('lostpointercapture');f.emit('keydown',{key:'ArrowUp'});
 assert.deepEqual(calls.map(([action])=>action),['resize-start','resize']);
 first.resolve();await resizePerfTick();
 assert.equal(peak,1);assert.deepEqual(calls,[
  ['resize-start',undefined,0],['resize',undefined,0],['resize',undefined,100],
  ['resize-end',undefined,100],['resize-key',{axis:'height',delta:-10},100],
 ]);
});

test('window resize preserves both drags when the first resize-start is blocked',async()=>{
 const calls=[],first=Promise.withResolvers();
 const f=await resizePerfFixture(action=>{calls.push(action);if(calls.length===1)return first.promise;});
 for(const pointerId of [1,2]){
  f.emit('pointerdown',{pointerId});
  f.emit('pointermove',{pointerId});
  f.emit('pointerup',{pointerId});
 }
 assert.deepEqual(calls,['resize-start']);
 first.resolve();await resizePerfTick();
 assert.deepEqual(calls,['resize-start','resize','resize-end','resize-start','resize','resize-end']);
});

test('window resize preserves cursor samples on both sides of a keyboard command',async()=>{
 const calls=[],first=Promise.withResolvers();
 const f=await resizePerfFixture((action,value)=>{calls.push([action,value&&{...value}]);if(calls.length===1)return first.promise;});
 f.emit('pointerdown');
 f.emit('pointermove');
 f.emit('keydown',{key:'ArrowRight'});
 f.emit('pointermove');
 f.emit('pointerup');
 first.resolve();await resizePerfTick();
 assert.deepEqual(calls,[
  ['resize-start',undefined],['resize',undefined],['resize-key',{axis:'width',delta:10}],['resize',undefined],['resize-end',undefined],
 ]);
});

// Match history and ongoing games

test('history timelines serialize each inserted value once and retain the exact byte limit and eviction behavior',async(t)=>{
 const {createHistoryController}=await import('../src/match-history-controller.mjs');
 const strings=new Map(),raw='x'.repeat(64_000)+'-raw-timeline',stringify=JSON.stringify;
 let rawSerializations=0;
 t.mock.method(JSON,'stringify',(...args)=>{if(args[0]===raw)rawSerializations++;return stringify(...args);});
 const sizedTimeline=(id,length)=>({toJSON(){strings.set(id,(strings.get(id)||0)+1);return 'x'.repeat(length);}});
 const games=[1,2,3,4].map(id=>({id,participants:[]}));
 const timelines=[null,sizedTimeline(1,5_999_998),sizedTimeline(2,5_999_998),raw,sizedTimeline(4,11_999_999)];
 const history=createHistoryController({request:async(op,{id}={})=>{
  if(op==='page')return {handle:'fixture',games};
  if(op==='detail')return {game:games[id-1]};
  if(op==='timeline')return {timeline:timelines[id]};
  return {};
 }});
 const tab=await history.open();
 await history.detail(1,'timeline');
 await history.detail(2,'timeline');
 assert.deepEqual(Object.keys(tab.timelines),['1','2'],'the cache may hold exactly 24,000,000 bytes');
 await history.detail(3,'timeline');
 assert.deepEqual(Object.keys(tab.timelines),['2','3']);
 assert.equal(tab.details[1].timeline,undefined);
 assert.equal(tab.details[2].timeline,timelines[2]);
 assert.equal(tab.details[3].timeline,raw);
 await history.detail(4,'timeline');
 assert.equal(tab.details[4].error,'单局时间线超出内存上限');
 assert.deepEqual(Object.keys(tab.timelines),['2','3']);
 await history.detail(1,'timeline');
 assert.deepEqual(Object.keys(tab.timelines),['1','3']);
 assert.equal(tab.details[2].timeline,undefined);
 assert.deepEqual([...strings],[[1,1],[2,1],[4,1]]);
 assert.equal(rawSerializations,1);
 await history.load(tab);
 assert.deepEqual(Object.keys(tab.timelines),[]);
 await history.detail(3,'timeline');
 assert.equal(rawSerializations,2,'a fresh tab snapshot measures a reinserted primitive once');
});

test('history filter datalists keep order, caps and escaping while skipping repeat page and catalog scans',async()=>{
 const {advancedHistoryFilters}=await import('../src/match-history-filters-view.mjs');
 const {QUEUES}=await import('../src/core/match-history/model.mjs');
 const {escape}=await import('../src/ui.mjs');
 let pageReads=0,catalogReads=0;
 const data={
  champions:{first:{key:1,get name(){catalogReads++;return '英雄<&';}}},
  items:{42:{name:'装备"'},43:{id:42,name:'装备"&'}},
  runes:[{id:8000,name:'主系',slots:[{runes:[{id:8005,name:'符文'}]}]}],
  augments:[{id:9,name:'强化'}],
  spells:{Flash:{key:4,name:'闪现'}},
 };
 const makePlayer=(id,name,items=[])=>({puuid:id,name,items,runes:[8005,8111],spells:[4,12],augments:[9,10]});
 const makeGame=participants=>({get participants(){pageReads++;return participants;}});
 const first=makeGame([makePlayer('first<id>','旧名称',[42,99]),...Array.from({length:29},(_,index)=>makePlayer('player-'+index,'玩家 '+index)),makePlayer('beyond-participants','')]);
 const last=makeGame([makePlayer('first<id>','新名称"&'),makePlayer('','玩家<匿名>')]);
 const games=[first,...Array.from({length:498},()=>makeGame([])),last,makeGame([makePlayer('beyond-games','')])];
 const tab={id:'tab:7',page:{games},filter:{}};
 const lists=markup=>markup.match(/<datalist[\s\S]*?<\/datalist>/g)?.join('')||'';
 const prefix='history-filter-tab7-';
 const expected=[
  ['champion',[[1,'英雄<&']]],
  ['item',[[42,'装备"&'],[99,'历史 ID 99']]],
  ['style',[[8000,'主系']]],
  ['rune',[[8005,'符文'],[8111,'历史 ID 8111']]],
  ['augment',[[9,'强化'],[10,'历史 ID 10']]],
  ['spell',[[4,'闪现'],[12,'历史 ID 12']]],
  ['queue',Object.entries(QUEUES)],
  ['player',[['first<id>','新名称"&'],...Array.from({length:29},(_,index)=>['player-'+index,'玩家 '+index]),['玩家<匿名>','玩家<匿名>']]],
 ].map(([field,values])=>`<datalist id="${prefix}${field}">${values.map(([value,name])=>`<option value="${escape(value)}" label="${escape(name)} · ${escape(value)}">${escape(name)}</option>`).join('')}</datalist>`).join('');
 const html=advancedHistoryFilters(tab,data);
 assert.equal(lists(html),expected);
 for(let i=0;i<10;i++)assert.equal(advancedHistoryFilters(tab,data),html);
 assert.deepEqual([pageReads,catalogReads],[500,1]);
 assert.equal(lists(advancedHistoryFilters({...tab,id:8},data)),expected.replaceAll(prefix,'history-filter-8-'));
 assert.equal(catalogReads,1,'another page reuses already rendered static options');

 const cappedData={items:Object.fromEntries(Array.from({length:2048},(_,i)=>[i+100,{name:'装备 '+i}]))};
 const capped=lists(advancedHistoryFilters({id:1,page:{games:[first]}},cappedData));
 assert.equal((capped.match(/<datalist id="history-filter-1-item">(.*?)<\/datalist>/)[1].match(/<option /g)||[]).length,2048);
 assert.doesNotMatch(capped,/历史 ID 99/);
 assert.ok(capped.indexOf('history-filter-1-queue')<capped.indexOf('history-filter-1-player'));
 assert.ok(capped.indexOf('history-filter-1-player')<capped.indexOf('history-filter-1-rune'));
});

test('history filter datalist cache invalidates for detail enrichment, prepends and changed catalog references',async()=>{
 const {advancedHistoryFilters}=await import('../src/match-history-filters-view.mjs');
 const {createHistoryController}=await import('../src/match-history-controller.mjs');
 const game={id:1,participants:[{puuid:'player-one',name:'分页名称',items:[12]}]};
 const detailed={...game,participants:[{puuid:'player-one',name:'详情名称',items:[13]}]};
 const history=createHistoryController({request:async(op)=>{
  if(op==='page')return {handle:'fixture',games:[game]};
  if(op==='detail')return {game:detailed};
  if(op==='timeline')return {timeline:{frames:[]}};
  return {};
 }});
 const tab=await history.open(),data={items:{12:{name:'原装备'}}};
 const first=advancedHistoryFilters(tab,data);
 assert.match(first,/分页名称/);
 assert.match(first,/原装备/);
 tab.page.games.unshift({id:2,participants:[{name:'预览玩家'}]});
 assert.match(advancedHistoryFilters(tab,data),/预览玩家/);
 await history.detail(1,'timeline');
 const after=advancedHistoryFilters(tab,data);
 assert.match(after,/详情名称/);
 assert.match(after,/历史 ID 13/);
 assert.doesNotMatch(after,/分页名称/);
 data.items={13:{name:'新装备'}};
 assert.match(advancedHistoryFilters(tab,data),/新装备/);
 assert.doesNotMatch(advancedHistoryFilters(tab,data),/历史 ID 13|原装备/);
 const fresh={...data,items:{13:{name:'另一版本'}}};
 assert.match(advancedHistoryFilters(tab,fresh),/另一版本/);
 await history.load(tab);
 assert.match(advancedHistoryFilters(tab,data),/分页名称/);
 assert.doesNotMatch(advancedHistoryFilters(tab,data),/详情名称|预览玩家/);
});

test('ongoing premade inference runs on game inputs while timeline waves still refresh team analysis',async()=>{
 const {createOngoingGameController}=await import('../src/ongoing-game-controller.mjs');
 const member={key:'member',puuid:'fixture-player',team:'LOBBY'};
 const roster={key:'fixture',session:'fixture',phase:'lobby',queue:420,teams:{LOBBY:[member.key]},players:[member]};
 const calls=[],teamSamples=[];
 let nextRoster=roster,failed=false;
 const c=createOngoingGameController({
  settings:{count:24,details:8},
  request:async(op,p)=>{
   if(op==='roster')return nextRoster;
   if(op==='page'){
    if(failed)throw Error('history offline');
    return {handle:'fixture',hasMore:!p.start,games:Array.from({length:p.count},(_,i)=>({id:p.start+i+1,queue:420}))};
   }
   if(op==='timeline')return {timeline:{frames:[]}};
   return {};
  },
  analyze:(_games,{timelines}={})=>({samples:Object.keys(timelines||{}).length}),
  teamAnalyze:values=>{const count=values.reduce((sum,value)=>sum+value.samples,0);teamSamples.push(count);return count;},
  infer:(games,visible,threshold)=>{calls.push([games.length,visible,threshold]);return [{times:threshold}];},
 });
 await c.refresh();
 assert.deepEqual(calls,[[20,[member.puuid],5],[24,[member.puuid],5]]);
 assert.ok(teamSamples.includes(4),'the first timeline wave reached the team analysis');
 assert.equal(c.state.teamAnalysis.LOBBY,8);
 assert.deepEqual(c.state.groups,[{times:5,count:5,inferred:true}]);
 await c.configure({sort:'kda'});
 assert.equal(calls.length,2);
 await c.configure({threshold:6});
 assert.deepEqual(calls.at(-1),[24,[member.puuid],6]);
 nextRoster={...roster,players:[{...member,hidden:true}]};
 await c.refresh();
 await c.configure({sort:'default'});
 assert.deepEqual(calls.at(-1),[24,[],6]);

 nextRoster=roster;
 await c.refresh();
 failed=true;
 await c.reloadPlayer(member.key);
 assert.deepEqual(calls.at(-1),[0,[member.puuid],6]);
 failed=false;
 await c.reloadPlayer(member.key);
 assert.deepEqual(calls.slice(-2),[[20,[member.puuid],6],[24,[member.puuid],6]]);
 assert.equal(c.state.teamAnalysis.LOBBY,8);
});

// Favorites and renderer widgets

test('collapsed team favorites skip every member build and expanded cards use the current selection and data',async()=>{
 const {registerHooks}=await import('node:module');
 const componentUrl=new URL('../src/generated/FavoriteList.mjs?favorite-perf',import.meta.url).href;
 const summaryUrl=new URL('../src/favorites-view.mjs?favorite-perf',import.meta.url).href;
 const buildsUrl=new URL('../src/core/builds.mjs',import.meta.url).href;
 const counted='data:text/javascript,'+encodeURIComponent(`import {getBuild as build} from ${JSON.stringify(buildsUrl)};
  export const sources=[];
  export function getBuild(champion,role,data,selection){sources.push(data.buildSource);return build(champion,role,data,selection);}`);
 const hook=registerHooks({resolve(specifier,context,next){
  if(context.parentURL===componentUrl&&specifier==='../favorites-view.mjs')return {url:summaryUrl,shortCircuit:true};
  if(context.parentURL===summaryUrl&&specifier==='./core/builds.mjs')return {url:counted,shortCircuit:true};
  return next(specifier,context);
 }});
 let component;
 try{({default:component}=await import(componentUrl));}finally{hook.deregister();}
 const {sources}=await import(counted);
 const data=JSON.parse(await fs.readFile(new URL('../data/game.json',import.meta.url),'utf8'));
 const selection={id:'Ashe',role:'bottom',mode:'rift',laterIds:[987654]};
 const favorites=Array.from({length:100},(_,i)=>({id:'team-'+i,type:'team',version:data.version,
  configurations:Array.from({length:5},()=>({...selection}))}));
 const ctx={data,favorites,...component.data(),...component.methods};
 function render(){
  ctx.rows=component.computed.rows.call({data:ctx.data,favorites:ctx.favorites});
  ctx.dataVersion=component.computed.dataVersion.call(ctx);
  const nodes=[];
  function visit(node){if(node&&typeof node==='object'){nodes.push(node);if(Array.isArray(node.children))node.children.forEach(visit);}}
  visit(component.render(ctx,[],ctx,{},ctx,ctx));
  return nodes;
 }
 const panels=nodes=>nodes.filter(n=>n.type==='details');
 const members=nodes=>nodes.filter(n=>n.props?.['data-action']==='open-team-build');
 const memberIndexes=nodes=>members(nodes).map(n=>[n.props['data-index'],n.props['data-member']]);
 const summaries=nodes=>nodes.filter(n=>n.props?.innerHTML?.includes('aria-label="当前资料还原出装"')).map(n=>n.props.innerHTML);
 const expectedIndexes=favorites.flatMap((favorite,index)=>favorite.configurations.map((_,member)=>[index,member]));
 let nodes=render();
 assert.equal(panels(nodes).length,100);
 assert.ok(panels(nodes).every(n=>!Object.hasOwn(n.props,'open')));
 assert.deepEqual(memberIndexes(nodes),expectedIndexes);
 assert.equal(summaries(nodes).length,0);
 assert.equal(sources.length,0);
 panels(nodes)[4].props.onToggle({currentTarget:{open:true}});
 nodes=render();
 assert.equal(sources.length,5);
 assert.deepEqual(memberIndexes(nodes),expectedIndexes);
 assert.equal(summaries(nodes).length,5);
 assert.ok(summaries(nodes).every(html=>html.includes('已移除装备 #987654')));
 ctx.data={...data,items:{...data.items,987654:{id:987654,name:'新资料的备选装备'}},buildSource:{region:'kr',tier:'diamond_plus'}};
 ctx.favorites=[{...favorites[4],configurations:[selection]}];
 nodes=render();
 assert.equal(sources.length,6);
 assert.equal(sources.at(-1),ctx.data.buildSource);
 assert.deepEqual(memberIndexes(nodes),[[0,0]]);
 assert.equal(summaries(nodes).length,1);
 assert.match(summaries(nodes)[0],/新资料的备选装备/);
 panels(nodes)[0].props.onToggle({currentTarget:{open:false}});
 nodes=render();
 assert.deepEqual(memberIndexes(nodes),[[0,0]]);
 assert.equal(summaries(nodes).length,0);
 assert.equal(sources.length,6);
});

async function widgetPaintFixture(kind,initial,showHover=()=>true){
 const {guideRenderContext}=await import('../src/guide-render-context.mjs');
 const {holdRenderDuringPointer}=await import('../src/pointer-render.mjs');
 const views=await import('../src/hex-micro-view.mjs');
 const source=(await fs.readFile(new URL('../src/'+kind+'.mjs',import.meta.url),'utf8')).replace(/^import .*;\r?\n/gm,'');
 const events=new Map(),frames=[],hovers=[],reports=[];
 const counts={paints:0,queries:0,repaints:0},line={setAttribute(){}};
 let node,update,onPointer,hit=null;
 const root={dataset:{},className:'',contains:target=>!!target&&target===node,addEventListener(){},
  querySelector(){counts.queries++;return null;},querySelectorAll(){counts.queries++;return [];},
  set innerHTML(markup){counts.paints++;if(node)node.isConnected=false;node=markup?{isConnected:true,closest(){return this;}}:null;}};
 const document={body:{},documentElement:{dataset:{},style:{setProperty(){}}},getElementById:()=>root,
  addEventListener:(name,fn)=>{const callbacks=events.get(name)||[];callbacks.push(fn);events.set(name,callbacks);},
  querySelector(){counts.queries++;return line;},querySelectorAll(){counts.queries++;return [];},elementFromPoint:()=>hit};
 const api={bootstrap:async()=>initial,onUpdate:fn=>{update=fn;},onMeasure(){},onPointer:fn=>{onPointer=fn;},
  hover:async input=>{hovers.push(input);return showHover(input);},regions:async input=>{reports.push(input);}};
 await vm.runInNewContext('(async()=>{'+source+'\n})()',{
  window:{guide:api,skillWidget:api,hexMicro:api},document,innerHeight:100,innerWidth:300,
  requestAnimationFrame:fn=>frames.push(fn),ResizeObserver:class{observe(){}},setTimeout,clearTimeout,
  ...views,guideRenderContext,holdRenderDuringPointer,e:String,applyPresentation(){},windowResizeGrip:'',installWindowResize(){},
  skillSummary:()=>({text:'QWE',detail:'Q'}),renderGuide:()=>'<button data-action="fold">fold</button>',
  createGameTooltips:()=>({close(){},repaint(_root,paint){counts.repaints++;paint();}}),
 });
 const emit=(name,event)=>{for(const fn of events.get(name)||[])fn(event);};
 const flush=()=>{for(const fn of frames.splice(0))fn();};
 flush();
 return {counts,hovers,reports,frames,flush,update,emit,get node(){return node;},point:(target,point)=>{hit=target;onPointer(point);}};
}

for(const kind of ['skill','guide','hex-micro'])test(kind+' skips identical paints and detaches a pressed control when its identity changes',async()=>{
 const value={referenceRevision:1,context:'game-one',session:'one',active:true,kind:'routes',expanded:true,layout:'full',view:1,
  routes:[{id:'r1',title:'route',items:[],augments:[]},{id:'r2',title:'route 2',items:[],augments:[]}]};
 const f=await widgetPaintFixture(kind,value),original=f.node,before={...f.counts};
 assert.equal(before.paints,1);
 for(let i=0;i<10;i++)f.update(structuredClone(value));
 assert.deepEqual(f.counts,before);
 assert.equal(f.frames.length,0);
 assert.equal(f.node,original);
 if(kind==='hex-micro'){
  for(let i=0;i<5;i++)f.update({...value,view:2});
  assert.equal(f.frames.length,1);assert.deepEqual(f.counts,before);
  f.flush();assert.deepEqual(f.reports.map(report=>report.view),[1,2]);
 }
 f.emit('pointerdown',{button:0,isPrimary:true,target:original});
 f.update({...value,context:'game-two',referenceRevision:2});
 assert.equal(original.isConnected,false);
 assert.equal(f.counts.paints,2);
});

test('a stationary economy hover follows a repainted price without another pointer IPC',async()=>{
 const equipment=value=>({available:true,ally:{value,players:[{id:'Ashe',name:'艾希',known:true,value}]},enemy:{value:0,players:[]},difference:value});
 const value={active:true,kind:'economy',context:'one',session:'one',view:1,layout:'full',equipment:equipment(300)};
 const f=await widgetPaintFixture('hex-micro',value);
 const row={classList:{contains:kind=>kind==='ally'}};
 const hint={closest:selector=>selector.includes('[data-micro-id]')?hint:selector==='.ally,.enemy'?row:null,
  getBoundingClientRect:()=>({left:0,top:0,right:20,bottom:20})};
 hint.parentElement={children:[hint]};
 f.point(hint,{x:5,y:5});
 const first=f.hovers.length;
 assert.equal(f.hovers.at(-1).id,'Ashe');
 f.update({...value,equipment:equipment(650)});f.flush();
 assert.equal(f.hovers.length,first+1);
 assert.equal(f.hovers.at(-1).id,'Ashe');
 f.update({...value,equipment:equipment(650)});f.flush();
 assert.equal(f.hovers.length,first+1);
 f.point(null,null);assert.equal(f.hovers.at(-1),null);
});

test('a stationary hint retries a transient shell failure once and stops on persistent failure',async()=>{
 const value={active:true,kind:'routes',layout:'full',view:1,routes:[],context:'same',hero:{id:'Ashe'},pending:'等待'};
 for(const recovers of [true,false]){
  let attempts=0;
  const f=await widgetPaintFixture('hex-micro',value,input=>!input||(++attempts===2&&recovers));
  const hint={dataset:{microPending:'true'},classList:{contains:()=>false},
   closest:selector=>selector.includes('[data-micro-id]')?hint:null,getBoundingClientRect:()=>({top:0,left:0,right:16,bottom:16})};
  f.point(hint,{x:3,y:5});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.frames.length,1);f.flush();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(attempts,2);assert.equal(f.frames.length,0);
 }
});
