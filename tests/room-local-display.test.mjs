import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {roomDisplayName,partyPlayerName} from '../src/core/room-member-bindings.mjs';
import {proposalKey} from '../src/core/room.mjs';
import {roomPanel,roomMemberBindingControls,roomViewSignature} from '../src/room-view.mjs';
import {roomBallotView,proposalNicknames} from '../src/room-ballot-view.mjs';
import {createRoomActionHandler} from '../src/controllers/room-actions.mjs';
import {companionView} from '../src/companion-view.mjs';
import {createSlots} from '../src/core/recommend.mjs';
import {sidebarRoomCount} from '../src/core/sidebar-layout.mjs';
import {escape as e} from '../src/ui.mjs';

const app=await readFile(new URL('../src/app.mjs',import.meta.url),'utf8');
const section=(start,end)=>app.slice(app.indexOf(start),app.indexOf(end,app.indexOf(start)));
const at=new Date(1000).toISOString(),self='队友-1111111111111111',peer='队友-2222222222222222';
const proposal={lineup:[{role:'mid',champion:'Ahri'}],mode:'rift'},key=proposalKey(proposal);
const data={champions:[],runes:[],spells:{},items:{}};
function fixture(){
 const client={connected:true,phase:'ChampSelect',playerName:'本人#CN',receivedAt:at,memberBindingRevision:2,
  session:{gameId:'110',localPlayerCellId:0,myTeam:[{cellId:0},{cellId:1},{cellId:2}],theirTeam:[],actions:[]},
  party:{status:'known',members:[{local:true,cellId:0,displayName:'原名'},{cellId:1,displayName:'小明',publicRiotId:'小明#TEST'}]}};
 const room={mode:'client',transport:'relay',room:'123456',link:'connected',sessionGen:1,ballots:true,
  memberBindingGameId:'110',memberBindingRevision:3,memberBindingObservedAt:at,memberBindings:[{memberId:'22222222',cellId:1}],
  members:[{self:true,memberId:'11111111',nick:self,share:{ballot:{version:1,vote:key}}},
   {self:false,memberId:'22222222',nick:peer,share:{at:500,lineup:[],pick:null,ballot:{version:1,proposal,vote:key}}}]};
 return {room,client};
}

test('names are a local projection of current account and confirmed bindings only',()=>{
 const {room,client}=fixture(),original=structuredClone(room);
 const names=()=>roomDisplayName(room,client);
 assert.equal(names()(self),'本人#CN');assert.equal(names()(peer),'小明');
 client.playerName='';assert.equal(names()(self),'原名');
 Object.assign(client.party.members[0],{displayName:'',publicRiotId:'本人#CN'});
 assert.equal(names()(self),'本人#CN');
 client.party.members.push({cellId:2,displayName:'小明',publicRiotId:'小明#OTHER'});
 assert.equal(names()(peer),'小明#TEST');
 const html=roomMemberBindingControls({room,client});
 assert.match(html,/小明#TEST/);assert.match(html,/小明#OTHER/);
 assert.deepEqual(room,original);
 client.connected=false;assert.equal(names()(self),self);assert.equal(names()(peer),peer);
});

test('unconfirmed, stale, disconnected, hidden and ambiguous peers retain their aliases',()=>{
 for(const change of [
  r=>r.memberBindings=[],r=>r.members[1].memberId='33333333',r=>r.members[1].online=false,
  r=>r.memberBindings.push({...r.memberBindings[0]}),r=>r.link='failed',r=>r.link='reconnecting',
  (_,c)=>c.session.gameId='111',(_,c)=>c.party.status='unknown',(_,c)=>c.memberBindingRevision=4,
  (_,c)=>c.receivedAt=new Date(999).toISOString(),(_,c)=>c.party.members[1].publicRiotId='',
  (_,c)=>c.session.myTeam[1].nameVisibilityType='ANONYMOUS',(_,c)=>c.party.members[1].nameVisibilityType='OBFUSCATED',
  (_,c)=>c.party.members.push({...c.party.members[1]}),(_,c)=>c.session.myTeam.push({cellId:1}),
 ]){
  const {room,client}=fixture();change(room,client);
  assert.equal(roomDisplayName(room,client)(peer),peer,String(change));
 }
});

test('panel, sidebar, proposal titles, votes and binding controls share streamer-safe names without rewriting room state',()=>{
 const {room,client}=fixture(),before=structuredClone(room);
 const props={data,client,room,slots:createSlots(),unassigned:[],scope:'party',style:'fun',tab:'recommend',results:[]};
 const sidebar=streamer=>companionView({...props,preferences:{ongoing:{streamer}}});
 assert.match(roomPanel({room,client}),/title="本人#CN"/);
 assert.match(roomPanel({room,client}),/title="小明"/);
 for(const board of [roomBallotView(room,[],[],{client}),sidebar(false)]){
  assert.match(board,/aria-label="提议者：小明"/);
  assert.match(board,/title="本人#CN、小明 · 投票/);
 }
 const options={room,client,streamer:true};
 const masked=roomPanel(options)+roomMemberBindingControls(options)+roomBallotView(room,[],[],options)+sidebar(true);
 assert.match(masked,/title="我"/);assert.match(masked,/aria-label="提议者：队友 2"/);
 assert.match(masked,/title="我、队友 2 · 投票/);
 assert.doesNotMatch(masked,/本人#CN|原名|小明|队友-1111|队友-2222/);
 assert.deepEqual(room,before);
 assert.match(proposalNicknames([self,peer]),/>1111、2222</);
 assert.match(proposalNicknames(['队友-01ABCD','队友-02ABCD']),/>队友-01ABCD、队友-02ABCD</);
});

test('opening a proposal or configuration resolves the sender only for the UI, including missing configurations',async()=>{
 const {room,client}=fixture(),overlay={},history={state:{streamer:false}};
 const state={room,client,data,saved:{draft:{}},slots:[]};
 const row={key,from:peer,fit:{reason:''},proposal:structuredClone(proposal)};
 const handler=createRoomActionHandler({state,overlay,history,api:{},closeOverlay(){},champ:()=>null,roleName:()=>'',taskOwnRole:()=>'',
  publicDraftContext:()=>[],currentParty:()=>client.party,includePublicPreselection:()=>false,localPickEligibility:()=>({}),
  captureRoomStrategy:()=>null,roomBallotBoard:()=>[row]});
 const el={dataset:{member:peer,key,id:'Ahri',role:'mid',mode:'rift'}};
 const text=()=>overlay.innerHTML.replace(/<[^>]+>/g,'');
 for(const streamer of [false,true]){
  history.state.streamer=streamer;
  const label=streamer?'队友 2':'小明';
  await handler.handleAction('room-ballot-details',el);
  assert.ok(text().includes(label+'的提议'));
  for(const action of ['room-build','room-ballot-hero']){
   const target=action==='room-build'?room.members[1].share:row.proposal;
   target.configurations=[];await handler.handleAction(action,el);
   assert.ok(text().includes('未收到'+label+'的配置'));
   target.configurations=[{champion:'Ahri',role:'mid',mode:'rift',items:[],boots:[],start:[],spells:[]}];
   await handler.handleAction(action,el);assert.ok(text().includes(label+'的配置'));
   if(!streamer)assert.ok(overlay.innerHTML.includes('data-room-sender="'+peer+'"'));
   assert.equal(state.roomConfigurationView.from,peer);
   if(streamer)assert.doesNotMatch(overlay.innerHTML,/小明|队友-2222/);
  }
 }
});

test('member dialog updates the open list and binding options in place on a name change',()=>{
 const {room,client}=fixture(),list={},target={},sender={dataset:{roomSender:peer,sessionGen:'1'}};
 const ctx={room,client,history:{state:{streamer:false}},slots:[],CLIENT_POSITION_ROLES:{},e,partyPlayerName,roomDisplayName,roomMemberBindingControls,
  overlay:{querySelector:selector=>selector==='.task-party-list'?list:selector==='[data-room-sender]'?sender:target}};
 vm.runInNewContext(section('const taskMembersRoomText=','function taskControls('),ctx);
 ctx.patchTaskRoomBindings();assert.match(list.innerHTML,/本人#CN · 你/);assert.match(list.innerHTML,/小明/);
 client.party.members[1].displayName='<新名>';client.playerName='新本人#TAG';
 ctx.patchTaskRoomBindings();assert.match(list.innerHTML,/新本人#TAG/);
 assert.match(list.innerHTML,/&lt;新名&gt;/);assert.match(target.innerHTML,/&lt;新名&gt;/);
 assert.equal(sender.textContent,'<新名>');
 room.memberBindings=[];ctx.patchTaskRoomBindings();assert.equal(sender.textContent,peer);
 ctx.history.state.streamer=true;ctx.patchTaskRoomBindings();
 assert.doesNotMatch(list.innerHTML+target.innerHTML,/新本人|新名|小明/);
});

test('a pushed room beats a late initial response and equivalent updates only refresh the stored snapshot',async()=>{
 const {room,client}=fixture(),initial=Promise.withResolvers();
 let push,paints=0;
 const ctx={client,room:null,data:null,dataReady:false,roomShareRoom:'',roomQuietTimer:null,roomViewSignature,
  windowLayout:{docked:true},history:{state:{streamer:false}},sidebarRoomCount,overlay:{querySelector:()=>null},
  api:{onRoomUpdate:fn=>{push=fn;},roomStatus:()=>{assert.equal(typeof push,'function');return initial.promise;}},
  scheduleRoomPublish(){},refreshPartyRange(){},render(){paints++;ctx.renderedRoomSignature=roomViewSignature(ctx.room,client,false);}};
 vm.runInNewContext(section('async function subscribeRoom(){','function rememberPreparation('),ctx);
 const boot=ctx.subscribeRoom();push({mode:'idle',autoReason:'waiting-party'});push(room);
 initial.resolve({mode:'idle',autoReason:'no-key'});await boot;
 assert.equal(ctx.room,room);assert.equal(paints,0);
 ctx.dataReady=true;ctx.render();
 const same=structuredClone(room);
 same.members[1].share={pick:null,ballot:same.members[1].share.ballot,lineup:[],at:999};
 for(let i=0;i<100;i++)push({...same,lastSeen:i});
 assert.equal(ctx.room.lastSeen,99);assert.equal(ctx.room.members[1].share.at,999);assert.equal(paints,1);
 for(const change of [
  ()=>client.playerName='改名#CN',r=>r.members[1].share.pick={champion:'Ahri',role:'mid'},
  r=>r.members[1].share.ballot.vote=null,r=>r.memberBindings=[],r=>r.members[1].online=false,
  r=>r.members.pop(),r=>r.link='reconnecting',r=>r.link='failed',r=>r.mode='idle',r=>r.autoReason='blocked',
 ]){
  const next=structuredClone(ctx.room),before=paints;change(next);push(next);push(structuredClone(next));
  assert.equal(paints,before+1,String(change));
 }
});
