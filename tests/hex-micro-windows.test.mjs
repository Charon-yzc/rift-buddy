import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {guideRenderContext} from '../src/guide-render-context.mjs';

const area={x:0,y:0,width:1920,height:1040};
const root=fileURLToPath(new URL('..',import.meta.url));
function setup(preferences={},workArea=area){
 const file=new URL('../electron/hex-micro-windows.cjs',import.meta.url),nativeRequire=createRequire(file),handlers={},windows=[],intervals=[],timers=new Map();let nextTimer=0;
 let state={selection:{mode:'hex'},hexWindows:{}},active=true,cursor={x:0,y:0},height=()=>Promise.resolve(70),saves=0,write=async next=>{state=next;};
 const value={referenceRevision:1,model:{mode:'hex',champion:{id:'Yasuo',name:'亚索'},matchId:'5',equipment:{available:true,ally:{players:[{id:'Yasuo',name:'亚索',known:true,value:300}]},enemy:{players:[]}},hexMicroRoutes:[]}};
 class Window extends EventEmitter{
  constructor(options){super();this.options=options;this.bounds={x:options.x||0,y:options.y||0,width:options.width,height:options.height};this.visible=false;this.shows=0;this.sent=[];this.webContents=new EventEmitter();this.webContents.id=windows.length+1;this.webContents.mainFrame={};this.webContents.send=(...args)=>this.sent.push(args);this.webContents.setWindowOpenHandler=()=>{};
   this.tooltipDataset={};this.tooltipStyles=new Map();
   this.webContents.executeJavaScript=code=>{
    const nodes={b:{},p:{}};
    const documentElement={dataset:this.tooltipDataset,style:{setProperty:(name,value)=>this.tooltipStyles.set(name,value)}};
    vm.runInNewContext(code,{document:{documentElement,querySelector:selector=>nodes[selector],body:{getBoundingClientRect:()=>({height:70})}}});
    this.tooltipText=[nodes.b.textContent,nodes.p.textContent].join('\n');
    return height();
   };windows.push(this);
  }
  getBounds(){return this.bounds;}setBounds(b){this.bounds=b;this.emit('move');}isDestroyed(){return this.destroyed===true;}isVisible(){return this.visible;}showInactive(){this.visible=true;this.shows++;}hide(){assert(!this.isDestroyed(),'must not touch a destroyed window');this.visible=false;}setAlwaysOnTop(value){this.top=value;}isAlwaysOnTop(){return !!this.top;}setIgnoreMouseEvents(value){this.ignore=value;}async loadFile(file){this.url=file;}async loadURL(url){this.url=url;}destroy(){this.destroyed=true;this.emit('closed');}
 }
 const electron={BrowserWindow:Window,ipcMain:{handle:(name,fn)=>{handlers[name]=fn;}},screen:{getCursorScreenPoint:()=>cursor}},timing={setInterval:fn=>{intervals.push(fn);return {unref(){}};},clearInterval(){},setTimeout:fn=>{timers.set(++nextTimer,fn);return nextTimer;},clearTimeout:id=>timers.delete(id)};
 const peek={exports:{}};vm.runInNewContext(fs.readFileSync(new URL('../electron/window-peek.cjs',import.meta.url),'utf8'),{module:peek,require:name=>name==='electron'?electron:nativeRequire(name),...timing});
 const module={exports:{}};vm.runInNewContext(fs.readFileSync(file,'utf8'),{module,require:name=>name==='electron'?electron:name==='./window-peek.cjs'?peek.exports:nativeRequire(name),...timing});
 const micro=module.exports({root,getState:()=>state,setState:async(next,base)=>{saves++;await write(next,base);},getPayload:()=>value,getArea:()=>workArea,getGameBounds:()=>null,getScale:()=>value.presentation?.textScale||1,getPreferences:()=>preferences,isActive:()=>active,isQuitting:()=>false,onHide(){},onChange(){},showMain(){},diagnostic(){}});
 const call=(kind,name,...args)=>{const win=windows.find(w=>w.options.webPreferences.additionalArguments?.includes('--rift-hex-window='+kind));return handlers[name]({sender:win.webContents,senderFrame:win.webContents.mainFrame},kind,...args);};
 return {micro,windows,value,handlers,call,ready:()=>windows.filter(w=>w.options.webPreferences.preload).forEach(w=>w.emit('ready-to-show')),active:v=>{active=v;},state:v=>{if(v)state=v;return state;},writer:fn=>{write=fn;},height:fn=>{height=fn;},pointer:p=>{cursor=p;intervals.forEach(fn=>fn());},timers,saveCount:()=>saves};
}
const hover={side:'ally',index:0,id:'Yasuo',rect:{x:6,y:10,width:18,height:18}};
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('initial DPI rounding and programmatic layouts do not save defaults as a manual position',async()=>{
 const s=setup();s.micro.show();s.ready();const win=s.windows[1],before={...win.bounds};
 win.bounds={...before,x:before.x+1,y:before.y+1,width:before.width+1};win.emit('move');
 assert.equal(s.timers.size,0);assert.equal(s.saveCount(),0);
 const p=s.call('routes','hex-micro-bootstrap');await s.call('routes','hex-micro-control','line',{context:p.context,view:p.view});win.emit('move');
 assert.equal(s.timers.size,0);assert.equal(s.saveCount(),0);
 win.setBounds({...win.bounds,x:win.bounds.x-80,y:win.bounds.y+50});
 for(const fn of [...s.timers.values()])fn();await tick();
 assert.equal(s.saveCount(),1);assert.equal(s.state().hexWindows.routes.x,win.bounds.x-area.x);assert.equal(s.state().hexWindows.routes.y,win.bounds.y-area.y);
 s.micro.destroy();
});
test('full, one-line and edge controls restore the same non-activating window and reject stale views',async()=>{
 const s=setup();s.value.model.hexMicroRoutes=Array.from({length:4},(_,i)=>({id:'r'+i,augments:[],items:[]}));s.micro.show();s.ready();
 const snapshot=()=>s.call('routes','hex-micro-bootstrap'),control=(action,p=snapshot())=>s.call('routes','hex-micro-control',action,{context:p.context,view:p.view}),win=s.windows[1],old=snapshot();
 assert.equal(await control('line'),true);assert.equal(snapshot().layout,'line');assert.equal(await control('fold',old),false);
 const line=win.bounds,p=snapshot();s.call('routes','hex-micro-regions',{context:p.context,view:p.view,rows:[]});s.pointer({x:line.x+10,y:line.y+10});assert.equal(win.ignore,true,'A fitting line stays click-through');
 s.call('routes','hex-micro-regions',{context:p.context,view:p.view,rows:[{action:'scroll-line',x:0,y:0,width:line.width,height:line.height}]});s.pointer({x:line.x+10,y:line.y+10});assert.equal(win.ignore,false,'A clipped line can receive scrolling');

 assert.equal(await control('fold'),true);s.ready();assert.equal(win.visible,false);
 const handle=s.windows.find(w=>w.options.webPreferences.preload?.endsWith('peek-preload.cjs'));assert(handle.visible);assert.equal(handle.options.focusable,false);
 assert.equal(s.handlers['peek-control']({sender:handle.webContents,senderFrame:handle.webContents.mainFrame},'restore'),true);
 assert(win.visible);assert.equal(snapshot().layout,'line');assert.equal(await control('line'),true);assert.equal(snapshot().layout,'full');
 assert.equal(win.options.focusable,false);s.micro.destroy();
});
test('native hover cards flip away from icons and the cursor when either micro window is dragged to the opposite edge',async()=>{
 for(const kind of ['economy','routes']){
  const s=setup();s.value.model.hexMicroRoutes=[{id:'r',augments:[{id:1,name:'强化',brief:'说明'}],items:[]}];s.micro.show();s.ready();
  const win=s.windows[kind==='economy'?0:1];win.setBounds({...win.bounds,x:kind==='economy'?area.width-win.bounds.width-12:12});
  const p=s.call(kind,'hex-micro-bootstrap'),b=win.bounds,point={x:b.x+18,y:b.y+34};s.pointer(point);
  const input=kind==='economy'?hover:{kind:'augment',id:1,route:'r'};
  assert.equal(await s.call(kind,'hex-micro-hover',{...input,context:p.context,rect:{x:6,y:24,width:28,height:28}}),true);
  const card=s.windows.at(-1).bounds;assert(card.x>=area.x&&card.x+card.width<=area.width);
  assert(card.x+card.width<=b.x||card.x>=b.x+b.width);assert(point.x<card.x||point.x>card.x+card.width||point.y<card.y||point.y>card.y+card.height);
  s.micro.destroy();
 }
});

test('expanded pin order and bounded input regions survive refresh but reset with the match',async()=>{
 const s=setup();s.value.model.hexMicroRoutes=Array.from({length:5},(_,i)=>({id:'r'+i,augments:[],items:[]}));s.micro.show();s.ready();
 const snapshot=()=>s.call('routes','hex-micro-bootstrap'),control=(action,id,context=snapshot().context)=>s.call('routes','hex-micro-control',action,{context,view:snapshot().view,id});
 assert.equal(snapshot().interactionContext,guideRenderContext(s.value));
 assert.equal(await control('pin','r4'),false);assert.equal(await control('expand',null,'stale'),false);assert.equal(await control('expand'),true);
 assert.equal(await control('pin','r4'),true);assert.deepEqual(Array.from(snapshot().routes,r=>r.id),['r4','r0','r1','r2','r3']);
 const win=s.windows[1],b=win.bounds,rows=[{action:'pin',id:'r0',x:6,y:40,width:18,height:24}];
 assert.equal(s.call('routes','hex-micro-regions',{context:snapshot().context,view:snapshot().view,rows}),true);
 s.pointer({x:b.x+10,y:b.y+45});assert.equal(win.ignore,false);s.pointer({x:b.x+50,y:b.y+45});assert.equal(win.ignore,true);
 s.call('routes','hex-micro-regions',{context:snapshot().context,view:snapshot().view,rows:[{...rows[0],width:200,height:200}]});s.pointer({x:b.x+10,y:b.y+45});assert.equal(win.ignore,true,'An oversized region must not swallow game clicks');
 const scroll={action:'scroll',x:7,y:31,width:b.width-14,height:b.height-53};
 s.call('routes','hex-micro-regions',{context:snapshot().context,view:snapshot().view,rows:[scroll]});
 s.pointer({x:b.x+30,y:b.y+35});assert.equal(win.ignore,false,'Overflowing list receives wheel input');
 s.pointer({x:b.x+2,y:b.y+35});assert.equal(win.ignore,true,'The margin remains click-through');
 s.call('routes','hex-micro-regions',{context:snapshot().context,view:snapshot().view,rows:[{...scroll,y:25}]});
 s.pointer({x:b.x+30,y:b.y+35});assert.equal(win.ignore,true,'The earlier 25px layout cannot intercept the new title or margin');
 s.value.referenceRevision++;s.micro.publish();assert.equal(snapshot().expanded,true);assert.equal(snapshot().routes[0].id,'r4');
 const prior=snapshot();s.value.model.selection={id:'Yasuo',role:'top',mode:'hex'};s.value.model.source='changed source';s.micro.publish();assert.notEqual(snapshot().interactionContext,prior.interactionContext);assert.equal(snapshot().interactionContext,guideRenderContext(s.value));
 assert.equal(await s.call('routes','hex-micro-control','pin',{context:prior.context,view:prior.view,id:'r0'}),false,'Forwarding paint identity must not weaken the main-process view check');
 s.value.model.hexMicroRoutes=s.value.model.hexMicroRoutes.filter(r=>r.id!=='r4');s.micro.publish();assert.equal(snapshot().routes[0].id,'r0');
 assert.equal(await control('pin','r4'),false);s.value.model.hexRound={context:'manual-reset'};s.micro.publish();assert.equal(snapshot().expanded,false);
 assert.equal(await control('expand'),true);s.value.model.matchId='next';s.micro.publish();assert.equal(snapshot().expanded,false);
 await s.call('routes','hex-micro-control','hide');assert.equal(await control('expand'),false);s.micro.destroy();
});

test('the 28px route header keeps the scroll viewport actionable at every text scale',async()=>{
 for(const [scale,workArea] of [[1,area],[1.1,area],[1.25,{...area,width:320,height:236}]]){
  const s=setup({},workArea);
  try{
   s.value.presentation={theme:'daylight',textScale:scale};
   s.value.model.hexMicroRoutes=Array.from({length:20},(_,i)=>({
    id:'r'+i,augments:Array(8).fill({}),items:Array(6).fill({})
   }));
   s.micro.show();s.ready();
   const win=s.windows[1],snapshot=()=>s.call('routes','hex-micro-bootstrap');
   const control=action=>{const {context,view}=snapshot();return s.call('routes','hex-micro-control',action,{context,view});};
   const regions=rows=>{const {context,view}=snapshot();return s.call('routes','hex-micro-regions',{context,view,rows});};
   const point=(x,y)=>s.pointer({x:win.bounds.x+x,y:win.bounds.y+y});
   const viewport=()=>{
    const {width,height}=win.bounds;
    // getBoundingClientRect() includes the transformed 28px header, 1px
    // border and asymmetric 2px/1px insets. The visible expand control is 20px.
    return {action:'scroll',x:7*scale,y:31*scale,width:width-14*scale,height:height-53*scale};
   };
   for(const expanded of [false,true]){
    if(expanded)assert.equal(await control('expand'),true);
    const rect=viewport();
    assert.equal(regions([rect]),true);
    point(rect.x+1,rect.y+1);assert.equal(win.ignore,false);
    point(rect.x+rect.width-1,rect.y+1);assert.equal(win.ignore,false);
    point(rect.x-1,rect.y+1);assert.equal(win.ignore,true);
    point(rect.x+rect.width+1,rect.y+1);assert.equal(win.ignore,true);
    point(rect.x+1,rect.y-1);assert.equal(win.ignore,true,'The gap above the list passes clicks through');
    point(rect.x+1,rect.y+rect.height+1);assert.equal(win.ignore,true);
    point(rect.x+1,27*scale);assert.equal(win.ignore,false,'The full visual header remains draggable');
    assert.equal(regions([{...rect,width:rect.width+6*scale}]),true);
    point(rect.x+1,rect.y+1);assert.equal(win.ignore,true,'An overwide report cannot capture clicks');
    const expand={action:'expand',x:rect.x,y:rect.y+rect.height,width:24*scale,height:20*scale};
    const pin={action:'pin',id:'r1',x:rect.x,y:rect.y+9*scale,width:16*scale,height:26*scale};
    assert.equal(regions(expanded?[expand,pin]:[expand]),true);
    point(expand.x+1,expand.y+1);assert.equal(win.ignore,false,'The expand control remains actionable');
    if(expanded){
     point(pin.x+1,pin.y+1);assert.equal(win.ignore,false,'A pin within the scroll viewport remains actionable');
     point(pin.x+pin.width+1,pin.y+1);assert.equal(win.ignore,true);
    }
   }
   assert.equal(await control('line'),true);
   const {width,height}=win.bounds;
   assert.equal(regions([{action:'scroll-line',x:0,y:0,width,height}]),true);
   point(10,45*scale);assert.equal(win.ignore,false,'A clipped compact line keeps wheel input');
   assert.equal(regions([]),true);
   point(10,45*scale);assert.equal(win.ignore,true);
  }finally{s.micro.destroy();}
 }
});

test('narrow upgrade hovers distinguish suggested, prepared and held equipment before clipping the description',async()=>{
 for(const [equipmentState,expected]of [['suggested','若购买，'],['prepared','方案装备，非已购确认。'],['held','已装备，仍需触发。']]){
  const s=setup();s.value.model.hexMicroRoutes=[{id:'upgrade',kind:'item-synergy',patch:'16.21',equipmentState,augments:[{id:1318,name:'升级：中娅',core:true,owned:true,brief:'长说明'.repeat(100)}],items:[{id:3157,name:'中娅沙漏',core:true,brief:'长说明'.repeat(100)}]}];s.micro.show();s.ready();const payload=s.call('routes','hex-micro-bootstrap');
  for(const [kind,id]of [['augment',1318],['item',3157]]){assert.equal(await s.call('routes','hex-micro-hover',{kind,id,route:'upgrade',context:payload.context,rect:{x:3,y:10,width:32,height:32}}),true);const text=s.windows[2].tooltipText;assert(text.includes(expected));if(equipmentState==='suggested')assert(!text.includes('方案装备未视作已购'));}
  s.micro.destroy();
 }
});

test('delayed native readiness and repeated polling cannot reopen a closed micro window',()=>{
 const s=setup();s.micro.show();assert.equal(s.windows.length,2);
 s.call('economy','hex-micro-control','hide');s.ready();assert.equal(s.windows[0].visible,false);assert.equal(s.windows[1].visible,true);
 for(let i=0;i<6;i++){s.value.model.live={gameTime:i};s.micro.publish();s.micro.fit();}
 assert.equal(s.windows[0].shows,0);assert.equal(s.windows[1].visible,true);
 s.call('routes','hex-micro-control','hide');s.micro.publish();assert.equal(s.micro.visible(),false);
 s.micro.show();assert.equal(s.windows[0].visible,true);assert.equal(s.windows[1].visible,true);
 s.active(false);s.micro.publish();s.ready();assert.equal(s.micro.visible(),false);s.micro.destroy();
});

test('tooltip survives unchanged observer bounds; body clicks pass through and delayed measurements cannot resurrect it',async()=>{
 const s=setup();s.micro.show();s.ready();const economy=s.windows[0],p=s.call('economy','hex-micro-bootstrap');
 assert.equal(await s.call('economy','hex-micro-hover',{...hover,context:p.context}),true);const tip=s.windows[2];assert.equal(tip.visible,true);assert.equal(tip.options.focusable,false);assert.equal(tip.ignore,true);
 for(let i=0;i<10;i++){s.micro.fit();s.micro.publish();}assert.equal(tip.visible,true);
 s.call('routes','hex-micro-hover',null);assert.equal(tip.visible,true,'another window clearing its hover cannot dismiss this tooltip');
 const b=economy.bounds;s.pointer({x:b.x+20,y:b.y+30});assert.equal(economy.ignore,true);s.pointer({x:b.x+20,y:b.y+2});assert.equal(economy.ignore,false);s.pointer({x:b.x+b.width-10,y:b.y+10});assert.equal(economy.ignore,false);
 let resolve;s.height(()=>new Promise(r=>{resolve=r;}));const flight=s.call('economy','hex-micro-hover',{...hover,rect:{...hover.rect,x:30},context:p.context});await tick();s.call('economy','hex-micro-control','hide');resolve(70);assert.equal(await flight,false);assert.equal(tip.visible,false);
 assert.throws(()=>s.handlers['hex-micro-control']({sender:{},senderFrame:{}},'routes','hide'),/不允许/);s.micro.destroy();
});

test('micro and its strict tooltip use the current theme and size on live updates and reuse',async()=>{
 const s=setup();
 try{
  s.value.presentation={theme:'hextech',textScale:1};
  s.micro.show();s.ready();
  const snapshot=()=>s.call('economy','hex-micro-bootstrap');
  const request=()=>s.call('economy','hex-micro-hover',{...hover,context:snapshot().context});
  assert.equal(snapshot().presentation.theme,'hextech');
  assert.equal(await request(),true);
  const tip=s.windows.at(-1),before={...tip.bounds};
  assert.equal(tip.tooltipDataset.theme,'hextech');
  assert.equal(tip.tooltipStyles.get('--text-scale'),1);

  s.value.presentation={theme:'daylight',textScale:1.25};s.micro.publish();
  await tick();
  assert.equal(snapshot().presentation.textScale,1.25);
  assert.equal(s.windows[0].sent.findLast(([channel])=>channel==='hex-micro-update')[1].presentation.theme,'daylight');
  assert.equal(tip.tooltipDataset.theme,'daylight');
  assert.equal(tip.tooltipStyles.get('--rb-accent'),'#245bb4');
  assert.equal(tip.tooltipStyles.get('--rb-ours'),'#087c80');
  assert.equal(tip.tooltipStyles.get('--text-scale'),1.25);
  assert.equal(tip.shows,1);
  assert.deepEqual({...tip.bounds},{...before,width:300});

  await s.call('economy','hex-micro-hover',null);
  s.value.presentation={theme:'deep-gold',textScale:1.1};s.micro.publish();
  assert.equal(await request(),true);
  assert.equal(s.windows.at(-1),tip);
  assert.equal(tip.tooltipDataset.theme,'deep-gold');
  assert.equal(tip.tooltipStyles.get('--text-scale'),1.1);
  assert.equal(tip.bounds.width,264);
 }finally{s.micro.destroy();}
});

test('an inventory refresh between pressing and releasing an economy control leaves the same layout actionable',async()=>{
 const s=setup();s.micro.show();s.ready();
 const p=s.call('economy','hex-micro-bootstrap');
 s.value.model.equipment.ally.players[0].value=650;
 s.micro.publish();
 const current=s.call('economy','hex-micro-bootstrap');
 assert.equal(current.equipment.ally.players[0].value,650);
 assert.equal(await s.call('economy','hex-micro-control','line',{context:p.context,view:p.view}),true);
 assert.equal(s.call('economy','hex-micro-bootstrap').layout,'line');
 assert.equal(await s.call('economy','hex-micro-control','line',{context:p.context,view:p.view}),false,'A click from the prior layout must still be refused');
 s.micro.destroy();
});

test('the explicit Hex route option is independent of Rift equipment and respects a player-closed window',async()=>{
 const preferences={guideEquipment:false,guideEconomy:true,guideHexRoutes:false};
 const s=setup(preferences);
 try{
  s.micro.show();s.ready();
  assert.equal(s.windows.length,1);
  preferences.guideHexRoutes=true;
  s.micro.resume();s.ready();
  const [economy,routes]=s.windows;
  assert.equal(routes.visible,true);
  preferences.guideHexRoutes=false;
  s.micro.publish();
  assert.equal(routes.visible,false);
  assert.equal(economy.visible,true);
  preferences.guideHexRoutes=true;
  s.micro.resume();
  assert.equal(routes.visible,true);
  await s.call('routes','hex-micro-control','hide');
  preferences.guideHexRoutes=false;
  s.micro.publish();
  preferences.guideHexRoutes=true;
  s.micro.resume();
  assert.equal(routes.visible,false);
 }finally{s.micro.destroy();}
});

test('economy hover resolves the player in the selected side and slot when champions repeat',async()=>{
 const s=setup();
 try{
  const {equipment}=s.value.model;
  equipment.ally.players.push({...equipment.ally.players[0],value:900});
  equipment.enemy.players.push({...equipment.ally.players[0],value:650});
  s.micro.show();s.ready();const {context}=s.call('economy','hex-micro-bootstrap');
  for(const [side,index,cost] of [['ally',0,300],['ally',1,900],['enemy',0,650]]){
   assert.equal(await s.call('economy','hex-micro-hover',{...hover,side,index,context}),true);
   assert.match(s.windows.at(-1).tooltipText,new RegExp(`${cost} 金`));
  }
  for(const index of [-1,2,5])assert.equal(await s.call('economy','hex-micro-hover',{...hover,index,context}),false);
 }finally{s.micro.destroy();}
});

test('layout recovery cancels pending drag persistence before clearing offsets',async()=>{
 const s=setup();s.micro.show();s.ready();const win=s.windows[0];win.setBounds({...win.bounds,x:450,y:300});assert.equal(s.timers.size,1);
 await s.micro.reset();s.state({...s.state(),hexWindows:undefined});s.micro.fit();for(const fn of s.timers.values())await fn();
 assert.equal(s.saveCount(),0);assert.equal(win.bounds.x,12);assert.equal(win.bounds.y,56);s.micro.destroy();
});

test('recovery drains an already saving drag before taking the latest state, preserving both independent positions',async()=>{
 for(const initial of [undefined,{economy:{x:40,y:60}}]){
  const s=setup();s.state({...s.state(),hexWindows:initial});s.micro.show();s.ready();let release,entered=false,resetDone=false;
  s.writer(async(next,base)=>{assert.equal(base,s.state());entered=true;await new Promise(r=>{release=r;});s.state(next);});
  const win=s.windows[0];win.setBounds({...win.bounds,x:450,y:300});const save=[...s.timers.values()][0]();await tick();assert(entered);
  const reset=s.micro.reset().then(()=>{resetDone=true;});await tick();assert.equal(resetDone,false,'cannot clear offsets using a pre-save state');release();await save;await reset;
  s.state({...s.state(),hexWindows:undefined});s.micro.fit();assert.equal(win.bounds.x,12);assert.equal(win.bounds.y,56);s.micro.destroy();
 }
});

test('a suspended new game cannot be revealed by a late ready callback or content poll',()=>{
 const s=setup();s.micro.show();s.micro.suspend();s.value.model.matchId='next-game';s.micro.publish();s.ready();assert.equal(s.micro.visible(),false);
 s.micro.resume();assert.equal(s.micro.visible(),true);s.micro.destroy();
});

test('late Rift widget ready, peek restore and controls cannot create a third Hex window',async()=>{
 for(const kind of ['skill','jungle']){
  const file=new URL('../electron/'+kind+'-window.cjs',import.meta.url),nativeRequire=createRequire(file),handlers={},windows=[];let mode='rift',restore;
  class Window extends EventEmitter{
   constructor(options){super();this.bounds=options;this.visible=false;this.webContents=new EventEmitter();this.webContents.mainFrame={};this.webContents.send=()=>{};this.webContents.setWindowOpenHandler=()=>{};windows.push(this);}
   getBounds(){return this.bounds;}isDestroyed(){return false;}isVisible(){return this.visible;}showInactive(){this.visible=true;}hide(){this.visible=false;}setOpacity(){}setAlwaysOnTop(){}loadFile(){}destroy(){}
  }
  const peek={unfold(){},active:()=>false,visible:()=>false,destroy(){},sync(){}};
  const module={exports:{}};vm.runInNewContext(fs.readFileSync(file,'utf8'),{module,setTimeout,clearTimeout,require:name=>name==='electron'?{BrowserWindow:Window,ipcMain:{handle:(name,fn)=>{handlers[name]=fn;}}}:name==='./window-peek.cjs'?options=>{restore=options.onRestore;return peek;}:name==='./window-resize.cjs'?()=>({active:()=>false,cancel(){}}):nativeRequire(name)});
  const widget=module.exports({root,getState:()=>({selection:{mode}}),setState:async()=>{},getPayload:()=>({phase:'InProgress',model:{jungle:{},live:{matched:true}}}),getArea:()=>area,getGameBounds:()=>null,getScale:()=>1,isQuitting:()=>false,onChange(){},showDetails(){throw Error('stale details must not run');},diagnostic(){}});
  widget.show();assert.equal(windows.length,1);mode='hex';widget.publish();restore();windows[0].emit('ready-to-show');assert.equal(windows[0].visible,false);
  const win=windows[0];await assert.rejects(handlers[kind+'-control']({sender:win.webContents,senderFrame:win.webContents.mainFrame},'details'),/当前模式/);widget.destroy();
 }
});


// Exercise the real guide owner and micro windows together: manual previews
// must stay editable without allowing a late legacy window over the game.
function guideOwner({mode='hex',prepare=async()=>true,preferences={guideAutoShow:true},compactBounds,displays=[area]}={}){
 const file=new URL('../electron/guide-window.cjs',import.meta.url),nativeRequire=createRequire(file),handlers={},windows=[];let restore;
 let state={selection:{id:'Yasuo',mode,conditions:[]},compact:true,...(compactBounds?{compactBounds}:{}),match:{gameId:'1'}},current={id:'Yasuo',mode};
 class Window extends EventEmitter{
  constructor(options){super();this.options=options;this.bounds={x:options.x||0,y:options.y||0,width:options.width,height:options.height};this.visible=false;this.webContents=new EventEmitter();this.webContents.mainFrame={};this.webContents.send=()=>{};this.webContents.setWindowOpenHandler=()=>{};windows.push(this);}
  getBounds(){return this.bounds;}setBounds(b){this.bounds=b;}getSize(){return [this.bounds.width,this.bounds.height];}setSize(width,height){Object.assign(this.bounds,{width,height});}setPosition(x,y){Object.assign(this.bounds,{x,y});}setMinimumSize(){}setResizable(){}setOpacity(){}setFocusable(value){this.focusable=value;}isFocusable(){return this.focusable;}isFocused(){return false;}isMinimized(){return !!this.minimized;}restore(){this.restores=(this.restores||0)+1;this.minimized=false;}moveTop(){this.raises=(this.raises||0)+1;}isDestroyed(){return !!this.destroyed;}isVisible(){return this.visible;}showInactive(){this.visible=true;this.shows=(this.shows||0)+1;}hide(){this.visible=false;}setAlwaysOnTop(){}setIgnoreMouseEvents(){}loadFile(){}async loadURL(){}destroy(){this.destroyed=true;this.emit('closed');}
 }
 const display=value=>({workArea:value,bounds:value}),screen=Object.assign(new EventEmitter(),{getDisplayMatching:b=>display(displays.find(d=>b.x>=d.x&&b.x<d.x+d.width)||displays[0]),getPrimaryDisplay:()=>display(displays[0]),getCursorScreenPoint:()=>({x:-100,y:-100})});
 const electron={BrowserWindow:Window,ipcMain:{handle:(name,fn)=>{handlers[name]=fn;}},screen,clipboard:{}};
 const widgets=[];const widget=options=>{let visible=false;const w={show(){if(options.isActive()&&options.getState()?.skillWidget?.enabled!==false)visible=true;},hide(){visible=false;},publish(){if(!options.isActive())visible=false;},fit(){},destroy(){},reset(){},visible:()=>visible,info:()=>null};widgets.push(w);return w;};
 function load(url){const module={exports:{}};vm.runInNewContext(fs.readFileSync(url,'utf8'),{module,process,Buffer,setTimeout:()=>1,clearTimeout(){},setInterval:()=>({unref(){}}),clearInterval(){},require:name=>name==='electron'?electron:name==='./hex-micro-windows.cjs'?load(new URL('../electron/hex-micro-windows.cjs',import.meta.url)):['./skill-window.cjs','./jungle-window.cjs'].includes(name)?widget:name==='./window-peek.cjs'?options=>{restore=options.onRestore;return {unfold(){},destroy(){},active:()=>false,visible:()=>false,sync(){}};}:name==='./window-resize.cjs'?()=>({cancel(){},active:()=>false}):nativeRequire(name)});return module.exports;}
 const guide=load(file)({root,getState:()=>state,setState:async next=>{state=next;},getModel:()=>({mode,live:{matched:false},champion:{id:'Yasuo'},hexMicroRoutes:[]}),isQuitting:()=>false,showMain(){},diagnostic(){},currentSelection:()=>current,prepareCurrent:prepare,getPreferences:()=>preferences});
 const legacy=()=>windows.find(w=>w.options.webPreferences.preload.endsWith('guide-preload.cjs'));
 const micro=()=>windows.filter(w=>w.options.webPreferences.additionalArguments?.some(a=>a.startsWith('--rift-hex-window=')));
 const call=(w,name,...args)=>handlers[name]({sender:w.webContents,senderFrame:w.webContents.mainFrame},...args);
 return {guide,windows,widgets,legacy,micro,call,state:()=>state,current:value=>{current=value;},restore:()=>restore(),ready:()=>windows.forEach(w=>w.emit('ready-to-show'))};
}

test('reopening the real compact guide restores its saved display and clamps disconnected displays',()=>{
 for(const [saved,displays,x] of [
  [{x:2100,y:100,width:320,height:236},[area,{...area,x:1920}],2100],
  [{x:-1700,y:100,width:320,height:236},[area,{...area,x:-1920}],-1700],
  [{x:2100,y:100,width:320,height:236},[area],bounds=>area.width-bounds.width],
  [undefined,[area],bounds=>area.width-bounds.width-12]
 ]){
  const s=guideOwner({mode:'rift',compactBounds:saved,displays});try{s.guide.show();s.ready();const {bounds}=s.legacy();assert.equal(bounds.x,typeof x==='function'?x(bounds):x);assert.equal(bounds.y,saved?100:56);}finally{s.guide.destroy();}
 }
});

test('Hex manual preview and game suppress the obsolete top-right routes micro window and preserve economy close through reconnect',async()=>{
 const s=guideOwner();try{
  s.guide.show();s.ready();assert.equal(s.legacy(),undefined);assert.equal(s.micro().length,1);
  await s.guide.phase('GameStart',true);s.ready();assert(s.micro().every(w=>w.isVisible()));
  s.current(null);
  await s.guide.phase('Offline',false);s.guide.publish();s.restore();s.ready();assert.equal(s.legacy(),undefined);
  assert(s.micro().every(w=>w.isVisible()),'disconnect during first loading must retain micro windows');
  s.current({id:'Yasuo',mode:'hex'});
  await s.guide.phase('InProgress',true);s.ready();assert.equal(s.micro().length,1);assert(s.micro().every(w=>w.isVisible()));assert.equal(s.legacy(),undefined);
  s.restore();s.ready();assert.equal(s.legacy(),undefined);
  const [economy]=s.micro();
  await s.call(economy,'hex-micro-control','economy','hide');
  s.current(null);
  await s.guide.phase('Offline',false);s.guide.publish();assert(!economy.isVisible());assert.equal(s.legacy(),undefined);
  s.current({id:'Yasuo',mode:'hex'});
  await s.guide.phase('Reconnect',true);assert(!economy.isVisible());
  await s.guide.phase('GameStart',true);await s.guide.phase('InProgress',true);s.ready();assert(!s.guide.isVisible(),'same-game reconnect must preserve manual hide');
 }finally{s.guide.destroy();}
});

test('Hex game exits hide overlays; a subsequent explicit preview works even after EndOfGame',async()=>{
 for(const exit of ['Lobby','ChampSelect','EndOfGame'])for(const clearBeforePublish of [false,true]){
  const s=guideOwner();try{
   await s.guide.phase('InProgress',true);s.ready();assert(s.micro().every(w=>w.isVisible()));
   await s.guide.phase('Offline',false);
   if(clearBeforePublish){s.current(null);s.guide.publish();assert(s.guide.isVisible(),'a failed read cannot confirm game exit');}
   await s.guide.phase(exit,true);s.guide.publish();s.ready();assert(!s.guide.isVisible(),exit);
   s.guide.show();s.ready();assert.equal(s.legacy(),undefined);assert(s.micro().every(w=>w.isVisible()),'an explicit out-of-game preview is still available');
   await s.guide.phase(exit,true);s.guide.publish();assert(s.micro().every(w=>w.isVisible()),'ordinary same-phase polling retains the explicit preview');
   s.guide.toggle();await s.guide.phase(exit,true);s.guide.publish();s.ready();assert(!s.guide.isVisible(),'polling must not reopen a closed preview');
  }finally{s.guide.destroy();}
 }
});

test('a manual Hex reference during an actual Rift game remains compact without reopening Rift windows',async()=>{
 const s=guideOwner();try{
  s.current({id:'Ashe',mode:'rift'});await s.guide.phase('InProgress',true);s.guide.show();s.ready();
  assert.equal(s.legacy(),undefined);assert.equal(s.micro().length,1);assert(s.micro().every(w=>w.isVisible()));
  await s.guide.phase('Offline',false);s.guide.publish();assert.equal(s.legacy(),undefined);assert(s.micro().every(w=>w.isVisible()));
 }finally{s.guide.destroy();}
});

test('Rift economy-only hotkey closes and restores; feature opt-outs restore only existing display intent',async()=>{
 const preferences={guideAutoShow:true,guideEconomy:true,guideEquipment:false,guideSkills:false,guideJungle:false},s=guideOwner({mode:'rift',preferences});try{
  await s.guide.phase('InProgress',true);s.ready();assert.equal(s.micro().length,1);const economy=s.micro()[0];assert(economy.visible);assert.equal(s.legacy(),undefined);
  s.guide.toggle();assert(!economy.visible);for(let i=0;i<4;i++)s.guide.publish();assert(!economy.visible);s.guide.toggle();assert(economy.visible);
  preferences.guideEconomy=false;s.guide.publish();assert(!economy.visible);preferences.guideEconomy=true;s.guide.publish();assert(economy.visible);
  for(const key of ['guideEquipment','guideSkills','guideJungle']){preferences[key]=true;s.guide.publish();s.ready();assert(key==='guideEquipment'?s.legacy().visible:s.widgets[key==='guideSkills'?0:1].visible());preferences[key]=false;s.guide.publish();assert(key==='guideEquipment'?!s.legacy().visible:!s.widgets[key==='guideSkills'?0:1].visible());preferences[key]=true;s.guide.publish();s.ready();assert(key==='guideEquipment'?s.legacy().visible:s.widgets[key==='guideSkills'?0:1].visible());}
  s.call(economy,'hex-micro-control','economy','hide');preferences.guideEconomy=false;s.guide.publish();preferences.guideEconomy=true;s.guide.publish();assert(!economy.visible,'Re-enable must not override the player closing that window');s.guide.toggle();for(let i=0;i<6;i++)s.guide.publish();assert(!s.guide.isVisible());
 }finally{s.guide.destroy();}
});

test('a feature opt-out dismisses visible and delayed native hover cards',async()=>{
 const preferences={},s=setup(preferences);try{
  s.micro.show();s.ready();const p=s.call('economy','hex-micro-bootstrap');await s.call('economy','hex-micro-hover',{...hover,context:p.context});const tip=s.windows[2];assert(tip.visible);
  preferences.guideEconomy=false;s.micro.publish();assert(!tip.visible);assert(!s.windows[0].visible);preferences.guideEconomy=true;s.micro.resume();
  let resolve;s.height(()=>new Promise(r=>{resolve=r;}));const flight=s.call('economy','hex-micro-hover',{...hover,context:p.context});await tick();preferences.guideEconomy=false;s.micro.publish();resolve(70);assert.equal(await flight,false);assert(!tip.visible);
 }finally{s.micro.destroy();}
});

test('closing only Rift equipment keeps economy and cannot restore equipment through readiness or preferences',async()=>{
 const preferences={guideAutoShow:true},s=guideOwner({mode:'rift',preferences});try{
  await s.guide.phase('InProgress',true);s.ready();const gear=s.legacy(),economy=s.micro()[0];assert(gear.visible&&economy.visible);
  await s.call(gear,'guide-control','hide');for(let i=0;i<6;i++)s.guide.publish();assert(!gear.visible);assert(economy.visible);s.ready();assert(!gear.visible);
  preferences.guideEquipment=false;s.guide.publish();preferences.guideEquipment=true;s.guide.publish();s.ready();assert(!gear.visible);assert(economy.visible);
  s.guide.toggle();s.guide.publish();assert(!s.guide.isVisible());
 }finally{s.guide.destroy();}
});

test('automatic game overlays never restore or raise a window on foreground observations',async()=>{
 const s=guideOwner({mode:'rift'});try{
  s.guide.show();s.ready();const w=s.legacy();w.minimized=true;w.hide();
  await s.guide.phase('InProgress',true);s.ready();assert.equal(w.focusable,false);assert.equal(w.restores||0,0);
  const shows=w.shows;for(let i=0;i<12;i++){s.guide.setGameBounds(i%3===0?null:{...area,foreground:i%3===2});await s.guide.phase('InProgress',true);s.guide.publish();}
  assert.equal(w.raises||0,0);assert.equal(w.restores||0,0);assert.equal(w.shows,shows);
  s.guide.toggle();assert(!s.guide.isVisible());for(const phase of ['EndOfGame','None','Lobby','ChampSelect']){await s.guide.phase(phase,true);await s.guide.phase('InProgress',true);s.ready();assert(!s.guide.isVisible(),'same game '+phase+' jitter cannot rearm automatic display');}
  s.guide.show();assert.equal(w.restores,1,'explicit user recovery remains available');
  s.state().match.gameId='2';await s.guide.phase('InProgress',true);assert.equal(w.focusable,false);
 }finally{s.guide.destroy();}
});

test('a failed or delayed automatic preparation cannot loop window displays or override a manual hide',async()=>{
 let release,calls=0;const s=guideOwner({mode:'rift',prepare:async()=>{calls++;return new Promise(r=>{release=r;});}});try{
  const flight=s.guide.phase('InProgress',true);await tick();assert.equal(calls,1);s.guide.toggle();await s.call(s.legacy(),'guide-control','hide');s.guide.toggle();release(true);await flight;s.ready();assert(!s.guide.isVisible());
  for(let i=0;i<10;i++)await s.guide.phase('InProgress',true);assert.equal(calls,1);assert(s.windows.every(w=>!(w.raises||w.restores)));
 }finally{s.guide.destroy();}
});
