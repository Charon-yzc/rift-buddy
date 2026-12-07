import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {isDeepStrictEqual} from 'node:util';
import {createRequire} from 'node:module';
import * as guideCore from '../src/core/guide.mjs';
import {createHexRoundStore} from '../src/core/hex-round.mjs';
import {publicClientGameId} from '../src/core/draft.mjs';
import {mergeConfiguration,upsertPreparation} from '../src/core/preparation.mjs';

const {mergeSavedFields,mergeSavedPreparations}=createRequire(import.meta.url)('../electron/kernel/state-merge.cjs');
const main=fs.readFileSync(new URL('../electron/main.cjs',import.meta.url),'utf8');
const slice=(start,end)=>{const a=main.indexOf(start),b=main.indexOf(end,a);assert(a>=0&&b>a,`Production fixture anchors changed: ${start}`);return main.slice(a,b);};
const own={id:'Nautilus',role:'support',mode:'rift',conditions:[],coreIndex:0,runeId:'source-guardian'};
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function setup({fresh=false,phase='ChampSelect'}={}){
 const handlers=new Map();let queue=Promise.resolve(),writeError=null;
 const selected=guideCore.selectGuide(null,own);selected.match={phase,gameId:'471001'};
 const context=vm.createContext({isDeepStrictEqual,structuredClone,mergeSavedFields,mergeSavedPreparations,publicClientGameId,mergeConfiguration,upsertPreparation,
  guideCore:{...guideCore,createGuideModel:(_data,guide)=>({completedItems:guide.completedItems})},data:{champions:[]},
  state:{guide:fresh?null:selected,preparations:[],preferences:{autoLive:false}},guideRevision:0,selectionWriteRevision:0,manualGuideReference:null,detachedGuideSelection:false,
  actualGuideSelection:()=>own,guideManualRole:()=>null,
  latestClient:{connected:true,phase,game:{gameId:470000},session:{gameId:471001}},latestLive:null,liveTask:null,liveOnlyGuide:null,syncLiveOnlyGuide(){},clientPlaying:()=>true,observedGuideActive:false,gameWindowRevision:0,
  hexRounds:createHexRoundStore(),currentGame:{current:()=>own},guideHexContext:null,currentGuideSelection:()=>own,appWindows:()=>[],guide:{show:()=>({}),publish(){},isVisible:()=>true,needsAutoShow:()=>false},
  liveService:{liveSnapshot:async()=>({available:false})},guard:(name,handler)=>handlers.set(name,handler)});
 context.saveCurrentState=(update,_exclude,onCommitted)=>{const task=queue.catch(()=>{}).then(()=>{if(writeError){const error=writeError;writeError=null;throw error;}context.state=structuredClone(update(structuredClone(context.state)));onCommitted?.();});queue=task;return task;};
 vm.runInContext(slice(' const guideConfirmedSlots=', ' const rememberAppliedGuide=')+slice(' const setGuideState=', ' const publicEnemyIds=')+slice(' const pollLive=', " guard('client-status'")+slice(" guard('open-guide'", " guard('matchup-focus'"),context);
 const sync=vm.runInContext('(async()=>{const enemyIds=[];'+slice('   const previousGuide=state.guide,reconcileGame=', '   const readFirstLive=')+'})',context);
 return {context,handlers,sync,prepare:()=>vm.runInContext('prepareCurrentGuide()',context),live:()=>vm.runInContext('pollLive()',context),failNextWrite:error=>{writeError=error;},hold(){const gate=deferred();queue=queue.catch(()=>{}).then(()=>gate.promise);return gate;}};
}

test('an old automatic guide queued after an explicit opening yields to the newer reference',async()=>{
 const s=setup();s.context.state.guide.selection.role='top';const gate=s.hold();
 const opening=s.handlers.get('open-guide')({...own,id:'Brand',role:'mid'}),automatic=s.prepare();gate.resolve();
 await opening;assert.equal(await automatic,false);assert.equal(s.context.state.guide.selection.id,'Brand');assert.equal(s.context.state.guide.selection.role,'mid');
});

test('automatic guide disk failures remain errors when a new reference is queued behind them',async()=>{
 const s=setup();s.context.state.guide.selection.role='top';const gate=s.hold(),error=Object.assign(Error('Synthetic guide write failed'),{code:'EACCES'});s.failNextWrite(error);
 const automatic=s.prepare(),rejected=assert.rejects(automatic,value=>value===error),opening=s.handlers.get('open-guide')({...own,id:'Brand',role:'mid'});gate.resolve();
 await rejected;await opening;assert.equal(s.context.state.guide.selection.id,'Brand');
});

test('opening an existing or fresh guide uses the current draft session rather than stale gameflow',async()=>{
 for(const fresh of [false,true]){const s=setup({fresh});await s.handlers.get('open-guide')(own);assert.equal(s.context.state.guide.match.gameId,'471001');}
});
test('implicit guide preparation uses session in draft and gameflow after entering game',async()=>{
 for(const phase of ['ChampSelect','InProgress']){const s=setup({fresh:true,phase});await s.prepare();assert.equal(s.context.state.guide.match.gameId,phase==='ChampSelect'?'471001':'470000');}
});
test('an unavailable live response cannot rebind or reset the current draft guide',async()=>{
 const s=setup();s.context.state.guide.stage='lane';s.context.state.preferences.autoLive=true;await s.live();
 assert.equal(s.context.state.guide.match.gameId,'471001');assert.equal(s.context.state.guide.stage,'lane');
});
test('a delayed live response is discarded when session changes while gameflow remains unchanged',async()=>{
 const s=setup(),response=deferred();s.context.state.preferences.autoLive=true;s.context.liveService.liveSnapshot=()=>response.promise;
 const request=s.live();s.context.latestClient.session.gameId=471002;response.resolve({available:false});await request;
 assert.equal(s.context.latestLive,null);assert.equal(s.context.state.guide.match.gameId,'471001');
});
test('status synchronization queued ahead of an edit does not falsely reject same-session configuration',async()=>{
 const s=setup();await s.handlers.get('open-guide')(own);const gate=s.hold();
 const status=s.sync(),edit=s.handlers.get('update-guide')({...own,runeId:'source-aftershock',summonerIds:['SummonerFlash','SummonerDot']});gate.resolve();
 await status;assert.equal((await edit).updated,true);assert.equal(s.context.state.guide.match.gameId,'471001');
 assert.equal(s.context.state.guide.selection.runeId,'source-aftershock');assert.deepEqual([...s.context.state.guide.selection.summonerIds],['SummonerFlash','SummonerDot']);
});
test('an edit captured before a real session change is still rejected by the match CAS',async()=>{
 const s=setup(),gate=s.hold();s.context.latestClient.session.gameId=471002;
 const status=s.sync(),edit=s.handlers.get('update-guide')({...own,runeId:'source-aftershock'});
 const rejection=assert.rejects(edit,error=>error.code==='GUIDE_CONTEXT_CHANGED');gate.resolve();await status;await rejection;
 assert.equal(s.context.state.guide.match.gameId,'471002');assert.equal(s.context.state.guide.selection.runeId,own.runeId);
});
