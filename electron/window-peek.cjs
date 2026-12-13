const path=require('node:path');
const {pathToFileURL}=require('node:url');
const tabs=new Map();let registered=false;
const TAB_WIDTH=28,TAB_HEIGHT=64,TAB_GAP=8;
module.exports=function createWindowPeek({root,getWindow,getArea,title,onRestore,getPresentation=()=>undefined,level='floating'}){
 const {BrowserWindow,ipcMain}=require('electron');let tab=null,folded=false,shown=false,side='right',releaseTimer=null,shapeKey='',payloadKey='';
 if(!registered){registered=true;ipcMain.handle('peek-control',(event,action)=>{const item=tabs.get(event.sender.id);if(!item||event.senderFrame!==event.sender.mainFrame)throw Error('不允许此操作');if(action==='bootstrap')return item.payload();if(action==='restore')return item.restore();throw Error('收起按钮操作不正确');});}
 function payload(){
  const presentation=getPresentation();
  return presentation?{title,side,presentation:{theme:presentation.theme,textScale:presentation.textScale}}:{title,side};
 }
 function refreshPresentation(){
  if(!tab||tab.isDestroyed())return;
  const value=payload(),key=JSON.stringify(value);
  if(key===payloadKey)return;
  payloadKey=key;
  tab.webContents.send('peek-update',value);
 }
 function place(){if(!tab||tab.isDestroyed())return;const area=getArea(),b=getWindow()?.getBounds()||area;side=b.x+b.width/2<area.x+area.width/2?'left':'right';
  // Windows can enforce a native minimum wider than the requested 28 DIP.
  // Position the actual window, so its restore button stays inside the screen.
  const measured=tab.getBounds(),width=Math.min(area.width,Math.max(TAB_WIDTH,measured.width)),height=Math.min(TAB_HEIGHT,area.height);
  const x=side==='left'?area.x:area.x+area.width-width;
  const preferredY=Math.max(area.y,Math.min(b.y,area.y+area.height-height));
  const occupied=[...tabs.values()].filter(item=>item.tab!==tab&&item.tab.isVisible()).map(item=>item.tab.getBounds())
   .filter(other=>x<other.x+other.width&&other.x<x+width);
  const candidates=[preferredY,...occupied.flatMap(other=>[other.y+other.height+TAB_GAP,other.y-height-TAB_GAP])];
  const y=candidates.filter(top=>top>=area.y&&top+height<=area.y+area.height)
   .sort((a,b)=>Math.abs(a-preferredY)-Math.abs(b-preferredY)||b-a)
   .find(top=>occupied.every(other=>top>=other.y+other.height+TAB_GAP||top+height+TAB_GAP<=other.y))??preferredY;
  const next={x,y,width,height};if(['x','y','width','height'].some(k=>Math.abs(measured[k]-next[k])>2))tab.setBounds(next);
  const actual=tab.getBounds(),wingWidth=Math.min(TAB_WIDTH,actual.width);
  const left=side==='left'?0:actual.width-wingWidth,key=[left,wingWidth,actual.height].join('/');
  if(tab.setShape&&key!==shapeKey){
   tab.setShape([{x:left,y:0,width:wingWidth,height:actual.height}]);
   shapeKey=key;
  }
  refreshPresentation();
 }
 function create(){const created=new BrowserWindow({width:TAB_WIDTH,height:TAB_HEIGHT,frame:false,transparent:true,resizable:false,focusable:false,show:false,skipTaskbar:true,alwaysOnTop:true,title:'开黑搭子 · 展开'+title,backgroundColor:'#00000000',webPreferences:{preload:path.join(root,'electron/peek-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});tab=created;shapeKey='';payloadKey='';
  created.setAlwaysOnTop(true,level);tabs.set(created.webContents.id,{tab:created,payload,restore});created.webContents.setWindowOpenHandler(()=>({action:'deny'}));created.webContents.on('will-navigate',(event,url)=>{if(url!==pathToFileURL(path.join(root,'src/peek.html')).href)event.preventDefault();});
  created.once('ready-to-show',()=>{if(tab!==created||created.isDestroyed())return;place();if(folded&&shown)created.showInactive();});const id=created.webContents.id;created.on('closed',()=>{tabs.delete(id);if(tab===created)tab=null;});created.loadFile(path.join(root,'src/peek.html'));
 }
 function cancelRelease(){clearTimeout(releaseTimer);releaseTimer=null;}
 function fold(){if(!getWindow())return;cancelRelease();folded=true;shown=true;getWindow().hide();if(!tab)create();else{place();tab.showInactive();}}
 function sync(visible=true,onTop=true){if(!folded)return;shown=visible;if(!tab)return;place();if(tab.isAlwaysOnTop()!==onTop)tab.setAlwaysOnTop(onTop,level);if(visible&&!tab.isVisible())tab.showInactive();else if(!visible&&tab.isVisible())tab.hide();}
 function unfold(){folded=false;shown=false;tab?.hide();if(tab&&!releaseTimer){const idle=tab;
  // Let the restore IPC finish before releasing its sender. Repeated show/sync
  // calls must not postpone cleanup; a quick fold can still reuse this tab.
  releaseTimer=setTimeout(()=>{releaseTimer=null;if(!folded&&tab===idle){tab=null;if(!idle.isDestroyed())idle.destroy();}},250);releaseTimer.unref?.();}}
 function restore(){unfold();onRestore();return true;}
 const info=()=>folded&&tab&&!tab.isDestroyed()?{bounds:tab.getBounds(),visible:tab.isVisible(),layout:'edge'}:null;
 return {fold,sync,unfold,refreshPresentation,active:()=>folded,visible:()=>folded&&shown,info,destroy:()=>{cancelRelease();folded=false;shown=false;const closing=tab;tab=null;closing?.destroy();}};
};
