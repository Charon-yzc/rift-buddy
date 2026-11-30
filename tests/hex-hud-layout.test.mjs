import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {computeHexHudBounds} from '../src/core/hex-hud-layout.mjs';

const area={x:0,y:0,width:1920,height:1040};
const game={x:0,y:0,width:1920,height:1080};

test('computeHexHudBounds expands cleanly for 1..8 owned augments and never clips equipment',()=>{
 const h1=computeHexHudBounds(1,6,game,area);
 const h2=computeHexHudBounds(2,6,game,area);
 const h4=computeHexHudBounds(4,6,game,area);
 const h6=computeHexHudBounds(6,6,game,area);
 const h8=computeHexHudBounds(8,6,game,area);
 const hNoGear=computeHexHudBounds(6,0,game,area);

 assert.equal(h1.height,h2.height);
 assert.ok(h4.height>h2.height,`4 augments (${h4.height}) should be taller than 2 (${h2.height})`);
 assert.ok(h6.height>h4.height,`6 augments (${h6.height}) should be taller than 4 (${h4.height})`);
 assert.ok(h8.height>h6.height,`8 augments (${h8.height}) should be taller than 6 (${h6.height})`);
 assert.ok(h6.height>hNoGear.height,'Equipment strip must add dedicated height');
 assert.ok(h8.height<=Math.round(area.height*0.56),'Height must remain bounded inside the screen workArea');
 assert.ok(h6.x+h6.width<=area.x+area.width&&h6.y>=area.y+36);
});

test('hex-micro-windows suppresses the obsolete top-right routes box when guideHexRoutes is false',()=>{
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

test('guide-window disables guideHexRoutes by default for Hex mode',()=>{
 const source=fs.readFileSync(new URL('../electron/guide-window.cjs',import.meta.url),'utf8');
 assert.match(source,/guideHexRoutes\s*:\s*false/);
});
