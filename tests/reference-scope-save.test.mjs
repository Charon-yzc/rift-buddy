import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {isDeepStrictEqual} from 'node:util';
import * as storage from '../services/storage.mjs';
import {publicClientGameId,reconcileClientDraft} from '../src/core/draft.mjs';
import {rebaseWindowState} from '../src/core/window-state.mjs';
import {currentEnemyRoles} from '../src/core/enemy-roles.mjs';
import {preparationIdentity,upsertPreparation} from '../src/core/preparation.mjs';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
import {requireBuildSource} from '../src/core/build-source.mjs';

const kernelRequire=createRequire(import.meta.url);
const {mergeSavedFields,mergeSavedPreparations}=kernelRequire('../electron/kernel/state-merge.cjs');
const {createWindowSourceTracker}=kernelRequire('../electron/kernel/window-source-tracker.cjs');
const source=await fs.readFile(new URL('../electron/main.cjs',import.meta.url),'utf8');
const handler=source.slice(source.indexOf(" guard('save-state'"),source.indexOf(" const {createClientSync}"));
const slots=()=>['top','jungle','mid','bottom','support'].map(role=>({role,champion:null,party:false,locked:false}));
function base(){const value=storage.defaultState();value.draft={slots:slots(),partyCount:0,scope:'party',style:'fun',clientGameId:'123'};return storage.validateState(value);}
async function setup(current=base(),gameId='123'){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'rift-scope-save-'));let save;
 const sender=new EventEmitter(),context=vm.createContext({mergeSavedFields,mergeSavedPreparations,...createWindowSourceTracker({requireBuildSource}),state:current,stateRevision:0,selectionWriteRevision:0,storage,structuredClone,isDeepStrictEqual,requireBuildSource,publicClientGameId,reconcileClientDraft,currentEnemyRoles,preparationIdentity,upsertPreparation,data:{champions:[]},latestClient:{connected:true,phase:'ChampSelect',game:{gameId},session:{gameId,localPlayerCellId:0,myTeam:[],actions:[]}},guard(name,callback,withContext){assert.equal(name,'save-state');assert.equal(withContext,true);save=callback;},closeAutoRoomIfRevoked(){},guide:{publish(){}},companion:{sync(){}}});
 context.saveCurrentState=async update=>{const next=update(structuredClone(context.state));await storage.saveState(root,next);context.state=next;context.stateRevision++;};
 vm.runInContext(handler,context);
 return {context,save:(next,previous,preparationGuard,sourceEpoch)=>save(next,previous,preparationGuard,sourceEpoch,{sender}),read:()=>storage.readState(root)};
}

test('actual save handler retains an explicit same-visible-value scope over automatic initialization in either arrival order',async()=>{
 for(const explicitFirst of [false,true]){
  const before=base(),automatic=structuredClone(before),explicit=structuredClone(before);automatic.draft.scope='context';automatic.draft.referenceQueue=420;explicit.draft.scopeSelection='party';
  const f=await setup();
  for(const next of explicitFirst?[explicit,automatic]:[automatic,explicit])await f.save(next,before);
  assert.equal(f.context.state.draft.scope,'party');assert.equal(f.context.state.draft.scopeSelection,'party');assert.equal(f.context.state.draft.referenceQueue,420);assert.equal(f.context.state.draft.partyCount,0);assert(f.context.state.draft.slots.every(slot=>!slot.party));
  const disk=await f.read();assert.equal(disk.draft.scope,'party');assert.equal(disk.draft.scopeSelection,'party');
  const rebased=rebaseWindowState(before,explicit,automatic);assert.equal(rebased.draft.scope,'party');assert.equal(rebased.draft.scopeSelection,'party');
 }
});

test('actual save handler rejects stale-game scope resurrection and preserves unrelated conflict protection',async()=>{
 const previous=base(),current=base();current.draft.clientGameId='124';current.draft.referenceQueue=430;
 const f=await setup(current,'124'),old=structuredClone(previous);old.draft.scope='context';old.draft.scopeSelection='context';await f.save(old,previous);assert.equal(f.context.state.draft.clientGameId,'124');assert.equal(f.context.state.draft.scope,'party');assert.equal(f.context.state.draft.scopeSelection,undefined);
 const baseline=structuredClone(f.context.state),a=structuredClone(baseline),b=structuredClone(baseline);a.draft.style='balanced';b.draft.style='wild';await f.save(a,baseline);await assert.rejects(f.save(b,baseline),/同时发生变化/);assert.equal(f.context.state.draft.style,'balanced');
});

test('rebasing a queued old-game scope cannot disguise it as a new-game explicit choice',async()=>{
 const previous=base(),old=structuredClone(previous),current=base();old.draft.scopeSelection='party';old.preferences.autoCheck=false;current.draft.clientGameId='124';current.draft.scope='context';current.draft.referenceQueue=420;
 const queued=rebaseWindowState(previous,old,current);assert.equal(queued.draft.clientGameId,'124');assert.equal(queued.draft.scopeSelection,undefined);assert.equal(queued.draft.scope,'context');assert.equal(queued.draft.referenceQueue,420);assert.equal(queued.preferences.autoCheck,false);
 const f=await setup(current,'124');await f.save(queued,current);assert.equal(f.context.state.draft.scope,'context');assert.equal(f.context.state.draft.scopeSelection,undefined);
 const lobby=structuredClone(current);delete lobby.draft.clientGameId;delete lobby.draft.referenceQueue;lobby.draft.scope='party';assert.equal(rebaseWindowState(previous,old,lobby).draft.scopeSelection,undefined);
 const fresh=structuredClone(current);fresh.draft.scope='party';fresh.draft.scopeSelection='party';assert.equal(rebaseWindowState(previous,fresh,current).draft.scopeSelection,'party','A choice actually made in new game124 remains explicit');
});

test('the sender context retains source epochs and rejects a delayed source save before changing state',async()=>{
 const before=base(),f=await setup(),latest=structuredClone(before);latest.preferences.buildSource={region:'kr',tier:'diamond_plus'};
 await f.save(latest,before,undefined,2);const accepted=f.context.state,acceptedBytes=JSON.stringify(accepted),stale=structuredClone(accepted);stale.preferences.buildSource={region:'global',tier:'gold_plus'};
 await assert.rejects(f.save(stale,accepted,undefined,1),/配置来源已变化/);
 await assert.rejects(f.save(stale,accepted,undefined,-1),/配置来源状态格式不正确/);
 assert.equal(f.context.state,accepted);assert.equal(JSON.stringify(f.context.state),acceptedBytes);assert.deepEqual((await f.read()).preferences.buildSource,latest.preferences.buildSource);
});
