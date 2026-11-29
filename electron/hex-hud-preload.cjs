const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('hexHud',{
 bootstrap:()=>ipcRenderer.invoke('hex-hud-bootstrap'),
 onUpdate:fn=>{const h=(_,v)=>fn(v);ipcRenderer.on('hex-hud-update',h);return ()=>ipcRenderer.removeListener('hex-hud-update',h);},
});
