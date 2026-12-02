import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {computeHexHudBounds} from '../src/core/hex-hud-layout.mjs';
import {hexMicroPlacement} from '../src/core/hex-micro.mjs';
import {defaultState,mergeState,validateState} from '../services/storage.mjs';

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

test('the owned HUD sits beside economy at normal sizes and scrolls below it when 853×480 cannot fit all three windows on one row',()=>{
 const scale=1.25;
 for(const bounds of [area,{x:0,y:0,width:853,height:480}]){
  const economy=hexMicroPlacement('economy',null,bounds,bounds,scale);
  const routes=hexMicroPlacement('routes',null,bounds,bounds,scale,recipes,true);
  const hints={scale,nextItem:{winRate:53},cue:'强化说明'};
  const unblocked=computeHexHudBounds(8,6,bounds,bounds,hints);
  const hud=computeHexHudBounds(8,6,bounds,bounds,{...hints,microWindows:{economy:surface(economy),routes:surface(routes)}});
  assert.ok(!overlaps(economy,routes));
  assert.ok(!overlaps(hud,economy)&&!overlaps(hud,routes));
  assert.ok(hud.x>=bounds.x&&hud.x+hud.width<=bounds.x+bounds.width);
  assert.ok(hud.y>=bounds.y&&hud.y+hud.height<=bounds.y+bounds.height);
  if(bounds===area){
   assert.deepEqual(hud,unblocked);
   assert.equal(hud.x,economy.x+economy.width+12);
   assert.equal(hud.y,economy.y);
  }else{
   assert.ok(hud.y>=economy.y+economy.height&&hud.height>=64&&hud.height<unblocked.height);
  }
 }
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
