const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('hexScan',Object.freeze({
 bootstrap:()=>ipcRenderer.invoke('hex-scan-bootstrap'),
 pick:(id,layoutVersion)=>ipcRenderer.invoke('hex-scan-pick',id,layoutVersion),
 regions:(rows,view)=>ipcRenderer.invoke('hex-scan-regions',rows,view),
 override:(slot,id,offerRevision)=>ipcRenderer.invoke('hex-scan-override',{slot,id,offerRevision}),
 rescan:()=>ipcRenderer.invoke('hex-scan-rescan'),
 close:()=>ipcRenderer.invoke('hex-scan-close'),
 onUpdate:handler=>{const listener=(_,value)=>handler(value);ipcRenderer.on('hex-scan-update',listener);return()=>ipcRenderer.removeListener('hex-scan-update',listener);},
}));
