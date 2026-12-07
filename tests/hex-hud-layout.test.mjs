import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {computeHexHudBounds} from '../src/core/hex-hud-layout.mjs';
import {hexMicroPlacement} from '../src/core/hex-micro.mjs';
import {defaultState,mergeState,readState,saveState,validateState} from '../services/storage.mjs';

const area={x:0,y:0,width:1920,height:1040};
const game={x:0,y:0,width:1920,height:1080};
const overlaps=(a,b)=>a.x<b.x+b.width&&b.x<a.x+a.width&&a.y<b.y+b.height&&b.y<a.y+a.height;
const surface=(bounds,layout='full',visible=true)=>({bounds,layout,visible});
const recipes=Array.from({length:4},()=>({augments:[1,2,3,4],items:[1,2,3,4,5,6]}));

test('computeHexHudBounds expands cleanly for 1..8 owned augments and never clips equipment',()=>{
 const h1=computeHexHudBounds(1,6,game,area);
 const h2=computeHexHudBounds(2,6,game,area);
 const h4=computeHexHudBounds(4,6,game,area);
 const h6=computeHexHudBounds(6,6,game,area);
 const h8=computeHexHudBounds(8,6,game,area);
 const hNoGear=computeHexHudBounds(6,0,game,area);

 assert.equal(h2.height-h1.height,40,'each new augment owns a full 35 DIP row and a 5 DIP gap');
 assert.ok(h4.height>h2.height,`4 augments (${h4.height}) should be taller than 2 (${h2.height})`);
 assert.ok(h6.height>h4.height,`6 augments (${h6.height}) should be taller than 4 (${h4.height})`);
 assert.ok(h8.height>h6.height,`8 augments (${h8.height}) should be taller than 6 (${h6.height})`);
 assert.ok(h6.height>hNoGear.height,'Equipment strip must add dedicated height');
 assert.ok(h8.height<=Math.round(area.height*0.56),'Height must remain bounded inside the screen workArea');
 assert.ok(h6.x+h6.width<=area.x+area.width&&h6.y>=area.y+36);
 const large=computeHexHudBounds(8,6,game,area,{scale:1.25,nextItem:{winRate:53},cue:'强化说明'});
 assert.equal(large.width,320);assert.ok(large.height>h8.height);
 const small={x:-320,y:20,width:320,height:260};
 const capped=computeHexHudBounds(20,6,small,small,{scale:1.25,cue:'长提示'});
 assert.ok(capped.x>=small.x&&capped.y>=small.y&&capped.y+capped.height<=small.y+small.height);
});

test('the owned HUD reserves equipment rows above six icons and caps their combined height',()=>{
 const oneGearRow=computeHexHudBounds(1,6,game,area);
 const twoGearRows=computeHexHudBounds(1,7,game,area);
 const twoAugments=computeHexHudBounds(2,7,game,area);
 assert.ok(twoGearRows.height-oneGearRow.height>=25+4,'extra equipment row needs an icon height and gap');
 assert.equal(computeHexHudBounds(1,12,game,area).height,twoGearRows.height);
 assert.ok(computeHexHudBounds(1,13,game,area).height-twoGearRows.height>=25+4);
 assert.equal(twoAugments.height-twoGearRows.height,40);
 for(const bounds of [area,{x:0,y:0,width:320,height:260}]){
  const capped=computeHexHudBounds(20,30,bounds,bounds,{scale:1.25,microWindows:{}});
  assert.equal(capped.height,Math.max(200,Math.round(bounds.height*0.56)));
 }
});

test('the owned HUD defaults below the official coach popup on the right edge',()=>{
 const anchor={x:30,y:10,width:1800,height:1000};
 const hud=computeHexHudBounds(4,6,anchor,area);
 assert.equal(hud.x,anchor.x+anchor.width-hud.width-14);
 assert.equal(hud.y,anchor.y+Math.max(40,Math.round(anchor.height*0.34)));
 assert.ok(hud.y>anchor.y+anchor.height*0.33);
 assert.ok(hud.y+hud.height<anchor.y+anchor.height*0.64);
});

test('the owned HUD avoids both visible micro windows at its default position',()=>{
 const scale=1.25;
 const displays=[{bounds:area,anchor:game},{bounds:{x:0,y:0,width:853,height:480}},
  {bounds:{x:-1920,y:-1040,width:1920,height:1040}},{bounds:{x:-853,y:-480,width:853,height:480}}];
 for(const {bounds,anchor=bounds} of displays){
  const economy=hexMicroPlacement('economy',null,bounds,anchor,scale);
  const routes=hexMicroPlacement('routes',null,bounds,anchor,scale,recipes,true);
  const hints={scale,nextItem:{winRate:53},cue:'强化说明'};
  const unblocked=computeHexHudBounds(8,6,anchor,bounds,{...hints,microWindows:{economy:surface(economy),routes:surface(routes,'full',false)}});
  assert.equal(unblocked.x,anchor.x+anchor.width-unblocked.width-14);
  assert.equal(unblocked.y,anchor.y+Math.max(40,Math.round(anchor.height*0.34)));
  assert.ok(!overlaps(unblocked,economy));
  assert.deepEqual(computeHexHudBounds(8,6,anchor,bounds,hints),unblocked);

  const hud=computeHexHudBounds(8,6,anchor,bounds,{...hints,microWindows:{economy:surface(economy),routes:surface(routes)}});
  assert.ok(!overlaps(economy,routes));
  assert.ok(overlaps(unblocked,routes),'visible routes must obstruct the default position');
  assert.ok(!overlaps(hud,economy)&&!overlaps(hud,routes));
  assert.ok(hud.x+hud.width<=routes.x||hud.y>=routes.y+routes.height);
  assert.ok(hud.x>=bounds.x&&hud.x+hud.width<=bounds.x+bounds.width);
  assert.ok(hud.y>=bounds.y&&hud.y+hud.height<=bounds.y+bounds.height);
  if(bounds.width===1920){
   assert.equal(hud.height,unblocked.height);
  }else{
   assert.ok(hud.height>=64&&hud.height<unblocked.height,'narrow displays keep a scrollable slot');
  }
 }
});

test('the owned HUD clamps its default position inside the display work area',()=>{
 const display={x:-1280,y:-700,width:1280,height:680};
 const oversizedGame={x:-1280,y:-970,width:1320,height:770};
 const hud=computeHexHudBounds(2,6,oversizedGame,display,{microWindows:{}});
 assert.equal(hud.x+hud.width,display.x+display.width);
 assert.equal(hud.y,display.y);
});

test('the owned HUD honors a saved offset and clamps it on a negative-coordinate display',()=>{
 const display={x:-1920,y:-1040,width:1920,height:1040};
 const anchor={x:-1700,y:-1000,width:1600,height:900};
 const economy=surface({x:-1660,y:-940,width:300,height:230});
 const hud=computeHexHudBounds(4,6,anchor,display,{offset:{x:40,y:60},microWindows:{economy}});
 assert.deepEqual(hud,{x:-1660,y:-940,width:256,height:237});
 assert.ok(overlaps(hud,economy.bounds));
 const lower=computeHexHudBounds(30,30,anchor,display,{offset:{x:2000,y:1500}});
 assert.equal(lower.height,Math.round(display.height*0.56));
 assert.equal(lower.x+lower.width,display.x+display.width);
 assert.equal(lower.y+lower.height,display.y+display.height);
 const upper=computeHexHudBounds(4,6,null,display,{offset:{x:-5,y:30}});
 assert.deepEqual(upper,{...hud,x:display.x,y:display.y+30});
 assert.deepEqual(computeHexHudBounds(4,6,anchor,display,{offset:{x:40,y:NaN}}),
  computeHexHudBounds(4,6,anchor,display));
 const tiny={x:-320,y:-160,width:320,height:160};
 assert.equal(computeHexHudBounds(30,30,null,tiny,{offset:{x:0,y:0}}).height,tiny.height);
});

test('the owned HUD uses saved-position bounds and visible folded tabs without reserving hidden windows',()=>{
 const display={x:-1280,y:20,width:1280,height:720};
 const nominal=computeHexHudBounds(4,6,display,display);
 const economy=surface(hexMicroPlacement('economy',null,display,display));
 const moved=surface({x:nominal.x+20,y:nominal.y,width:300,height:280});
 const microWindows={economy,routes:moved};
 const snapshot=structuredClone(microWindows);
 const hud=computeHexHudBounds(4,6,display,display,{microWindows});
 assert.ok(!overlaps(hud,moved.bounds)&&!overlaps(hud,economy.bounds));
 assert.equal(hud.height,nominal.height);
 assert.deepEqual(microWindows,snapshot);

 const hidden={...moved,visible:false};
 assert.deepEqual(computeHexHudBounds(4,6,display,display,{microWindows:{economy,routes:hidden}}),nominal);
 const shifted=surface({x:nominal.x+40,y:nominal.y,width:475,height:108},'line');
 const besideShifted=computeHexHudBounds(4,6,display,display,{microWindows:{economy:shifted}});
 assert.ok(!overlaps(besideShifted,shifted.bounds));
 assert.equal(besideShifted.height,nominal.height);
 const folded=surface({...moved.bounds,width:64,height:72},'edge');
 const withTab=computeHexHudBounds(4,6,display,display,{microWindows:{economy,routes:folded}});
 assert.ok(!overlaps(withTab,folded.bounds));
 assert.notDeepEqual(withTab,hud,'folded windows reserve only the bounds of the visible tab');
});

test('hex-micro-windows keeps the routes box hidden when guideHexRoutes is false',()=>{
 const root=fileURLToPath(new URL('..',import.meta.url));
 const file=new URL('../electron/hex-micro-windows.cjs',import.meta.url);
 const nativeRequire=createRequire(file);
 const windows=[];
 class Window extends EventEmitter{
  constructor(options){super();this.options=options;this.bounds={x:options.x||0,y:options.y||0,width:options.width,height:options.height};this.visible=false;this.webContents=new EventEmitter();this.webContents.mainFrame={};this.webContents.send=()=>{};this.webContents.setWindowOpenHandler=()=>{};windows.push(this);}
  getBounds(){return this.bounds;}setBounds(b){this.bounds=b;}isDestroyed(){return this.destroyed===true;}isVisible(){return this.visible;}showInactive(){this.visible=true;}hide(){this.visible=false;}setAlwaysOnTop(){}setIgnoreMouseEvents(){}loadFile(){}destroy(){this.destroyed=true;this.emit('closed');}
 }
 const electron={BrowserWindow:Window,ipcMain:{handle(){}},screen:{getCursorScreenPoint:()=>({x:0,y:0})}};
 const timing={setInterval:()=>({unref(){}}),clearInterval(){},setTimeout:()=>1,clearTimeout(){}};
 const peek={exports:{}};
 vm.runInNewContext(fs.readFileSync(new URL('../electron/window-peek.cjs',import.meta.url),'utf8'),{module:peek,require:name=>name==='electron'?electron:nativeRequire(name),...timing});
 const mod={exports:{}};
 vm.runInNewContext(fs.readFileSync(file,'utf8'),{module:mod,require:name=>name==='electron'?electron:name==='./window-peek.cjs'?peek.exports:nativeRequire(name),...timing});
 const value={referenceRevision:1,model:{mode:'hex',champion:{id:'Yasuo',name:'亚索'},matchId:'5',equipment:{available:true,ally:{players:[]},enemy:{players:[]}},hexMicroRoutes:[{id:'r1',augments:[],items:[]}]}};
 const micro=mod.exports({root,getState:()=>({selection:{mode:'hex'},hexWindows:{}}),setState:async()=>{},getPayload:()=>value,getArea:()=>area,getGameBounds:()=>game,getScale:()=>1,getPreferences:()=>({guideEconomy:true,guideEquipment:true,guideHexRoutes:false}),isActive:()=>true,isQuitting:()=>false,onHide(){},onChange(){},diagnostic(){}});
 micro.show();
 windows.forEach(w=>w.emit('ready-to-show'));
 const kinds=windows.map(w=>w.options.webPreferences?.additionalArguments?.[0]).filter(Boolean);
 assert.deepEqual(kinds,['--rift-hex-window=economy']);
 micro.destroy();
});

test('the optional Hex route window survives saving and importing legacy preferences',()=>{
 const legacy=defaultState(),enabled=validateState({...legacy,preferences:{guideHexRoutes:true}});
 assert.equal(validateState(legacy).preferences.guideHexRoutes,false);
 assert.equal(enabled.preferences.guideHexRoutes,true);
 const oldBackup={...legacy,preferences:{}};
 assert.equal(mergeState(enabled,oldBackup,[]).preferences.guideHexRoutes,true);
 assert.equal(mergeState(enabled,{...legacy,preferences:{guideHexRoutes:false}},[]).preferences.guideHexRoutes,false);
});

test('the Hex scan position defaults to bottom and survives saving and importing',async t=>{
 const legacy={...defaultState(),preferences:{}},top={...legacy,preferences:{guideHexScanPosition:'top'}};
 assert.equal(defaultState().preferences.guideHexScanPosition,'bottom');
 assert.equal(validateState(legacy).preferences.guideHexScanPosition,'bottom');
 assert.equal(validateState(top).preferences.guideHexScanPosition,'top');
 assert.equal(validateState({...legacy,preferences:{guideHexScanPosition:'left'}}).preferences.guideHexScanPosition,'bottom');
 const dir=await fs.promises.mkdtemp(path.join(os.tmpdir(),'rift-buddy-hex-scan-'));
 t.after(()=>fs.promises.rm(dir,{recursive:true,force:true}));
 await saveState(dir,top);
 const saved=await readState(dir);
 assert.equal(saved.preferences.guideHexScanPosition,'top');
 assert.equal(mergeState(saved,legacy,[]).preferences.guideHexScanPosition,'top');
 assert.equal(mergeState(legacy,saved,[]).preferences.guideHexScanPosition,'top');
 assert.equal(mergeState(saved,defaultState(),[]).preferences.guideHexScanPosition,'bottom');
});
