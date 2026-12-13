import test from 'node:test';
import assert from 'node:assert/strict';
import {captureScroll,restoreScroll} from '../src/scroll-state.mjs';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {companionView} from '../src/companion-view.mjs';
import {createSlots} from '../src/core/recommend.mjs';

const box=(key,top=0,left=0)=>({dataset:{scrollKey:key},scrollTop:top,scrollLeft:left});
const root=nodes=>({querySelectorAll:selector=>{assert.equal(selector,'[data-scroll-key]');return nodes;}});

test('inner scroll offsets survive a rebuilt page by key and unscrolled boxes are skipped',()=>{
 const kept=captureScroll(root([box('ongoing-history:p1',120),box('ongoing-team:TEAM-100',0,300),box('ongoing-tags:p1')]));
 assert.equal(kept.size,2);
 const rebuilt=[box('ongoing-team:TEAM-100'),box('ongoing-history:p1'),box('ongoing-history:p2')];
 assert.equal(restoreScroll(root(rebuilt),kept),2);
 assert.deepEqual(rebuilt.map(node=>[node.scrollTop,node.scrollLeft]),[[0,300],[120,0],[0,0]]);
 assert.equal(restoreScroll(root(rebuilt),new Map()),0);assert.equal(captureScroll(null).size,0);
});

test('sidebar restores content, persistent roster and preparation dock as independent siblings',async()=>{
 const app=await readFile(new URL('../src/app.mjs',import.meta.url),'utf8');
 const client={connected:true,phase:'ChampSelect',mode:{id:'rift'},session:{gameId:'101',localPlayerCellId:0,myTeam:[{cellId:0}],theirTeam:[]}};
 const html=companionView({data:{champions:[]},client,slots:createSlots(),scope:'party',style:'fun',tab:'recommend',results:[],unassigned:[],taskControls:'准备'});
 const keys=[...html.matchAll(/class="(companion-persistent|companion-preparation-dock)" data-scroll-key="([^"]+)"/g)].map(match=>match[2]);
 assert.equal(new Set(keys).size,2);
 const old={dataset:{view:'recommend'},scrollTop:135},content={};
 const ctx={app:root([box(keys[0],80,5),box(keys[1],125,12)]),captureScroll,restoreScroll,companionScroll:new Map(),
  old,content,view:'recommend'};
 vm.runInNewContext(app.split('\n').find(line=>line.includes('companionScroll.set(old.dataset.view,')),ctx);
 const rebuilt=keys.map(key=>box(key));ctx.app=root(rebuilt);
 vm.runInNewContext(app.split('\n').find(line=>line.includes('const scroll=companionScroll.get(view)')),ctx);
 assert.equal(content.scrollTop,135);
 assert.deepEqual(rebuilt.map(node=>[node.scrollTop,node.scrollLeft]),[[80,5],[125,12]]);
});

test('RB-10 main draft uses a bounded independent Hex scroller and resolves augment tooltips in Hex mode',async()=>{
 const {readFile}=await import('node:fs/promises'),{default:vm}=await import('node:vm');
 const read=name=>readFile(new URL('../src/'+name,import.meta.url),'utf8');
 const [app,css,page]=await Promise.all([read('app.mjs'),read('companion.css'),read('recommendation.css')]);
 const vmState={client:{mode:{id:'hex'}},route:'draft',buildView:null,windowLayout:{docked:false},document:{},createGameTooltips:opts=>opts};
 const tooltip=vm.runInNewContext(app.split('\n').find(line=>line.startsWith('const gameTooltips='))+'gameTooltips',vmState);
 assert.equal(tooltip.getMode(),'hex');vmState.client.mode.id='rift';assert.equal(tooltip.getMode(),'rift');
 assert.match(app,/class="hex-main-workspace recommendation-ui" data-scroll-key="hex-main"/);
 assert.ok(/\.page\[data-page=draft\]\s*\{[^}]*display:flex[^}]*flex-direction:column/.test(page),'The recovery banner and workspace share the available page height');
 assert.ok(/\.page\[data-page=draft\]\s*>\s*\.hex-main-workspace\s*\{[^}]*flex:1[^}]*min-height:0[^}]*overflow-y:auto[^}]*overscroll-behavior:contain/.test(css),'Only the remaining height belongs to the Hex scroll area');
 const rebuilt=box('hex-main');restoreScroll(root([rebuilt]),captureScroll(root([box('hex-main',860)])));assert.equal(rebuilt.scrollTop,860);
});
