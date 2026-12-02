const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('hexHud',Object.freeze({
 bootstrap:()=>ipcRenderer.invoke('hex-hud-bootstrap'),
 remove:id=>ipcRenderer.invoke('hex-hud-remove',id),
 clear:()=>ipcRenderer.invoke('hex-hud-clear'),
 regions:(rows,view)=>ipcRenderer.invoke('hex-hud-regions',rows,view),
 onUpdate:fn=>{const h=(_,v)=>fn(v);ipcRenderer.on('hex-hud-update',h);return ()=>ipcRenderer.removeListener('hex-hud-update',h);},
}));
