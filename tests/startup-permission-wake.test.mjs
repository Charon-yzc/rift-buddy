import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {createClientSync} from '../src/core/async-tasks.mjs';
const gates=createRequire(import.meta.url)('../electron/elevated-read-gate.cjs');
const source=await fs.readFile(new URL('../electron/main.cjs',import.meta.url),'utf8');
function section(start,end){
 const first=source.indexOf(start),last=source.indexOf(end,first+start.length);
 assert(first>=0&&last>first,`Missing startup harness boundary: ${start} through ${end}`);
 return source.slice(first,last);
}
const statusSource=section(' const directClientEventsEnabled=', ' const {canSetGameDisplay,')+
 section(' const automaticReadOptions=','   if(!latestClient.connected||postgameTransport!==latestHistoryTransport)');
const observerStart=source.lastIndexOf("try{const {observeWindows}="),snapshot=source.slice(observerStart).match(/onSnapshot:value=>\{([\s\S]*?)\},onError:message=>/)[1];
const observationError=source.slice(observerStart).match(/onError:message=>\{([\s\S]*?)\}\}\);/)[1];
const settle=async()=>{for(let n=0;n<8;n++)await new Promise(resolve=>setImmediate(resolve));};
function fixture({known=false,autoSync=true,refuse=false,response}={}){
 let reads=0,asks=0,clock=10000,afterRead=()=>{},beforeLaunch=()=>{},readGate=null,nextResponse=response,transport={};
 const paths=[],launches=[];
 const current={connected:false,phase:'Offline',...(known?{needsElevation:true}:{})};
 const context=vm.createContext({...gates,shouldRequestElevatedRead:options=>gates.shouldRequestElevatedRead({...options,now:clock}),shouldWakeClientRead:options=>gates.shouldWakeClientRead({...options,now:clock}),createClientSync,Date:{now:()=>clock},state:{preferences:{autoSync}},latestClient:current,lastStatus:9900,
  elevatedReadAttempted:false,observedWindows:null,observedAt:0,mainExplicitInGame:false,clientWakePending:false,statusTask:null,feedObservationEpoch:0,
  screen:{screenToDipRect:(_win,bounds)=>bounds},mainPeek:{sync(){}},companion:{observe(){}},guide:{setGameBounds(){}},observeGameWindow(){},observeFeedWindows(){},quitting:false,
  inGame:()=>context.latestClient.connected&&['GameStart','InProgress','Reconnect'].includes(context.latestClient.phase),hasLiveGameEvidence:()=>context.liveGameEvidence===true,
  diagnostic(){},forRenderer:value=>value,guard:(_name,fn)=>{context.authorize=fn;},latestHistoryTransport:null,lcuEvents:null,
  usageCollector:{observe:async()=>{}},roomUsagePublisher:{sync(){}},observeRoomMemberBindings:null,publicClientGameId:()=>'',clientPlaying:()=>false,
  data:{champions:[]},currentGame:{observe(){}},syncHexScannerContext(){},latestLive:null,
  helper:{active:()=>false,transportCurrent:token=>token===transport,
   statusWithTransport:async path=>{reads++;paths.push(path);const token=transport,client=nextResponse?structuredClone(nextResponse):{connected:false,phase:'Offline',needsElevation:true};afterRead();if(readGate)await readGate;return {client,transport:token};},
   ensure:async(path,options)=>{launches.push(path);beforeLaunch();if(options?.beforeLaunch&&!options.beforeLaunch())return false;asks++;if(refuse)throw Error('isolated permission refusal');return true;}}});
 context.replaceTransport=()=>{transport={};};context.paths=paths;context.launches=launches;
 vm.runInContext(statusSource+"\nlastStatus=Date.now();return latestClient;})();return statusTask;});globalThis.poll=status;globalThis.observe=value=>{"+snapshot+"};globalThis.loseObserver=message=>{"+observationError+"};",context);
 const manual=source.match(/ guard\('authorize-client',([\s\S]*?)\);\n/)[1];
 vm.runInContext("guard('authorize-client',"+manual+');',context);
 return {context,reads:()=>reads,asks:()=>asks,advance:ms=>{clock+=ms;},afterRead:fn=>{afterRead=fn;},beforeLaunch:fn=>{beforeLaunch=fn;},response:value=>{nextResponse=value;},deferRead(){let release;readGate=new Promise(resolve=>release=resolve);return ()=>{readGate=null;release();};},async observe(value){context.observe(value);await settle();}};
}
const safe={client:{x:0,y:0,width:900,height:700,foreground:false,minimized:false},game:null,gameProcessPresent:false};

test('two revoked reads schedule one bounded retry and never publish either stale observation',async()=>{
 for(const outcome of ['success','disabled','revoked','superseded']){
  const f=fixture({response:{connected:true,phase:'Lobby'}}),c=f.context,timers=[];
  c.setTimeout=(callback,delay)=>{assert.ok(delay>0);timers.push(callback);return timers.length;};
  f.afterRead(()=>c.feedObservationEpoch++);
  await assert.rejects(c.poll(true),/客户端连接已变化/);
  assert.equal(f.reads(),2);assert.equal(c.latestClient.connected,false);
  await assert.rejects(c.poll(true),/客户端连接已变化/);
  assert.equal(timers.length,1);
  f.response({connected:true,phase:'ChampSelect'});
  if(outcome!=='revoked')f.afterRead(()=>{});
  if(outcome==='disabled')c.state.preferences.autoSync=false;
  if(outcome==='superseded')await c.poll(true);
  await timers.shift()();
  assert.equal(timers.length,0,'persistent churn must not start an automatic retry loop');
  assert.equal(f.reads(),outcome==='revoked'?6:outcome==='disabled'?4:5);
  assert.equal(c.latestClient.phase,['success','superseded'].includes(outcome)?'ChampSelect':'Offline');
  assert.equal(f.asks(),0);
 }
});

test('a burst of LCU events schedules at most one trailing read and still revokes stale observations',async()=>{
 const f=fixture({response:{connected:true,phase:'Lobby'}}),c=f.context;
 await c.poll(true);
 let callbacks;
 c.createLcuEventSubscriber=value=>{callbacks=value;return {disconnect(){}};};
 c.revokeFeedObservation=()=>c.feedObservationEpoch++;
 vm.runInContext(section(' lcuEvents=createLcuEventSubscriber(',' statusTimer=setInterval('),c);
 const release=f.deferRead();
 callbacks.onStateChange(true);await settle();
 for(let n=0;n<100;n++)callbacks.onEvent();
 assert.equal(f.reads(),2);
 f.response({connected:true,phase:'ChampSelect'});release();await settle();
 assert.equal(f.reads(),3);assert.equal(c.latestClient.phase,'ChampSelect');
 const finish=f.deferRead();callbacks.onEvent();await settle();
 callbacks.onPhaseEvent();callbacks.onEvent();c.state.preferences.autoSync=false;
 f.response({connected:true,phase:'Lobby'});finish();await settle();
 assert.equal(f.reads(),5,'one rejected read and its immediate retry, no queued refresh after disabling sync');
 assert.equal(c.latestClient.phase,'Lobby');
});

test('a safe observation wakes cached needsElevation without waiting five seconds',async()=>{
 const f=fixture({known:true});await f.observe(safe);await f.context.poll();
 assert(f.reads()>0,'The actual status prelude kept returning its five-second cache');assert.equal(f.asks(),1);
});
test('a newly observed client wakes its first detection even when cached status knows no client',async()=>{
 const f=fixture();await f.observe(safe);await f.context.poll();
 assert(f.reads()>0,'The new client appearance did not wake the actual status reader');assert.equal(f.asks(),1);
});
test('a stable observed client cannot turn unsuccessful detection into constant polling',async()=>{
 const f=fixture({response:{connected:false,phase:'Offline'}});await f.observe(safe);assert.equal(f.reads(),1);
 for(let n=0;n<5;n++){f.advance(100);await f.observe(safe);await f.context.poll();}
 assert.equal(f.reads(),1);assert.equal(f.asks(),0);
});
test('renderer-style force refresh still cannot ask automatically but does not starve the next safe wake',async()=>{
 const f=fixture();await f.context.poll(true);assert.equal(f.asks(),0);await f.observe(safe);await f.context.poll();assert.equal(f.asks(),1);
});
test('an appearance during an older forced read survives coalescing until a real detection read consumes it',async()=>{
 const f=fixture({response:{connected:false,phase:'Offline'}}),release=f.deferRead();
 const old=f.context.poll(true);await settle();await f.observe(safe);assert.equal(f.reads(),1);assert.equal(f.asks(),0);
 f.response({connected:false,phase:'Offline',needsElevation:true});release();await old;
 await f.observe(safe);await f.context.poll();assert.equal(f.reads(),3,'One old read, one wake read, and the existing post-permission read');assert.equal(f.asks(),1);
});
test('client disappearance and reappearance permit only one new bounded detection read',async()=>{
 const f=fixture({response:{connected:false,phase:'Offline'}});await f.observe(safe);assert.equal(f.reads(),1);
 await f.observe({client:null,game:null,gameProcessPresent:false});await f.observe(safe);assert.equal(f.reads(),2);
 for(let n=0;n<3;n++)await f.observe(safe);assert.equal(f.reads(),2);assert.equal(f.asks(),0);
});
test('a returning observation after a stale gap is a new bounded detection signal',async()=>{
 const f=fixture({response:{connected:false,phase:'Offline'}});await f.observe(safe);assert.equal(f.reads(),1);
 f.advance(6000);await f.context.poll(true);assert.equal(f.reads(),2);await f.observe(safe);assert.equal(f.reads(),3);
 for(let n=0;n<3;n++)await f.observe(safe);assert.equal(f.reads(),3);assert.equal(f.asks(),0);
});
for(const blocked of ['unknown','unknown-process','process-before-window','game-background','game-minimized','live-game','auto-off','explicit'])test('automatic wake stays quiet for '+blocked,async()=>{
 const f=fixture({known:true,autoSync:blocked!=='auto-off'});
 if(blocked==='explicit')f.context.mainExplicitInGame=true;
 if(blocked==='live-game')f.context.liveGameEvidence=true;
 if(blocked!=='unknown')await f.observe({...safe,
  ...(blocked.startsWith('game-')?{game:{...safe.client,minimized:blocked==='game-minimized'},gameProcessPresent:true}:{}),
  ...(blocked==='unknown-process'?{gameProcessPresent:null}:{}),
  ...(blocked==='process-before-window'?{gameProcessPresent:true}:{})});
 await f.context.poll();assert.equal(f.reads(),0);assert.equal(f.asks(),0);
});
test('an observation that expires before launching Windows authorization does not consume the single attempt',async()=>{
 const f=fixture({known:true});
 f.beforeLaunch(()=>f.advance(5000));await f.observe(safe);
 assert.equal(f.asks(),0);assert.equal(f.context.elevatedReadAttempted,false);
 f.beforeLaunch(()=>{});await f.observe(safe);
 assert.equal(f.asks(),1);assert.equal(f.context.elevatedReadAttempted,true);
});
 for(const change of ['auto-off','game','stale','observer-error','live'])test('the final permission gate rechecks '+change+' after its awaited read',async()=>{
 const f=fixture({known:true});f.context.lastStatus=0;
 f.context.observedWindows=structuredClone(safe);f.context.observedAt=10000;
 f.afterRead(()=>{if(change==='auto-off')f.context.state.preferences.autoSync=false;else if(change==='game')f.context.observedWindows.game={...safe.client};else if(change==='stale')f.context.observedAt=1;else if(change==='live')f.context.liveGameEvidence=true;else{f.context.observedWindows=null;f.context.observedAt=0;}});
 await f.context.poll();assert.equal(f.reads(),1);assert.equal(f.asks(),0);
});
test('a failed client read cannot erase the previous in-game evidence for the same permission attempt',async()=>{
 const f=fixture({known:true});f.context.lastStatus=0;
 f.context.latestClient={connected:true,phase:'GameStart'};
 f.context.observedWindows=structuredClone(safe);f.context.observedAt=10000;
 await f.context.poll();assert.equal(f.reads(),1);assert.equal(f.asks(),0);assert.equal(f.context.elevatedReadAttempted,false);
});
test('refused automatic permission is not repeated by snapshots or later ordinary polls',async()=>{
 const f=fixture({known:true,refuse:true});await f.observe(safe);assert.equal(f.asks(),1);
 for(let n=0;n<4;n++){f.advance(100);await f.observe(safe);}f.advance(6000);await f.context.poll();assert.equal(f.asks(),1);
});
test('a cached elevation hint cannot prompt after the fresh read no longer needs permission',async()=>{
 const f=fixture({known:true,response:{connected:true,phase:'Lobby'}});await f.observe(safe);assert.equal(f.reads(),1);assert.equal(f.asks(),0);
});
test('explicit authorization retains its existing path when automatic connection is disabled',async()=>{
 const f=fixture({autoSync:false});f.context.observedWindows={...safe,game:{...safe.client}};f.context.observedAt=10000;
 await f.context.authorize();assert.equal(f.asks(),1);assert.equal(f.reads(),1);
});

for(const boundary of ['reading','beforeLaunch'])for(const change of ['path','epoch','transport','observer-restarted','client-returned','observation-gap']){
 test('automatic authorization discards a stale '+change+' while '+boundary+' and detects again',async()=>{
  const f=fixture({known:true}),c=f.context;
  c.state.preferences.installPath='A';c.observedWindows=structuredClone(safe);c.observedAt=10000;
  const invalidate=()=>{
   if(change==='path')c.state.preferences.installPath='B';
   if(change==='epoch')c.feedObservationEpoch++;
   if(change==='transport')c.replaceTransport();
   if(change==='observer-restarted'){c.loseObserver('fixture');c.observe(safe);}
   if(change==='client-returned'){c.observe({...safe,client:null});c.observe(safe);}
   if(change==='observation-gap'){f.advance(6000);c.observe(safe);}
   f.response({connected:true,phase:'Lobby'});
  };
  if(boundary==='reading'){
   const release=f.deferRead(),pending=c.poll();
   await settle();assert.deepEqual(c.paths,['A']);invalidate();release();await pending;
   assert.deepEqual(c.launches,[],'a superseded result never enters ensure()');
  }else{
   f.beforeLaunch(invalidate);await c.poll();assert.deepEqual(c.launches,['A']);
  }
  assert.deepEqual(c.paths,['A',change==='path'?'B':'A']);
  assert.equal(c.latestClient.phase,'Lobby');assert.equal(f.asks(),0);assert.equal(c.elevatedReadAttempted,false);
 });
}
