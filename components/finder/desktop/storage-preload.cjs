const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('quickStorage',{chooseDirectory:()=>ipcRenderer.invoke('quick:shared-directory'),rememberServicePath:path=>ipcRenderer.invoke('quick:service-context',path),updater:args=>ipcRenderer.invoke('quick:desktop-update',args)});
