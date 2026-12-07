import {createRoomService as actualCreateRoomService} from '../../services/room.mjs';
import {createRoomUsagePublisher} from '../../services/room-champion-usage.mjs';
import {sanitizeNick,sanitizeRoomBallot,ROOM_PROTOCOL,proposalKey,ballotVotes} from '../../src/core/room.mjs';
import {initialRelayUrl} from '../../src/core/room-relay.mjs';
import * as auto from '../../src/core/room-auto.mjs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {createRoomCoordinator}=require('../../electron/kernel/room-coordinator.cjs');

export function harness({derive=auto.deriveAutoRoom,onSocket=()=>{}}={}){
 const clock={value:1000},sockets=[],updates=[],reports=[],handlers=new Map(),services=[];
 const factory=url=>{
  const socket={url,readyState:0,bufferedAmount:0,sent:[],send(text){this.sent.push(JSON.parse(text));},close(code=1000){this.readyState=3;this.onclose?.({code});},
   open(){this.readyState=1;this.onopen();},welcome({multiVotes=1}={}){const room=this.url.split('/').at(-1);this.onmessage({data:JSON.stringify({kind:'welcome',v:ROOM_PROTOCOL,room,ballots:1,multiVotes,adoptions:1,members:[{nick:'Test#CN1'}]})});}};
  sockets.push(socket);onSocket(socket);return socket;
 };
 const createRoomService=options=>{const service=actualCreateRoomService({...options,webSocketFactory:factory,now:()=>clock.value,relayOpenTimeoutMs:600000,relaySilenceMs:600000,discovery:false,listenHost:'127.0.0.1'});services.push(service);return service;};
 let state={preferences:{roomAuto:true,autoSync:true,roomNick:'Test#CN1',relayUrl:'ws://127.0.0.1'}},latestClient=null;
 let saveTask=Promise.resolve(),readStatus=async()=>latestClient,writeState=async()=>{};
 let coordinator;
 const roomUsagePublisher=createRoomUsagePublisher({getService:()=>coordinator.getService(),getSummary:()=>({status:'offline'}),getMass:()=>.85});
 const saveCurrentState=update=>saveTask=saveTask.catch(()=>{}).then(async()=>{
  const previous=state.preferences;
  const next=update(state);
  await writeState(next);
  state=next;
  coordinator.observeRoomPreferences(previous,state.preferences);
  return state;
 });
 coordinator=createRoomCoordinator({
  guard:(name,handler)=>handlers.set(name,handler),
  createRoomService,sanitizeNick,initialRelayUrl,deriveAutoRoom:derive,
  autoRoomNick:auto.autoRoomNick,autoRoomDecision:auto.autoRoomDecision,decorateAutoRoom:auto.decorateAutoRoom,
  autoRoomPhases:auto.AUTO_ROOM_PHASES,autoRetryMs:auto.AUTO_RETRY_MS,
  roomBallotCore:{sanitizeRoomBallot,proposalKey,ballotVotes},
  getState:()=>state,getLatestClient:()=>latestClient,getSaveTask:()=>saveTask,
  saveCurrentState,refreshStatus:()=>readStatus(),getRoomUsagePublisher:()=>roomUsagePublisher,
  publishRoomUpdate:value=>updates.push(value),diagnostic:message=>reports.push(message),
  networkInterfaces:()=>({}),now:()=>clock.value,
 });
 const disableWhileSaving=write=>{
  const saved=saveTask=saveTask.catch(()=>{}).then(async()=>{
   const previous=state.preferences;
   await write;
   state={...state,preferences:{...previous,roomAuto:false}};
   coordinator.observeRoomPreferences(previous,state.preferences);
  });
  coordinator.trackRoomSwitchOff(saved);
  return saved.then(()=>coordinator.closeAutoRoomIfRevoked());
 };
 return {
  queueRoomAuto:coordinator.queueRoomAuto,roomAutoStep:coordinator.roomAutoStep,
  closeAutoRoomIfRevoked:coordinator.closeAutoRoomIfRevoked,disableWhileSaving,
  setStatus:value=>readStatus=value,setWriteState:value=>writeState=value,
  setClient:value=>latestClient=value,setPreferences:value=>Object.assign(state.preferences,value),
  advanceRound:coordinator.clearRoomBallot,snapshot:coordinator.inspect,dispose:coordinator.dispose,
  clock,sockets,updates,reports,handlers,services,roomUsagePublisher,
 };
}
