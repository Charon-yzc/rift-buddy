import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {guideRenderContext} from '../src/guide-render-context.mjs';
import {escape as e} from '../src/ui.mjs';
import {holdRenderDuringPointer} from '../src/pointer-render.mjs';
import {skillSummary} from '../src/core/skill-summary.mjs';

const source=file=>readFileSync(new URL(file,import.meta.url),'utf8');
const require=createRequire(import.meta.url);

test('skill native shape follows the one-line viewport and resize without activating the game overlay',()=>{
 const area={x:0,y:0,width:1280,height:720};
 let scale=1,folded=false,win;
 class Window extends EventEmitter{
  constructor({x,y,width,height,focusable}){
   super();win=this;
   this.place({x,y,width,height});
   this.focusable=focusable;this.visible=false;this.moves=0;this.activations=0;
   this.webContents=Object.assign(new EventEmitter(),{setWindowOpenHandler(){},send(){}});
  }
  place(bounds){this.bounds={...bounds,height:Math.max(64,bounds.height)};}
  setBounds(bounds){this.place(bounds);this.moves++;this.emit('resize');}
  getBounds(){return this.bounds;}
  setShape(rects){this.regions=structuredClone(rects);}
  isDestroyed(){return false;}
  isVisible(){return this.visible;}
  isFocusable(){return this.focusable;}
  setFocusable(value){this.focusable=value;}
  focus(){assert(this.focusable);this.activations++;}
  showInactive(){this.visible=true;}
  hide(){this.visible=false;}
  setAlwaysOnTop(){}
  setOpacity(){}
  loadFile(){}
  destroy(){}
 }
 const peek={unfold:()=>{folded=false;},active:()=>folded,visible:()=>folded,sync(){},destroy(){}};
 const resize={active:()=>false,cancel(){}};
 const module={exports:{}};
 vm.runInNewContext(source('../electron/skill-window.cjs'),{module,setTimeout,clearTimeout,require:name=>{
  if(name==='electron')return {BrowserWindow:Window,ipcMain:{handle(){}}};
  if(name==='./window-peek.cjs')return ()=>peek;
  if(name==='./window-resize.cjs')return ()=>resize;
  return require(name);
 }});
 const skill=module.exports({root:fileURLToPath(new URL('..',import.meta.url)),getState:()=>({skillWidget:{size:{width:286,height:160}}}),getPayload:()=>({model:{},presentation:{textScale:scale}}),getArea:()=>area,getGameBounds:()=>area,getScale:()=>scale,isQuitting:()=>false,onChange(){},diagnostic(){}});
 skill.show();
 assert.equal(skill.activate(),false,'Loading native windows cannot receive keyboard focus');
 win.emit('ready-to-show');
 assert.equal(win.isFocusable(),false);
 assert.equal(win.activations,0);
 assert.equal(win.getBounds().height,64);
 assert.deepEqual(win.regions,[{x:0,y:0,width:464,height:34}]);
 const moves=win.moves;
 skill.fit();skill.fit();
 assert.equal(win.moves,moves,'A stable Windows native floor needs no repeated resize');
 scale=1.25;skill.publish();
 assert.deepEqual(win.regions,[{x:0,y:0,width:580,height:43}]);
 win.setBounds({...win.getBounds(),width:590});
 assert.deepEqual(win.regions,[{x:0,y:0,width:590,height:43}]);
 assert(skill.activate());
 assert.equal(win.isFocusable(),true);
 assert.equal(win.activations,1);
 win.emit('blur');
 assert.equal(win.isFocusable(),false);
 folded=true;
 assert.equal(skill.activate(),false,'A folded widget may only be restored through its edge control');
 skill.hide();
 assert.equal(skill.activate(),false);
 skill.destroy();
});

test('skill renderer exposes ordered keycaps, level and full priority, switches to attributes, and focuses its toolbar',async()=>{
 let html='',update,focus,focused=0;
 const document={activeElement:null,defaultView:{addEventListener:(type,fn)=>{if(type==='focus')focus=fn;}},getElementById:()=>root,addEventListener(){}};
 const fold={dataset:{action:'fold'},focus(){document.activeElement=fold;focused++;}};
 const root={get innerHTML(){return html;},set innerHTML(value){html=value;document.activeElement=null;},addEventListener(){},contains:el=>el===fold,querySelector:()=>fold};
 const model={priority:'EQW',first:'QEW',nextSkill:'E',live:{matched:true,level:4},skillAdvice:{reason:'当前可以升级 E'}};
 const api={onUpdate:fn=>{update=fn;},bootstrap:async()=>({model})};
 await vm.runInNewContext(`(async()=>{${source('../src/skill.mjs').replace(/^import .*;\r?\n/gm,'')}\n})()`,{
  document,window:{skillWidget:api},setTimeout,clearTimeout,e,skillSummary,guideRenderContext,holdRenderDuringPointer,
  applyPresentation(){},installWindowResize(){},windowResizeGrip:'',
 });
 assert.deepEqual([...html.matchAll(/<kbd[^>]*>([QWER])<\/kbd>/g)].map(match=>match[1]),['Q','W','E','R']);
 assert.match(html,/skill-keycap is-next">E<\/kbd>/);
 assert.match(html,/4级点 <strong>E<\/strong> · 主 E › Q › W/);
 assert.match(html,/前三级 Q → E → W/);
 focus();
 assert.equal(focused,1);
 update({model:{...model,nextSkill:null,live:{...model.live,level:5}}});
 assert.equal(focused,2,'A live recommendation refresh restores keyboard focus to the same control');
 assert.doesNotMatch(html,/skill-keycap is-next/);
 assert.match(html,/5级 Q→E→W · 主 E › Q › W/);
 update({model:{version:'16.22.1',attributePlan:{priority:['攻击力','穿甲','攻速'],patch:'16.20'}}});
 assert.match(html,/属性优先.*攻击力›穿甲›攻速 · 16\.20旧/);
 assert.doesNotMatch(html,/<kbd/);
});
