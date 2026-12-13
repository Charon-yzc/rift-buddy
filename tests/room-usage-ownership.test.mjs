import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import {once} from 'node:events';
import fs from 'node:fs';
import vm from 'node:vm';
import {harness} from './fixtures/auto-room-harness.mjs';
import {decodeFrame,encodeFrame,makeMemberId} from '../src/core/room.mjs';
import {roomMemberBindingControls} from '../src/room-view.mjs';
import {partyWithPregameIntents} from '../src/core/pregame-intent.mjs';
import {createChampionUsageCollector} from '../services/champion-usage-collector.mjs';

const a={key:'a'.repeat(64),generation:1}, b={key:'b'.repeat(64),generation:2};
const own={summonerId:'12345678',puuid:'fixture-account-secret',riotId:'RealFixture#TEST'};
const client={connected:true,phase:'Lobby',own,party:{key:'private-party-identifier',status:'lobby',lobbyCount:2}};
const target={url:'ws://127.0.0.1',room:'123456',pin:'654321'};
const stats=(champion,count)=>({status:'ready',session:'c'.repeat(32),usage:{sampled:count,counts:{[champion]:count}},...own});
const share={lineup:[{role:'mid',champion:'Ahri'}],pick:null,accountHash:a.key,games:['private-game-record']};
const peerId='d'.repeat(16);
const receive=(socket,frame)=>socket.onmessage({data:JSON.stringify(frame)});
const states=socket=>socket.sent.map(frame=>decodeFrame(JSON.stringify(frame))).filter(frame=>frame?.kind==='state');
async function until(predicate){
 for(let n=0;n<150;n++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}
 assert.fail('isolated room state did not arrive');
}
async function relayEntry(h,index){
 const pending=h.handlers.get('room-relay')(target,own.riotId);
 await until(()=>h.sockets.length===index+1);
 const socket=h.sockets[index];socket.open();socket.welcome({championUsage:1});
 await pending;return socket;
}
function assertAnonymous(frames){
 const data=JSON.stringify(frames);
 for(const value of [...Object.values(own),a.key,b.key,'c'.repeat(32),client.party.key,'private-game-record','accountHash','publicRiotId','sessionGen','memberBindings','memberBindingRevision','memberBindingObservedAt']){
  assert.equal(data.includes(value),false,value);
 }
}

const roomMain=fs.readFileSync(new URL('../electron/main.cjs',import.meta.url),'utf8');
function collectedRoom(t){
 const transport={},accounts=[
  {session:'c'.repeat(32),server:'KR',cacheKey:a.key,counts:{103:7}},
  {session:'e'.repeat(32),server:'JP',cacheKey:b.key,counts:{99:9}},
 ];
 let account=accounts[0],nextProbe=null,lastObservation=null;
 const usageCollector=createChampionUsageCollector({
  now:()=>h.clock.value,champions:()=>[{id:'Ahri',key:103},{id:'Lux',key:99}],
  request(_transport,operation,payload){
   if(operation==='own-summary-context'){
    const {session,server,cacheKey}=account,identity={session,server,cacheKey};
    if(!nextProbe)return identity;
    const hold=nextProbe;nextProbe=null;return hold(identity,payload);
   }
   const identified=Object.values(account.counts).reduce((sum,n)=>sum+n,0);
   return {session:account.session,cursor:'f'.repeat(32),target:500,scanned:identified,identified,source:'lcu',complete:true,counts:account.counts};
  },
  onChange:()=>{h.roomUsagePublisher.sync();h.observeMemberBindings();},
 });
 const h=harness({roomUsage:{getAccount:options=>roomSharingAccount(options),getSummary:usageCollector.snapshot}});
 t.after(()=>h.dispose());
 const start=roomMain.indexOf(' const roomSharingAccount=');
 const end=roomMain.indexOf(' roomUsagePublisher=createRoomUsagePublisher(',start);
 const saveStart=roomMain.indexOf(' synchronizeSavedState=previous=>{');
 const saveEnd=roomMain.indexOf(' const {createPairStatisticsCache}',saveStart);
 const observeStart=roomMain.indexOf('   const observeUsage=()=>{');
 const observeEnd=roomMain.indexOf('   const acceptRead=',observeStart);
 assert.ok(start>=0&&end>start&&saveStart>=0&&saveEnd>saveStart&&observeStart>=0&&observeEnd>observeStart);
 const context=vm.createContext({
  state:h.getState(),usageCollector:{...usageCollector,observe:(...args)=>lastObservation=usageCollector.observe(...args)},
  roomUsagePublisher:h.roomUsagePublisher,observeRoomMemberBindings:h.observeMemberBindings,latestClient:null,latestHistoryTransport:transport,
  synchronizeSavedState:null,feedObservationEpoch:0,revokeFeedObservation(){context.feedObservationEpoch++;},guideFeatureSignature:()=>'',lastGuideFeatures:'',data:{},
  normalizeBuildSource:()=>undefined,hexScanner:null,postgame:null,postgameLifecycle:null,
 });
 const roomSharingAccount=vm.runInContext(roomMain.slice(start,end)+'\nroomSharingAccount',context);
 vm.runInContext(roomMain.slice(saveStart,saveEnd),context);
 const observeUsage=vm.runInContext('observationEpoch=>{'+roomMain.slice(observeStart,observeEnd)+'observeUsage();}',context);
 return {
  ...h,usageCollector,
  observationEpoch:()=>context.feedObservationEpoch,
  toggleSync(autoSync){
   const previous={...h.getState().preferences};
   h.setPreferences({autoSync});
   context.synchronizeSavedState(previous);
  },
  switchAccount(){account=accounts[1];},
  observe(value=client,{epoch=context.feedObservationEpoch}={}){
   const status={...value,receivedAt:new Date(h.clock.value).toISOString(),region:account.server};
   h.setClient(status);
   context.latestClient=status;
   lastObservation=null;
   observeUsage(epoch);
   return lastObservation;
  },
  holdNextProbe(){
   let resolve,observed;
   nextProbe=(identity,payload)=>{observed=payload;return new Promise(done=>{resolve=()=>done(identity);});};
   return {complete(){assert.ok(resolve,'expected a fresh context request');assert.notEqual(observed?.fresh,false);resolve();}};
  },
 };
}

test('switching automatic sync off and back on requires a fresh account and region before any room resend',async t=>{
 const h=collectedRoom(t);
 await h.observe();
 const socket=await relayEntry(h,0),publish=()=>h.handlers.get('room-publish')(share);
 publish();
 assert.deepEqual(states(socket).at(-1).championUsage.usage.counts,{Ahri:7});
 h.toggleSync(false);
 assert.equal(states(socket).at(-1).championUsage,null);
 h.switchAccount();
 h.toggleSync(true);
 publish();
 assert.equal(states(socket).at(-1).championUsage,null,'reenabling alone must not authorize the pre-switch summary');
 const probe=h.holdNextProbe();
 const verified=h.observe({...client,own:{summonerId:'other-account'}});
 publish();
 assert.equal(states(socket).at(-1).championUsage,null,'the previous room must stay revoked during verification');
 probe.complete();
 await verified;
 publish();
 assert.deepEqual(h.usageCollector.snapshot().usage.counts,{Lux:9},'the new summary can be used locally');
 assert.equal(states(socket).at(-1).championUsage,null,'a different account must leave and reenter before sharing');
 assertAnonymous(socket.sent);
});

test('a verification started before switching sync off cannot authorize the same room after reenabling',async t=>{
 const h=collectedRoom(t);
 await h.observe();
 const socket=await relayEntry(h,0),publish=()=>h.handlers.get('room-publish')(share);
 publish();
 h.clock.value+=60_001;
 const oldEpoch=h.observationEpoch(),oldProbe=h.holdNextProbe(),oldObservation=h.observe();
 assert.equal(states(socket).at(-1).championUsage,null);
 h.toggleSync(false);
 h.toggleSync(true);
 oldProbe.complete();
 await oldObservation;
 assert.equal(h.observe(client,{epoch:oldEpoch}),null,'a status request started before the switch cannot start a new verification');
 publish();
 assert.equal(states(socket).at(-1).championUsage,null,'the late reply belongs to the revoked observation');
 assert.equal(h.usageCollector.snapshot().usage.sampled,0);
 const freshProbe=h.holdNextProbe(),freshObservation=h.observe();
 freshProbe.complete();
 await freshObservation;
 publish();
 assert.deepEqual(states(socket).at(-1).championUsage.usage.counts,{Ahri:7});
});

test('the 60-second collector recheck suspends and restores a still-current room member mapping',async t=>{
 const h=collectedRoom(t),game={...client,phase:'ChampSelect',
  session:{gameId:'100',localPlayerCellId:0,myTeam:[{cellId:0},{cellId:1,assignedPosition:'UTILITY'}]},
  party:{status:'known',members:[{local:true,cellId:0},{cellId:1,publicRiotId:'PartyPlayer#T'}]},
 };
 await h.observe(game);
 const socket=await relayEntry(h,0);
 receive(socket,{kind:'join',v:1,from:'PeerAlias',memberId:peerId});
 receive(socket,{kind:'state',v:1,from:'PeerAlias',memberId:peerId,at:1000,lineup:[],pick:null,intent:{role:'support',champion:null}});
 const snapshot=()=>h.handlers.get('room-status')(),bind=h.handlers.get('room-bind-member'),request=room=>({
  roomId:room.room,sessionGen:room.sessionGen,gameId:room.memberBindingGameId,memberBindingRevision:room.memberBindingRevision,memberId:peerId,cellId:1,
 });
 const binding=[{memberId:peerId,cellId:1}],confirmed=bind(request(snapshot()));
 assert.deepEqual(confirmed.memberBindings,binding);
 h.clock.value+=60_001;
 const probe=h.holdNextProbe(),work=h.observe(game),during=snapshot();
 assert.equal(partyWithPregameIntents(game.party,during,null,{gameId:'100'}).members[1].intentRole,undefined);
 assert.throws(()=>bind(request(confirmed)),/已变化/);
 probe.complete();await work;
 const after=snapshot();
 assert.deepEqual(after.memberBindings,binding);
 assert.ok(after.memberBindingRevision>confirmed.memberBindingRevision,'old confirmation actions stay invalid');
 assert.equal(partyWithPregameIntents(game.party,after,null,{gameId:'100'}).members[1].intentRole,'support');

 h.clock.value+=60_001;
 const originalProbe=h.holdNextProbe(),originalRoster=h.observe(game);
 const changedGame={...game,party:{...game.party,members:[game.party.members[0],{cellId:1,publicRiotId:'Replacement#T'}]}};
 const changedProbe=h.holdNextProbe(),changedRoster=h.observe(changedGame);
 const lastProbe=h.holdNextProbe(),returnedRoster=h.observe(game);
 originalProbe.complete();changedProbe.complete();lastProbe.complete();
 await Promise.all([originalRoster,changedRoster,returnedRoster]);
 assert.deepEqual(snapshot().memberBindings,[],'a roster replacement invalidates the mapping even if the old member later returns');
});

test('switching A→B→A while the relay is down permanently revokes the old membership, even on the first frame',async t=>{
 const h=harness({relayBackoffMs:10});t.after(()=>h.dispose());
 h.setClient(client);h.setAccount(a,stats('Ahri',7));
 const first=await relayEntry(h,0);
 h.handlers.get('room-publish')({...share,championUsage:{version:1,mass:1,usage:{sampled:9,counts:{Lux:9}}}});
 const original=first.sent.find(frame=>frame.kind==='hello');
 assert.match(original.nick,/^队友-[A-Za-z0-9_-]{16}$/);
 assert.deepEqual(states(first).at(-1).championUsage,{version:1,mass:.85,usage:{sampled:7,counts:{Ahri:7}}});
 first.close(1006);
 h.setAccount(null,stats('Ahri',7));
 h.setAccount(b,stats('Lux',9));
 h.setAccount({...a,generation:3},stats('Ahri',7));
 await until(()=>h.sockets.length===2);
 const reconnect=h.sockets[1];reconnect.open();reconnect.welcome({championUsage:1});
 assert.deepEqual(reconnect.sent.find(frame=>frame.kind==='hello'),original);
 assert.equal(states(reconnect)[0].championUsage,null);
 receive(reconnect,{kind:'join',v:1,from:'AnotherAlias',memberId:peerId});
 h.handlers.get('room-publish')(share);
 assert.equal(states(reconnect).length,3);
 assert.ok(states(reconnect).every(frame=>frame.championUsage===null));
 assertAnonymous([...first.sent,...reconnect.sent,...states(first),...states(reconnect)]);
 h.handlers.get('room-leave')();
 h.setAccount(b,stats('Lux',9));
 const reentry=await relayEntry(h,2);
 h.handlers.get('room-publish')(share);
 const next=reentry.sent.find(frame=>frame.kind==='hello');
 assert.notEqual(next.nick,original.nick);
 assert.notEqual(next.memberId,original.memberId);
 assert.deepEqual(states(reentry).at(-1).championUsage.usage.counts,{Lux:9});
 assertAnonymous([...reentry.sent,...states(reentry)]);
});

test('resends enforce current eligibility before any subscriber can clear a stale summary',async t=>{
 const h=harness({relayBackoffMs:10});t.after(()=>h.dispose());
 h.setClient(client);h.setAccount(a,stats('Ahri',7));
 const first=await relayEntry(h,0);
 h.handlers.get('room-publish')(share);
 first.close(1006);
 h.setAccount(null,stats('Ahri',7),{sync:false});
 await until(()=>h.sockets.length===2);
 const reconnect=h.sockets[1];reconnect.open();reconnect.welcome({championUsage:1});
 assert.equal(states(reconnect)[0].championUsage,null,'welcome precedes the publisher notification');
 h.setAccount({...a,generation:7},stats('Ahri',8));
 await until(()=>states(reconnect).at(-1)?.championUsage?.usage.sampled===8);
 assert.deepEqual(states(reconnect).at(-1).championUsage.usage.counts,{Ahri:8},'same verified account and region can recover');
 h.setAccount(null,stats('Ahri',8),{sync:false});
 receive(reconnect,{kind:'join',v:1,from:'AnotherAlias',memberId:peerId});
 assert.equal(states(reconnect).at(-1).championUsage,null,'new peer announces observe the same eligibility');
 assertAnonymous([...reconnect.sent,...states(reconnect)]);
});

test('entry before account verification preserves the public intent and requires reentry before sharing any counts',async t=>{
 const h=harness();t.after(()=>h.dispose());h.setClient(client);
 h.setAccount({key:'',generation:2},stats('Ahri',7));
 const socket=await relayEntry(h,0);
 const intent={role:'support',champion:'Nami'};
 h.handlers.get('room-publish')({...share,intent:{...intent,puuid:own.puuid}});
 assert.deepEqual(states(socket).at(-1).intent,intent);
 h.setAccount(b,stats('Lux',9));
 h.handlers.get('room-publish')({...share,intent});
 assert.ok(states(socket).every(frame=>frame.championUsage===null));
 assertAnonymous([...socket.sent,...states(socket)]);
 h.handlers.get('room-leave')();
 const next=await relayEntry(h,1);
 h.handlers.get('room-publish')({...share,intent});
 assert.deepEqual(states(next).at(-1).championUsage.usage.counts,{Lux:9});
 assert.deepEqual(states(next).at(-1).intent,intent);
});

test('LAN welcome and the first actual host state carry a random alias and omit an ineligible cached summary',async t=>{
 const h=harness();t.after(()=>h.dispose());h.setClient(client);h.setAccount(a,stats('Ahri',7));
 const host=await h.handlers.get('room-host')(own.riotId);
 h.handlers.get('room-publish')(share);
 h.setAccount(b,stats('Lux',9),{sync:false});
 const peer=net.connect(host.port,'127.0.0.1');
 t.after(()=>peer.destroy());
 const captured=[];let buffer='';
 peer.setEncoding('utf8');
 peer.on('data',chunk=>{
  buffer+=chunk;
  const frames=buffer.split('\n');buffer=frames.pop();
  for(const line of frames)captured.push(decodeFrame(line));
 });
 await once(peer,'connect');
 peer.write(encodeFrame({kind:'hello',v:1,room:host.room,pin:host.pin,nick:'LANPeer',memberId:makeMemberId(),packedStates:2}));
 await until(()=>captured.some(frame=>frame?.kind==='state'&&frame.from===host.members[0].nick));
 const welcome=captured.find(frame=>frame?.kind==='welcome');
 const initial=captured.find(frame=>frame?.kind==='state'&&frame.from===host.members[0].nick);
 assert.match(host.members[0].nick,/^队友-[A-Za-z0-9_-]{16}$/);
 assert.ok(welcome.members.some(member=>member.nick===host.members[0].nick&&member.memberId===host.members[0].memberId));
 assert.equal(initial.championUsage,null);assert.deepEqual(initial.lineup,share.lineup);
 assertAnonymous(captured);
});

test('confirmed room members bind only on this computer and clear on peer, game or account changes',async t=>{
 const h=harness();t.after(()=>h.dispose());h.setAccount(a,stats('Ahri',7));
 const game=(id='100',peerName='PartyPlayer#T',at=1000)=>({...client,phase:'ChampSelect',receivedAt:new Date(at).toISOString(),
  session:{gameId:id,localPlayerCellId:0,myTeam:[{cellId:0},{cellId:1,assignedPosition:'UTILITY'}]},
  party:{status:'known',members:[{local:true,cellId:0},{cellId:1,publicRiotId:peerName,displayName:peerName.split('#')[0]}]}});
 h.setClient(game());
 const socket=await relayEntry(h,0);
 receive(socket,{kind:'join',v:1,from:'PeerAlias',memberId:peerId});
 receive(socket,{kind:'state',v:1,from:'PeerAlias',memberId:peerId,at:1000,lineup:[],pick:null,intent:{role:'support',champion:null}});
 const snapshot=()=>h.handlers.get('room-status')(), bind=h.handlers.get('room-bind-member');
 const request=room=>({roomId:room.room,sessionGen:room.sessionGen,gameId:room.memberBindingGameId,memberBindingRevision:room.memberBindingRevision,memberId:peerId,cellId:1});
 const initial=snapshot(),intent=request(initial);
 assert.deepEqual(initial.memberBindings,[]);
 assert.equal(partyWithPregameIntents(game().party,initial,null,{gameId:'100'}).members[1].intentRole,undefined);
 assert.match(roomMemberBindingControls({room:initial,client:game()}),new RegExp('data-member-binding-revision="'+initial.memberBindingRevision+'"'));
 assert.doesNotMatch(roomMemberBindingControls({room:initial,client:game(),streamer:true}),/PartyPlayer|PeerAlias/);
 assert.throws(()=>bind({...intent,cellId:0}),/待确认/);
 assert.throws(()=>bind({...intent,sessionGen:intent.sessionGen+1}),/已变化/);
 const replacement=game('100','Replacement#T',2000);
 h.setClient(replacement);
 assert.throws(()=>bind(intent),/已变化/,'A delayed confirmation must not bind a replacement at the same cell');
 const afterReplacement=snapshot();
 assert.ok(afterReplacement.memberBindingRevision>initial.memberBindingRevision);
 assert.deepEqual(afterReplacement.memberBindings,[]);
 h.observeMemberBindings();
 assert.equal(h.updates.at(-1).memberBindingRevision,afterReplacement.memberBindingRevision,'Roster replacement changes the local snapshot even before any binding exists');
 assert.equal(roomMemberBindingControls({room:afterReplacement,client:game()}),'','Do not paint a fresh confirmation over an older client roster');
 assert.match(roomMemberBindingControls({room:afterReplacement,client:replacement}),/Replacement/);
 h.setClient(game('100','PartyPlayer#T',3000));
 assert.deepEqual(bind(request(snapshot())).memberBindings,[{memberId:peerId,cellId:1}]);
 assert.equal(partyWithPregameIntents(game().party,snapshot(),null,{gameId:'100'}).members[1].intentRole,'support');
 h.handlers.get('room-publish')(share);
 assertAnonymous([...socket.sent,...states(socket)]);
 h.setClient(game('100','Replacement#T'));assert.deepEqual(snapshot().memberBindings,[]);
 h.setClient(game());assert.deepEqual(bind(request(snapshot())).memberBindings,[{memberId:peerId,cellId:1}]);
 receive(socket,{kind:'leave',v:1,from:'PeerAlias',memberId:peerId});assert.deepEqual(snapshot().memberBindings,[]);
 receive(socket,{kind:'join',v:1,from:'PeerAlias',memberId:peerId});assert.deepEqual(bind(request(snapshot())).memberBindings,[{memberId:peerId,cellId:1}]);
 h.setClient(game('101'));assert.deepEqual(snapshot().memberBindings,[]);assert.throws(()=>bind(intent),/已变化/);
 assert.deepEqual(bind(request(snapshot())).memberBindings,[{memberId:peerId,cellId:1}]);
 h.setAccount(b,stats('Lux',9));assert.equal(snapshot().memberBindings,undefined);
 assert.throws(()=>bind(request(snapshot())),/已变化/);
});

test('a hidden or disconnected player loses the local name binding until explicitly confirmed again',async t=>{
 const h=harness();t.after(()=>h.dispose());h.setAccount(a,stats('Ahri',7));
 const game={...client,phase:'ChampSelect',receivedAt:new Date(1000).toISOString(),
  session:{gameId:'100',localPlayerCellId:0,myTeam:[{cellId:0},{cellId:1}]},
  party:{status:'known',members:[{local:true,cellId:0},{cellId:1,publicRiotId:'PartyPlayer#T'}]},
 };
 h.setClient(game);const socket=await relayEntry(h,0);
 receive(socket,{kind:'join',v:1,from:'PeerAlias',memberId:peerId});
 const status=h.handlers.get('room-status'),bind=h.handlers.get('room-bind-member');
 const confirm=()=>{
  const room=status();
  return bind({roomId:room.room,sessionGen:room.sessionGen,gameId:room.memberBindingGameId,
   memberBindingRevision:room.memberBindingRevision,memberId:peerId,cellId:1});
 };
 for(const visibility of ['HIDDEN','ANONYMOUS','OBFUSCATED']){
  const bound=confirm();assert.deepEqual(bound.memberBindings,[{memberId:peerId,cellId:1}]);
  h.setClient({...game,session:{...game.session,myTeam:[{cellId:0},{cellId:1,nameVisibilityType:visibility}]}});
  h.observeMemberBindings();
  assert.deepEqual(h.updates.at(-1).memberBindings,[]);
  assert.ok(h.updates.at(-1).memberBindingRevision>bound.memberBindingRevision);
  assert.throws(confirm,/待确认/);
  h.setClient(game);assert.deepEqual(status().memberBindings,[]);
 }
 confirm();h.setClient({connected:false,phase:'Offline'});h.observeMemberBindings();
 assert.equal(h.updates.at(-1).memberBindings,undefined);
 h.setClient(game);assert.deepEqual(status().memberBindings,[]);
 confirm();
 h.handlers.get('room-publish')(share);
 assertAnonymous(socket.sent);
 assert.doesNotMatch(JSON.stringify(socket.sent),/PartyPlayer#T/);
});

test('the renderer forwards the roster revision from the actual confirmation control',async()=>{
 const source=fs.readFileSync(new URL('../src/app.mjs',import.meta.url),'utf8');
 const marker='document.addEventListener(\'change\',async event=>{\n const el=event.target;\n if(!el.dataset?.roomMemberBind';
 const start=source.indexOf(marker),end=source.indexOf("\ndocument.addEventListener('change',event=>{referenceActions.handleRankingChange(event);});",start);
 assert.ok(start>=0&&end>start);
 let handler,request,applied;
 const room={room:'123456',sessionGen:6,memberBindingRevision:9};
 const context=vm.createContext({
  document:{addEventListener(_type,listener){handler=listener;}},
  api:{roomBindMember:async value=>{request=structuredClone(value);return {...room,memberBindingRevision:10};}},
  room,client:{},publicClientGameId:()=> '100',applyRoomSnapshot(value){applied=value;},
  refreshPartyRange(){},patchTaskRoomBindings(){},render(){},toast:assert.fail,
 });
 vm.runInContext(source.slice(start,end),context);
 const element={dataset:{roomId:'123456',sessionGen:'6',gameId:'100',memberBindingRevision:'9',roomMemberBind:peerId},isConnected:true,value:'1'};
 await handler({target:element});
 assert.deepEqual(request,{roomId:'123456',sessionGen:6,gameId:'100',memberBindingRevision:9,memberId:peerId,cellId:1});
 assert.equal(applied.memberBindingRevision,10);
});
