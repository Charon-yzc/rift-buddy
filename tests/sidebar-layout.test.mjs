import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {sidebarCollapsed} from '../src/core/sidebar-layout.mjs';
import {createBackup,defaultState,mergeState,readBackup,readState,saveState,validateState} from '../services/storage.mjs';

test('automatic sidebar collapses below 1100px and expands at 1100px',()=>{
 for(const automatic of [undefined,null]){
  assert.equal(sidebarCollapsed(automatic,1099),true);
  assert.equal(sidebarCollapsed(automatic,1100),false);
 }
});

test('a manual sidebar choice applies on both sides of the automatic breakpoint',()=>{
 for(const width of [1050,1250]){
  assert.equal(sidebarCollapsed(true,width),true);
  assert.equal(sidebarCollapsed(false,width),false);
 }
});

test('sidebar preferences retain boolean values on disk and in backup imports',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'rift-buddy-sidebar-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const filename=path.join(root,'backup.json');
 const state=defaultState();
 for(const choice of [true,false]){
  state.preferences.sidebarCollapsed=choice;
  await saveState(root,state);
  const loaded=await readState(root);
  assert.equal(loaded.preferences.sidebarCollapsed,choice);
  await fs.writeFile(filename,createBackup(loaded));
  const backup=await readBackup(filename);
  assert.equal(backup.preferences.sidebarCollapsed,choice);
  assert.equal(mergeState(defaultState(),backup,[]).preferences.sidebarCollapsed,choice);
 }
 delete state.preferences.sidebarCollapsed;
 await saveState(root,state);
 assert.equal(Object.hasOwn((await readState(root)).preferences,'sidebarCollapsed'),false);
 assert.equal(Object.hasOwn(JSON.parse(createBackup(state)).preferences,'sidebarCollapsed'),false);
});

test('legacy and invalid sidebar choices normalize to auto and leave local backup preferences intact',()=>{
 const state=defaultState(),current={...state,preferences:{...state.preferences,sidebarCollapsed:false}};
 assert.equal(Object.hasOwn(validateState(state).preferences,'sidebarCollapsed'),false);
 assert.equal(mergeState(current,state,[]).preferences.sidebarCollapsed,false);
 for(const value of ['true','false',1,{},[]]){
  const backup={...state,preferences:{sidebarCollapsed:value}};
  assert.equal(Object.hasOwn(validateState(backup).preferences,'sidebarCollapsed'),false);
  assert.equal(mergeState(current,backup,[]).preferences.sidebarCollapsed,false);
 }
 const auto={...state,preferences:{sidebarCollapsed:null}};
 assert.equal(Object.hasOwn(validateState(auto).preferences,'sidebarCollapsed'),false);
 assert.equal(Object.hasOwn(mergeState(current,auto,[]).preferences,'sidebarCollapsed'),false);
});
