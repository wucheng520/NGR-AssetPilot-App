const {app,BrowserWindow,ipcMain,dialog,shell,Menu,Tray,nativeImage,globalShortcut}=require('electron');
const fs=require('node:fs/promises'),path=require('node:path');
const {atomicWrite}=require('./library.cjs');
const {locate,ensure}=require('./local-server.cjs');
const dataRoot=process.env.QUICK_UI_USER_DATA||path.join(app.getPath('appData'),'QuickInterfaceFinder');
require('node:fs').mkdirSync(dataRoot,{recursive:true});
app.setPath('userData',dataRoot);
let win,tray,quitting=false,settings={},origin='',location,updater,starting;
const settingsFile=path.join(dataRoot,'settings.json');
const icon=()=>nativeImage.createFromPath(path.join(__dirname,'assets/lingtu-search-256.png'));
const persist=()=>atomicWrite(settingsFile,JSON.stringify(settings,null,2));
function trusted(event){if(event.sender!==win?.webContents||event.senderFrame!==event.sender.mainFrame||new URL(event.senderFrame.url).origin!==origin)throw Error('此操作仅允许本机主窗口使用');}
function reveal(){if(win){if(win.isMinimized())win.restore();win.show();win.focus();}}
async function start(){
  if(starting)return starting;
  starting=(async()=>{
    for(;;){
      try{
        location=await locate({executable:app.getPath('exe'),sourceRoot:path.join(__dirname,'..'),packaged:app.isPackaged});
        const explicit=process.env.QUICK_TEAM_DATA;
        const dataPath=explicit||settings.serviceDataPath;
        // Explicit launch paths may be new directories; only remembered paths require an existing database.
        if(explicit)await fs.mkdir(explicit,{recursive:true});
        const port=Number(process.env.QUICK_TEAM_PORT||5678);
        const target=await ensure({location,port,dataPath,allowNewDataPath:!!explicit,expectedVersion:app.getVersion(),logRoot:path.join(dataRoot,'logs')});
        if(target.dataPath){settings.serviceDataPath=target.dataPath;await persist();}
        origin=new URL(target.url).origin;
        await win.loadURL(target.url+'/?v='+encodeURIComponent(app.getVersion()),{extraHeaders:'Cache-Control: no-cache\n'});return;
      }catch(e){
        const result=await dialog.showMessageBox(win,{type:'error',title:'无法打开本机工作区',message:e.message,buttons:['重试','选择原工作区目录','退出'],defaultId:0,cancelId:2});
        if(result.response===2){quitting=true;app.quit();return;}
        if(result.response===1){const d=await dialog.showOpenDialog(win,{title:'选择包含 team.sqlite 的原本机工作区',properties:['openDirectory']});if(!d.canceled){if(!await fs.stat(path.join(d.filePaths[0],'team.sqlite')).catch(()=>null)){await dialog.showMessageBox(win,{type:'error',message:'此目录没有 team.sqlite，请选择原本机工作区。'});}else{settings.serviceDataPath=d.filePaths[0];await persist();}}}
      }
    }
  })().finally(()=>{starting=null;});return starting;
}
if(!app.requestSingleInstanceLock())app.quit();
else{
  app.on('second-instance',reveal);
  app.whenReady().then(async()=>{
    await require('./extension-discovery.cjs').registerExtension({packaged:app.isPackaged,executablePath:app.getPath('exe'),appDataPath:app.getPath('appData'),version:app.getVersion(),locate}).catch(error=>console.warn('扩展路径登记失败，不影响独立运行：',error.message));
    await fs.mkdir(dataRoot,{recursive:true});try{settings=JSON.parse(await fs.readFile(settingsFile,'utf8'));}catch{}
    Menu.setApplicationMenu(null);
    win=new BrowserWindow({width:1530,height:980,minWidth:800,minHeight:600,title:'快速找界面',backgroundColor:'#f5f7f8',show:false,icon:icon(),webPreferences:{preload:path.join(__dirname,'storage-preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,partition:'persist:quick-team'}});
    win.on('page-title-updated',event=>{event.preventDefault();win.setTitle('快速找界面 · '+app.getVersion());});
    win.once('ready-to-show',()=>win.show());
    win.webContents.setWindowOpenHandler(({url})=>{try{if(['http:','https:'].includes(new URL(url).protocol))void shell.openExternal(url);}catch{}return {action:'deny'};});
    win.webContents.on('will-navigate',(event,url)=>{if(new URL(url).origin!==origin)event.preventDefault();});
    ipcMain.handle('quick:shared-directory',async event=>{trusted(event);const d=await dialog.showOpenDialog(win,{title:'选择项目文件夹',properties:['openDirectory']});return d.canceled?null:d.filePaths[0];});
    ipcMain.handle('quick:service-context',async(event,value)=>{
      trusted(event);if(typeof value!=='string'||!path.isAbsolute(value)||!await fs.stat(path.join(value,'team.sqlite')).catch(()=>null))throw Error('本机工作区路径无效');
      settings.serviceDataPath=value;await persist();return {ok:true};
    });
    ipcMain.handle('quick:desktop-update',async(event,args)=>{
      trusted(event);if(!['status','source','check','download','install'].includes(args?.action))throw Error('未知更新操作');
      if(!updater)updater=new(require('./updater.cjs').Updater)({root:app.isPackaged?location.root:null,cache:path.join(dataRoot,'updates'),current:app.getVersion(),script:path.join(__dirname,'apply-update.ps1'),restartDesktop:true,onInstall:()=>app.exit(0)});
      return updater[args.action](args.repository);
    });
    win.on('close',event=>{if(!quitting){event.preventDefault();win.hide();}});
    tray=new Tray(icon());tray.setToolTip('快速找界面');tray.setContextMenu(Menu.buildFromTemplate([{label:'打开快速找界面',click:reveal},{label:'退出',click:()=>{quitting=true;app.quit();}}]));tray.on('double-click',reveal);
    globalShortcut.register(settings.shortcut||'CommandOrControl+Shift+Space',reveal);
    await win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>快速找界面</title><body style="margin:0;background:#f5f7f8;color:#234650;font:15px Segoe UI,sans-serif;display:grid;place-items:center;height:100vh"><div><h2>快速找界面</h2><p>正在打开本机工作区…</p></div></body></html>'));
    await start();
  }).catch(e=>{dialog.showErrorBox('启动失败',e.message);app.quit();});
  app.on('before-quit',()=>{quitting=true;globalShortcut.unregisterAll();});
}
