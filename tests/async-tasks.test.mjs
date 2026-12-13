import test from 'node:test';
import assert from 'node:assert/strict';
import {createClientSync} from '../src/core/async-tasks.mjs';

test('a manual connection click waits for the poll and is never lost or duplicated',async()=>{
 let release;const blocked=new Promise(r=>{release=r;});const calls=[];
 const sync=createClientSync(async manual=>{calls.push(manual);if(!manual)await blocked;return manual?'authorized':'status';});
 const first=sync(false);await Promise.resolve();
 const click1=sync(true),click2=sync(true),poll=sync(false);
 assert.deepEqual(calls,[false]);release();
 assert.deepEqual(await Promise.all([first,click1,click2,poll]),['status','authorized','authorized','status']);
 assert.deepEqual(calls,[false,true]);
});
test('failed background reads do not block a subsequent manual retry',async()=>{
 const calls=[];const sync=createClientSync(async manual=>{calls.push(manual);if(!manual)throw Error('offline');return 'retried';});
 const poll=sync(false);const manual=sync(true);
 await assert.rejects(poll,/offline/);assert.equal(await manual,'retried');assert.deepEqual(calls,[false,true]);
});

test('rune verification waits for an older foreground read and performs a fresh read without authorization',async()=>{
 let release;const blocked=new Promise(resolve=>{release=resolve;}),calls=[];
 const sync=createClientSync(async(manual,fresh)=>{calls.push({manual,fresh});if(calls.length===1){await blocked;return 'old selection';}return 'new selection';});
 const older=sync(true);await Promise.resolve();
 const verify=sync(false,{fresh:true}),poll=sync(false);
 assert.deepEqual(calls,[{manual:true,fresh:false}]);release();
 assert.deepEqual(await Promise.all([older,verify,poll]),['old selection','new selection','old selection']);
 assert.deepEqual(calls,[{manual:true,fresh:false},{manual:false,fresh:true}]);
});

test('a connection authorization click remains effective during a fresh rune-context read',async()=>{
 let release;const blocked=new Promise(resolve=>{release=resolve;}),calls=[];
 const sync=createClientSync(async(manual,fresh)=>{calls.push({manual,fresh});if(fresh)await blocked;return manual?'authorized':'verified';});
 const verify=sync(false,{fresh:true});await Promise.resolve();
 const authorize=sync(true);release();
 assert.deepEqual(await Promise.all([verify,authorize]),['verified','authorized']);
 assert.deepEqual(calls,[{manual:false,fresh:true},{manual:true,fresh:false}]);
});

test('events behind a pending poll share a read while explicit fresh requests each verify independently',async()=>{
 const gate=Promise.withResolvers(),calls=[];
 const sync=createClientSync(async(manual,fresh)=>{
  calls.push([manual,fresh]);
  if(calls.length===1){await gate.promise;throw Error('stale poll');}
  return calls.length;
 });
 const poll=assert.rejects(sync(),/stale poll/);
 const events=Array.from({length:100},()=>sync(true,{fresh:true,backgroundIf:()=>true}));
 const checks=[sync(false,{fresh:true}),sync(false,{fresh:true})];
 gate.resolve();
 await poll;
 assert.equal(new Set(await Promise.all(events)).size,1);
 assert.equal(new Set(await Promise.all(checks)).size,2);
 assert.deepEqual(calls,[[false,false],[true,true],[false,true],[false,true]]);
});

test('a successful poll cancels the queued retry but preserves a coalesced client event',async()=>{
 const gate=Promise.withResolvers(),calls=[];
 let lastStatus=0;
 const sync=createClientSync(async(manual,fresh)=>{
  calls.push([manual,fresh]);
  await gate.promise;
  lastStatus=calls.length;
  return lastStatus;
 });
 const retry=()=>sync(true,{fresh:true,backgroundIf:()=>!lastStatus});
 const poll=sync(),queued=retry(),event=sync(true,{fresh:true,backgroundIf:()=>true});
 gate.resolve();
 assert.deepEqual(await Promise.all([poll,queued,event]),[1,2,2]);
 assert.deepEqual(calls,[[false,false],[true,true]]);

 lastStatus=0;
 assert.deepEqual(await Promise.all([sync(),retry()]),[3,undefined],'the earlier event must not enable another retry');
});
