import test from 'node:test';
import {harness} from './fixtures/auto-room-harness.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import {ROOM_PROTOCOL,proposalKey,ballotVotes} from '../src/core/room.mjs';
import * as auto from '../src/core/room-auto.mjs';
import {sidebarRoomCount} from '../src/core/sidebar-layout.mjs';
import {roomViewSignature} from '../src/room-view.mjs';
import {pregameControls} from '../src/pregame-controls-view.mjs';
import {ROLES} from '../src/core/rules.mjs';
import {button,escape as e} from '../src/ui.mjs';

const party=(key='party-aaaaaa',count=2)=>({connected:true,phase:'Lobby',party:{status:'lobby',key,lobbyCount:count},own:{riotId:'Test#CN1'}});
const spin=async predicate=>{for(let i=0;i<500;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('mock did not reach expected state');};
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};

test('atomic vote intents retain different choices, deduplicate each lineup and preserve votes on adoption',async t=>{
 const h=harness();t.after(()=>h.dispose());h.setClient(party());
 const joining=h.queueRoomAuto();await spin(()=>h.sockets.length===1);const socket=h.sockets[0];socket.open();socket.welcome();await joining;
 const a={lineup:[{role:'mid',champion:'Ahri'}]},b={lineup:[{role:'bottom',champion:'Ashe'}]},ka=proposalKey(a),kb=proposalKey(b);
 socket.onmessage({data:JSON.stringify({kind:'join',v:1,from:'伙伴'})});
 const other=proposal=>socket.onmessage({data:JSON.stringify({kind:'state',v:1,from:'伙伴',lineup:[],pick:null,at:1000,ballot:{version:1,proposal,vote:null}})});
 const vote=raw=>h.handlers.get('room-ballot')({version:1,...raw}),mine=()=>h.snapshot().room.members.find(m=>m.self).share.ballot;
 other(b);await vote({proposal:a,vote:null});
 await Promise.all([vote({toggleVote:ka}),vote({toggleVote:kb})]);
 assert.deepEqual(new Set(ballotVotes(mine())),new Set([ka,kb]),'Concurrent windows retain both choices');
 await vote({votes:[ka,kb,kb]});assert.deepEqual(mine().votes,[ka,kb]);
 await vote({accepted:{key:ka,role:'mid'}});assert.deepEqual(mine().votes,[ka,kb]);
 await vote({toggleVote:ka});assert.deepEqual(mine().votes,[kb]);assert.deepEqual(mine().accepted,{key:ka,role:'mid'});
 await vote({proposal:a,addVote:ka});assert.deepEqual(mine().votes,[kb,ka]);
 other(null);await vote({toggleVote:kb});assert.deepEqual(mine().votes,[ka],'Withdrawn proposals do not block removing their vote');
 const pending=vote({toggleVote:ka});h.advanceRound();await assert.rejects(pending,/对局已变化/);
 assert.equal(h.snapshot().room.members.find(m=>m.self).share.ballot,undefined,'A late operation cannot revive votes in a new round');
});

test('a relay without multi-vote capability refuses a second choice without replacing the first',async t=>{
 const h=harness();t.after(()=>h.dispose());h.setClient(party());
 const joining=h.queueRoomAuto();await spin(()=>h.sockets.length===1);const socket=h.sockets[0];socket.open();socket.welcome({multiVotes:0});await joining;
 const a={lineup:[{role:'mid',champion:'Ahri'}]},b={lineup:[{role:'bottom',champion:'Ashe'}]},ka=proposalKey(a),kb=proposalKey(b);
 socket.onmessage({data:JSON.stringify({kind:'join',v:1,from:'伙伴'})});
 socket.onmessage({data:JSON.stringify({kind:'state',v:1,from:'伙伴',lineup:[],pick:null,at:1000,ballot:{version:1,proposal:b,vote:null}})});
 await h.handlers.get('room-ballot')({version:1,proposal:a,addVote:ka});
 await assert.rejects(h.handlers.get('room-ballot')({version:1,toggleVote:kb}),/只支持单选/);
 assert.deepEqual(h.snapshot().room.members.find(m=>m.self).share.ballot.votes,[ka]);
});

test('explicit reconnect rejoins the same verified party during selection and clears a manual leave block',async()=>{
 const a=harness(),b=harness();
 try{
  for(const h of [a,b]){
   h.setClient({...party(),phase:'ChampSelect'});
   const pending=h.handlers.get('room-reconnect')();
   await spin(()=>h.sockets.length===1);h.sockets[0].open();h.sockets[0].welcome();
   const connected=await pending;assert.equal(connected.link,'connected');assert.equal(connected.auto,true);
  }
  assert.equal(a.snapshot().code,b.snapshot().code);assert.equal(a.snapshot().pin,b.snapshot().pin);
  a.handlers.get('room-leave')();assert.ok(a.snapshot().blocked);
  const again=a.handlers.get('room-reconnect')();await spin(()=>a.sockets.length===2);a.sockets[1].open();a.sockets[1].welcome();
  assert.equal((await again).room,b.snapshot().code);assert.equal(a.snapshot().blocked,null);
 }finally{a.dispose();b.dispose();}
});

test('explicit party reconnect refuses missing client or group evidence without creating a room',async()=>{
 const h=harness();try{
  h.setClient({...party(),connected:false});await assert.rejects(h.handlers.get('room-reconnect')(),/连接游戏客户端/);
  h.setClient({...party(),party:{status:'unknown',lobbyCount:2}});await assert.rejects(h.handlers.get('room-reconnect')(),/组队标识/);
  assert.equal(h.sockets.length,0);
 }finally{h.dispose();}
});

test('RB-02 idle connect returns the same automatic room that joins during the client refresh',async t=>{
 const h=harness();t.after(()=>h.dispose());h.setClient(party());
 const read=deferred();
 h.setStatus(()=>{void h.queueRoomAuto();return read.promise;});
 const pending=h.handlers.get('room-reconnect')();
 await spin(()=>h.sockets.length===1);
 h.sockets[0].open();h.sockets[0].welcome();
 const joined=h.handlers.get('room-status')();
 assert.equal(joined.link,'connected');
 read.resolve();
 const result=await pending;
 assert.deepEqual({room:result.room,link:result.link,sessionGen:result.sessionGen,auto:result.auto},
  {room:joined.room,link:'connected',sessionGen:joined.sessionGen,auto:true});
 assert.equal(h.sockets.length,1,'the successful handshake must not be replaced');
});

test('RB-02 idle connect keeps a different automatic party generation isolated',async t=>{
 const h=harness();t.after(()=>h.dispose());h.setClient(party());
 const read=deferred();
 h.setStatus(()=>{h.setClient(party('party-bbbbbb'));void h.queueRoomAuto();return read.promise;});
 const pending=assert.rejects(h.handlers.get('room-reconnect')(),/房间已变化/);
 await spin(()=>h.sockets.length===1);
 h.sockets[0].open();h.sockets[0].welcome();
 const joined=h.handlers.get('room-status')();
 read.resolve();
 await pending;
 assert.equal(h.snapshot().key,'party-bbbbbb');
 assert.deepEqual(h.handlers.get('room-status')(),joined);
 assert.equal(h.sockets.length,1);
});

test('RB-02 idle connect does not claim a later return to the original party',async t=>{
 const h=harness();t.after(()=>h.dispose());h.setClient(party());
 const read=deferred();
 h.setStatus(()=>{void h.queueRoomAuto();return read.promise;});
 const pending=assert.rejects(h.handlers.get('room-reconnect')(),/房间已变化/);
 await spin(()=>h.sockets.length===1);
 h.sockets[0].open();h.sockets[0].welcome();await h.queueRoomAuto();
 const original=h.handlers.get('room-status')();
 for(const [index,key] of ['party-bbbbbb','party-aaaaaa'].entries()){
  h.setClient(party(key));
  const switching=h.queueRoomAuto();
  await spin(()=>h.sockets.length===index+2);
  h.sockets[index+1].open();h.sockets[index+1].welcome();await switching;
 }
 const latest=h.handlers.get('room-status')();
 assert.equal(latest.room,original.room);
 assert.notEqual(latest.sessionGen,original.sessionGen);
 read.resolve();await pending;
 assert.deepEqual(h.handlers.get('room-status')(),latest);
 assert.equal(h.sockets.length,3);
});

test('P2-04 a relay disconnect updates the pregame menu and already opened member dialog',async t=>{
 const h=harness();t.after(()=>h.dispose());h.setClient(party());
 const join=h.handlers.get('room-relay')({url:'ws://127.0.0.1',room:'123456',pin:'654321'},'Test#CN1');
 await spin(()=>h.sockets.length===1);
 const socket=h.sockets[0];socket.open();socket.welcome();await join;
 socket.onmessage({data:JSON.stringify({kind:'join',v:ROOM_PROTOCOL,from:'伙伴'})});
 const connected=h.handlers.get('room-status')();
 assert.equal(connected.members.length,2);

 const source=await fs.readFile(new URL('../src/app.mjs',import.meta.url),'utf8');
 const extract=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
 const overlay={
  set innerHTML(html){this.markup=html;const text=html.match(/<span[^>]*data-task-members-room[^>]*>([^<]*)<\/span>/)?.[1];this.status=text===undefined?null:{textContent:text};},
  querySelector(selector){assert.equal(selector,'[data-task-members-room]');return this.status;},
 };
 const dialogText=()=>overlay.status?.textContent||overlay.markup.match(/助手房间 \d+ 人/)?.[0];
 let update,menu=pregameControls({room:connected});
 const ctx=vm.createContext({room:connected,roomShareRoom:connected.room,roomQuietTimer:null,data:null,client:party(),slots:[],ROLES,route:'draft',windowLayout:{docked:false},
  overlay,sidebarRoomCount,button,e,history:{state:{streamer:false}},taskOwnRole:()=>'',currentLocalPosition:()=>({}),refreshPartyRange(){},
  dataReady:true,roomViewSignature,renderedRoomSignature:roomViewSignature(connected,party()),
  api:{roomStatus:async()=>connected,onRoomUpdate:callback=>{update=callback;}},render:()=>{menu=pregameControls({room:ctx.room});}});
 vm.runInContext(extract('const taskMembersRoomText=','function taskControls(')+extract('function applyRoomSnapshot(snapshot){','function rememberPreparation(')+
  extract('async function subscribeRoom(){','// The quiet hint')+'\nrenderTaskMembers();',ctx);
 await ctx.subscribeRoom();
 assert.match(menu,/pregame-room is-connected/);
 assert.match(menu,/房间 123456 · 2 人/);
 assert.equal(dialogText(),'助手房间 2 人');
 socket.close(1006);
 const reconnecting=h.updates.at(-1);
 assert.equal(reconnecting.link,'reconnecting');
 const firstMarkup=overlay.markup;
 update(reconnecting);
 assert.deepEqual({connected:/pregame-room is-connected/.test(menu),count:/房间 123456 · \d+ 人/.test(menu),dialog:dialogText()},
  {connected:false,count:false,dialog:'助手房间未连接'});
 assert.equal(overlay.markup,firstMarkup,'link status updates without replacing focused dialog controls');
});

test('fixed: pending auto handshake is cancelled after party loss grace',async t=>{
 const h=harness();t.after(()=>h.services.forEach(service=>service.dispose()));
 h.setClient(party());const joining=h.queueRoomAuto();await spin(()=>h.sockets.length===1);const socket=h.sockets[0];socket.open();
 h.clock.value=1010;h.setClient(party(undefined,0));const firstLossPoll=h.queueRoomAuto();
 h.clock.value=31010;const expiredLossPoll=h.queueRoomAuto();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.snapshot().key,null);assert.equal(h.snapshot().goneSince,1010);
 assert.equal(h.snapshot().room.mode,'idle');assert.equal(socket.readyState,3);
 await joining;await firstLossPoll;await expiredLossPoll;
 assert.equal(h.snapshot().room.mode,'idle');assert.equal(h.snapshot().error,'');
 console.log('FIXED_LOSS',JSON.stringify(h.snapshot()));
});

test('fixed: pending auto handshake is cancelled after offline grace',async t=>{
 const h=harness();t.after(()=>h.services.forEach(service=>service.dispose()));
 h.setClient(party());const joining=h.queueRoomAuto();await spin(()=>h.sockets.length===1);const socket=h.sockets[0];socket.open();
 h.clock.value=1010;h.setClient({connected:false,phase:'Offline'});const offlinePoll=h.queueRoomAuto();
 h.clock.value=61010;const expiredPoll=h.queueRoomAuto();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.snapshot().offlineSince,1010);assert.equal(socket.readyState,3);
 await joining;await offlinePoll;await expiredPoll;
 assert.equal(h.snapshot().room.mode,'idle');assert.equal(h.snapshot().key,null);assert.equal(h.snapshot().error,'');
 console.log('FIXED_OFFLINE',JSON.stringify(h.snapshot()));
});

test('preference revocation cancels the real pending room service handshake without an auto error',async t=>{
 const h=harness();t.after(()=>h.services.forEach(service=>service.dispose()));
 h.setClient(party());const joining=h.queueRoomAuto();await spin(()=>h.sockets.length===1);h.sockets[0].open();
 h.setPreferences({roomAuto:false});h.closeAutoRoomIfRevoked();await joining;
 assert.equal(h.snapshot().room.mode,'idle');assert.equal(h.snapshot().key,null);assert.equal(h.snapshot().error,'');assert.equal(h.snapshot().failedUntil,0);
});

test('manual leave cancels pending handshake and blocks the same party',async t=>{
 const h=harness();t.after(()=>h.services.forEach(service=>service.dispose()));
 h.setClient(party());const joining=h.queueRoomAuto();await spin(()=>h.sockets.length===1);h.sockets[0].open();
 h.handlers.get('room-leave')();await joining;await h.queueRoomAuto();
 assert.equal(h.snapshot().room.mode,'idle');assert.equal(h.sockets.length,1);assert.equal(h.snapshot().blocked,'party-aaaaaa');assert.equal(h.snapshot().error,'');
});

test('leaving during an explicit reconnect read keeps the same party blocked',async t=>{
 const h=harness();t.after(()=>h.dispose());h.setClient({...party(),phase:'ChampSelect'});
 const joined=h.queueRoomAuto();await spin(()=>h.sockets.length===1);h.sockets[0].open();h.sockets[0].welcome();await joined;
 const read=deferred();h.setStatus(()=>read.promise);
 const snapshot=h.handlers.get('room-status')();
 const reconnect=h.handlers.get('room-reconnect')({roomId:snapshot.room,sessionGen:snapshot.sessionGen});reconnect.catch(()=>{});
 h.handlers.get('room-leave')();read.resolve();
 // Allow the original behavior to settle so failure distinguishes rejoining from a timeout.
 let settled=false;reconnect.then(()=>settled=true,()=>settled=true);
 await spin(()=>settled||h.sockets.length===2);
 if(h.sockets[1]){h.sockets[1].open();h.sockets[1].welcome();}
 await assert.rejects(reconnect,/已取消重新连接/);
 assert.equal(h.snapshot().room.mode,'idle');assert.equal(h.snapshot().blocked,'party-aaaaaa');assert.equal(h.sockets.length,1);
});

test('automatic join waits for switch-off storage and resumes once if the write fails',async t=>{
 const h=harness();t.after(()=>h.dispose());h.setClient({...party(),phase:'ChampSelect'});
 const write=deferred();
 const failed=h.disableWhileSaving(write.promise.then(()=>{throw Error('fixture write failed');}));
 const failure=assert.rejects(failed,/fixture write failed/);
 const joining=h.queueRoomAuto();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.snapshot().key,null,'Do not claim a room before the switch-off save settles');
 assert.equal(h.sockets.length,0);
 write.resolve();await failure;
 await spin(()=>h.sockets.length===1);h.sockets[0].open();h.sockets[0].welcome();await joining;
 assert.equal(h.snapshot().room.link,'connected');assert.equal(h.sockets.length,1);
});

test('leaving during an idle automatic reconnect enable write blocks the next automatic poll',async t=>{
 const h=harness();t.after(()=>h.dispose());h.setClient({...party(),phase:'ChampSelect'});h.setPreferences({roomAuto:false});
 const written=deferred(),started=deferred();h.setWriteState(next=>{started.resolve(next);return written.promise;});
 const first=assert.rejects(h.handlers.get('room-reconnect')(),/已取消重新连接/);
 assert.equal((await started.promise).preferences.roomAuto,true);
 const read=deferred();h.setStatus(()=>read.promise);
 const second=assert.rejects(h.handlers.get('room-reconnect')(),/已取消重新连接/);
 assert.equal(h.sockets.length,0);h.handlers.get('room-leave')();
 written.resolve();read.resolve();await Promise.all([first,second]);
 assert.equal(h.snapshot().room?.mode??'idle','idle');
 const poll=h.queueRoomAuto();
 assert.equal(h.snapshot().blocked,'party-aaaaaa');
 assert.equal(h.snapshot().key,null);
 await poll;assert.equal(h.sockets.length,0);
});

test('manual room wins if it is established during auto derivation',async t=>{
 const gate=deferred(),entered=deferred();
 const h=harness({derive:async key=>{entered.resolve();await gate.promise;return auto.deriveAutoRoom(key);}});t.after(()=>h.services.forEach(service=>service.dispose()));
 h.setClient(party());const joining=h.queueRoomAuto();await entered.promise;
 const manual=h.handlers.get('room-relay')({url:'ws://127.0.0.1',room:'123456',pin:'654321'},'Test#CN1');await spin(()=>h.sockets.length===1);h.sockets[0].open();h.sockets[0].welcome();await manual;
 gate.resolve();await joining;
 assert.equal(h.snapshot().room.room,'123456');assert.equal(h.snapshot().key,null);assert.equal(h.sockets.length,1);
});

test('fixed: explicit leave closes the manual room after an automatic claim',async t=>{
 const gate=deferred(),entered=deferred();
 const h=harness({derive:async key=>{entered.resolve();await gate.promise;return auto.deriveAutoRoom(key);}});t.after(()=>h.services.forEach(service=>service.dispose()));
 h.setClient(party());const joining=h.queueRoomAuto();await entered.promise;
 const manual=h.handlers.get('room-relay')({url:'ws://127.0.0.1',room:'123456',pin:'654321'},'Test#CN1');await spin(()=>h.sockets.length===1);h.sockets[0].open();h.sockets[0].welcome();await manual;
 const leaveResult=h.handlers.get('room-leave')();
 assert.equal(leaveResult.mode,'idle','explicit room-leave must leave the current manual room');
 assert.equal(h.snapshot().room.room,null);assert.equal(h.snapshot().room.link,'idle');
 console.log('FIXED_MANUAL_LEAVE',JSON.stringify(leaveResult));
 gate.resolve();await joining;
});

test('fixed: a new party immediately cancels the pending old-party handshake',async t=>{
 const h=harness();t.after(()=>h.services.forEach(service=>service.dispose()));
 h.setClient(party());const first=h.queueRoomAuto();await spin(()=>h.sockets.length===1);const old=h.sockets[0];old.open();
 h.setClient(party('party-bbbbbb'));const next=h.queueRoomAuto();
 assert.equal(old.readyState,3,'party change must cancel without waiting for welcome');
 await spin(()=>h.sockets.length===2);const current=h.sockets[1];current.open();current.welcome();await first;await next;
 assert.equal(h.snapshot().key,'party-bbbbbb');assert.equal(h.snapshot().room.room,(await auto.deriveAutoRoom('party-bbbbbb')).code);assert.equal(h.snapshot().error,'');
});

test('fixed: party change while deriving cannot open the stale party relay',async t=>{
 const gate=deferred(),entered=deferred();let derives=0;
 const h=harness({derive:async key=>{if(++derives===1){entered.resolve();await gate.promise;}return auto.deriveAutoRoom(key);}});t.after(()=>h.services.forEach(service=>service.dispose()));
 h.setClient(party());const first=h.queueRoomAuto();await entered.promise;
 h.setClient(party('party-bbbbbb'));const next=h.queueRoomAuto();gate.resolve();
 await spin(()=>h.sockets.length===1);h.sockets[0].open();h.sockets[0].welcome();await first;await next;
 assert.equal(h.sockets.length,1);assert.equal(h.snapshot().key,'party-bbbbbb');assert(h.sockets[0].url.endsWith('/'+(await auto.deriveAutoRoom('party-bbbbbb')).code));
});

test('fixed: cancelled auto completion cannot close its manual replacement',async t=>{
 const h=harness();t.after(()=>h.services.forEach(service=>service.dispose()));
 h.setClient(party());const automatic=h.queueRoomAuto();await spin(()=>h.sockets.length===1);h.sockets[0].open();
 const manual=h.handlers.get('room-relay')({url:'ws://127.0.0.1',room:'123456',pin:'654321'},'Test#CN1');
 await spin(()=>h.sockets.length===2);h.sockets[1].open();h.sockets[1].welcome();await automatic;await manual;await h.queueRoomAuto();
 assert.equal(h.snapshot().key,null);assert.equal(h.snapshot().room.room,'123456');assert.equal(h.snapshot().room.link,'connected');assert.equal(h.snapshot().error,'');
});

test('fixed: initial refusal backs off on the same party and a new party retries immediately',async t=>{
 const h=harness();t.after(()=>h.services.forEach(service=>service.dispose()));
 h.setClient(party());const automatic=h.queueRoomAuto();await spin(()=>h.sockets.length===1);h.sockets[0].open();h.sockets[0].close(4002);await automatic;
 assert.equal(h.snapshot().failedUntil,1000+auto.AUTO_RETRY_MS);assert(h.snapshot().error);
 await h.queueRoomAuto();assert.equal(h.sockets.length,1,'backoff must suppress retrying the refused party');
 h.setClient(party('party-bbbbbb'));const next=h.queueRoomAuto();await spin(()=>h.sockets.length===2);h.sockets[1].open();h.sockets[1].welcome();await next;
 assert.equal(h.snapshot().key,'party-bbbbbb');assert.equal(h.snapshot().failedUntil,0);assert.equal(h.snapshot().error,'');
});

test('solo lobby derives its room and uses an anonymous alias',async t=>{
 const h=harness();t.after(()=>h.services.forEach(service=>service.dispose()));
 h.setClient(party('party-solo1',1));const joining=h.queueRoomAuto();
 await spin(()=>h.sockets.length===1);h.sockets[0].open();h.sockets[0].welcome();await joining;
 assert.equal(h.snapshot().key,'party-solo1');
 assert.equal(h.snapshot().room.room,(await auto.deriveAutoRoom('party-solo1')).code);
 assert.match(h.snapshot().room.members[0]?.nick,/^队友-[A-Za-z0-9_-]{16}$/);
});

test('grouping abandons solo codes and converges on the new party room',async t=>{
 const h=harness();t.after(()=>h.services.forEach(service=>service.dispose()));
 h.setClient(party('party-solo1',1));const solo=h.queueRoomAuto();
 await spin(()=>h.sockets.length===1);h.sockets[0].open();h.sockets[0].welcome();await solo;
 assert.equal(h.snapshot().key,'party-solo1');
 h.setClient(party('party-group9',3));const grouped=h.queueRoomAuto();
 await spin(()=>h.sockets.length===2);h.sockets[1].open();h.sockets[1].welcome();await grouped;
 assert.equal(h.snapshot().key,'party-group9');
 assert.equal(h.snapshot().room.room,(await auto.deriveAutoRoom('party-group9')).code);
});

test('manual relay shares a fresh alias for every new entry even with a known game or saved name',async t=>{
 const h=harness();t.after(()=>h.dispose());
 h.setClient(party());
 const target={url:'ws://127.0.0.1',room:'123456',pin:'654321'};
 let previous;
 for(let index=0;index<2;index++){
  const manual=h.handlers.get('room-relay')(target,'手动昵称');
  await spin(()=>h.sockets.length===index+1);
  const socket=h.sockets[index];socket.open();socket.welcome();await manual;
  const me=h.snapshot().room.members.find(member=>member.self);
  assert.match(me.nick,/^队友-[A-Za-z0-9_-]{16}$/);
  assert.deepEqual([socket.sent[0].nick,socket.sent[0].memberId],[me.nick,me.memberId]);
  assert.doesNotMatch(JSON.stringify(socket.sent[0]),/Test#CN1|手动昵称/);
  assert.notEqual(me.nick,previous?.nick);assert.notEqual(me.memberId,previous?.memberId);
  previous=me;h.handlers.get('room-leave')();
 }
});

test('late or changed public game names preserve the same alias, membership and proposal',async t=>{
 const h=harness();t.after(()=>h.dispose());
 h.setClient({...party(),own:{summonerId:'99'}});
 const joining=h.queueRoomAuto();
 await spin(()=>h.sockets.length===1);h.sockets[0].open();h.sockets[0].welcome();await joining;
 const share={lineup:[{role:'mid',champion:'Ahri',party:true}],pick:null,mode:'rift',at:1000};
 h.handlers.get('room-publish')(share);await h.handlers.get('room-ballot')({version:1,proposal:{lineup:share.lineup,mode:'rift'},vote:null});
 const original=h.snapshot().room.members.find(member=>member.self);
 assert.match(original.nick,/^队友-[A-Za-z0-9_-]{16}$/);
 for(const name of ['Test#CN1','LegacyName','Different#CN2']){
  h.setClient({...party(),own:{riotId:name,summonerId:'99'}});
  await h.queueRoomAuto();
  assert.equal(h.sockets.length,1);
  assert.deepEqual(h.snapshot().room.members.find(member=>member.self),original);
 }
});

test('a network reconnect carries the latest share and ballot with the same anonymous membership',async t=>{
 const h=harness({relayBackoffMs:10});t.after(()=>h.dispose());h.setClient(party());
 const first=h.queueRoomAuto();await spin(()=>h.sockets.length===1);h.sockets[0].open();h.sockets[0].welcome();await first;
 const share=id=>({lineup:[{role:'mid',champion:id,party:true}],pick:null,mode:'rift',at:1000});
 h.handlers.get('room-publish')(share('Ahri'));
 await h.handlers.get('room-ballot')({version:1,proposal:{lineup:share('Ahri').lineup,mode:'rift'},vote:null});
 const old=h.sockets[0].sent.find(frame=>frame.kind==='hello');
 h.sockets[0].close(1006);
 await spin(()=>h.sockets.length===2);h.sockets[1].open();
 assert.deepEqual(h.sockets[1].sent[0],old);
 h.handlers.get('room-publish')(share('Lux'));
 await h.handlers.get('room-ballot')({version:1,proposal:{lineup:share('Lux').lineup,mode:'rift'},vote:null});
 h.sockets[1].welcome();
 const current=h.snapshot().room.members.find(member=>member.self).share;
 assert.equal(current.lineup[0].champion,'Lux');assert.equal(current.ballot.proposal.lineup[0].champion,'Lux');
 const firstState=h.sockets[1].sent.find(frame=>frame.kind==='state');
 assert.equal(firstState.lineup[0].champion,'Lux');assert.equal(firstState.ballot.proposal.lineup[0].champion,'Lux');
});

test('a network reconnect against an older relay retains multi-votes and exposes a failed connection',async t=>{
 const h=harness({relayBackoffMs:10});t.after(()=>h.dispose());h.setClient(party());
 const joining=h.queueRoomAuto();await spin(()=>h.sockets.length===1);h.sockets[0].open();h.sockets[0].welcome();await joining;
 const a={lineup:[{role:'mid',champion:'Ahri'}]},b={lineup:[{role:'bottom',champion:'Ashe'}]},ka=proposalKey(a),kb=proposalKey(b);
 h.handlers.get('room-publish')({lineup:a.lineup,pick:null,mode:'rift'});
 h.sockets[0].onmessage({data:JSON.stringify({kind:'join',v:1,from:'伙伴'})});
 h.sockets[0].onmessage({data:JSON.stringify({kind:'state',v:1,from:'伙伴',at:1000,lineup:[],pick:null,ballot:{version:1,proposal:b,vote:null}})});
 await h.handlers.get('room-ballot')({version:1,proposal:a,votes:[ka,kb]});
 h.sockets[0].close(1006);
 await spin(()=>h.sockets.length===2);h.sockets[1].open();h.sockets[1].welcome({multiVotes:0});
 await spin(()=>h.handlers.get('room-status')().link==='failed');
 const current=h.handlers.get('room-status')();assert.match(current.warning,/不支持已保存的多选投票/);
 assert.deepEqual(current.members.find(member=>member.self).share.ballot.votes,[ka,kb]);assert.equal(h.sockets[1].readyState,3);
 h.advanceRound();const next=h.handlers.get('room-status')();
 assert.equal(next.link,'failed');assert.equal(next.members.find(member=>member.self).share.ballot,undefined);
});

test('a game name first seen during room derivation never triggers a second handshake',async t=>{
 const gate=deferred(),entered=deferred();
 const h=harness({derive:async key=>{entered.resolve();await gate.promise;return auto.deriveAutoRoom(key);}});
 t.after(()=>h.dispose());
 h.setClient({...party(),own:{summonerId:'99'}});
 const first=h.queueRoomAuto();await entered.promise;
 h.setClient(party());const later=h.queueRoomAuto();gate.resolve();
 await spin(()=>h.sockets.length===1);h.sockets[0].open();h.sockets[0].welcome();await first;await later;
 assert.match(h.sockets[0].sent[0].nick,/^队友-[A-Za-z0-9_-]{16}$/);
 assert.equal(h.sockets.length,1);
});

test('RB-02 a manual relay retries only the same session and keeps its target and preferences after failure',async t=>{
 const h=harness();t.after(()=>h.dispose());h.setClient(party());h.setPreferences({roomAuto:false,autoSync:false});
 const writes=[];h.setWriteState(next=>writes.push(next));
 const join=h.handlers.get('room-relay')({url:'ws://127.0.0.1',room:'123456',pin:'654321'},'Test#CN1');
 await spin(()=>h.sockets.length===1);const [first]=h.sockets;first.open();first.welcome();
 const room=await join,expected={roomId:room.room,sessionGen:room.sessionGen},retry=h.handlers.get('room-retry-current');
 assert.equal(typeof retry,'function');await assert.rejects(retry(expected),/重连/);
 await assert.rejects(h.handlers.get('room-reconnect')(),/房间/);
 first.close(4010);assert.equal(h.snapshot().room.link,'failed');
 await assert.rejects(retry({...expected,sessionGen:expected.sessionGen-1}),/房间/);
 const failed=retry(expected);await assert.rejects(retry(expected),/重连/);
 assert.equal(h.sockets.length,2);const second=h.sockets[1];second.open();second.close(4002);
 await assert.rejects(failed);assert.equal(h.snapshot().room.link,'failed');assert.equal(h.snapshot().room.room,'123456');
 const success=retry(expected);const third=h.sockets[2];third.open();third.welcome();const resumed=await success;
 assert.equal(resumed.link,'connected');assert.equal(resumed.sessionGen,room.sessionGen);assert.ok(!resumed.auto);
 assert.equal(third.url,first.url);assert.deepEqual(third.sent[0],first.sent[0]);assert.equal(resumed.pin,null);
 third.close(4010);const pending=retry(expected);h.handlers.get('room-leave')();
 await assert.rejects(pending);await assert.rejects(retry(expected));assert.equal(h.snapshot().room.mode,'idle');
 assert.deepEqual(writes,[]);assert.equal(h.sockets.length,4);
});

test('idle auto reasons are available before joining and push only when the status changes',async t=>{
 const h=harness();t.after(()=>h.dispose());
 const status=h.handlers.get('room-status');
 assert.equal(status(),null);

 h.setClient(party(null,2));
 assert.equal(status().autoReason,'no-key','a rebuilt window can read the reason before the next poll');
 await h.queueRoomAuto();
 assert.equal(h.updates.at(-1).autoReason,'no-key');
 const count=h.updates.length;
 await h.queueRoomAuto();
 assert.equal(h.updates.length,count);

 h.setClient(party(null,0));await h.queueRoomAuto();
 assert.equal(h.updates.at(-1).autoReason,'waiting-party');
 h.setPreferences({autoSync:false});h.closeAutoRoomIfRevoked();
 assert.equal(h.updates.at(-1).autoReason,'disabled');
 h.setPreferences({autoSync:true});h.setClient(party());

 const attempt=h.queueRoomAuto();
 await spin(()=>h.sockets.length===1);
 h.sockets[0].open();h.sockets[0].close(4002);await attempt;
 const cooldown=status();
 assert.equal(cooldown.autoReason,'retrying');
 assert.equal(cooldown.autoRetryAt,h.clock.value+auto.AUTO_RETRY_MS);
 assert.deepEqual(h.updates.at(-1),cooldown);
 assert.doesNotMatch(JSON.stringify(cooldown),/party-aaaaaa|Test#CN1/);
 await h.queueRoomAuto();
 assert.equal(h.sockets.length,1);
 h.clock.value+=auto.AUTO_RETRY_MS;
 const retry=h.queueRoomAuto();await spin(()=>h.sockets.length===2);
 h.sockets[1].open();h.sockets[1].welcome();await retry;
 const left=h.handlers.get('room-leave')();
 assert.equal(left.autoReason,'blocked');
 assert.equal(h.updates.at(-1).autoReason,'blocked');
 await h.queueRoomAuto();
 assert.equal(h.sockets.length,2);
});

test('leaving during derivation broadcasts the block before any room service exists',async t=>{
 const gate=deferred();
 const h=harness({derive:()=>gate.promise});t.after(()=>h.dispose());h.setClient(party());
 const attempt=h.queueRoomAuto();
 assert.equal(h.updates.at(-1).autoReason,'connecting');
 assert.equal(h.services.length,0);
 const idle=h.handlers.get('room-leave')();
 assert.equal(idle.autoReason,'blocked');
 assert.deepEqual(h.updates.at(-1),idle);
 gate.resolve({code:'123456',pin:'654321'});await attempt;
 assert.equal(h.sockets.length,0);
});

test('automatic polls preserve the failed relay target after the reconnect budget is exhausted',async t=>{
 const h=harness({relayBackoffMs:1});t.after(()=>h.dispose());h.setClient(party());
 const status=h.handlers.get('room-status');
 const joining=h.queueRoomAuto();await spin(()=>h.sockets.length===1);
 const first=h.sockets[0];first.open();first.welcome();await joining;
 const joined=status();
 const hello={...first.sent.find(frame=>frame.kind==='hello')};
 first.close(1006);
 assert.equal(status().link,'reconnecting');
 for(let i=1;i<8;i++){
  await spin(()=>h.sockets.length===i+1);
  const socket=h.sockets[i];socket.open();socket.close(1006);
 }
 const failed=status();
 assert.equal(failed.link,'failed');
 assert.equal(failed.auto,true);
 assert.equal(failed.room,joined.room);
 assert.equal(failed.sessionGen,joined.sessionGen);
 h.clock.value+=2*auto.AUTO_RETRY_MS;
 await h.queueRoomAuto();
 assert.equal(h.sockets.length,8);
 assert.deepEqual(status(),failed);

 const retry=h.handlers.get('room-reconnect')({roomId:failed.room,sessionGen:failed.sessionGen});
 await spin(()=>h.sockets.length===9);
 const last=h.sockets.at(-1);last.open();
 assert.deepEqual(last.sent[0],hello);
 last.welcome();
 assert.equal((await retry).link,'connected');
});
