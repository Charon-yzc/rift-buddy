const path=require('node:path');const {pathToFileURL}=require('node:url');
const {skillWidgetPlacement,skillWidgetOffset,guideWindowLimits}=require('../src/core/guide-placement.mjs');
module.exports=function createSkillWindow({root,getState,setState,getPayload,getPresentation=()=>getPayload()?.presentation,getArea,getGameBounds,getScale,isQuitting,onChange,diagnostic,isActive=()=>getState()?.selection?.mode!=='hex',idleReleaseMs=45000}){
 const {BrowserWindow,ipcMain}=require('electron');let win=null,moving=false,timer,releaseTimer=null,last='',requested=false,placed=null;
 let shape=null,lastOpacity=-1,skillPageUrl=null;
 const cancelRelease=()=>{clearTimeout(releaseTimer);releaseTimer=null;};
 function scheduleRelease(){
  if(!(idleReleaseMs>0)||releaseTimer||!win||win.isDestroyed()||requested||peek.active())return;
  const idle=win;
  releaseTimer=setTimeout(()=>{
   releaseTimer=null;
   if(!requested&&!peek.active()&&win===idle){
    clearTimeout(timer);timer=null;resize.cancel();
    win=null;placed=null;shape=null;last='';lastOpacity=-1;
    if(!idle.isDestroyed())idle.destroy();
   }
  },idleReleaseMs);
  releaseTimer.unref?.();
 }
 const peek=require('./window-peek.cjs')({root,getWindow:()=>win,getArea,getPresentation,title:'加点提示',onRestore:()=>show()});
 const resize=require('./window-resize.cjs')({getWindow:()=>win,getArea,getLimits:area=>guideWindowLimits('skill',area,getScale()),onStart:()=>clearTimeout(timer),onEnd:remember});
 async function remember(){clearTimeout(timer);timer=null;if(!win||win.isDestroyed()||!getState())return;const state=getState(),b=win.getBounds();try{await setState({...state,skillWidget:{...state.skillWidget,offset:skillWidgetOffset(b,getArea(),getGameBounds()),size:{width:b.width,height:b.height}}},state);onChange();}catch(error){diagnostic('skill placement not saved '+error.message);}}
 const visible=()=>!!win&&!win.isDestroyed()&&(win.isVisible()||peek.visible());
 function applyShape(bounds,barHeight){
  const {x,y,width}=bounds,height=Math.min(bounds.height,barHeight);
  if(shape?.width===width&&shape.height===height&&shape.x===x&&shape.y===y)return;
  win.setShape?.([{x:0,y:0,width,height}]);
  shape={x,y,width,height};
 }
 function fit(){
  if(!win||win.isDestroyed())return;
  const current=win.getBounds(),area=getArea(),scale=getScale();
  if(timer||resize.active()){applyShape(current,guideWindowLimits('skill',area,scale).minHeight);return;}
  const next=skillWidgetPlacement(getState()?.skillWidget?.offset,area,getGameBounds(),scale,getState()?.skillWidget?.size);
  const same=(a,b)=>a.width===b.width&&a.height===b.height&&Math.abs(a.x-b.x)<=2&&Math.abs(a.y-b.y)<=2;
  // Windows can clamp a transparent native window to 64px. Clip its visible
  // and input region to one line, and retain the applied bounds so polls do
  // not repeatedly resize that unavoidable native backing window.
  if(placed&&same(next,placed.requested)&&same(current,placed.actual))return;
  moving=true;
  if(!same(current,next))win.setBounds(next);
  const actual=win.getBounds();
  applyShape(actual,next.height);placed={requested:next,actual};moving=false;
 }
 function publish(value=getPayload()){if(!isActive()){hide();return;}if(peek.active()){peek.sync(true);return;}if(!win||win.isDestroyed())return;const nextOpacity=getState()?.opacity||1;if(nextOpacity!==lastOpacity){lastOpacity=nextOpacity;win.setOpacity(nextOpacity);}const payload={model:value.model,presentation:value.presentation,referenceRevision:value.referenceRevision},key=JSON.stringify(payload);if(key!==last){last=key;win.webContents.send('skill-update',payload);}fit();}
 function hide(){peek.unfold();resize.cancel();requested=false;if(win&&!win.isDestroyed()){if(win.isFocusable?.())win.setFocusable(false);win.hide();}scheduleRelease();}
 function create(){cancelRelease();const bounds=skillWidgetPlacement(getState()?.skillWidget?.offset,getArea(),getGameBounds(),getScale(),getState()?.skillWidget?.size);
  win=new BrowserWindow({...bounds,frame:false,show:false,alwaysOnTop:true,skipTaskbar:true,focusable:false,resizable:false,transparent:true,backgroundColor:'#00000000',title:'开黑搭子 · 加点',icon:path.join(root,'assets/icon.png'),webPreferences:{preload:path.join(root,'electron/skill-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  fit();
  win.setAlwaysOnTop(true,'screen-saver');lastOpacity=getState()?.opacity||1;win.setOpacity(lastOpacity);win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',(event,url)=>{skillPageUrl??=pathToFileURL(path.join(root,'src/skill.html')).href;if(url!==skillPageUrl)event.preventDefault();});
  const created=win;
  win.once('ready-to-show',()=>{if(win!==created||created.isDestroyed())return;if(requested&&isActive())created.showInactive();publish();});
  win.on('blur',()=>{if(win===created&&!created.isDestroyed()&&created.isFocusable())created.setFocusable(false);});
  win.on('resize',()=>{if(!moving&&win===created&&!created.isDestroyed())applyShape(created.getBounds(),guideWindowLimits('skill',getArea(),getScale()).minHeight);});
  win.on('move',()=>{if(moving||resize.active())return;clearTimeout(timer);timer=setTimeout(remember,350);});
  win.on('close',event=>{if(!isQuitting()){event.preventDefault();close().catch(error=>diagnostic('skill close failed '+error.message));}});
  win.on('closed',()=>{if(win!==created)return;cancelRelease();peek.destroy();resize.cancel();clearTimeout(timer);timer=null;win=null;placed=null;shape=null;last='';lastOpacity=-1;});win.loadFile(path.join(root,'src/skill.html'));
 }
 async function close(){const state=getState();if(state)await setState({...state,skillWidget:{...state.skillWidget,enabled:false}},state);hide();onChange();}
 function show(){if(!isActive()||!getState()||getState().skillWidget?.enabled===false)return;cancelRelease();peek.unfold();requested=true;if(!win||win.isDestroyed())create();else{fit();win.showInactive();publish();}}
 // Guide's explicit keyboard action is the only way to activate this overlay.
 function activate(){
  if(!isActive()||getState()?.skillWidget?.enabled===false||peek.active()||!win||win.isDestroyed()||!win.isVisible())return false;
  win.setFocusable(true);win.focus();return true;
 }
 function guard(name,handler){ipcMain.handle(name,(event,...args)=>{if(!win||event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame)throw Error('不允许此操作');return handler(...args);});}
 guard('skill-bootstrap',getPayload);guard('skill-control',async(action,value)=>{if(!isActive())throw Error('当前模式不使用此窗口');if(action==='fold'){resize.cancel();peek.fold();return true;}if(['resize-start','resize','resize-end','resize-key'].includes(action))return resize.control(action,value);if(action==='hide'){await close();return true;}if(action==='details')throw Error('详情窗口已移除');throw Error('不支持此操作');});
 return {show,activate,hide,fit,reset:()=>{peek.unfold();resize.cancel();clearTimeout(timer);timer=null;fit();},publish,visible,destroy:()=>{cancelRelease();peek.destroy();resize.cancel();clearTimeout(timer);if(win&&!win.isDestroyed())win.destroy();win=null;placed=null;shape=null;last='';lastOpacity=-1;for(const name of ['skill-bootstrap','skill-control'])ipcMain.removeHandler?.(name);},info:()=>win&&!win.isDestroyed()?{bounds:win.getBounds(),visible:win.isVisible(),enabled:getState()?.skillWidget?.enabled!==false}:null};
};
