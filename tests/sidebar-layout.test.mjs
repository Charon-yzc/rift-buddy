import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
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

test('overlap-only updates retain current layout without rebuilding or restarting recommendation work',async()=>{
 const source=await fs.readFile(new URL('../src/app.mjs',import.meta.url),'utf8');
 let renders=0,queued=0;
 const ctx={windowLayout:{docked:true,surface:'companion',custom:false},route:'draft',
  render(){renders++;},queueCompanionRecommendation(){queued++;}};
 vm.runInNewContext(source.slice(source.indexOf('function acceptWindowLayout('),source.indexOf('const refreshingBuilds=')),ctx);
 for(let i=0;i<100;i++)ctx.acceptWindowLayout({...ctx.windowLayout,overlap:i%2===1});
 assert.equal(ctx.windowLayout.overlap,true);assert.deepEqual([renders,queued],[0,0]);
 for(const change of [{custom:true},{docked:false},{surface:'main'},{companionVisible:true}]){
  ctx.acceptWindowLayout({...ctx.windowLayout,...change});ctx.acceptWindowLayout({...ctx.windowLayout});
 }
 assert.deepEqual([renders,queued],[4,4]);
});

test('sidebar selection and curve readiness highlights stay visible without pulsing',async()=>{
 const companion=await fs.readFile(new URL('../src/companion.css',import.meta.url),'utf8');
 const sidebar=await fs.readFile(new URL('../src/sidebar-v2.css',import.meta.url),'utf8');
 const curveRule=companion.match(/\.ranked-curve-link\[data-attention=true\]\s*\{([^}]+)\}/)?.[1];
 const champRule=sidebar.match(/\.sidebar-live\[data-state=champ\] :is\(\.sidebar-live-dot, \.sidebar-live-ring\)\s*\{([^}]+)\}/)?.[1];
 for(const rule of [curveRule,champRule]){
  assert.ok(rule);assert.match(rule,/box-shadow:/);assert.doesNotMatch(rule,/animation\s*:/);
 }
 assert.doesNotMatch(companion,/@keyframes\s+curve-ready\b/);
 assert.doesNotMatch(sidebar,/@keyframes\s+sidebar-champ-pulse\b/);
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
