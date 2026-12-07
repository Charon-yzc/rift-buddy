import test from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import {EventEmitter,once} from 'node:events';
import fs from 'node:fs/promises';
import {renameSync} from 'node:fs';
import https from 'node:https';
import {syncBuiltinESMExports} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createPersistentOcrWorker} from '../services/hex-card-ocr.mjs';
import {alliesFromPlayers,enemiesFromPlayers,liveSnapshot,sanitizeLive} from '../services/live-client.mjs';
import {FEATURE_LENGTH,decodePng,defaultHexCardSlots,extractIconFeature,loadAugmentTemplates,matchIconFeature,matchSingleHexCardSlot,quickDetectHexCards} from '../services/hex-card-matcher.mjs';
import {createMatchHistoryService} from '../services/match-history.mjs';
import {createChampionUsageCache} from '../services/champion-usage-cache.mjs';
import {createChampionUsageCollector} from '../services/champion-usage-collector.mjs';
import {createRoomUsagePublisher} from '../services/room-champion-usage.mjs';
import {cacheMissingImages,loadImageOverrides} from '../services/image-cache.mjs';
import {importItemSet} from '../services/item-sets.mjs';
import {commitReferenceCache} from '../services/reference-cache-write.mjs';

const liveOwn={riotId:'private-self',rawChampionName:'game_character_displayname_aSHE',team:'ORDER',items:[]};
const liveAlly={riotId:'private-ally',rawChampionName:'game_character_displayname_jANNA',team:'ORDER',level:9,items:[]};
const liveEnemy={riotId:'private-enemy',rawChampionName:'JiNx',team:'CHAOS',level:8,items:[{itemID:1036}]};
const livePlayers=[liveOwn,liveAlly,liveEnemy];
const liveChampions=[{id:'Ashe',name:'Ashe'},{id:'Janna',name:'Janna'},{id:'Jinx',name:'Jinx'}];
const liveActive={riotId:liveOwn.riotId,level:8,currentGold:500};
const liveStats={mapNumber:11,gameMode:'CLASSIC',gameTime:300};
const liveResponses=new Map([
 ['/liveclientdata/activeplayer',liveActive],
 ['/liveclientdata/playerlist',livePlayers],
 ['/liveclientdata/gamestats',liveStats],
 ['/liveclientdata/eventdata',{Events:[]}],
]);

test('live champion lookups preserve case folding, first matches and public player shape',()=>{
 let unusedIdReads=0;
 const champions=[{get id(){unusedIdReads++;return 'Unused';}},...liveChampions,{id:'JINX',name:'Duplicate'}];
 const players=[...livePlayers,{rawChampionName:'Unknown',team:'CHAOS'}];
 const expectedAllies=[{id:'Janna',name:'Janna',level:9,items:[],itemsKnown:true}];
 const expectedEnemies=[{id:'Jinx',name:'Jinx',level:8,items:[{id:'1036',count:1}],itemsKnown:true}];
 const live=sanitizeLive(liveActive,players,liveStats,champions);
 assert.equal(live.champion,'Ashe');
 assert.deepEqual(live.allies,expectedAllies);
 assert.deepEqual(live.enemies,expectedEnemies);
 assert.deepEqual(live.roster.map(({champion,side,self})=>({champion,side,self})),[
  {champion:'Ashe',side:'ally',self:true},{champion:'Janna',side:'ally',self:false},{champion:'Jinx',side:'enemy',self:false},
 ]);
 assert.doesNotMatch(JSON.stringify(live),/private-/);
 assert.deepEqual(alliesFromPlayers(liveOwn,players,champions),expectedAllies);
 assert.deepEqual(enemiesFromPlayers(liveOwn,players,champions),expectedEnemies);
 assert.equal(unusedIdReads,1,'only the initial index build visits unused champions');
 champions.push({id:'Unknown',name:'New champion'});
 assert.equal(enemiesFromPlayers(liveOwn,players,champions)[1].name,'New champion');
 assert.equal(unusedIdReads,2);
 const replacement=[champions[0],...liveChampions.slice(0,2),{id:'Jinx',name:'Renamed'}];
 assert.equal(enemiesFromPlayers(liveOwn,players,replacement)[0].name,'Renamed');
 assert.equal(unusedIdReads,3);
});

test('live default requests coalesce by champions and game metadata using an idle-safe loopback agent',async t=>{
 const pending=[];
 const get=t.mock.method(https,'get',(options,respond)=>{
  assert.deepEqual([options.hostname,options.port,options.rejectUnauthorized],['127.0.0.1',2999,false]);
  assert.ok(liveResponses.has(options.path),options.path);
  pending.push({options,respond});
  return new EventEmitter();
 });
 function flush(groupCount){
  const calls=pending.splice(0);
  assert.equal(calls.length,groupCount*liveResponses.size);
  for(const [route] of liveResponses)assert.equal(calls.filter(({options})=>options.path===route).length,groupCount);
  for(const {options,respond} of calls){
   const response=new EventEmitter();
   response.statusCode=200;
   respond(response);
   response.emit('data',Buffer.from(JSON.stringify(liveResponses.get(options.path))));
   response.emit('end');
  }
  return calls.map(({options})=>options.agent);
 }
 const game={gameId:'101',queueId:420,gameMode:'CLASSIC'};
 const same=liveSnapshot(liveChampions,game);
 assert.strictEqual(liveSnapshot(liveChampions,{...game}),same);
 const newGame=liveSnapshot(liveChampions,{...game,gameId:'102'});
 const newQueue=liveSnapshot(liveChampions,{...game,queueId:2400,gameMode:'KIWI'});
 const newChampions=liveSnapshot([...liveChampions],game);
 const originalGame={...game};
 Object.assign(game,{queueId:2400,gameMode:'KIWI'});
 assert.strictEqual(liveSnapshot(liveChampions,originalGame),same);
 for(const separate of [newGame,newQueue,newChampions])assert.notStrictEqual(separate,same);
 await Promise.resolve();
 const [agent,...agents]=flush(4);
 assert.ok(agent instanceof https.Agent);
 assert.ok(agents.every(candidate=>candidate===agent));
 assert.deepEqual([agent.keepAlive,agent.maxSockets,agent.maxFreeSockets,agent.keepAliveMsecs,agent.scheduling],[true,4,4,15_000,'lifo']);
 const socket={
  setKeepAlive:t.mock.fn(),setTimeout:t.mock.fn(),unref:t.mock.fn(),ref:t.mock.fn(),removeListener:t.mock.fn(),
 };
 assert.equal(agent.keepSocketAlive(socket),true);
 assert.deepEqual(socket.setKeepAlive.mock.calls[0].arguments,[true,15_000]);
 assert.equal(socket.unref.mock.callCount(),1);
 const reused={};
 agent.reuseSocket(socket,reused);
 assert.equal(reused.reusedSocket,true);
 assert.equal(socket.ref.mock.callCount(),1);
 const [value,,hex]=await Promise.all([same,newGame,newQueue,newChampions]);
 assert.equal(value.champion,'Ashe');
 assert.equal(value.mode,'rift');
 assert.equal(hex.mode,'hex');
 const later=liveSnapshot(liveChampions,originalGame);
 await Promise.resolve();
 flush(1);
 assert.equal((await later).available,true);
 const custom=t.mock.fn(async route=>liveResponses.get(route));
 await Promise.all([liveSnapshot(liveChampions,game,custom),liveSnapshot(liveChampions,game,custom)]);
 assert.equal(custom.mock.callCount(),8);
 assert.equal(get.mock.callCount(),20);
});

test('persistent OCR settles cold startup and disposes the ready worker without referenced timers or pipes',{skip:process.platform!=='win32'},async t=>{
 const spawned=new EventEmitter();
 t.mock.method(fs,'mkdtemp',async()=> 'isolated-ocr-worker');
 t.mock.method(fs,'writeFile',async()=>{});
 const remove=t.mock.method(fs,'rm',async()=>{});
 t.mock.method(childProcess,'spawn',(command,args,options)=>{
  assert.equal(command,'powershell.exe');
  assert.deepEqual(options.stdio,['pipe','pipe','ignore']);
  const child=new EventEmitter();
  child.stdin=Object.assign(new EventEmitter(),{write:t.mock.fn(value=>child.stdin.emit('write',value)),end:t.mock.fn(),unref:t.mock.fn()});
  child.stdout=Object.assign(new EventEmitter(),{setEncoding:t.mock.fn(),unref:t.mock.fn()});
  child.unref=t.mock.fn();
  child.kill=t.mock.fn(()=>{child.killed=true;});
  spawned.emit('child',child);
  return child;
 });
 syncBuiltinESMExports();
 t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports();});
 const timers=new Map();
 t.mock.method(globalThis,'setTimeout',(callback,delay)=>{
  const timer={delay,unref:t.mock.fn()};
  timers.set(timer,callback);
  return timer;
 });
 t.mock.method(globalThis,'clearTimeout',timer=>timers.delete(timer));
 async function launch(worker){
  const started=once(spawned,'child');
  const warmup=worker.warmup();
  const [child]=await started;
  const [timer]=timers.keys();
  assert.equal(timer.delay,5000);
  assert.equal(timer.unref.mock.callCount(),1);
  return {child,warmup};
 }
 function assertReleased(child){
  assert.equal(child.stdin.write.mock.calls.at(-1).arguments[0],'EXIT\n');
  for(const handle of [child,child.stdin,child.stdout])assert.equal(handle.unref.mock.callCount(),1);
  assert.equal(child.stdin.end.mock.callCount(),1);
  child.stdin.emit('error',Object.assign(Error('pipe closed'),{code:'EPIPE'}));
 }
 const worker=createPersistentOcrWorker();
 const cold=await launch(worker);
 await worker.stop();
 assert.equal(await cold.warmup,false);
 assertReleased(cold.child);
 assert.equal(cold.child.kill.mock.callCount(),1);
 assert.equal(timers.size,0);

 const warm=await launch(worker);
 cold.child.stdout.emit('data','READY\n');
 cold.child.emit('exit');
 assert.equal(timers.size,1,'late events cannot cancel the replacement worker');
 warm.child.stdout.emit('data','READY\n');
 assert.equal(await warm.warmup,true);
 assert.equal(timers.size,0);
 const frame=once(warm.child.stdin,'write');
 const recognition=worker.recognizeLines(Buffer.from('fixture'));
 await frame;
 await worker.destroy();
 assert.deepEqual(await recognition,[]);
 assertReleased(warm.child);
 assert.equal(warm.child.kill.mock.callCount(),0);
 assert.equal(timers.size,1);
 const [grace]=timers.keys();
 assert.equal(grace.delay,250);
 assert.equal(grace.unref.mock.callCount(),1);
 warm.child.emit('exit');
 assert.equal(timers.size,0);
 assert.equal(remove.mock.callCount(),1);

 const quitting=createPersistentOcrWorker();
 const atQuit=await launch(quitting);
 await quitting.destroy();
 assert.equal(await atQuit.warmup,false);
 assertReleased(atQuit.child);
 assert.equal(atQuit.child.kill.mock.callCount(),1);
 assert.equal(timers.size,0);
 assert.equal(remove.mock.callCount(),2);
});

// The scalar oracle preserves the original accumulation order, rounding before
// the stable sort. It does not use the matrix or matcher helpers.
function referenceMatch(input,templates,k){
 return templates.map(({id,name,rarity,feature})=>{
  let dot=-1;
  if(input&&feature&&input.length===feature.length){
   dot=0;
   for(let i=0;i<input.length;i++)dot+=input[i]*feature[i];
  }
  return {id,name,rarity,score:Math.round(dot*10000)/10000};
 }).sort((a,b)=>b.score-a.score).slice(0,k);
}

test('icon matrix ranks rounded ties in source order and follows edits to custom templates',()=>{
 const vector=x=>Float32Array.from({length:FEATURE_LENGTH},(_,i)=>i===0?x:0);
 const input=vector(1);
 const templates=[0.50002,0.50004,0.50003,-0.062125,0.97002,-0.9,0,0.000049].map((x,id)=>({id,name:'icon'+id,rarity:null,feature:vector(x)}));
 function verify(){
  for(const k of [0,1,3,5,templates.length+3]){
   assert.deepEqual(matchIconFeature(input,templates,k),referenceMatch(input,templates,k));
  }
 }
 verify();
 assert.deepEqual(matchIconFeature(input,templates,4).map(t=>t.id),[4,0,1,2]);
 templates.reverse();
 templates[1]={...templates[1],feature:vector(0.995)};
 verify();
 templates[1].feature[0]=-0.5;
 templates[0].feature=vector(1.25);
 verify();
 templates.push({id:30,feature:vector(0.97)});
 verify();
 templates.splice(1,2);
 verify();
 // The public API also accepts plain/high precision vectors and mismatched lengths.
 templates.push({id:31,feature:[]},{id:32,feature:Array.from(input)},{id:33,feature:Float64Array.from(input)});
 verify();
 const varied=Array.from({length:37},(_,id)=>({id,feature:Float32Array.from({length:FEATURE_LENGTH},(_,j)=>Math.sin(id*133+j*0.37))}));
 const query=Float32Array.from({length:FEATURE_LENGTH},(_,i)=>Math.cos(i*0.91));
 for(const k of [1,3,5])assert.deepEqual(matchIconFeature(query,varied,k),referenceMatch(query,varied,k));
 const huge=new Float64Array(FEATURE_LENGTH).fill(1e308),negative=[{id:1,feature:vector(-120)},{id:2,feature:vector(-121)}];
 assert.deepEqual(matchIconFeature(huge,negative,2),referenceMatch(huge,negative,2));
});

test('grid and quick detection match the published baseline frame including tied candidates',async()=>{
 const game=JSON.parse(await fs.readFile('data/game.json','utf8'));
 const templates=await loadAugmentTemplates({imageDir:path.resolve('data/images/augment'),augments:game.augments});
 const width=1280,height=720,data=new Uint8Array(width*height*4);
 for(let i=0;i<data.length;i+=4){
  data[i]=(i*17)&255;data[i+1]=(i*31)&255;data[i+2]=(i*13)&255;data[i+3]=255;
 }
 const image={width,height,data,format:'rgba'},slots=defaultHexCardSlots(width,height);
 const first=extractIconFeature(image,slots[0].iconRect),second=extractIconFeature(image,slots[0].iconRect);
 assert.notStrictEqual(first,second);
 assert.deepEqual(first,second);
 const hit=matchSingleHexCardSlot(image,templates,slots[0],{searchGrid:true});
 assert.equal(hit.best.id,1068);
 assert.deepEqual(hit.iconRect,{x:365,y:171,width:61,height:61});
 assert.equal(hit.margin,0.0693);
 assert.deepEqual(hit.candidates.map(({id,score})=>[id,score]),[[1068,0.5193],[1388,0.45],[2087,0.438],[1030,0.438],[1019,0.3759]]);
 assert.deepEqual(hit.candidates,referenceMatch(extractIconFeature(image,hit.iconRect),templates,5));
 const nominal=matchSingleHexCardSlot(image,templates,slots[0],{searchGrid:false});
 assert.deepEqual(nominal.candidates,referenceMatch(first,templates,5));
 const quick=quickDetectHexCards(image,templates);
 assert.deepEqual(quick,{visible:false,hits:0,bestOverall:0.42,slotScores:[
  {slot:0,id:1141,score:0.3737},{slot:1,id:1404,score:0.3748},{slot:2,id:1243,score:0.42},
 ]});
 assert.deepEqual(quickDetectHexCards(image,templates,{minScore:0.4}),{...quick,hits:1,visible:true});

 const icon=decodePng(await fs.readFile('data/images/augment/1048.png'));
 const rect=slots[0].iconRect,side=Math.round(rect.width*1.08);
 for(let i=0;i<data.length;i+=4){data[i]=14;data[i+1]=24;data[i+2]=36;data[i+3]=255;}
 for(let y=0;y<side;y++)for(let x=0;x<side;x++){
  const from=4*(Math.floor(y*icon.height/side)*icon.width+Math.floor(x*icon.width/side));
  const to=4*((rect.y-8+y)*width+rect.x+4+x),alpha=icon.data[from+3]/255;
  for(let c=0;c<3;c++)data[to+c]=Math.round(data[to+c]*(1-alpha)+icon.data[from+c]*alpha);
 }
 const art=matchSingleHexCardSlot(image,templates,slots[0]);
 assert.deepEqual(art.iconRect,{x:365,y:185,width:72,height:72});
 assert.equal(art.margin,0.0095);
 assert.deepEqual(art.candidates.map(({id,score})=>[id,score]),[[1048,0.9233],[3086,0.9138],[1133,0.91],[1029,0.9042],[2016,0.9042]]);
});

test('sampled descriptors retain scalar RGBA and BGRA luminance, alpha and clipping',()=>{
 const width=23,height=19,bytes=Uint8Array.from({length:width*height*4},(_,i)=>(i*73+(i>>>4)*21)&255);
 const rect={x:-2.5,y:1.25,width:18.5,height:27};
 const x=Math.max(0,rect.x),y=Math.max(0,rect.y);
 const cellW=Math.min(width-x,rect.width)/16,cellH=Math.min(height-y,rect.height)/16;
 for(const format of ['rgba','bgra']){
  const samples=[];
  for(let gy=0;gy<16;gy++)for(let gx=0;gx<16;gx++){
   const u=(gx+0.5)/16-0.5,v=(gy+0.5)/16-0.5;
   if(u*u+v*v>0.36*0.36)continue;
   let total=0;
   for(const oy of [0.25,0.75])for(const ox of [0.25,0.75]){
    const a=(Math.floor(y+(gy+oy)*cellH)*width+Math.floor(x+(gx+ox)*cellW))*4;
    const r=bytes[a+(format==='bgra'?2:0)],g=bytes[a+1],b=bytes[a+(format==='bgra'?0:2)];
    total+=(0.299*r+0.587*g+0.114*b)/255*(bytes[a+3]/255);
   }
   samples.push(total*0.25);
  }
  const mean=samples.reduce((a,b)=>a+b,0)/samples.length;
  const offsets=samples.map(lum=>Math.fround(lum)-mean);
  const inv=1/Math.sqrt(offsets.reduce((n,d)=>n+d*d,0));
  const expected=Float32Array.from(offsets,d=>Math.fround(d)*inv);
  assert.deepEqual(extractIconFeature({width,height,data:bytes,format},rect),expected);
 }
 assert.equal(extractIconFeature({width,height,data:bytes},{x:1,y:2,width:2,height:8}),null);
 assert.equal(extractIconFeature({width,height,data:new Uint8Array(bytes.length)}),null);
});

// Exhaustive oracle for the original 3 x 81 coarse probes and 6 x 27 refinements.
function referenceGrid(image,templates,slot){
 const {height,width}=image,base=slot.iconRect;
 const probe=(cx,cy,w,h)=>{
  const rect={x:Math.max(0,Math.min(width-w,Math.round(cx-w/2))),y:Math.max(0,Math.min(height-h,Math.round(cy-h/2))),width:w,height:h};
  const feature=extractIconFeature(image,rect);
  if(!feature)return null;
  const candidates=referenceMatch(feature,templates,5);
  return {rect,candidates,score:candidates[0].score};
 };
 const seeds=[],deltas=[-0.032,-0.024,-0.016,-0.008,0,0.008,0.016,0.024,0.032];
 for(const scale of [0.86,1,1.14]){
  const hits=[],w=Math.max(12,Math.round(base.width*scale)),h=Math.max(12,Math.round(base.height*scale));
  for(const dx of deltas)for(const dy of deltas){
   const hit=probe(base.x+base.width/2+dx*height,base.y+base.height/2+dy*height,w,h);
   if(hit)hits.push(hit);
  }
  seeds.push(...hits.sort((a,b)=>b.score-a.score).slice(0,2));
 }
 seeds.sort((a,b)=>b.score-a.score);
 let best=seeds[0];
 const step=Math.max(2,Math.round(height*0.004));
 for(const seed of seeds){
  const rect=seed.rect;
  for(const scale of [0.94,1,1.06]){
   const w=Math.max(12,Math.round(rect.width*scale)),h=Math.max(12,Math.round(rect.height*scale));
   for(const dx of [-step,0,step])for(const dy of [-step,0,step]){
    const hit=probe(rect.x+rect.width/2+dx,rect.y+rect.height/2+dy,w,h);
    if(hit&&hit.score>best.score)best=hit;
   }
  }
 }
 return best;
}

test('full grid agrees with exhaustive scoring for clipped crops, rounded ties and dependent custom templates',()=>{
 let rng=0x7191213;
 const width=281,height=177,data=new Uint8Array(width*height*4);
 for(let i=0;i<data.length;i++){rng^=rng<<13;rng^=rng>>>17;rng^=rng<<5;data[i]=rng&255;}
 for(const x of [1,126]){
  const image={width,height,data:x===1?new Uint8ClampedArray(data.buffer):data,format:'bgra'};
  const rect={x,y:55,width:23,height:24},slot={slot:1,iconRect:rect,titleRect:null};
  const templates=Array.from({length:54},(_,id)=>{
   const sampled={...rect,x:Math.max(0,x+id%11-5),y:rect.y+Math.floor(id/11)-2,width:20+id%8};
   return {id,name:'custom'+id,rarity:null,feature:extractIconFeature(image,sampled)};
  });
  const target=extractIconFeature(image,rect);
  templates.unshift(...[0.90001,0.90004,1,1].map((scale,id)=>({id:-id-1,feature:Float32Array.from(target,v=>v*scale)})));
  for(const catalog of [templates,templates.map((t,id)=>({...t,feature:id%2?target:templates[0].feature}))]){
   const oracle=referenceGrid(image,catalog,slot),actual=matchSingleHexCardSlot(image,catalog,slot);
   assert.deepEqual(actual.iconRect,oracle.rect);
   assert.deepEqual(actual.candidates,oracle.candidates);
   assert.equal(actual.best.score,oracle.score);
  }
 }
});

test('fresh usage polls make zero context or discovery calls between periodic probes',async()=>{
 let clock=1_000,port=20_101,failedPort,discoveries=0,contexts=0,pages=0;
 let own={puuid:'synthetic-first-account',summonerId:1};
 const service=createMatchHistoryService({
  now:()=>clock,
  discover:async()=>{discoveries++;return {port,password:'fixture',region:'UNKNOWN'};},
  request:async(auth,route)=>{
   if(route==='/lol-summoner/v1/current-summoner'){
    if(auth.port===failedPort)throw Error('old loopback closed');
    return own;
   }
   assert.match(route,/\/matches\?/);
   return {games:{games:[{gameId:1,participants:[{participantId:1,championId:22}],participantIdentities:[{participantId:1,player:own}]}]}};
  },
 });
 const transport={};
 const collector=createChampionUsageCollector({
  now:()=>clock,champions:()=>[{id:'Ashe',key:22}],
  request:(channel,op,payload)=>{
   assert.equal(channel,transport);
   if(op==='own-summary-context')contexts++;
   else {assert.equal(op,'own-summary-page');pages++;}
   return service.execute(op,payload);
  },
 });
 const status=()=>({connected:true,phase:'Lobby',receivedAt:new Date(clock).toISOString(),own,region:'UNKNOWN'});
 await collector.observe(status(),transport);
 const first=collector.snapshot().session;
 assert.deepEqual(collector.snapshot().usage,{sampled:1,counts:{Ashe:1}});
 for(clock=2_000;clock<=60_000;clock+=1_000)await collector.observe(status(),transport);
 assert.deepEqual([discoveries,contexts,pages],[2,1,1]);
 await collector.observe(status(),transport);
 assert.deepEqual([discoveries,contexts,pages],[3,2,1]);

 failedPort=port++;
 clock+=1_000;
 const recovered=await service.execute('own-summary-context',{fresh:false});
 assert.notEqual(recovered.session,first);
 assert.equal(discoveries,4);
 port++; // The recovered port still answers for the same account.
 clock+=60_000;
 await collector.observe(status(),transport);
 const restarted=collector.snapshot().session;
 assert.notEqual(restarted,recovered.session);
 assert.deepEqual([discoveries,contexts,pages],[6,3,2]);

 own={puuid:'synthetic-second-account',summonerId:2};
 const switched=collector.observe(status(),transport);
 assert.equal(collector.snapshot().usage.sampled,0);
 await switched;
 assert.notEqual(collector.snapshot().session,restarted);
 assert.deepEqual([discoveries,contexts,pages],[8,4,3]);
 await collector.observe(status(),transport,{refresh:true});
 assert.deepEqual([discoveries,contexts,pages],[10,5,4]);
 await collector.observe({connected:false},null);
 assert.equal(collector.snapshot().status,'offline');
 assert.deepEqual(collector.snapshot().usage,{sampled:0,counts:{}});
});

async function tempDirectory(t){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'rift-phase1-services-')));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 return root;
}

function roomUsageFixture(collector){
 const sent=[];
 let own=null,flush=null;
 const room={
  snapshot:()=>({mode:'host',championUsage:true,members:[{self:true,share:own}]}),
  publish:value=>{own=value;sent.push(value);},
 };
 const publisher=createRoomUsagePublisher({
  getService:()=>room,getSummary:()=>collector.snapshot(),getMass:()=>.85,
  setTimer:fn=>{flush=fn;return 1;},clearTimer:()=>{flush=null;},
 });
 return {publisher,sent,flush:()=>{const callback=flush;flush=null;callback?.();}};
}

test('identity-less account switches revoke previous usage and cannot carry the old identity hint into a later switch',async()=>{
 const clock=1_000,transport={};
 let own={summonerId:1,puuid:'synthetic-account-a'},contextGate=null;
 const contexts=[];
 const service=createMatchHistoryService({
  now:()=>clock,
  discover:async()=>({port:20101,password:'fixture',region:'UNKNOWN'}),
  request:async(_auth,route)=>{
   if(route==='/lol-summoner/v1/current-summoner')return own;
   assert.match(route,/\/matches\?/);
   const championId=own.summonerId===1?22:103;
   return {games:{games:[{gameId:1,participants:[{participantId:1,championId}],participantIdentities:[{participantId:1,player:own}]}]}};
  },
 });
 const collector=createChampionUsageCollector({
  now:()=>clock,champions:()=>[{id:'Ashe',key:22},{id:'Ahri',key:103}],
  onChange:()=>room.publisher.sync(),
  request:async(_transport,op,payload)=>{
   if(op==='own-summary-context'){contexts.push(payload);await contextGate;}
   return service.execute(op,payload);
  },
 });
 const room=roomUsageFixture(collector),share={lineup:[],pick:null};
 const client={connected:true,phase:'Lobby',receivedAt:new Date(clock).toISOString()};
 await collector.observe({...client,own},transport);
 const first=collector.snapshot().session;
 room.flush();
 assert.deepEqual(room.sent.at(-1).championUsage.usage.counts,{Ashe:1});
 const start=room.sent.length;
 own={summonerId:2,puuid:'synthetic-account-b'};
 const gate=Promise.withResolvers();
 contextGate=gate.promise;
 const switched=collector.observe(client,transport);
 assert.deepEqual(contexts,[{},{}]);
 assert.equal(collector.snapshot().session,first,'pending verification preserves history tabs');
 assert.equal(room.sent.at(-1).championUsage,null,'the old published summary is revoked immediately');
 room.publisher.publish(share);
 assert.equal(room.sent.at(-1).championUsage,null);
 gate.resolve();
 await switched;
 assert.notEqual(collector.snapshot().session,first);
 room.flush();
 assert.deepEqual(room.sent.at(-1).championUsage.usage.counts,{Ahri:1});
 assert.ok(room.sent.slice(start).every(frame=>!frame.championUsage?.usage.counts.Ashe));
 const beforeReturn=room.sent.length,returnGate=Promise.withResolvers();
 own={summonerId:1,puuid:'synthetic-account-a'};
 contextGate=returnGate.promise;
 const returned=collector.observe({...client,own},transport);
 assert.deepEqual(contexts,[{},{},{}],'the old account hint cannot confirm the replacement scope');
 room.publisher.publish(share);
 assert.equal(room.sent.at(-1).championUsage,null);
 returnGate.resolve();
 await returned;
 room.flush();
 assert.deepEqual(room.sent.at(-1).championUsage.usage.counts,{Ashe:1});
 assert.ok(room.sent.slice(beforeReturn).every(frame=>!frame.championUsage?.usage.counts.Ahri));
});

test('a due discovery suspends a completed summary until a fresh status without region is verified',async()=>{
 let clock=1_000,server='TENCENT_HN10';
 const transport={},a='a'.repeat(32),b='b'.repeat(32),gate=Promise.withResolvers(),seen=[];
 const collector=createChampionUsageCollector({
  now:()=>clock,champions:()=>[{id:'Ashe',key:22},{id:'Ahri',key:103}],
  onChange:()=>room.publisher.sync(),
  request:async(_t,op,payload)=>{
   if(op==='own-summary-context'){
    seen.push(payload);
    if(server==='TENCENT_HN1')await gate.promise;
    return {session:server==='TENCENT_HN10'?a:b,server};
   }
   return {session:payload.session,cursor:'c'.repeat(32),target:500,source:'lcu',scanned:1,identified:1,complete:true,counts:payload.session===a?{22:1}:{103:1}};
  },
 });
 const room=roomUsageFixture(collector);
 const own={puuid:'same-puuid-across-regions'},status=()=>({connected:true,phase:'Lobby',receivedAt:new Date(clock).toISOString(),own});
 await collector.observe(status(),transport);
 room.flush();
 assert.deepEqual(room.sent.at(-1).championUsage.usage.counts,{Ashe:1});
 const start=room.sent.length;
 clock+=60_000;
 server='TENCENT_HN1';
 const pending=collector.observe(status(),transport);
 room.publisher.publish({lineup:[],pick:null});
 assert.deepEqual(seen,[{},{}]);
 assert.equal(room.sent.at(-1).championUsage,null);
 gate.resolve();
 await pending;
 room.flush();
 assert.deepEqual(room.sent.at(-1).championUsage.usage.counts,{Ahri:1});
 assert.ok(room.sent.slice(start).every(frame=>!frame.championUsage?.usage.counts.Ashe));
});

test('a fresh identity for an already scanned replacement account binds after discovery without another page',async()=>{
 const clock=1_000,transport={},a='a'.repeat(32),b='b'.repeat(32),gate=Promise.withResolvers();
 let session=a,probes=0,pages=0;
 const collector=createChampionUsageCollector({
  now:()=>clock,champions:()=>[{id:'Ashe',key:22}],
  request:async(_t,op,payload)=>{
   if(op==='own-summary-context'){
    assert.deepEqual(payload,{});
    if(++probes===3)await gate.promise;
    return {session,server:'KR'};
   }
   pages++;
   return {session:payload.session,cursor:'c'.repeat(32),target:500,source:'lcu',scanned:1,identified:1,complete:true,counts:{22:1}};
  },
 });
 const client={connected:true,phase:'Lobby',receivedAt:new Date(clock).toISOString()};
 await collector.observe({...client,own:{summonerId:1}},transport);
 session=b;
 await collector.observe(client,transport);
 assert.deepEqual([probes,pages],[2,2]);
 const identified={...client,own:{summonerId:2}};
 const binding=collector.observe(identified,transport);
 assert.equal(collector.snapshot().session,b);
 assert.equal(collector.snapshot().usage.sampled,0);
 gate.resolve();
 await binding;
 assert.equal(collector.snapshot().status,'ready');
 assert.deepEqual(collector.snapshot().usage.counts,{Ashe:1});
 await collector.observe(identified,transport);
 assert.deepEqual([probes,pages],[3,2]);
});

test('a newer unconfirmed status invalidates a previous identity reply',async()=>{
 const clock=1_000,transport={},a='a'.repeat(32),b='b'.repeat(32);
 const firstProbe=Promise.withResolvers(),firstReply=Promise.withResolvers(),secondProbe=Promise.withResolvers(),secondReply=Promise.withResolvers();
 let session=a,probes=0;
 const collector=createChampionUsageCollector({
  now:()=>clock,champions:()=>[{id:'Ashe',key:22},{id:'Ahri',key:103}],
  onChange:()=>room.publisher.sync(),
  request:async(_t,op,payload)=>{
   if(op==='own-summary-context'){
    assert.deepEqual(payload,{});
    const reply={session,server:'KR'};
    const probe=++probes;
    if(probe===2){firstProbe.resolve();await firstReply.promise;}
    if(probe===3){secondProbe.resolve();await secondReply.promise;}
    return reply;
   }
   return {session:payload.session,cursor:'c'.repeat(32),target:500,source:'lcu',scanned:1,identified:1,complete:true,counts:payload.session===a?{22:1}:{103:1}};
  },
 });
 const room=roomUsageFixture(collector),share={lineup:[],pick:null};
 const client={connected:true,phase:'Lobby',receivedAt:new Date(clock).toISOString()};
 await collector.observe({...client,own:{summonerId:1}},transport);
 room.flush();
 assert.deepEqual(room.sent.at(-1).championUsage.usage.counts,{Ashe:1});
 const start=room.sent.length;
 const older=collector.observe(client,transport);
 await firstProbe.promise;
 session=b;
 const newest=collector.observe(client,transport);
 firstReply.resolve();
 await older;
 await secondProbe.promise;
 room.flush();
 room.publisher.publish(share);
 assert.equal(room.sent.at(-1).championUsage,null);
 secondReply.resolve();
 await newest;
 room.flush();
 assert.deepEqual(room.sent.at(-1).championUsage.usage.counts,{Ahri:1});
 assert.ok(room.sent.slice(start).every(frame=>!frame.championUsage?.usage.counts.Ashe));
});

test('a fresh confirmed account status supersedes an identity-less probe before it can read another account cache',async t=>{
 const clock=1_000,transport={},cacheReads=[],contexts=[],changes=[];
 const a={session:'a'.repeat(32),server:'KR',cacheKey:'a'.repeat(64)};
 const b={session:'b'.repeat(32),server:'KR',cacheKey:'b'.repeat(64)};
 const root=await tempDirectory(t),seedCache=await createChampionUsageCache({root});
 await seedCache.put(b.cacheKey,{usage:{sampled:3,counts:{Ahri:3}},scanned:3,complete:false,source:'lcu',basis:'recent',updatedAt:clock});
 const cache=await createChampionUsageCache({root});
 const staleReply=Promise.withResolvers(),confirmedReply=Promise.withResolvers();
 let identity=a;
 const collector=createChampionUsageCollector({
  now:()=>clock,champions:()=>[{id:'Ashe',key:22},{id:'Ahri',key:103}],
  cache:{get:key=>{cacheReads.push(key);return cache.get(key);},put:cache.put},
  onChange:snapshot=>{changes.push(snapshot);room.publisher.sync();room.flush();},
  request:async(_t,op,payload)=>{
   if(op==='own-summary-context'){
    const reply=identity;
    contexts.push(payload);
    if(reply===b)await staleReply.promise;
    else if(contexts.length>1)await confirmedReply.promise;
    return reply;
   }
   return {session:payload.session,cursor:'c'.repeat(32),target:500,source:'lcu',scanned:1,identified:1,complete:true,counts:payload.session===a.session?{22:1}:{103:1}};
  },
 });
 const room=roomUsageFixture(collector);
 const client={connected:true,phase:'Lobby',receivedAt:new Date(clock).toISOString()};
 const statusA={...client,own:{summonerId:1},region:a.server};
 await collector.observe(statusA,transport);
 assert.deepEqual(room.sent.at(-1).championUsage.usage.counts,{Ashe:1});
 const start=room.sent.length;
 identity=b;
 const stale=collector.observe(client,transport);
 assert.deepEqual(contexts,[{},{}]);
 assert.equal(room.sent.at(-1).championUsage,null);
 identity=a;
 const confirmed=collector.observe({...statusA},transport);
 const contextsBeforeStaleReply=contexts.slice();
 staleReply.resolve();
 await stale;
 assert.deepEqual(cacheReads,[a.cacheKey]);
 assert.deepEqual(contextsBeforeStaleReply,[{},{},{}]);
 assert.equal(collector.snapshot().usage.sampled,0);
 confirmedReply.resolve();
 await confirmed;
 assert.equal(collector.snapshot().session,a.session);
 assert.equal(collector.snapshot().status,'ready');
 assert.deepEqual(room.sent.at(-1).championUsage.usage.counts,{Ashe:1});
 assert.ok(changes.every(snapshot=>!snapshot.usage.counts.Ahri));
 assert.ok(room.sent.slice(start).every(frame=>!frame.championUsage?.usage.counts.Ahri));
});

test('the first account context cannot reveal a cached summary after a newer identity-less status',async()=>{
 const clock=1_000,transport={},a='a'.repeat(32),b='b'.repeat(32),firstKey='a'.repeat(64),nextKey='b'.repeat(64);
 const entered=Promise.withResolvers(),reply=Promise.withResolvers(),cacheReads=[];
 let session=a;
 const collector=createChampionUsageCollector({
  now:()=>clock,champions:()=>[{id:'Ashe',key:22}],
  cache:{get:key=>{
   cacheReads.push(key);
   return key===firstKey?{usage:{sampled:1,counts:{Ashe:1}},source:'lcu',basis:'recent',updatedAt:1}:null;
  },put:async()=>{}},
  onChange:()=>room.publisher.sync(),
  request:async(_t,op,payload)=>{
   if(op==='own-summary-context'){
    assert.deepEqual(payload,{});
    const identity={session,server:'KR',cacheKey:session===a?firstKey:nextKey};
    if(session===a){entered.resolve();await reply.promise;}
    return identity;
   }
   return {session:payload.session,cursor:'c'.repeat(32),target:500,source:'lcu',scanned:0,identified:0,complete:true,counts:{}};
  },
 });
 const room=roomUsageFixture(collector);
 const client={connected:true,phase:'Lobby',receivedAt:new Date(clock).toISOString()};
 const older=collector.observe({...client,own:{summonerId:1}},transport);
 await entered.promise;
 session=b;
 const newest=collector.observe(client,transport);
 reply.resolve();
 await Promise.all([older,newest]);
 room.flush();
 assert.deepEqual(cacheReads,[nextKey]);
 assert.equal(collector.snapshot().session,b);
 assert.equal(collector.snapshot().usage.sampled,0);
 assert.ok(room.sent.every(frame=>!frame.championUsage?.usage.counts.Ashe));
});

test('undated, stale, future and different-region status require fresh confirmation without rescanning the same identity',async()=>{
 const clock=100_000,transport={},session='a'.repeat(32),cacheKey='b'.repeat(64);
 const calls=[];
 let pages=0,gate;
 const collector=createChampionUsageCollector({
  now:()=>clock,champions:()=>[{id:'Ashe',key:22}],
  request:async(_t,op,payload)=>{
   if(op==='own-summary-context'){calls.push(payload);await gate?.promise;return {session,server:'TENCENT_HN10',cacheKey};}
   pages++;
   return {session,cursor:'b'.repeat(32),target:500,source:'lcu',scanned:1,identified:1,complete:true,counts:{22:1}};
  },
 });
 const client={connected:true,phase:'Lobby',own:{summonerId:1},receivedAt:new Date(clock).toISOString(),region:'TENCENT_HN10'};
 await collector.observe(client,transport);
 for(const status of [
  {...client,receivedAt:undefined},
  {...client,receivedAt:new Date(clock-30_000).toISOString()},
  {...client,receivedAt:new Date(clock+1).toISOString()},
  {...client,region:'TENCENT_HN1'},
 ]){
  gate=Promise.withResolvers();
  const pending=collector.observe(status,transport);
  assert.equal(collector.snapshot().usage.sampled,0);
  gate.resolve();
  await pending;
  assert.equal(collector.snapshot().status,'ready');
  assert.deepEqual(collector.snapshot().usage.counts,{Ashe:1});
 }
 assert.deepEqual(calls,[{},{},{},{},{}]);
 assert.equal(pages,1);
});

test('identity checks revoke cached counts in flight and failed pages cannot restore an unconfirmed cache key',async()=>{
 for(const unavailable of [false,true]){
  const clock=1_000,transport={},session='a'.repeat(32),oldKey='b'.repeat(64);
  const attempts=[],started=Promise.withResolvers(),page=Promise.withResolvers();
  const collector=createChampionUsageCollector({
   now:()=>clock,champions:()=>[{id:'Ashe',key:22}],
   cache:{get:key=>key===oldKey?{usage:{sampled:1,counts:{Ashe:1}},source:'lcu',basis:'recent',updatedAt:1}:null},
   onChange:()=>room.publisher.sync(),
   request:async(_t,op,payload)=>{
    if(op==='own-summary-context'){
     attempts.push(payload);
     if(attempts.length>1&&unavailable)throw Error('current account unavailable');
     const cacheKey=attempts.length===1?oldKey:'c'.repeat(64);
     return {session,server:'TENCENT_HN10',cacheKey};
    }
    started.resolve();
    return page.promise;
   },
  });
  const room=roomUsageFixture(collector);
  const client={connected:true,phase:'Lobby',receivedAt:new Date(clock).toISOString()};
  const scan=collector.observe({...client,own:{summonerId:1}},transport);
  await started.promise;
  room.flush();
  assert.deepEqual(room.sent.at(-1).championUsage.usage.counts,{Ashe:1});
  const start=room.sent.length;
  const checking=collector.observe(client,transport);
  room.publisher.publish({lineup:[],pick:null});
  assert.equal(room.sent.at(-1).championUsage,null);
  page.reject(Error('lost page'));
  await Promise.all([scan,checking]);
  assert.deepEqual(attempts,[{},{}]);
  assert.equal(collector.snapshot().status,unavailable?'error':'loading');
  assert.equal(collector.snapshot().usage.sampled,0);
  room.flush();
  assert.ok(room.sent.slice(start).every(frame=>frame.championUsage===null));
 }
});

test('completed counts stay unavailable during verification even when the cache write is still pending',async()=>{
 const clock=1_000,transport={},session='a'.repeat(32),cacheKey='b'.repeat(64);
 const writing=Promise.withResolvers(),stored=Promise.withResolvers(),confirmed=Promise.withResolvers();
 let pages=0,probes=0;
 const collector=createChampionUsageCollector({
  now:()=>clock,champions:()=>[{id:'Ashe',key:22}],
  cache:{get:()=>null,put:()=>{writing.resolve();return stored.promise;}},
  request:async(_t,op,payload)=>{
   if(op==='own-summary-context'){
    assert.deepEqual(payload,{});
    if(++probes>1)await confirmed.promise;
    return {session,server:'KR',cacheKey};
   }
   pages++;
   return {session,cursor:'c'.repeat(32),target:500,source:'lcu',scanned:1,identified:1,complete:true,counts:{22:1}};
  },
 });
 const client={connected:true,phase:'Lobby',receivedAt:new Date(clock).toISOString()};
 const scanning=collector.observe({...client,own:{summonerId:1}},transport);
 await writing.promise;
 assert.equal(collector.snapshot().status,'ready');
 const checking=collector.observe(client,transport);
 assert.equal(probes,2);
 assert.equal(collector.snapshot().usage.sampled,0);
 confirmed.resolve();
 await checking;
 assert.equal(collector.snapshot().status,'ready');
 assert.deepEqual(collector.snapshot().usage.counts,{Ashe:1});
 stored.resolve();
 await scanning;
 assert.equal(pages,1);
});

test('an import for a previously empty summary cannot publish after an identity-less account switch during its write',async()=>{
 const clock=Date.parse('2026-10-23'),transport={},a='a'.repeat(32),b='b'.repeat(32),firstKey='a'.repeat(64),nextKey='b'.repeat(64);
 const writing=Promise.withResolvers(),stored=Promise.withResolvers(),keys=[];
 let session=a;
 const collector=createChampionUsageCollector({
  now:()=>clock,champions:()=>[{id:'Ashe',key:22}],
  cache:{get:()=>null,put:key=>{keys.push(key);writing.resolve();return stored.promise;}},
  onChange:()=>room.publisher.sync(),
  request:async(_t,op,payload)=>{
   if(op!=='own-summary-context')throw Error('fixture history unavailable');
   assert.deepEqual(payload,{});
   return {session,server:'KR',cacheKey:session===a?firstKey:nextKey};
  },
 });
 const room=roomUsageFixture(collector);
 const client={connected:true,phase:'Lobby',receivedAt:new Date(clock).toISOString()};
 await collector.observe({...client,own:{summonerId:1}},transport);
 assert.equal(collector.snapshot().status,'error');
 assert.equal(collector.snapshot().usage.sampled,0);
 const imported=collector.importUsage({version:1,basis:'current-season-screenshot',observedAt:'2026-10-20',usage:{sampled:1,counts:{Ashe:1}}});
 const rejected=assert.rejects(imported,/账号或大区已变化/);
 await writing.promise;
 session=b;
 const checking=collector.observe(client,transport);
 stored.resolve();
 await Promise.all([rejected,checking]);
 room.flush();
 room.publisher.publish({lineup:[],pick:null});
 assert.deepEqual(keys,[firstKey]);
 assert.equal(collector.snapshot().usage.sampled,0);
 assert.ok(room.sent.every(frame=>frame.championUsage===null));
});

test('an import checks for an account switch during its cache write without a status update',async()=>{
 const clock=Date.parse('2026-10-23'),transport={},changes=[],probes=[],records=new Map();
 const a={session:'a'.repeat(32),server:'KR',cacheKey:'a'.repeat(64)};
 const b={session:'b'.repeat(32),server:'KR',cacheKey:'b'.repeat(64)};
 const writing=Promise.withResolvers(),stored=Promise.withResolvers();
 let identity=a;
 const collector=createChampionUsageCollector({
  now:()=>clock,champions:()=>[{id:'Ashe',key:22}],
  cache:{get:key=>records.get(key),put:async(key,record)=>{
   if(record.basis==='current-season-screenshot'){writing.resolve();await stored.promise;}
   records.set(key,record);
  }},
  onChange:snapshot=>{changes.push(snapshot);room.publisher.sync();},
  request:async(_t,op,payload)=>{
   if(op==='own-summary-context'){probes.push({identity,payload});return identity;}
   return {session:payload.session,cursor:'c'.repeat(32),target:500,source:'lcu',scanned:0,identified:0,complete:true,counts:{}};
  },
 });
 const room=roomUsageFixture(collector);
 const client={connected:true,phase:'Lobby',receivedAt:new Date(clock).toISOString(),own:{summonerId:1}};
 await collector.observe(client,transport);
 assert.equal(collector.snapshot().status,'ready');
 const imported=collector.importUsage({version:1,basis:'current-season-screenshot',observedAt:'2026-10-20',usage:{sampled:1,counts:{Ashe:1}}});
 const rejected=assert.rejects(imported,{message:'账号或大区已变化，统计已仅保存到原账号'});
 await writing.promise;
 identity=b;
 stored.resolve();
 await rejected;
 assert.deepEqual(probes,[{identity:a,payload:{}},{identity:a,payload:{}},{identity:b,payload:{}}]);
 assert.deepEqual(records.get(a.cacheKey).usage.counts,{Ashe:1});
 assert.equal(records.has(b.cacheKey),false);
 assert.equal(collector.snapshot().status,'loading');
 assert.equal(collector.snapshot().usage.sampled,0);
 room.flush();
 room.publisher.publish({lineup:[],pick:null});
 assert.ok(changes.every(snapshot=>!snapshot.usage.counts.Ashe));
 assert.ok(room.sent.every(frame=>frame.championUsage===null));
});

test('fresh summary page commit rejects a same-PUUID region change with cached discovery requested',async()=>{
 const clock=1_000,own={puuid:'synthetic-account-same-puuid'};
 const entered=Promise.withResolvers(),reply=Promise.withResolvers(),discovered=[],queried=[];
 let region='HN10';
 const summary=championId=>({games:[{json:{gameId:1,participants:[{puuid:own.puuid,championId}]}}]});
 const service=createMatchHistoryService({
  now:()=>clock,
  discover:async()=>{
   discovered.push(region);
   return {port:20101,password:'fixture',region:'TENCENT',rsoPlatformId:region};
  },
  request:async(_auth,route)=>{
   if(route==='/lol-summoner/v1/current-summoner')return own;
   assert.equal(route,'/entitlements/v1/token');
   return {accessToken:'fixture'};
  },
  sgp:async({server})=>{
   queried.push(server);
   if(server==='TENCENT_HN10'){entered.resolve();return reply.promise;}
   return summary(103);
  },
 });
 const original=await service.execute('own-summary-context');
 assert.equal(original.server,'TENCENT_HN10');
 const stale=service.execute('own-summary-page',{session:original.session,fresh:false});
 const rejected=assert.rejects(stale,/会话已变化/);
 await entered.promise;
 region='HN1';
 reply.resolve(summary(22));
 await rejected;
 assert.deepEqual(discovered,['HN10','HN1'],'the active page verifies actual discovery before returning');
 const current=await service.execute('own-summary-context',{fresh:false});
 assert.notEqual(current.session,original.session);
 assert.notEqual(current.cacheKey,original.cacheKey);
 assert.equal(current.server,'TENCENT_HN1');
 const result=await service.execute('own-summary-page',{session:current.session,fresh:false});
 assert.deepEqual(result.counts,{103:1});
 assert.deepEqual(queried,['TENCENT_HN10','TENCENT_HN1']);
});

test('empty and sparse PNG caches list each kind once and only stat eligible filenames',async t=>{
 const dir=await tempDirectory(t),root=path.join(dir,'cache'),bundleRoot=path.join(dir,'bundle');
 const host='https://ddragon.leagueoflegends.com/';
 const data={version:'1',champions:[{id:'Lux',icon:host+'Lux'}],
  abilityReference:{champions:[{id:'Lux',abilities:[{key:'Q',icon:'https://example.invalid/Q'}]}]},
  items:{1:{id:1,icon:host+'Item',maps:{11:true}}},augments:[{id:2,icon:host+'Augment'}],
  spells:{Flash:{image:{full:'Flash.png'}}},runes:[{slots:[{runes:[{id:7,icon:'Rune.png'}]}]}]};
 const png=size=>Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(size-8)]);
 async function put(folder,key,size){
  const filename=path.join(folder,key+'.png');
  await fs.mkdir(path.dirname(filename),{recursive:true});
  await fs.writeFile(filename,png(size));
 }
 const {readdir,stat}=fs,listed=[],checked=[];
 t.mock.method(fs,'readdir',(file,opts)=>{
  if(file!==root&&file!==bundleRoot)assert.equal(opts?.withFileTypes,true);
  listed.push(file);return readdir(file,opts);
 });
 t.mock.method(fs,'stat',(file,...args)=>{checked.push(file);return stat(file,...args);});
 await fs.mkdir(root);
 assert.deepEqual(await loadImageOverrides(root,data),{});
 assert.deepEqual(listed.splice(0),[root]);
 assert.deepEqual(checked,[]);
 const empty=await cacheMissingImages({root,bundleRoot,data,budgetMs:0,fetchImage:()=>assert.fail('zero network budget')});
 assert.deepEqual(empty.overrides,{});
 assert.deepEqual(listed.splice(0).sort(),[root,bundleRoot].sort());
 assert.deepEqual(checked,[]);
 await Promise.all([
  put(root,'champion/Lux',101),put(root,'item/1',100),put(root,'champion/Unrelated',200),
  put(bundleRoot,'augment/2',140),put(bundleRoot,'rune/7',99),put(bundleRoot,'spell/Flash',101),
 ]);
 await fs.mkdir(path.join(root,'rune','7.png'),{recursive:true});
 const localLux=path.join(root,'champion','Lux.png'),shortItem=path.join(root,'item','1.png');
 assert.deepEqual(await loadImageOverrides(root,data),{'champion/Lux':pathToFileURL(localLux).href});
 assert.deepEqual(checked.splice(0).sort(),[localLux,shortItem].sort());
 assert.deepEqual(listed.splice(0).sort(),[root,...['champion','item','rune'].map(kind=>path.join(root,kind))].sort());
 const fetched=[],result=await cacheMissingImages({root,bundleRoot,data,bundledKeys:new Set(['spell/Flash','rune/7']),
  fetchImage:async url=>{fetched.push(url);return new Response(png(url.endsWith('Item')?100:101));}});
 assert.deepEqual(fetched.sort(),[host+'Augment',host+'Item',host+'cdn/img/Rune.png'].sort());
 // The 100-byte response and the directory colliding with the rune filename both fail.
 assert.deepEqual([result.saved,result.failed,result.total],[1,2,3]);
 assert.deepEqual(Object.keys(result.overrides).sort(),['augment/2','champion/Lux']);
 assert.deepEqual(await fs.readFile(shortItem),png(100));
 assert.ok(checked.includes(path.join(bundleRoot,'rune','7.png')));
 assert.ok(checked.includes(path.join(bundleRoot,'spell','Flash.png')));
 assert.ok(!checked.includes(path.join(bundleRoot,'augment','2.png')),'source-changed bundle image is ineligible');
 assert.ok(!checked.some(name=>name.includes('Unrelated')));
});

test('PNG cache falls back to direct stat only for image kinds denied by directory listing',async t=>{
 const root=await tempDirectory(t),host='https://ddragon.leagueoflegends.com/';
 const champion=path.join(root,'champion'),item=path.join(root,'item'),spell=path.join(root,'spell'),augment=path.join(root,'augment');
 await Promise.all([champion,item,spell,augment].map(folder=>fs.mkdir(folder)));
 const champ=path.join(champion,'Ashe.png'),shortItem=path.join(item,'1.png');
 await Promise.all([fs.writeFile(champ,Buffer.alloc(101)),fs.writeFile(shortItem,Buffer.alloc(100))]);
 const data={version:'1',champions:[{id:'Ashe',icon:host+'Ashe'}],items:{1:{id:1,maps:{11:true},icon:host+'Item'}},
  augments:[{id:7,icon:host+'Augment'}],spells:{Flash:{image:{full:'Flash.png'}}},runes:[{slots:[{runes:[{id:5,icon:'Rune.png'}]}]}]};
 const {readdir,stat}=fs,checked=[];
 const listingErrors=new Map([[champion,'EACCES'],[item,'EPERM'],[augment,'ENOENT']]);
 t.mock.method(fs,'readdir',async(file,options)=>{
  const code=listingErrors.get(file);
  if(code)throw Object.assign(Error('fixture listing failure'),{code});
  return readdir(file,options);
 });
 t.mock.method(fs,'stat',(file,...args)=>{checked.push(file);return stat(file,...args);});
 assert.deepEqual(await loadImageOverrides(root,data),{'champion/Ashe':pathToFileURL(champ).href});
 assert.deepEqual(checked.sort(),[champ,shortItem].sort());
});

test('returned overrides reflect disk changes made while an image download was pending',async t=>{
 const root=await tempDirectory(t),folder=path.join(root,'champion');
 await fs.mkdir(folder);
 const data={version:'1',runes:[],spells:{},items:{},augments:[],champions:[
  {id:'Existing',icon:'https://example.invalid/old'},
  {id:'Appeared',icon:'https://example.invalid/new'},
  {id:'Download',icon:'https://ddragon.leagueoflegends.com/download'},
 ]};
 await fs.writeFile(path.join(folder,'Existing.png'),Buffer.alloc(101));
 const result=await cacheMissingImages({root,bundleRoot:root,data,fetchImage:async()=>{
  await fs.truncate(path.join(folder,'Existing.png'),100);
  await fs.writeFile(path.join(folder,'Appeared.png'),Buffer.alloc(101));
  throw Error('fixture unavailable');
 }});
 assert.equal(result.failed,1);
 assert.deepEqual(result.overrides,{'champion/Appeared':pathToFileURL(path.join(folder,'Appeared.png')).href});
});

test('parallel item-set discovery keeps deletions ordered and rechecks both files for every unlink',async t=>{
 const game=await tempDirectory(t);
 await fs.writeFile(path.join(game,'LeagueClient.exe'),'fixture');
 const champions=Array.from({length:12},(_,i)=>({id:'Hero'+i,key:i+1,name:'Hero'+i}));
 const data={champions,items:{1001:{inStore:true,maps:{11:true}}}};
 const setFor=hero=>({uid:'rift-buddy-'+hero.key+'-top-rift',title:'开黑搭子 · '+hero.name+' · 上路 · 峡谷 · 1',
  type:'custom',map:'SR',mode:'any',associatedChampions:[hero.key],associatedMaps:[11],blocks:[{type:'Boots',items:[{id:'1001',count:1}]}]});
 const base=path.join(game,'Config','Champions'),globalDir=path.join(game,'Config','Global','Recommended');
 const folder=hero=>path.join(base,hero.id,'Recommended');
 const selected=setFor(champions[0]),selectedPath=path.join(folder(champions[0]),selected.uid+'.json');
 const realHeroes=champions.slice(0,-1);
 await Promise.all([fs.mkdir(globalDir,{recursive:true}),...realHeroes.map(h=>fs.mkdir(folder(h),{recursive:true}))]);
 const redirected=champions.at(-1),outside=path.join(game,'outside');
 await fs.mkdir(outside);await fs.mkdir(path.join(base,redirected.id));
 await fs.symlink(outside,folder(redirected),process.platform==='win32'?'junction':'dir');
 const external=path.join(outside,setFor(redirected).uid+'.json');
 await fs.writeFile(external,JSON.stringify(setFor(redirected)));
 const stale=realHeroes.slice(1,4).map(h=>path.join(folder(h),setFor(h).uid+'.json'));
 const legacy=path.join(globalDir,selected.uid+'.json'),foreign=path.join(folder(realHeroes[4]),setFor(realHeroes[4]).uid+'.json');
 const seed=()=>Promise.all(stale.map((file,i)=>fs.writeFile(file,JSON.stringify(setFor(realHeroes[i+1])))));
 await seed();await fs.writeFile(legacy,JSON.stringify({...selected,type:'global',map:'any'}));await fs.writeFile(foreign,'personal build');
 let scanning=false,active=0,peak=0,verified=0,unlinks=0,replaceAfterFirst=false;
 const seenReads=new Map(),seenStats=new Map();
 const io={...fs,
  readdir:async(file,opts)=>{const rows=await fs.readdir(file,opts);if(file===base)scanning=true;return rows;},
  lstat:async file=>{
   if(!scanning)return fs.lstat(file);
   seenStats.set(file,(seenStats.get(file)||0)+1);
   peak=Math.max(peak,++active);
   try{return await fs.lstat(file);}finally{active--;}
  },
  readFile:async(file,...args)=>{
   if(scanning){
    seenReads.set(file,(seenReads.get(file)||0)+1);
    if(file===selectedPath)verified++;
   }
   return fs.readFile(file,...args);
  },
  unlink:async file=>{
   assert.equal(verified,++unlinks,'selected bytes must be verified for this specific deletion');
   assert.ok(seenStats.get(file)>=2&&seenReads.get(file)>=2,'candidate type and bytes must be rechecked');
   await fs.unlink(file);
   if(replaceAfterFirst&&unlinks===1){
    const saved=await fs.readFile(selectedPath,'utf8');
    await fs.writeFile(selectedPath,saved.replace('开黑搭子','其他作者')); // same byte length
   }
  },
 };
 const write=()=>importItemSet({itemSet:selected,data},{discover:async()=>({port:23456}),request:async(_auth,route)=>{
  assert.equal(route,'/data-store/v1/install-dir');return game;
 },io});
 const result=await write();
 assert.ok(peak>1&&peak<=8,'bounded concurrent directory checks');
 assert.equal(result.removedOwnedSets,4);
 assert.equal(result.legacyMigrated,true);
 assert.equal(result.cleanupIncomplete,true,'the redirected Recommended folder is rejected');
 for(const name of [...stale,legacy])await assert.rejects(fs.stat(name),{code:'ENOENT'});
 assert.equal(await fs.readFile(foreign,'utf8'),'personal build');
 assert.deepEqual(JSON.parse(await fs.readFile(external)),setFor(redirected));
 await seed();scanning=false;verified=0;unlinks=0;replaceAfterFirst=true;seenReads.clear();seenStats.clear();
 const interrupted=await write();
 assert.equal(interrupted.removedOwnedSets,1);
 assert.equal(interrupted.cleanupIncomplete,true);
 assert.equal(unlinks,1);
 assert.equal((await Promise.allSettled(stale.map(file=>fs.stat(file)))).filter(v=>v.status==='fulfilled').length,2);
});

test('reference promotion retries transient locks and commits RAM in the same turn as the successful rename',async t=>{
 const root=await tempDirectory(t),filename=path.join(root,'cache.json');
 const events=[],errors=['EPERM','EBUSY','EACCES','EPERM'];
 const write=(stage,value)=>fs.writeFile(stage,JSON.stringify(value));
 let attempts=0;
 await commitReferenceCache(filename,42,{
  write,current:()=>{events.push('current');return true;},
  sleep:async ms=>{events.push(ms);},
  rename:(stage,file)=>{
   assert.equal(events.at(-1),'current');
   events.push('rename');
   if(attempts++<errors.length)throw Object.assign(Error('locked'),{code:errors[attempts-1]});
   renameSync(stage,file);
   queueMicrotask(()=>events.push('microtask'));
  },
  commit:()=>events.push('commit'),
 });
 assert.deepEqual(events.filter(e=>typeof e==='number'),[25,60,120,240]);
 assert.equal(attempts,5);
 assert.deepEqual(events.slice(-3),['rename','commit','microtask']);
 assert.equal(await fs.readFile(filename,'utf8'),'42');
 assert.deepEqual(await fs.readdir(root),['cache.json']);
 let promotions=0;
 await assert.rejects(commitReferenceCache(filename,43,{
  write,current:()=>true,rename:(from,to)=>{promotions++;renameSync(from,to);},
  commit:()=>{throw Object.assign(Error('RAM commit failed'),{code:'EBUSY'});},
  sleep:()=>assert.fail('only a failed filesystem rename can retry'),
 }),/RAM commit failed/);
 assert.equal(promotions,1);
});

test('stale, permanent, and exhausted reference writes preserve active bytes and discard their stage',async t=>{
 const root=await tempDirectory(t),filename=path.join(root,'cache.json');
 await fs.writeFile(filename,'original');
 for(const [code,goStale,expectedAttempts] of [['EBUSY',true,1],['EIO',false,1],['EACCES',false,5]]){
  let valid=true,attempts=0,sleeps=0;
  const write=commitReferenceCache(filename,'new',{
   write:(stage,value)=>fs.writeFile(stage,value),current:()=>valid,message:'changed snapshot',
   rename:()=>{attempts++;throw Object.assign(Error('locked'),{code});},
   sleep:async()=>{sleeps++;if(goStale)valid=false;},
   commit:()=>assert.fail('stale or failed promotion cannot commit'),
  });
  await assert.rejects(write,goStale?/changed snapshot/:{code});
  assert.equal(attempts,expectedAttempts);
  assert.equal(sleeps,goStale?1:expectedAttempts-1);
  assert.equal(await fs.readFile(filename,'utf8'),'original');
  assert.deepEqual(await fs.readdir(root),['cache.json']);
 }
});
