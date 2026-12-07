const path=require('node:path');const {pathToFileURL}=require('node:url');
const {jungleWidgetPlacement,jungleWidgetOffset,guideWindowLimits}=require('../src/core/guide-placement.mjs');
const {guideRenderContext}=require('../src/guide-render-context.mjs');
module.exports=function createJungleWindow({root,getState,setState,getPayload,getPresentation=()=>getPayload()?.presentation,getArea,getGameBounds,getScale,isQuitting,onChange,diagnostic,isActive=()=>getState()?.selection?.mode!=='hex',idleReleaseMs=45000}){
 const {BrowserWindow,ipcMain}=require('electron');let win=null,moving=false,timer,releaseTimer=null,last='',requested=false,lastOpacity=-1,junglePageUrl=null;
 const cancelRelease=()=>{clearTimeout(releaseTimer);releaseTimer=null;};
 function scheduleRelease({allowRequested=false}={}){
  if(!(idleReleaseMs>0)||releaseTimer||!win||win.isDestroyed()||peek.active()||(!allowRequested&&requested))return;
  const idle=win;
  releaseTimer=setTimeout(()=>{
   releaseTimer=null;
   const disabled=!getState()||getState().jungleWidget?.enabled===false;
   const canRelease=!peek.active()&&win===idle&&(!requested||disabled||!eligible(getPayload()));
   if(canRelease){
    clearTimeout(timer);timer=null;resize.cancel();
    win=null;last='';lastOpacity=-1;
    if(!idle.isDestroyed())idle.destroy();
   }
  },idleReleaseMs);
  releaseTimer.unref?.();
 }
 const peek=require('./window-peek.cjs')({root,getWindow:()=>win,getArea,getPresentation,title:'野区规划',onRestore:()=>show()});
 const resize=require('./window-resize.cjs')({getWindow:()=>win,getArea,getLimits:area=>guideWindowLimits('jungle',area,getScale()),onStart:()=>clearTimeout(timer),onEnd:remember});
 async function remember(){clearTimeout(timer);timer=null;if(!win||win.isDestroyed()||!getState())return;const state=getState(),b=win.getBounds();try{await setState({...state,jungleWidget:{...state.jungleWidget,offset:jungleWidgetOffset(b,getArea(),getGameBounds()),size:{width:b.width,height:b.height}}},state);onChange();}catch(error){diagnostic('jungle placement not saved '+error.message);}}
 const visible=()=>!!win&&!win.isDestroyed()&&(win.isVisible()||peek.visible());
 function fit(){if(!win||win.isDestroyed()||timer||resize.active())return;const current=win.getBounds(),next=jungleWidgetPlacement(getState()?.jungleWidget?.offset,getArea(),getGameBounds(),getScale(),getState()?.jungleWidget?.size);if(['x','y','width','height'].every(k=>Math.abs(current[k]-next[k])<=2))return;moving=true;win.setBounds(next);moving=false;}
 function publish(value=getPayload()){if(!isActive()){hide();return;}if(peek.active()){peek.sync(true);if(!eligible(value)||getState()?.jungleWidget?.enabled===false)peek.sync(false);return;}if(!eligible(value)||getState()?.jungleWidget?.enabled===false){if(win&&!win.isDestroyed())win.hide();scheduleRelease({allowRequested:true});return;}if(requested&&(!win||win.isDestroyed()))show();if(!win||win.isDestroyed())return;cancelRelease();if(requested&&!win.isVisible())win.showInactive();const nextOpacity=getState()?.opacity||1;if(nextOpacity!==lastOpacity){lastOpacity=nextOpacity;win.setOpacity(nextOpacity);}const m=value.model,payload={jungle:m.jungle,level:m.live?.level,time:m.live?.gameTime,objectives:m.objectives,presentation:value.presentation,interactionContext:guideRenderContext(value)},key=JSON.stringify(payload);if(key!==last){last=key;win.webContents.send('jungle-update',payload);}fit();}
 function hide(){peek.unfold();resize.cancel();requested=false;if(win&&!win.isDestroyed())win.hide();scheduleRelease();}
 function create(){cancelRelease();const bounds=jungleWidgetPlacement(getState()?.jungleWidget?.offset,getArea(),getGameBounds(),getScale(),getState()?.jungleWidget?.size);
  win=new BrowserWindow({...bounds,frame:false,show:false,alwaysOnTop:true,skipTaskbar:true,focusable:false,resizable:false,transparent:true,backgroundColor:'#00000000',title:'开黑搭子 · 野区规划',icon:path.join(root,'assets/icon.png'),webPreferences:{preload:path.join(root,'electron/jungle-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  win.setAlwaysOnTop(true,'screen-saver');lastOpacity=getState()?.opacity||1;win.setOpacity(lastOpacity);win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',(event,url)=>{junglePageUrl??=pathToFileURL(path.join(root,'src/jungle.html')).href;if(url!==junglePageUrl)event.preventDefault();});
  const created=win;
  win.once('ready-to-show',()=>{if(win!==created||created.isDestroyed())return;if(requested&&isActive())created.showInactive();publish();});
  win.on('move',()=>{if(moving||resize.active())return;clearTimeout(timer);timer=setTimeout(remember,350);});
  win.on('close',event=>{if(!isQuitting()){event.preventDefault();close().catch(error=>diagnostic('jungle close failed '+error.message));}});
  win.on('closed',()=>{if(win!==created)return;cancelRelease();peek.destroy();resize.cancel();clearTimeout(timer);timer=null;win=null;last='';lastOpacity=-1;});win.loadFile(path.join(root,'src/jungle.html'));
 }
 async function close(){const state=getState();if(state)await setState({...state,jungleWidget:{...state.jungleWidget,enabled:false}},state);hide();onChange();}
 const eligible=value=>!!value?.model?.jungle&&!['champion','mode','role','combo'].includes(value.model.live?.kind)&&(['InProgress','Reconnect'].includes(value.phase)||value.model.live?.matched===true);
 function show(){if(!isActive()||!getState()||getState().jungleWidget?.enabled===false)return;peek.unfold();requested=true;if(!eligible(getPayload())){scheduleRelease({allowRequested:true});return;}cancelRelease();if(!win||win.isDestroyed())create();else{fit();win.showInactive();publish();}}
 function guard(name,handler){ipcMain.handle(name,(event,...args)=>{if(!win||event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame)throw Error('不允许此操作');return handler(...args);});}
 guard('jungle-bootstrap',getPayload);guard('jungle-control',async(action,value)=>{if(!isActive())throw Error('当前模式不使用此窗口');if(action==='fold'){resize.cancel();peek.fold();return true;}if(['resize-start','resize','resize-end','resize-key'].includes(action))return resize.control(action,value);
  if(action==='hide'){await close();return true;}if(action==='details')throw Error('详情窗口已移除');
  if(action==='note'){
   const m=getPayload()?.model,current=getState();if(!m?.jungle||!current)throw Error('当前不是峡谷打野指引');
   if(typeof value!=='string'||value.length>100||!(['situation:invaded','situation:recalled','situation:no-window','start:red','start:blue','half:red','half:blue','stage:opening','stage:rotation','resume'].includes(value)||/^(?:step:[A-Za-z][A-Za-z0-9-]{1,79}\.(?:\d{1,2}|reset)|adopt:[A-Za-z][A-Za-z0-9-]{1,79})$/.test(value)))throw Error('野区标记不正确');
   const [field,choice]=value.split(':'),{changeJungleNotes}=require(path.join(root,'src/core/jungle-guidance.mjs'));
   await setState({...current,jungleNotes:changeJungleNotes(current.jungleNotes,field,choice,m.live?.matched?m.live.gameTime:null,m.jungle.route)},current);onChange();return true;
  }throw Error('不支持此操作');
 });
 return {show,hide,fit,reset:()=>{peek.unfold();resize.cancel();clearTimeout(timer);timer=null;fit();},publish,visible,destroy:()=>{cancelRelease();peek.destroy();resize.cancel();clearTimeout(timer);if(win&&!win.isDestroyed())win.destroy();win=null;last='';lastOpacity=-1;for(const name of ['jungle-bootstrap','jungle-control'])ipcMain.removeHandler?.(name);},info:()=>win&&!win.isDestroyed()?{bounds:win.getBounds(),visible:win.isVisible(),enabled:getState()?.jungleWidget?.enabled!==false}:null};
};
