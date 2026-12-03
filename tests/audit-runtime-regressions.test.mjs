import test from 'node:test';
import assert from 'node:assert/strict';


async function auditHudFixture({probeStaticFrames=false,initialGame={x:-1350,y:60,width:1050,height:700}}={}){
 const {readFile}=await import('node:fs/promises');
 const {EventEmitter}=await import('node:events');
 const {createRequire}=await import('node:module');
 const {runInNewContext}=await import('node:vm');
 const {createHexAutoSession}=await import('../src/core/hex-auto-session.mjs');
 const url=new URL('../electron/hex-card-scanner.cjs',import.meta.url);
 const realRequire=createRequire(url);
 const windows=[],captures=[],crops=[],results=[],timers=new Set(),handlers=new Map();
 const left={id:10,scaleFactor:1.5,bounds:{x:-1600,y:-180,width:1600,height:1000},workArea:{x:-1600,y:-180,width:1600,height:960}};
 const right={id:20,scaleFactor:1,bounds:{x:0,y:0,width:1920,height:1080},workArea:{x:0,y:0,width:1920,height:1040}};
 const screen=new EventEmitter();
 let game=initialGame,recognized=0,iconProbes=0,sourceIds=[20,10],bandSignature='one';
 let recognize=async()=>({status:'ok',rows:[{text:'fixture',x:100,y:100,width:90,height:24}]});
 screen.getDisplayMatching=rect=>rect.x<0?left:right;
 screen.getPrimaryDisplay=()=>right;
 screen.getCursorScreenPoint=()=>cursor;
 let cursor={x:3000,y:3000};
 function image(width,height,id){
  return {
   getSize:()=>({width,height}),isEmpty:()=>false,
   crop:rect=>{crops.push({id,...rect});return image(rect.width,rect.height,id);},
   resize:options=>image(options.width,options.height||Math.round(height*options.width/width),id),
   toBitmap:()=>Buffer.from(bandSignature),
   toPNG:()=>Buffer.from(String(id))
  };
 }
 class Window extends EventEmitter{
  constructor(options){
   super();windows.push(this);
   const {x,y,width,height}=options;
   this.bounds={x,y,width,height};
   this.visible=false;
   this.destroyed=false;
   this.ignored=true;
   this.messages=[];
   this.webContents=Object.assign(new EventEmitter(),{mainFrame:{},setWindowOpenHandler(){},send:(name,payload)=>this.messages.push({name,payload})});
  }
  loadFile(){}
  setAlwaysOnTop(){}
  setIgnoreMouseEvents(value){this.ignored=value;}
  isDestroyed(){return this.destroyed;}
  isVisible(){return this.visible;}
  setBounds(bounds){this.bounds=bounds;}
  getContentBounds(){return this.bounds;}
  showInactive(){this.visible=true;this.emit('show');}
  hide(){this.visible=false;this.emit('hide');}
  destroy(){this.destroyed=true;this.emit('closed');}
 }
 const slots=[{id:1,ocrScore:1},{id:2,ocrScore:1},{id:3,ocrScore:1}];
 const dependencies={
  'hex-card-ocr.mjs':{createPersistentOcrWorker:()=>({recognizeFrame:buffer=>{recognized++;return recognize(buffer);},isReady:()=>true})},
  'hex-card-matcher.mjs':{
   loadAugmentTemplates:async()=>[],
   quickDetectHexCards:()=>{iconProbes++;return {visible:false};},
   detectAugmentOffersFromOcrLines:lines=>lines.length?{
    visible:true,slots,geometry:{normCentersX:[.32,.55,.78],normTitleY:.45},missingSlots:[]
   }:{visible:false,slots:[],geometry:null,missingSlots:[0,1,2]},
   computeBandSignature:buffer=>String(buffer),
   bandSignatureChanged:(before,after)=>before!==after,
  },
  'hex-augment-tiers.mjs':{},
  'hex-auto-session.mjs':{createHexAutoSession},
  'hex-hud-layout.mjs':{},
  'hex-overlay.mjs':{hexOverlayState:result=>result},
 };
 const electron={
  BrowserWindow:Window,screen,
  ipcMain:{handle:(key,value)=>handlers.set(key,value),removeHandler:key=>handlers.delete(key)},
  desktopCapturer:{getSources:async({thumbnailSize})=>{
   captures.push(thumbnailSize);
   return sourceIds.map(id=>({display_id:String(id),thumbnail:image(thumbnailSize.width,thumbnailSize.height,id)}));
  }},
  nativeImage:{createFromPath:()=>image(1280,720,'file')},
 };
 const module={exports:{}};
 runInNewContext((await readFile(url,'utf8')).replaceAll('import(','importDependency('),{
  module,require:name=>name==='electron'?electron:realRequire(name),
  importDependency:async name=>dependencies[name.split('/').at(-1)],
  setTimeout(fn,delay){const timer={fn,delay};timers.add(timer);return timer;},
  clearTimeout:timer=>timers.delete(timer),
  setInterval:()=>({}),clearInterval(){},
 });
 const scanner=module.exports({
  root:process.cwd(),getData:()=>({version:'fixture',augments:[]}),getHero:()=>null,getOwned:()=>[],
  getGameBounds:()=>game,isQuitting:()=>false,onResult:value=>results.push(value),probeStaticFrames,
 });
 const active={active:true,foreground:true,gameId:'fixture'};
 scanner.setContext(active);
 return {
  scanner,active,windows,captures,crops,results,screen,left,
  recognize:fn=>{recognize=fn;},recognized:()=>recognized,iconProbes:()=>iconProbes,
  sources:value=>{sourceIds=value;},signature:value=>{bandSignature=value;},cursor:value=>{cursor=value;},
  move:bounds=>{game=bounds;scanner.setContext(active);},
  invoke:(window,name,...args)=>handlers.get(name)({sender:window.webContents,senderFrame:window.webContents.mainFrame},...args),
  async tick(delay){
   const timer=[...timers].find(row=>row.delay===delay);
   assert.ok(timer,'expected watcher delay '+delay);
   timers.delete(timer);
   await timer.fn();
  },
 };
}

test('audit #12 feedback keeps an unconfirmed key until the draft changes or succeeds',async t=>{
 const {EventEmitter}=await import('node:events');
 const {createFeedbackClient}=await import('../services/feedback.mjs');
 t.mock.timers.enable({apis:['setTimeout']});
 let now=100000,destroyed=0;
 const attempts=[];
 const client=createFeedbackClient({version:'1.2.2',now:()=>now,request(_url,{headers},receive){
  const req=new EventEmitter();
  req.end=()=>attempts.push({key:headers['X-Feedback-Idempotency-Key'],respond(statusCode,body){
   const res=Object.assign(new EventEmitter(),{statusCode});
   receive(res);
   res.emit('data',Buffer.from(JSON.stringify(body)));
   res.emit('end');
  }});
  req.destroy=()=>{destroyed++;};
  return req;
 }});
 const submit=text=>client.send({text,images:[],consent:true});
 const initial=submit('fixture');
 const timeout=assert.rejects(initial,/提交结果尚未确认/);
 t.mock.timers.tick(20000);
 await timeout;
 assert.equal(destroyed,1);
 assert.equal(client.status().retryAfterMs,0);
 const first=attempts[0].key;
 assert.match(first,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

 const retry=submit('fixture');
 assert.equal(attempts[1].key,first);
 attempts[1].respond(503,{error:'feedback unavailable',uncertain:true});
 await assert.rejects(retry,/提交结果尚未确认/);
 assert.equal(client.status().retryAfterMs,30000);
 now+=30000;

 const modified=submit('edited fixture');
 const next=attempts[2].key;
 assert.notEqual(next,first);
 attempts[2].respond(201,{id:next});
 assert.deepEqual(await modified,{id:next});
 now+=30000;

 const resubmitted=submit('edited fixture');
 const third=attempts[3].key;
 assert.notEqual(third,next);
 attempts[3].respond(201,{id:third});
 assert.deepEqual(await resubmitted,{id:third});
});

async function feedbackFixture(t,now){
 const {once}=await import('node:events');
 const {default:fs}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {default:path}=await import('node:path');
 const {createFeedbackServer}=await import('../relay/feedback-server.mjs');
 const root=await fs.mkdtemp(path.join(tmpdir(),'rift-feedback-audit-'));
 let service;
 t.after(async()=>{
  await service?.stop();
  await fs.rm(root,{recursive:true,force:true});
 });
 service=await createFeedbackServer({directory:root,now});
 const listening=once(service.server,'listening');
 service.server.listen(0,'127.0.0.1');
 await listening;
 const url='http://127.0.0.1:'+service.server.address().port;
 return {
  root,store:service.store,
  post:async(key,body,address='192.0.2.8')=>{
   const reply=await fetch(url+'/v1/feedback',{method:'POST',headers:{
    'content-type':'application/json','x-feedback-client-ip':address,'x-feedback-idempotency-key':key,
   },body:JSON.stringify(body)});
   return {status:reply.status,body:await reply.json()};
  },
  health:async()=>{
   const reply=await fetch(url+'/healthz');
   assert.equal(reply.status,200);
   return reply.json();
  },
 };
}

test('audit #12 feedback saves one receipt and charges quota once across concurrent retries',async t=>{
 const {randomUUID}=await import('node:crypto');
 const {readdir}=await import('node:fs/promises');
 const now=Date.now(),fixture=await feedbackFixture(t,()=>now);
 const key=randomUUID(),payload={version:1,appVersion:'1.2.2',text:'fixture',images:[]};
 const receipt={status:201,body:{id:key}};
 assert.deepEqual(await Promise.all([fixture.post(key,payload),fixture.post(key,payload)]),[receipt,receipt]);
 assert.deepEqual(await readdir(fixture.root),[key+'.json']);
 assert.deepEqual(await fixture.post(key,{...payload,text:'changed'},'192.0.2.9'),{
  status:409,body:{error:'idempotency key conflict'},
 });
 assert.deepEqual(await fixture.post('invalid',payload),{
  status:400,body:{error:'invalid idempotency key'},
 });
 assert.equal((await fixture.post(randomUUID(),payload)).status,201);
 assert.equal((await fixture.post(randomUUID(),payload)).status,201);
 assert.equal((await fixture.post(randomUUID(),payload)).status,429);
 assert.deepEqual(await fixture.post(key,payload),receipt);
 assert.equal((await readdir(fixture.root)).length,3);
});

test('audit feedback cleanup skips a bad UUID entry and reports only retention metrics',async t=>{
 const {randomUUID}=await import('node:crypto');
 const {default:fs}=await import('node:fs/promises');
 const {default:path}=await import('node:path');
 const now=Date.UTC(2026,0,12),expired=new Date(now-8*86400000);
 const fixture=await feedbackFixture(t,()=>now);
 const payload={version:1,appVersion:'1.2.2',text:'private fixture',images:[]};
 const expiredPaths=[];
 for(let index=0;index<2;index++){
  const {id}=await fixture.store.save(payload);
  expiredPaths.push(path.join(fixture.root,id+'.json'));
 }
 for(const file of expiredPaths)await fs.utimes(file,expired,expired);
 const bad=path.join(fixture.root,randomUUID()+'.json');
 await fs.mkdir(bad);
 await fixture.store.prune();
 assert.deepEqual(await fs.readdir(fixture.root),[path.basename(bad)]);
 assert.ok((await fs.lstat(bad)).isDirectory());
 assert.deepEqual(await fixture.health(),{
  ok:true,service:'rift-buddy-feedback',lastCleanupAt:new Date(now).toISOString(),
  cleanupErrors:1,oldestExpiredAgeSec:0,
 });
});

test('audit feedback validates PNG chunks once and commits only by renaming a complete staging file',async t=>{
 const {randomUUID}=await import('node:crypto');
 const {default:fs}=await import('node:fs/promises');
 const {syncBuiltinESMExports}=await import('node:module');
 const {default:path}=await import('node:path');
 const {default:zlib}=await import('node:zlib');
 const now=Date.now(),fixture=await feedbackFixture(t,()=>now),key=randomUUID();
 // One transparent RGBA pixel with IHDR, IDAT and IEND.
 const data=Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c48900000010494441547801010500faff000000000000050001647895380000000049454e44ae426082','hex').toString('base64');
 const image={type:'image/png',data};
 const from=path.join(fixture.root,'.'+key+'.json.tmp'),to=path.join(fixture.root,key+'.json');
 const crc32=zlib.crc32,rename=fs.rename,chunks=[];
 let committed=0;
 const crc=t.mock.method(zlib,'crc32',bytes=>{
  chunks.push(bytes.toString('ascii',0,4));
  return crc32(bytes);
 });
 const atomic=t.mock.method(fs,'rename',async(source,target)=>{
  if(target===to){
   assert.equal(source,from);
   await assert.rejects(fs.stat(to),{code:'ENOENT'});
   const staged=JSON.parse(await fs.readFile(source,'utf8'));
   assert.equal(staged.id,key);
   assert.deepEqual(staged.images,[image]);
   committed++;
  }
  return rename(source,target);
 });
 syncBuiltinESMExports();
 try{
  const payload={version:1,appVersion:'1.2.2',text:'',images:[image]};
  assert.deepEqual(await fixture.post(key,payload),{status:201,body:{id:key}});
  assert.deepEqual(chunks,['IHDR','IDAT','IEND']);
  assert.equal(committed,1);
  assert.deepEqual(await fs.readdir(fixture.root),[key+'.json']);
 }finally{
  atomic.mock.restore();
  crc.mock.restore();
  syncBuiltinESMExports();
 }
});

test('audit #3 projects a mixed-DPI negative-origin partial capture through its actual desktop rectangle',async t=>{
 const f=await auditHudFixture({initialGame:{x:-1770,y:-100,width:1390,height:800}});
 t.after(()=>f.scanner.destroy());
 f.recognize(async png=>{
  assert.equal(String(png),'10');
  return {status:'ok',rows:[{text:'fixture',x:100,y:100,width:90,height:24}]};
 });
 await f.tick(420);
 assert.deepEqual(f.crops[0],{id:10,x:0,y:108,width:1647,height:1080});
 const w=f.windows[0];
 assert.ok(w);
 assert.ok(Math.abs(w.bounds.x+w.bounds.width/2-(-1600+1220*.55))<1);
 const crossScreen={x:-950,y:-100,width:1700,height:800};
 f.move(crossScreen);
 f.signature('cross-screen');
 await f.tick(320);
 assert.ok(f.crops.some(crop=>crop.id===10&&crop.x>0));
});

test('audit #3 skips an ambiguous set of screen sources without invoking OCR',async t=>{
 const f=await auditHudFixture();
 t.after(()=>f.scanner.destroy());
 f.sources([20,30]);
 await f.tick(420);
 assert.equal(f.recognized(),0);
 assert.equal(f.windows.length,0);
});

test('audit #4 moves the live scan and retires its old click regions from cached offers',async t=>{
 const f=await auditHudFixture();
 t.after(()=>f.scanner.destroy());
 await f.tick(420);
 const w=f.windows[0];
 w.emit('ready-to-show');
 const before={...w.bounds};
 const payload=w.messages.at(-1).payload;
 const view={width:before.width,height:before.height,scale:1,layoutVersion:payload.layoutVersion,offerRevision:payload.offerRevision};
 const button={x:20,y:22,width:35,height:18};
 f.cursor({x:before.x+25,y:before.y+26});
 assert.equal(f.invoke(w,'hex-scan-regions',[button],view),true);
 assert.equal(w.ignored,false);
 f.move({x:-1230,y:70,width:1050,height:700});
 assert.equal(w.bounds.x,before.x+120);
 assert.equal(w.bounds.y,before.y+10);
 assert.equal(w.ignored,true);
 assert.equal(f.invoke(w,'hex-scan-regions',[button],view),false);
 assert.equal(w.messages.at(-1).payload.offerRevision,view.offerRevision);
 assert.ok(w.messages.at(-1).payload.layoutVersion>view.layoutVersion);
 const movedLayout=w.messages.at(-1).payload.layoutVersion;
 f.left.workArea={...f.left.workArea,height:820};
 f.screen.emit('display-metrics-changed');
 assert.ok(w.messages.at(-1).payload.layoutVersion>movedLayout);
 assert.equal(f.recognized(),1);
 assert.equal(f.results.length,1);
});

test('audit #5 ignores a manual result after an intervening blur and preserves diagnostic files',async t=>{
 const f=await auditHudFixture();
 t.after(()=>f.scanner.destroy());
 let finish,entered;
 const started=new Promise(resolve=>{entered=resolve;});
 const waiting=new Promise(resolve=>{finish=resolve;});
 f.recognize(()=>{entered();return waiting;});
 const live=f.scanner.scan();
 await started;
 f.scanner.setContext({...f.active,foreground:false});
 f.scanner.setContext(f.active);
 const ok={status:'ok',rows:[{text:'fixture',x:100,y:100,width:90,height:24}]};
 finish(ok);
 assert.equal(await live,null);
 assert.equal(f.results.length,0);
 assert.equal(f.windows.length,0);

 f.recognize(async()=>ok);
 await f.scanner.scan();
 const first=f.windows[0];
 first.emit('ready-to-show');
 assert.equal(first.isVisible(),true);
 f.scanner.setContext({...f.active,foreground:false});
 assert.equal(first.isVisible(),false);
 const diagnostic=await f.scanner.scan({imagePath:'external.png'});
 assert.equal(diagnostic.diagnosticOnly,true);
 const fileWindow=f.windows.at(-1);
 fileWindow.emit('ready-to-show');
 f.scanner.setContext({active:false,foreground:false,gameId:'changed'});
 assert.equal(fileWindow.isVisible(),true);
});

test('audit #7 backs off repeated OCR timeouts, then settles a successful empty static frame',async t=>{
 const f=await auditHudFixture();
 t.after(()=>f.scanner.destroy());
 f.recognize(async()=>({status:'timeout',rows:[]}));
 await f.tick(420);
 await f.tick(500);
 assert.equal(f.recognized(),2);
 f.recognize(async()=>({status:'empty',rows:[]}));
 await f.tick(1000);
 await f.tick(420);
 assert.equal(f.recognized(),3);
 assert.equal(f.iconProbes(),0);
 assert.equal(f.results.length,0);
});

test('audit #7 tries automatic icon recognition when the ready OCR engine has no language',async t=>{
 const f=await auditHudFixture();
 t.after(()=>f.scanner.destroy());
 f.recognize(async()=>({status:'no_language_pack',rows:[]}));
 await f.tick(420);
 await f.tick(420);
 assert.equal(f.iconProbes(),1);
 assert.equal(f.recognized(),1);
});

test('audit #7 PowerShell OCR handshake publishes the same disabled engine state as the native worker',{skip:process.platform!=='win32'},async t=>{
 const {default:childProcess}=await import('node:child_process');
 const {default:fs}=await import('node:fs/promises');
 const {EventEmitter,once}=await import('node:events');
 const {syncBuiltinESMExports}=await import('node:module');
 const launched=new EventEmitter(),child=new EventEmitter();
 child.stdin=Object.assign(new EventEmitter(),{write:t.mock.fn(),end(){}});
 child.stdout=Object.assign(new EventEmitter(),{setEncoding(){}});
 child.kill=()=>{child.killed=true;};
 t.mock.method(fs,'mkdtemp',async()=> 'mock-ocr-dir');
 const writes=t.mock.method(fs,'writeFile',async()=>{});
 t.mock.method(fs,'rm',async()=>{});
 t.mock.method(childProcess,'spawn',command=>{
  assert.equal(command,'powershell.exe');
  launched.emit('start');
  return child;
 });
 syncBuiltinESMExports();
 const {createPersistentOcrWorker}=await import('../services/hex-card-ocr.mjs');
 const worker=createPersistentOcrWorker();
 t.after(async()=>{
  await worker.destroy();
  child.emit('exit');
  t.mock.restoreAll();
  syncBuiltinESMExports();
 });
 const started=once(launched,'start'),warmup=worker.warmup();
 await started;
 const script=writes.mock.calls[0].arguments[1];
 assert.match(script, /WriteLine\('READY ' \+ .*engine = \(\$null -ne \$engine\)/);
 child.stdout.emit('data','READY {"engine":false,"language":""}\n');
 assert.equal(await warmup,true);
 assert.deepEqual(worker.engineInfo(),{engine:false,language:''});
 assert.deepEqual(await worker.recognizeFrame(Buffer.from('fixture')),{status:'no_language_pack',rows:[]});
 assert.equal(child.stdin.write.mock.callCount(),0);
});

test('audit HUD polls static cards with small thumbnails and takes a full frame when the band changes',async t=>{
 const f=await auditHudFixture({probeStaticFrames:true});
 t.after(()=>f.scanner.destroy());
 await f.tick(420);
 await f.tick(320);
 await f.tick(320);
 assert.equal(f.recognized(),1);
 assert.ok(f.captures[0].width>480);
 assert.ok(f.captures.slice(1).every(frame=>frame.width<=480&&frame.height<=270));
 f.signature('changed');
 await f.tick(320);
 assert.equal(f.recognized(),2);
 assert.ok(f.captures.at(-1).width>480);
});

test('audit window observer invalidates failed workers, backs off a single restart and cancels it on stop',async t=>{
 const {EventEmitter}=await import('node:events');
 const {startWindowObserver}=await import('../services/window-observer.mjs');
 t.mock.timers.enable({apis:['setTimeout','Date'],now:0});
 const children=[],seen=[],errors=[];
 const observer=startWindowObserver({executable:'fixture.exe',onSnapshot:value=>seen.push(value),onError:message=>errors.push(message),spawnChild(){
  const child=Object.assign(new EventEmitter(),{
   stdin:Object.assign(new EventEmitter(),{end(){}}),
   stdout:Object.assign(new EventEmitter(),{setEncoding(){}}),
   exitCode:null,signalCode:null,
  });
  children.push(child);
  return child;
 }});
 t.after(()=>observer.stop());
 const pushGame=child=>child.stdout.emit('data','{"game":{"x":5,"y":10,"width":800,"height":600}}\n');
 pushGame(children[0]);
 assert.equal(seen[0].game.x,5);
 for(const [index,delay] of [500,1000,2000,4000,8000,8000].entries()){
  const child=children[index];
  child.emit('error',Error('fixture'));
  child.emit('exit',1);
  pushGame(child);
  assert.equal(seen.length,1);
  t.mock.timers.tick(delay);
  assert.equal(children.length,index+1);
  child.emit('close',1);
  t.mock.timers.tick(delay-1);
  assert.equal(children.length,index+1);
  t.mock.timers.tick(1);
  assert.equal(children.length,index+2);
 }
 const last=children.at(-1);
 last.emit('exit',1);last.emit('close',1);
 assert.equal(errors.length,7);
 observer.stop();
 t.mock.timers.tick(16000);
 assert.equal(children.length,7);
});


const auditUpdateRelease={version:'8.1.0',tag:'v8.1.0'};

test('audit a successful direct read retires the failed helper before explicit rune and item writes',async t=>{
 const [fs,path,os,{runInNewContext},{createHelperManager}]=await Promise.all([
  import('node:fs/promises'),import('node:path'),import('node:os'),import('node:vm'),import('../services/client-helper.mjs'),
 ]);
 const userData=await fs.mkdtemp(path.join(os.tmpdir(),'rift-buddy-audit-helper-'));
 const installPath='D:/synthetic-game',pipeCalls=[],directWrites=[];
 let failed=false;
 const helper=createHelperManager({userData,bundleRoot:userData,executable:process.execPath,isPackaged:true,
  getInstallPath:()=>installPath,readClient:async()=>({connected:true,origin:'direct'}),
  launch:async()=>{},historyService:{clear(){},execute:async()=>({origin:'direct'})},
  send:async(_,operation)=>{
   pipeCalls.push(operation);
   if(operation==='ping')return {ready:true};
   if(operation==='status'&&!failed)return {connected:true,origin:'helper'};
   throw Error('synthetic helper stopped');
  },
 });
 t.after(async()=>{await helper.shutdown();await fs.rm(userData,{recursive:true,force:true});});
 await helper.ensure(installPath);
 const prior=await helper.statusWithTransport(installPath);
 const priorSelection=helper.captureSelection();
 assert.equal(prior.client.origin,'helper');
 assert.equal(priorSelection.helper,true);
 failed=true;
 const fallback=await helper.statusWithTransport(installPath);
 assert.equal(fallback.client.origin,'direct');
 assert.equal(helper.active(),false);
 assert.equal(helper.captureSelection().helper,false);
 assert.equal(priorSelection.isCurrent(),false);
 assert.equal(helper.transportCurrent(prior.transport),false);
 assert.deepEqual(await helper.history('page',{},fallback.transport),{origin:'direct'});

 const main=await fs.readFile(new URL('../electron/main.cjs',import.meta.url),'utf8');
 const handlers=new Map(),state={preferences:{installPath},ownedPageId:'synthetic-page'};
 const written={complete:true},data={runes:[]};
 const vmContext={helper,state,data,applyingRunes:false,importingItemSet:false,
  guard:(action,handle)=>handlers.set(action,handle),
  runeContext:{validateRuneWriteContext:value=>value},itemSetCore:{validateItemSet:value=>value},
  beginPreparation:()=>({operationId:1}),finishPreparation:()=>({revision:1}),
  preservePreparationResult:async value=>value,
  lcu:{writeRunePage:async input=>{directWrites.push(['runes',input]);return written;}},
  itemSetService:{importItemSet:async input=>{directWrites.push(['items',input]);return written;}},
 };
 for(const action of ['apply-runes','import-item-set']){
  const start=main.indexOf(` guard('${action}',`),close='\n });',end=main.indexOf(close,start+1);
  assert.ok(start>=0&&end>start);
  const source=main.slice(start,end+close.length).replace("await import('../src/core/rune-context.mjs')",'runeContext');
  runInNewContext(source,vmContext);
 }
 const page={primaryStyleId:1,subStyleId:2,selectedPerkIds:[]},context={sessionGameId:'synthetic'},itemSet={title:'synthetic'};
 assert.equal((await handlers.get('apply-runes')(page,context)).complete,true);
 assert.equal((await handlers.get('import-item-set')(itemSet)).complete,true);
 assert.deepEqual(directWrites.map(([route,input])=>[route,{...input}]),[
  ['runes',{page,context,ownedPageId:state.ownedPageId,installPath,trees:data.runes}],
  ['items',{itemSet,data,installPath}],
 ]);
 assert.deepEqual(pipeCalls,['ping','status','status','shutdown']);
});

async function auditUpdateFixture(t){
 const [fs,path,os,crypto,{EventEmitter},core,payload,{createAppUpdateService}]=await Promise.all([
  import('node:fs/promises'),import('node:path'),import('node:os'),import('node:crypto'),import('node:events'),
  import('../src/core/app-update.mjs'),import('../scripts/installer-payload.mjs'),import('../services/app-update.mjs'),
 ]);
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'rift-buddy-audit-update-')),installDir=path.join(root,'installed');
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 await fs.mkdir(installDir);await fs.writeFile(path.join(installDir,'runtime.bin'),'mock old runtime');
 const version='8.0.0',base=await payload.payloadManifest(installDir,version),baseText=payload.installManifestText(base);
 await fs.writeFile(path.join(installDir,payload.INSTALL_MANIFEST),baseText);
 const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
 const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
 const release=auditUpdateRelease,deltaFile=core.deltaFileName(version,release.version),setupFile=core.setupFileName(release.version);
 const delta=Buffer.from('synthetic delta installer'),full=Buffer.from('synthetic full installer');
 const manifestFile=core.deltaManifestName(release.version),sumFile=core.checksumFileName(release.version);
 const manifest={schema:1,version:release.version,packages:[{from:version,baseManifestSha256:sha(baseText),file:deltaFile,bytes:delta.length,sha256:sha(delta)}]};
 const routes=new Map([[deltaFile,delta],[setupFile,full]]),hits=[];
 const publish=(value,checksumSuffix='')=>{
  const text=JSON.stringify(value);routes.set(manifestFile,text);
  routes.set(sumFile,`${sha(text)}  ${manifestFile}\n${sha(full)}  ${setupFile}\n${checksumSuffix}`);
 };
 publish(manifest);
 const request=(url,_,callback)=>{
  const req=new EventEmitter(),name=url.pathname.split('/').at(-1);
  hits.push(name);req.destroy=()=>{};
  req.end=()=>queueMicrotask(()=>{
   const res=new EventEmitter(),data=routes.get(name);
   res.statusCode=data==null?404:200;
   res.headers=data==null?{}:{'content-length':String(Buffer.byteLength(data))};
   callback(res);if(data!=null)res.emit('data',Buffer.from(data));res.emit('end');
  });
  return req;
 };
 const service=options=>createAppUpdateService({currentVersion:version,installDir,tempDir:path.join(root,'downloads'),storeFile:path.join(root,'pending.json'),request,insecureHosts:['github.com','gitee.com'],...options});
 return {fs,path,root,base,sha,privateKey,publicKey,release,deltaFile,setupFile,manifestFile,manifest,full,delta,routes,hits,publish,service};
}

test('audit updater offers an explicit, SHA-256-verified full download after an incremental failure',async t=>{
 const f=await auditUpdateFixture(t),service=f.service();
 const {createAppUpdaterCoordinator}=(await import('../electron/kernel/app-updater-coordinator.cjs')).default;
 const {appUpdatePanel}=await import('../src/app-update-view.mjs');
 const progress=[];
 const coordinator=createAppUpdaterCoordinator({updater:()=>service,publishProgress:snapshot=>progress.push(snapshot),isQuitting:()=>false,startBackgroundSweeps:false});
 coordinator.setStatus({phase:'available',release:f.release});
 f.routes.set(f.deltaFile,Buffer.from('untrusted corrupt payload'));
 await assert.rejects(coordinator.handlers['app-update-download'](),error=>error.incremental===true);
 const failed=coordinator.getStatus();
 assert.equal(failed.incrementalFailed,true);
 assert.match(appUpdatePanel({update:failed}),/data-action="app-update-download-full"/);
 assert.doesNotMatch(appUpdatePanel({update:{...failed,incrementalFailed:false}}),/data-action="app-update-download-full"/);
 assert.doesNotMatch(appUpdatePanel({update:{...failed,release:{...failed.release,manualOnly:true}}}),/data-action="app-update-download-full"/);
 assert.ok(!f.hits.includes(f.setupFile));
 f.hits.length=0;
 const ready=await coordinator.handlers['app-update-download']({forceFull:true});
 assert.equal(ready.record.kind,'full');assert.equal(ready.record.sha256,f.sha(f.full));
 assert.ok(progress.some(snapshot=>snapshot.phase==='downloading'&&snapshot.incrementalFailed===false));
 assert.ok(!f.hits.includes(f.manifestFile));
 await service.cleanup();
 f.routes.set(f.setupFile,Buffer.alloc(f.full.length));
 await assert.rejects(service.download(f.release,{forceFull:true}),/校验不一致/);
});

test('audit Ed25519 delta manifests authenticate the baseline, size, name and hash with a pinned key',async t=>{
 const f=await auditUpdateFixture(t),service=f.service({releasePublicKey:f.publicKey});
 const {signReleaseManifest,verifyReleaseManifest}=await import('../services/app-update-signature.mjs');
 const signed=signReleaseManifest('delta',f.manifest,f.privateKey);
 f.publish(signed);
 assert.equal((await service.download(f.release)).kind,'incremental');
 await service.cleanup();
 for(const change of [{baseManifestSha256:f.sha('another baseline')},{bytes:f.delta.length+1},{sha256:f.sha('modified')},{file:'other.exe'}]){
  const tampered={...signed,packages:[{...signed.packages[0],...change}]};
  assert.throws(()=>verifyReleaseManifest('delta',tampered,f.publicKey),/签名无效/);
 }
 assert.throws(()=>verifyReleaseManifest('delta',{...signed,version:'8.1.1'},f.publicKey),/签名无效/);
 f.publish({...signed,packages:[{...signed.packages[0],baseManifestSha256:f.sha('another baseline')}]});
 f.hits.length=0;
 await assert.rejects(service.download(f.release),error=>error.incremental===true&&error.releaseSignature===true);
 assert.ok(!f.hits.includes(f.deltaFile)&&!f.hits.includes(f.setupFile));
 f.publish(f.manifest);
 assert.equal((await service.download(f.release)).kind,'incremental');
 await service.cleanup();
 f.publish({...signed,signature:'invalid'});
 assert.equal((await f.service().download(f.release)).kind,'incremental');
});

test('audit Ed25519 full installer signatures bind the checksum and byte count and remain optional',async t=>{
 const f=await auditUpdateFixture(t),service=f.service({releasePublicKey:f.publicKey});
 const {signedChecksumLine}=await import('../services/app-update-signature.mjs');
 const manifest={schema:1,version:f.release.version,file:f.setupFile,bytes:f.full.length,sha256:f.sha(f.full)};
 f.publish(f.manifest,signedChecksumLine(manifest,f.privateKey));
 assert.equal((await service.download(f.release,{forceFull:true})).kind,'full');
 await service.cleanup();
 f.publish(f.manifest,signedChecksumLine({...manifest,bytes:f.full.length+1},f.privateKey));
 await assert.rejects(service.download(f.release,{forceFull:true}),/校验不一致/);
 f.publish(f.manifest,signedChecksumLine({...manifest,sha256:f.sha('different installer')},f.privateKey));
 await assert.rejects(service.download(f.release,{forceFull:true}),/签名无效/);
 assert.equal(await service.pending(),null);
 f.publish(f.manifest);
 assert.equal((await service.download(f.release,{forceFull:true})).kind,'full');
});

test('audit Ed25519 mirror manifest verifies the signed split list and rejects a tampered part',async t=>{
 const f=await auditUpdateFixture(t),service=f.service({releasePublicKey:f.publicKey});
 const {packageGiteeMirror}=await import('../scripts/package-gitee-mirror.mjs');
 const {mirrorManifestName}=await import('../src/core/app-update.mjs');
 const file=f.path.join(f.root,f.setupFile);await f.fs.writeFile(file,f.full);
 const result=await packageGiteeMirror({installer:{version:f.release.version,output:file,bytes:f.full.length,sha256:f.sha(f.full)},outputDir:f.path.join(f.root,'mirror'),partBytes:10,signingKey:f.privateKey});
 const manifestFile=mirrorManifestName(f.release.version);
 for(const name of [manifestFile,...result.manifest.parts.map(part=>part.name)])f.routes.set(name,await f.fs.readFile(f.path.join(result.outputDir,name)));
 const release={...f.release,source:'gitee',githubAvailable:false,giteeAvailable:true};
 assert.equal((await service.download(release,{forceFull:true})).via,'gitee');
 await service.cleanup();
 const parts=result.manifest.parts.map((part,index)=>index?part:{...part,sha256:f.sha('tampered part')});
 f.routes.set(manifestFile,JSON.stringify({...result.manifest,parts}));
 f.hits.length=0;
 await assert.rejects(service.download(release,{forceFull:true}),/签名无效/);
 assert.deepEqual(f.hits,[manifestFile]);
});

test('audit silent update failures show recovery and restart only the verified previous app',async t=>{
 const f=await auditUpdateFixture(t);
 const {installerScript}=await import('../scripts/installer-script.mjs');
 const {EventEmitter}=await import('node:events');
 const script=installerScript({version:f.release.version,directory:'mock-bundle',output:'mock-delta.exe',icon:'mock.ico',files:['开黑搭子.exe'],baseManifest:'mock-base.json'});
 assert.match(script,/SilentInstall silent/);
 assert.match(script,/GetOptions\} \$4 "\/NOFAILUREUI" \$5\s+IfErrors 0 install_abort\s+MessageBox MB_OK\|MB_ICONSTOP/);
 assert.doesNotMatch(script,/IfSilent/);
 assert.match(script,/IfFileExists "\$PLUGINSDIR\\restart-old\.txt" 0 install_abort\s+SetOutPath "\$PreviousInstallDir"\s+Exec .*开黑搭子\.exe/);
 const lifecycle=await f.fs.readFile(new URL('../scripts/installer-lifecycle.ps1',import.meta.url),'utf8');
 assert.match(lifecycle,/if\(\$RestoreErrors\.Count\)[\s\S]*?foreach\(\$Row in \$Base\.files\)\{VerifyFile[\s\S]*?WriteAllText\(\$RestartFile,'verified'\)/);
 for(const diagnosticNoUi of [false,true]){
  const calls=[],service=f.service({diagnosticNoUi,spawnImpl:(...args)=>{
   calls.push(args);const child=new EventEmitter();queueMicrotask(()=>child.emit('spawn'));return child;
  }});
  await service.download(f.release);await service.install();
  assert.deepEqual(calls[0][1],diagnosticNoUi?['/S','/NOFAILUREUI']:['/S']);
  assert.equal(calls[0][2].windowsHide,undefined);
  await service.cleanup();
 }
});

test('audit interrupted delta preparation preserves the release and a same-version rerun repairs corrupt assets',async t=>{
 const f=await auditUpdateFixture(t);
 const {buildSingleDelta}=await import('../scripts/package-delta-update.mjs');
 const {INSTALL_MANIFEST}=await import('../scripts/installer-payload.mjs');
 const target={...f.base,version:f.release.version},baseFile=f.path.join(f.root,'installed',INSTALL_MANIFEST);
 const checksumFile=f.path.join(f.root,'SHA256SUMS.txt'),latest={output:f.path.join(f.root,f.setupFile),sha256:f.sha(f.full)};
 const sum=`${latest.sha256}  ${f.setupFile}\n`;
 await f.fs.writeFile(checksumFile,sum);
 const output=f.path.join(f.root,f.deltaFile),manifestFile=f.path.join(f.root,f.manifestFile);
 const options={baseFile,latest,target,checksumFile,bundle:{directory:f.root},signingKey:f.privateKey};
 const assets=async()=>Promise.all([f.fs.readFile(output),f.fs.readFile(manifestFile),f.fs.readFile(checksumFile)]);
 const bytes=Buffer.alloc(80);bytes.write('MZ');bytes.writeUInt32LE(64,60);bytes.write('PE',64);
 const build=async(_,staged)=>{assert.notEqual(staged,output);await f.fs.writeFile(staged,bytes);};
 const first=await buildSingleDelta({...options,compile:build});
 assert.equal(first.reused,false);const original=await assets();
 await f.fs.writeFile(output,'corrupt previous package');
 const interrupted=await assets();
 await assert.rejects(buildSingleDelta({...options,compile:async(_,staged)=>{await f.fs.writeFile(staged,'partial');throw Error('simulated compiler interruption');}}),/compiler interruption/);
 assert.deepEqual(await assets(),interrupted);
 const repaired=await buildSingleDelta({...options,compile:build});
 assert.equal(repaired.reused,false);assert.deepEqual(await assets(),original);
 await f.fs.writeFile(checksumFile,sum);
 const reused=await buildSingleDelta({...options,compile:()=>assert.fail('verified package should be reused')});
 assert.equal(reused.reused,true);assert.deepEqual(await assets(),original);
 assert.ok(!(await f.fs.readdir(f.root)).some(name=>name.startsWith('.delta-stage-')));
});


test('audit #2 a failed share restore keeps auto-room ownership through party departure or disabling rooms', async t => {
 const {harness} = await import('./fixtures/auto-room-harness.mjs');
 const {AUTO_PARTY_GONE_MS} = await import('../src/core/room-auto.mjs');
 for (const reason of ['leave-party', 'disable']) {
  let created;
  const h = harness({onSocket: socket => created.resolve(socket)});
  t.after(() => h.dispose());
  const client = {connected: true, phase: 'Lobby', party: {status: 'lobby', key: 'party-rename1', lobbyCount: 2}, own: {summonerId: '99'}};
  h.setPreferences({roomNick: '队友'});
  h.setClient(client);
  const join = async () => {
   created = Promise.withResolvers();
   const done = h.queueRoomAuto();
   const socket = await Promise.race([created.promise, done.then(() => assert.fail('no relay handshake requested'))]);
   socket.open();
   socket.welcome();
   await done;
   return socket;
  };
  await join();
  h.handlers.get('room-publish')({lineup: [{role: 'mid', champion: 'Ahri'}], pick: null, mode: 'rift'});
  const publish = h.roomUsagePublisher.publish.bind(h.roomUsagePublisher);
  let restores = 0;
  t.mock.method(h.roomUsagePublisher, 'publish', (share, options) => {
   if (options?.restoring) { restores++; throw Error('fixture restore failed'); }
   return publish(share, options);
  });
  h.setClient({...client, own: {...client.own, riotId: 'Test#CN1'}});
  const socket = await join();
  assert.equal(restores, 1);
  assert.equal(h.snapshot().key, client.party.key);
  assert.equal(socket.readyState, 1);
  if (reason === 'disable') await h.disableWhileSaving(Promise.resolve());
  else {
   h.setClient({...client, party: {status: 'none', lobbyCount: 0}});
   await h.queueRoomAuto();
   h.clock.value += AUTO_PARTY_GONE_MS;
   await h.queueRoomAuto();
  }
  assert.equal(h.snapshot().key, null);
  assert.equal(socket.readyState, 3);
 }
});


async function auditSignedData(t) {
 const [{signedSnapshot}, fs, path, os] = await Promise.all([
  import('./fixtures/signed-snapshot.mjs'), import('node:fs/promises'), import('node:path'), import('node:os'),
 ]);
 const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rift-audit-generation-'));
 t.after(() => fs.rm(root, {recursive: true, force: true}));
 const signed = await signedSnapshot();
 return {...signed, root, fs, path, download: async endpoint => {
  assert.ok(signed.responses.has(endpoint), 'missing signed fixture ' + endpoint);
  return Buffer.from(signed.responses.get(endpoint));
 }};
}


test('audit #1 disabling autoSync or expiring the lobby observation defers a signed candidate', async t => {
 const {createDataFeedActivationGate} = await import('../services/data-feed.mjs');
 const {createDataGenerationCache} = await import('../services/data-generation-cache.mjs');
 const {runInNewContext} = await import('node:vm');
 const f = await auditSignedData(t);
 const source = await f.fs.readFile(new URL('../electron/main.cjs', import.meta.url), 'utf8');
 const start = source.indexOf(' const observeFeedPhase='), end = source.indexOf(' let publishedBase=', start);
 const save = source.indexOf(' synchronizeSavedState=previous=>{'), done = source.indexOf('\n };', save);
 assert.ok(start >= 0 && end > start && save >= 0 && done > save);
 const state = {preferences: {autoSync: true}};
 let now = Date.now();
 const gate = runInNewContext(source.slice(start, end) + source.slice(save, done + 4) +
  '\n;({observe:observeSignedFeedPhase, canActivate:canActivateOptionalFeed, save:synchronizeSavedState})', {
  createDataFeedActivationGate: opts => createDataFeedActivationGate({...opts, clock: () => now}),
  state, updating: false, applyingRunes: false, importingItemSet: false, catalogStore: {isMutating: () => false},
  data: {}, normalizeBuildSource: () => undefined, roomUsagePublisher: null, postgameLifecycle: null,
  guideFeatureSignature: () => '', lastGuideFeatures: '',
 });
 let current = f.bundle.game, replacements = 0;
 const cache = await createDataGenerationCache({
  root: f.root, keys: f.keys, download: f.download, canActivate: gate.canActivate, getData: () => current,
  prepare: async bundle => structuredClone(bundle.game), replace(next) { current = next; replacements++; },
 });
 const lobby = {connected: true, phase: 'Lobby'};
 gate.observe(lobby);
 assert.equal(gate.canActivate(), true);
 const previous = state.preferences;
 state.preferences = {autoSync: false};
 gate.save(previous);
 assert.equal(gate.canActivate(), false);
 assert.equal((await cache.check()).phase, 'pending');
 assert.equal(await cache.activate(), false);
 assert.equal(replacements, 0);
 state.preferences = {autoSync: true};
 gate.save({autoSync: false});
 assert.equal(gate.canActivate(), false);
 gate.observe(lobby);
 now += 60000;
 assert.equal(await cache.activate(), false);
 gate.observe({connected: true, phase: 'ChampSelect'});
 assert.equal(await cache.activate(), false);
 gate.observe(lobby);
 assert.equal(await cache.activate(), true);
 assert.equal(replacements, 1);
});


test('audit #20 a cached release recovers missing optional feeds independently without downloading base assets', async t => {
 const {syncLiveServerSnapshot} = await import('../services/live-snapshot-sync.mjs');
 const {PAIRS_FEED_PATH} = await import('../services/pairs-feed.mjs');
 const {HEX_ITEMS_FEED_PATH} = await import('../services/hex-items-feed.mjs');
 const f = await auditSignedData(t);
 const enabled = new Set(), requests = [];
 const options = {keys: f.keys, cacheDir: f.root, fallbackDir: 'tests/fixtures/snapshot-16.20', fetcher: async url => {
  const endpoint = new URL(url).pathname;
  requests.push(endpoint);
  if ([PAIRS_FEED_PATH, HEX_ITEMS_FEED_PATH].includes(endpoint) && !enabled.has(endpoint)) return new Response(null, {status: 404});
  const bytes = f.responses.get(endpoint);
  return bytes ? new Response(bytes) : new Response(null, {status: 404});
 }};
 const first = await syncLiveServerSnapshot(options);
 assert.equal(first.release, f.manifest.release);
 assert.equal(first.data.pairStatistics, null);
 assert.equal(first.data.hexItemStats, null);
 assert.ok(requests.some(url => url.startsWith('/v3/assets/')));
 const meta = () => f.fs.readFile(f.path.join(f.root, 'meta.json'), 'utf8').then(JSON.parse);
 const initial = await meta();
 for (const path of [PAIRS_FEED_PATH, HEX_ITEMS_FEED_PATH]) {
  requests.length = 0;
  enabled.add(path);
  const next = await syncLiveServerSnapshot(options);
  assert.equal(next.release, first.release);
  assert.ok(requests.includes(path));
  assert.ok(requests.every(url => !url.startsWith('/v3/assets/')));
  assert.deepEqual(next.data.pairStatistics, f.pairs);
  assert.deepEqual(next.data.hexItemStats, enabled.has(HEX_ITEMS_FEED_PATH) ? f.hexItems : null);
  assert.equal((await meta()).directory, initial.directory);
  if (path === HEX_ITEMS_FEED_PATH) assert.ok(!requests.includes(PAIRS_FEED_PATH));
 }
 const offline = await syncLiveServerSnapshot({...options, fetcher: async () => { throw Error('fixture offline'); }});
 assert.equal(offline.source, 'live-cache');
 assert.deepEqual(offline.data.pairStatistics, f.pairs);
 assert.deepEqual(offline.data.hexItemStats, f.hexItems);
});

test('audit #9 a signed Hex statistics commit during generation preparation survives the base swap', async t => {
 const {createDataGenerationCache} = await import('../services/data-generation-cache.mjs');
 const {createHexItemsFeedSync, loadCachedHexItemsFeed} = await import('../services/hex-items-feed.mjs');
 const f = await auditSignedData(t);
 let active = {...f.bundle.game, hexItemStats: null}, revision = 0, idle = false;
 const entered = Promise.withResolvers(), release = Promise.withResolvers();
 const cache = await createDataGenerationCache({
  root: f.root, keys: f.keys, download: f.download, canActivate: () => idle, getData: () => active,
  getOptionalRevision: () => revision,
  async prepare(bundle) {
   const staged = {...structuredClone(bundle.game), hexItemStats: active.hexItemStats};
   entered.resolve();
   await release.promise;
   return staged;
  },
  replace(next) { active = next; },
 });
 assert.equal((await cache.check()).phase, 'pending');
 idle = true;
 const activation = cache.activate();
 await entered.promise;
 try {
  const optional = createHexItemsFeedSync({
   root: f.root, getData: () => active, keys: f.keys, onUpdate: () => revision++,
   fetcher: async url => new Response(await f.download(new URL(url).pathname)),
  });
  await optional.check({force: true});
  assert.equal(revision, 1);
  assert.deepEqual(active.hexItemStats, f.hexItems);
  assert.deepEqual(await loadCachedHexItemsFeed(f.root, active, {keys: f.keys}), f.hexItems);
 } finally { release.resolve(); }
 assert.equal(await activation, true);
 assert.equal(cache.isActive(), true);
 assert.deepEqual(active.hexItemStats, f.hexItems);
});
