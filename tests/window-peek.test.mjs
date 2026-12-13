import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
const nativeRequire=createRequire(import.meta.url);
function fixture({lateClose=false,nativeWidth=0,right=false}={}){
 const windows=[],handlers=new Map(),timers=new Map();let next=1,restored=0,presentation,ownerX=right?1400:400,ownerOffsetY=0;
 class Window extends EventEmitter{
  constructor(options){super();this.bounds={x:0,y:0,...options,width:Math.max(options.width,nativeWidth)};this.destroyed=false;this.visible=false;this.sent=[];this.moves=0;this.webContents=new EventEmitter();Object.assign(this.webContents,{id:next++,mainFrame:{},setWindowOpenHandler(){},send:(channel,payload)=>{this.sent.push(this.lastSent={channel,payload});}});windows.push(this);}
  loadFile(){} isDestroyed(){return this.destroyed;}getBounds(){return this.bounds;}setBounds(value){this.bounds={...value,width:Math.max(value.width,nativeWidth)};this.moves++;}setShape(shape){this.shape=structuredClone(shape);}isVisible(){return this.visible;}showInactive(){this.visible=true;}hide(){this.visible=false;}isAlwaysOnTop(){return true;}setAlwaysOnTop(){}
  destroy(){this.destroyed=true;this.visible=false;if(!lateClose)this.emit('closed');}
 }
 const module={exports:{}};
 vm.runInNewContext(fs.readFileSync(new URL('../electron/window-peek.cjs',import.meta.url),'utf8'),{module,require:name=>name==='electron'?{BrowserWindow:Window,ipcMain:{handle:(name,handler)=>handlers.set(name,handler)}}:nativeRequire(name),setTimeout:fn=>{const timer={unref(){}};timers.set(timer,fn);return timer;},clearTimeout:timer=>timers.delete(timer)});
 const create=(y=40)=>module.exports({root:'D:/fixture',getWindow:()=>({hide(){},getBounds:()=>({x:ownerX,y:y+ownerOffsetY,width:440,height:800})}),getArea:()=>({x:0,y:0,width:1920,height:1080}),title:'选人侧栏',onRestore:()=>restored++,getPresentation:()=>presentation});
 const peek=create();
 const invoke=(window,action,frame=window.webContents.mainFrame)=>handlers.get('peek-control')({sender:window.webContents,senderFrame:frame},action);
 return {peek,create,windows,timers,invoke,restored:()=>restored,setPresentation:value=>{presentation=value;},moveOwner:(x,y)=>{ownerX=x;ownerOffsetY=y;},flush(){for(const [timer,fn] of [...timers]){timers.delete(timer);fn();}}};
}
test('restoring a fold tab releases its renderer without extending the restore IPC or postponing release on repeated show',()=>{
 const f=fixture();f.peek.fold();const tab=f.windows[0];tab.emit('ready-to-show');assert(tab.isVisible());
 assert.throws(()=>f.invoke(tab,'restore',{}),/不允许/);assert(f.peek.active());
 assert.equal(f.invoke(tab,'restore'),true);assert.equal(f.restored(),1);assert(!f.peek.active());assert(!tab.isVisible());assert(!tab.isDestroyed());
 const timer=[...f.timers.keys()][0];f.peek.unfold();assert.equal(f.timers.size,1);assert.equal([...f.timers.keys()][0],timer);
 f.flush();assert(tab.isDestroyed());assert.throws(()=>f.invoke(tab,'bootstrap'),/不允许/);
 f.peek.fold();assert.equal(f.windows.length,2);assert(!f.windows[1].isDestroyed());f.peek.destroy();assert(f.windows[1].isDestroyed());
});
test('folding again during release grace keeps the active tab and late close callbacks cannot discard its replacement',()=>{
 const f=fixture({lateClose:true});f.peek.fold();const old=f.windows[0];f.peek.unfold();f.peek.fold();f.flush();assert(!old.isDestroyed());assert.equal(f.windows.length,1);
 f.peek.unfold();f.flush();assert(old.isDestroyed());f.peek.fold();const replacement=f.windows[1];old.emit('closed');old.emit('ready-to-show');
 f.peek.fold();assert.equal(f.windows.length,2);assert(!replacement.isDestroyed());assert.throws(()=>f.invoke(old,'bootstrap'),/不允许/);
 f.peek.destroy();f.flush();assert(replacement.isDestroyed());
});

test('native minimum tab widths stay wholly inside the work area at the right edge',()=>{
 for(const nativeWidth of [56,45]){
  const f=fixture({nativeWidth,right:true});f.peek.fold();const tab=f.windows[0];tab.emit('ready-to-show');
  assert.equal(tab.getBounds().width,nativeWidth);assert.equal(tab.getBounds().x+tab.getBounds().width,1920);assert(tab.isVisible());
  assert.deepEqual(tab.shape,[{x:nativeWidth-28,y:0,width:28,height:64}]);
  f.peek.sync();assert.equal(tab.getBounds().x+tab.getBounds().width,1920);assert.equal(f.invoke(tab,'restore'),true);assert.equal(f.restored(),1);
 }
});

test('left-edge wings stay 28 DIP wide and several folds stack above a bottom-corner owner',()=>{
 const f=fixture({nativeWidth:56}),peeks=Array.from({length:4},()=>f.create(1050));
 for(const peek of peeks){peek.fold();f.windows.at(-1).emit('ready-to-show');}
 const slots=f.windows.map(tab=>tab.getBounds().y).sort((a,b)=>a-b);
 assert.equal(slots.at(-1),1016);
 for(let i=1;i<slots.length;i++)assert.ok(slots[i]-slots[i-1]>=72);
 for(const [i,tab] of f.windows.entries()){
  assert.deepEqual(tab.shape,[{x:0,y:0,width:28,height:64}]);
  assert.equal(f.invoke(tab,'restore'),true);peeks[i].destroy();
 }
});

test('fold tab bootstraps the current appearance and refreshes it without moving the window',()=>{
 const f=fixture({right:true});
 f.setPresentation({theme:'hextech',textScale:1,guideModules:['purchase']});
 f.peek.fold();const tab=f.windows[0];tab.emit('ready-to-show');
 const initial=structuredClone(f.invoke(tab,'bootstrap'));
 assert.deepEqual(initial,{title:'选人侧栏',side:'right',presentation:{theme:'hextech',textScale:1}});
 const bounds=tab.getBounds();
 f.setPresentation({theme:'daylight',textScale:1.25});
 f.peek.refreshPresentation();
 assert.deepEqual(structuredClone(tab.lastSent),{channel:'peek-update',payload:{...initial,presentation:{theme:'daylight',textScale:1.25}}});
 assert.equal(tab.getBounds(),bounds);
 assert(tab.isVisible());
 f.peek.destroy();
});

test('fold tab ignores duplicate payloads and up to two DIP of rounding drift',()=>{
 const f=fixture();f.setPresentation({theme:'hextech',textScale:1});
 f.peek.fold();const tab=f.windows[0];tab.emit('ready-to-show');
 assert.equal(tab.sent.length,1);const moves=tab.moves;
 for(const offset of [1,-1,2,-2,0]){
  f.moveOwner(400,offset);f.peek.sync();f.peek.refreshPresentation();
 }
 assert.equal(tab.moves,moves);assert.equal(tab.sent.length,1);

 f.moveOwner(400,3);f.peek.sync();assert.equal(tab.getBounds().y,43);assert.equal(tab.moves,moves+1);assert.equal(tab.sent.length,1);
 f.setPresentation({theme:'hextech',textScale:1.25});f.peek.refreshPresentation();f.peek.sync();
 assert.equal(tab.sent.length,2);assert.equal(tab.lastSent.payload.presentation.textScale,1.25);
 f.moveOwner(1400,3);f.peek.sync();assert.equal(tab.sent.length,3);assert.equal(tab.lastSent.payload.side,'right');

 f.peek.destroy();f.peek.fold();const replacement=f.windows[1];replacement.emit('ready-to-show');
 assert.equal(replacement.sent.length,1);assert.equal(replacement.lastSent.payload.side,'right');f.peek.destroy();
});

test('the native titles render distinct wing icons and retain the full restore target',async()=>{
 const label={},attrs={},icon={setAttribute:(name,value)=>{attrs[name]=value;}},button={
  dataset:{},querySelector:selector=>selector==='path'?icon:label,
  setAttribute:(name,value)=>{attrs[name]=value;},addEventListener(_name,handler){this.click=handler;}
 };
 let update,restored=0;
 const window={windowPeek:{
  bootstrap:async()=>({title:'完整助手',side:'right'}),onUpdate:handler=>{update=handler;},
  restore:async()=>{restored++;}
 }};
 const document={getElementById:id=>id==='restore'?button:null,body:{dataset:{}}};
 const source=fs.readFileSync(new URL('../src/peek.mjs',import.meta.url),'utf8').replace(/^import .+$/m,'');
 await vm.runInNewContext('(async()=>{'+source+'})()',{document,window});
 const paths=new Set();
 for(const [title,kind,short] of [
  ['本局指引','gear','装备'],['野区规划','jungle','野区'],['双方经济','economy','经济'],
  ['选人侧栏','sidebar','侧栏'],['海克斯配置','hex','助手'],['加点提示','skill','加点'],['完整助手','assistant','助手']
 ]){
  update({title,side:'left'});paths.add(attrs.d);
  assert.equal(button.dataset.kind,kind);assert.equal(label.textContent,short);assert.equal(attrs['aria-label'],'展开'+title);
 }
 assert.equal(paths.size,7);assert.equal(document.body.dataset.side,'left');
 update({title:'未知窗口',side:'right'});assert.equal(label.textContent,'助手');
 await button.click();assert.equal(restored,1);
});
