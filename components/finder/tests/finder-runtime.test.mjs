import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {EventEmitter} from 'node:events';
import {fileURLToPath,pathToFileURL} from 'node:url';

const filename=fileURLToPath(new URL('../desktop/main.cjs',import.meta.url));
const ownRequire=createRequire(filename);
const source=await fs.readFile(filename,'utf8');
async function fixture(t,{inspect,featureSync}={}){
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'qif-host-runtime-'));
  const state={calls:[],channels:new Map(),windows:[],ai:[],runtimes:[],aiOps:[],featureSyncCalls:0,queryAllowed:null};
  t.after(async()=>{for(const runtime of state.runtimes)await runtime.dispose();await fs.rm(temp,{recursive:true,force:true,maxRetries:3,retryDelay:200});});
  const forbidden=name=>(...args)=>{state.calls.push([name,args]);throw Error('host global touched: '+name);};
  const makeProtocol=()=>({handler:null,handle(scheme,fn){assert.equal(scheme,'library');if(this.handler)throw Error('protocol already registered');this.handler=fn;},unhandle(scheme){assert.equal(scheme,'library');this.handler=null;}});
  const session={protocol:makeProtocol(),setPermissionRequestHandler(){},setPermissionCheckHandler(){},setDevicePermissionHandler(){}};
  class FakeWindow extends EventEmitter{
    constructor(options){super();this.options=options;this.destroyed=false;this.webContents=new EventEmitter();this.webContents.mainFrame={url:''};this.webContents.getURL=()=>this.webContents.mainFrame.url;this.webContents.send=()=>{};this.webContents.setWindowOpenHandler=fn=>this.openHandler=fn;state.windows.push(this);}
    isDestroyed(){return this.destroyed;}
    isMinimized(){return false;}
    isVisible(){return this.visible===true;}
    show(){this.visible=true;}
    hide(){this.visible=false;}
    focus(){this.focused=true;}
    restore(){}
    setTitle(){}
    removeMenu(){this.menuRemoved=true;}
    destroy(){this.destroyed=true;this.emit('closed');}
    async loadFile(file){this.webContents.mainFrame.url=pathToFileURL(file).href;this.emit('ready-to-show');}
  }
  class FakeAI extends EventEmitter{
    constructor(options){super();this.options=options;this.state={ready:false,phase:'未加载模型',done:0,total:0};state.ai.push(this);}
    close(){this.closed=true;this.state.ready=false;}
    async load(root,cache){state.aiLoads??=[];state.aiLoads.push({root,cache});this.state={ready:true,phase:'模型就绪'};return this.state;}
    async call(op,args){
      state.aiOps.push(op);
      if(op==='select_index'){state.selectedIndex=args?.cache;return {indexed:0};}
      if(op==='embed')return {clip:[1],dino:null};
      if(op==='pause')return {paused:true};
      if(op==='index_status')return {done:args.hashes.length,total:args.hashes.length};
      if(op==='index')return {running:false,done:args.entries.length,total:args.entries.length};
      if(op==='query'){state.queryAllowed=[...args.allowed];return {matches:[],ms:0};}
      throw Error(op);
    }
  }
  const electron={app:{isPackaged:false,getPath:name=>path.join(temp,name),setPath:forbidden('setPath'),requestSingleInstanceLock:forbidden('singleInstance'),on:forbidden('app.on'),whenReady:forbidden('whenReady'),quit:forbidden('quit'),exit:forbidden('exit')},BrowserWindow:FakeWindow,
    ipcMain:{handle(channel,fn){if(state.channels.has(channel))throw Error('IPC already registered');state.channels.set(channel,fn);},removeHandler(channel){state.channels.delete(channel);}},
    dialog:{},shell:{async openPath(folder){state.openedFolder=folder;return "";}},clipboard:{},globalShortcut:{register:forbidden('shortcut.register'),unregister:forbidden('shortcut.unregister'),unregisterAll:forbidden('shortcut.unregisterAll'),isRegistered:forbidden('shortcut.isRegistered')},Tray:class{constructor(){forbidden('Tray')();}},Menu:{setApplicationMenu:forbidden('menu')},nativeImage:{createFromPath:p=>p},
    protocol:{registerSchemesAsPrivileged:schemes=>state.calls.push(['schemes',schemes])},net:{fetch:async()=>new Response('fixture')},session:{defaultSession:session,fromPartition:()=>session}};
  const module={exports:{}};
  state.featureRoots=[];
  const customRequire=id=>id==='./git-features.cjs'&&featureSync?{GitFeatures:class{constructor(root,local){state.featureRoots.push([root,local]);}async sync(entries){state.featureSyncCalls++;return featureSync(entries);}}}:id==='electron'?electron:id==='./ai.cjs'?{AI:FakeAI}:id==='./media.cjs'&&inspect?{createInspector:(_root,{signal})=>{state.mediaSignal=signal;return inspect;}}:ownRequire(id);
  const run=vm.runInNewContext('(function(require,module,exports,__filename,__dirname){'+source+'\n})',{process,console,Buffer,URL,Response,Headers,AbortController,setTimeout,clearTimeout,setInterval,clearInterval});
  run(customRequire,module,module.exports,filename,path.dirname(filename));
  const root=path.dirname(path.dirname(filename));
  const resourcesRoot=path.join(temp,'resources');await fs.mkdir(path.join(resourcesRoot,'worker'),{recursive:true});await fs.writeFile(path.join(resourcesRoot,'worker','python.exe'),'fixture portable worker');
  if (inspect) {
    const mediaTools = path.join(resourcesRoot, 'media-tools');
    await fs.mkdir(mediaTools);
    await fs.writeFile(path.join(mediaTools, 'ffprobe.exe'), 'fixture for the mocked media inspector');
  }
  const options={hosted:true,root,resourcesRoot,profileRoot:path.join(temp,'profile'),cacheRoot:path.join(temp,'cache'),session,version:'0.7.0'};
  const runtime=module.exports.createFinderRuntime(options);state.runtimes.push(runtime);
  const invoke=(name,arg,event)=>{const win=runtime.getWindow();return state.channels.get('quick:'+name)(event || {sender:win.webContents,senderFrame:win.webContents.mainFrame},arg);};
  return {temp,state,module:module.exports,runtime,options,invoke,session,dialog:electron.dialog};
}

test('factory module import and creation do not modify owning application',async t=>{
  const f=await fixture(t);assert.deepEqual(f.state.calls,[]);assert.equal(f.state.channels.size,0);assert.equal(f.state.windows.length,0);
  f.module.registerFinderScheme({registerSchemesAsPrivileged:schemes=>assert.equal(schemes[0].scheme,'library')});
  assert.deepEqual(f.state.calls,[]);
});
test('hosted runtime owns one window, scoped IPC, protocol and portable resources',async t=>{
  const f=await fixture(t);assert.equal(await f.runtime.start(),f.runtime);assert.equal(await f.runtime.show(),f.runtime);assert.equal(f.state.windows.length,1);
  const win=f.runtime.getWindow();assert.equal(win.menuRemoved,true);assert.equal(win.options.webPreferences.session,f.session);assert.equal(f.state.ai[0].options.packaged,true);assert.equal(f.state.ai[0].options.resources,f.options.resourcesRoot);
  const boot=await f.invoke('boot');assert.equal(boot.settings.hosted,true);assert.equal(boot.settings.version,'0.7.0');assert.equal(boot.library.records.length,0);assert.equal(boot.library.root,path.join(f.options.profileRoot,'本地项目'));
  assert.equal((await f.invoke('updater',{action:'status'})).phase,'host-managed');await assert.rejects(f.invoke('updater',{action:'install'}),/宿主|AI资源领航/);
  const ownEvent={sender:win.webContents,senderFrame:win.webContents.mainFrame};
  await assert.rejects(f.invoke('boot',null,{sender:{mainFrame:ownEvent.senderFrame},senderFrame:ownEvent.senderFrame}),/未知窗口/);
  await assert.rejects(f.invoke('boot',null,{sender:win.webContents,senderFrame:{url:ownEvent.senderFrame.url}}),/未知窗口/);
  win.webContents.mainFrame.url='file:///C:/untrusted.html';await assert.rejects(f.invoke('boot'),/未知窗口/);
  win.webContents.mainFrame.url=pathToFileURL(path.join(f.options.root,'dist','index.html')).href;
  const before=boot.settings.shortcut;const updated=await f.invoke('updateSettings',{editor:'new editor',shortcut:'Ctrl+Q'});assert.equal(updated.shortcut,before);
  assert.deepEqual(f.state.calls,[]);
  await f.runtime.dispose();assert.equal(f.state.channels.size,0);assert.equal(f.session.protocol.handler,null);assert.equal(win.isDestroyed(),true);assert.equal(f.state.ai[0].closed,true);assert.deepEqual(f.state.calls,[]);
  await f.runtime.dispose();await assert.rejects(f.runtime.show(),/扩展已关闭/);
});

test('opens the current organized folder in Explorer by record ID', async t => {
  const f = await fixture(t);
  const project = path.join(f.temp, 'organized-project');
  const manifest = await ownRequire('./library.cjs').createLibrary(project, '工程库', false, {organizedMedia:true});
  f.dialog.showOpenDialog = async () => ({canceled:false, filePaths:[project]});
  await f.runtime.start();
  await f.invoke('chooseLibrary');
  const save = (id, name, folderId = '', parents = []) => f.invoke('catalogSave', {
    payload: {id, name, kind:'folder', folderId},
    parents,
  });
  await save('group','所有活动工程');
  const row = await save('project', '三丽鸥: 活动', 'group');
  const input = {id:'project', project:manifest.id};
  await f.invoke('catalogOpenFolder', input);
  const first = path.join(project, 'media', '所有活动工程', '三丽鸥_ 活动');
  assert.equal(f.state.openedFolder, first);
  assert.ok((await fs.stat(first)).isDirectory());

  await save('project', '联动活动', 'group', [row.id]);
  await f.invoke('catalogOpenFolder', input);
  assert.equal(f.state.openedFolder, path.join(project, 'media', '所有活动工程', '联动活动'));

  await assert.rejects(f.invoke('catalogOpenFolder', {...input, id:'../'}), /文件夹已删除或尚未同步/);
  await assert.rejects(f.invoke('catalogOpenFolder', {...input, project:'old-project'}), /资料库已切换/);
  await assert.rejects(f.runtime.invokeLocal('catalogOpenFolder', input), /网页/);

  const external = path.join(f.temp, 'external');
  await fs.mkdir(external);
  await fs.symlink(external, path.join(project, 'media', '所有活动工程', '不同目录'), 'junction');
  await save('linked', '不同目录', 'group');
  await assert.rejects(f.invoke('catalogOpenFolder', {...input, id:'linked'}), /符号链接或目录联接/);
  assert.equal(f.state.openedFolder, path.join(project, 'media', '所有活动工程', '联动活动'));
});

test('first hosted start suggests a project without connecting until selected',async t=>{
  const f=await fixture(t);const project=path.join(f.temp,'existing-project');await fs.mkdir(project);await ownRequire('./library.cjs').createLibrary(project,'Existing project');
  const previous=path.join(f.temp,'standalone-settings.json');await fs.writeFile(previous,JSON.stringify({libraryPath:project,modelPath:'',editor:'do not inherit',device:'do not inherit',shortcut:'Ctrl+Q'}));
  f.options.inheritSettingsFile=previous;
  // Options are read at start, allowing the host to discover an existing standalone path.
  await f.runtime.start();const boot=await f.invoke('boot');assert.equal(boot.settings.needsSyncSetup,true);assert.notEqual(boot.library.root,project);assert.notEqual(boot.settings.editor,'do not inherit');assert.notEqual(boot.settings.device,'do not inherit');assert.notEqual(boot.settings.shortcut,'Ctrl+Q');
  f.dialog.showOpenDialog=async (_window,options)=>{
    assert.equal(options.defaultPath,project);
    return {canceled:false,filePaths:[project]};
  };
  await f.invoke('chooseLibrary');
  const selected = await f.invoke('boot');
  assert.equal(selected.library.root,project);
  assert.equal(selected.settings.needsSyncSetup,false);
  await f.invoke('openDataFolder',{kind:'library'});
  assert.equal(f.state.openedFolder,project);
  await f.runtime.dispose();
  await fs.writeFile(previous,JSON.stringify({libraryPath:path.join(f.temp,'wrong-project')}));
  const again=f.module.createFinderRuntime(f.options);f.state.runtimes.push(again);await again.start();
  const win=again.getWindow();const saved=await f.state.channels.get('quick:boot')({sender:win.webContents,senderFrame:win.webContents.mainFrame});assert.equal(saved.library.root,project);assert.equal(saved.settings.needsSyncSetup,false);
});
test('closing extension disposes its own resources without app quit',async t=>{
  const f=await fixture(t);let closed=0;f.options.onClosed=()=>closed++;await f.runtime.start();f.runtime.getWindow().destroy();await f.runtime.dispose();assert.equal(closed,1);assert.equal(f.state.channels.size,0);assert.deepEqual(f.state.calls,[]);
});
test('dispose during startup cannot leave a window, IPC or protocol behind',async t=>{
  const f=await fixture(t);const starting=f.runtime.start();const rejection=assert.rejects(starting,/扩展已关闭/);await f.runtime.dispose();await rejection;
  assert.equal(f.state.channels.size,0);assert.equal(f.session.protocol.handler,null);assert.equal(f.state.windows.length,0);assert.deepEqual(f.state.calls,[]);
});
test('a failed duplicate runtime does not unregister an existing runtime',async t=>{
  const f=await fixture(t);await f.runtime.start();const handler=f.session.protocol.handler;const count=f.state.channels.size;
  const duplicate=f.module.createFinderRuntime({...f.options,profileRoot:path.join(f.temp,'duplicate')});f.state.runtimes.push(duplicate);
  await assert.rejects(duplicate.start(),/already registered/);assert.equal(f.state.channels.size,count);assert.equal(f.session.protocol.handler,handler);assert.equal((await f.invoke('boot')).settings.hosted,true);
});
test('private media protocol validates project identity, hosts, paths and methods',async t=>{
  const f=await fixture(t);await f.runtime.start();const boot=await f.invoke('boot');const id=boot.library.manifest.id;
  const bytes=Buffer.from('abcdef');
  await fs.writeFile(path.join(boot.library.root,'assets','a'.repeat(64)+'.png'),bytes);
  const request=(url,method='GET')=>f.session.protocol.handler(new Request(url,{method}));
  const assetURL=`library://assets/${'a'.repeat(64)}.png?library=${id}`;
  const response=await request(assetURL);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('content-type'),'image/png');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);
  const head=await request(assetURL,'HEAD');
  assert.equal(head.headers.get('content-length'),'6');assert.equal(await head.text(),'');
  const cached=await f.session.protocol.handler(new Request(assetURL,{headers:{'if-none-match':response.headers.get('etag')}}));
  assert.equal(cached.status,304);assert.equal(await cached.text(),'');
  const range=await f.session.protocol.handler(new Request(assetURL,{headers:{range:'bytes=2-4'}}));
  assert.equal(range.status,206);assert.equal(range.headers.get('content-range'),'bytes 2-4/6');assert.equal(await range.text(),'cde');
  const outside=await f.session.protocol.handler(new Request(assetURL,{headers:{range:'bytes=10-20'}}));
  assert.equal(outside.status,416);assert.equal(outside.headers.get('content-range'),'bytes */6');
  assert.equal((await request(`library://assets/${'b'.repeat(64)}.png?library=${id}`)).status,404);
  for(const url of [
    `library://other/${'a'.repeat(64)}.png?library=${id}`,
    `library://assets/${'a'.repeat(64)}.png?library=other`,
    `library://media/..%5c..%5csecrets.txt?library=${id}`,
    `library://assets/anything.svg?library=${id}`,
  ])assert.ok((await request(url)).status>=400,url);
  assert.equal((await request(`library://assets/${'a'.repeat(64)}.png?library=${id}`,'POST')).status,405);
});
test('closing during a slow multi-file import drains the current request before reopen and stops later writes',async t=>{
  let entered,release,closed=0;const waiting=new Promise(resolve=>{entered=resolve;}),gate=new Promise(resolve=>{release=resolve;});
  const f=await fixture(t,{inspect:async()=>{entered();await gate;return {metadata:{width:1,height:1}};}});f.options.onClosed=()=>closed++;
  // Always release the controlled operation, including when a test assertion fails.
  t.after(()=>release());
  await f.runtime.start();const first=path.join(f.temp,'first.png'),second=path.join(f.temp,'second.png');await fs.writeFile(first,'fixture-1');await fs.writeFile(second,'fixture-2');
  f.dialog.showOpenDialog=async()=>({canceled:false,filePaths:[first,second]});
  const importing=f.invoke('catalogImport',{});const cancelled=assert.rejects(importing,/扩展已关闭/);await waiting;
  f.runtime.getWindow().destroy();const closing=f.runtime.dispose();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.state.ai[0].closed,true);assert.equal(f.state.mediaSignal.aborted,true);assert.equal(closed,0);
  await assert.rejects(f.invoke('catalogSave',{payload:{}}),/未知窗口/);
  release();await cancelled;await closing;assert.equal(closed,1);assert.equal(f.state.channels.size,0);
  const reopened=f.module.createFinderRuntime(f.options);f.state.runtimes.push(reopened);await reopened.start();
  const win=reopened.getWindow();const rows=await f.state.channels.get('quick:catalogList')({sender:win.webContents,senderFrame:win.webContents.mainFrame});
  const assets=rows.records.filter(row=>row.payload.kind==='asset');assert.deepEqual(assets.map(row=>row.payload.name),['first.png']);assert.equal(assets[0].payload.metadata,undefined);
  assert.equal(await fs.readFile(first,'utf8'),'fixture-1');assert.equal(await fs.readFile(second,'utf8'),'fixture-2');
});
test('quit IPC does not wait on its own request during disposal',async t=>{
  const f=await fixture(t);await f.runtime.start();assert.equal(await f.invoke('quit'),true);await f.runtime.dispose();assert.equal(f.state.channels.size,0);assert.deepEqual(f.state.calls,[]);
});

test('feature export failure preserves loaded model; retry clears only index error',async t=>{
 let fail=true;
 const f=await fixture(t,{featureSync:async()=>{if(fail)throw Error('[WinError 3] Failed to open local file');return {sharedFeatures:0};}});
 const model=path.join(f.temp,'model');await fs.mkdir(model);await fs.writeFile(path.join(model,'manifest.json'),'{}');
 await fs.mkdir(f.options.profileRoot,{recursive:true});await fs.writeFile(path.join(f.options.profileRoot,'settings.json'),JSON.stringify({modelPath:model}));
 await f.runtime.start();
 for(let i=0;i<100&&!f.state.ai[0].state.indexError;i++)await new Promise(r=>setTimeout(r,10));
 assert.equal(f.state.ai[0].state.ready,true);assert.match(f.state.ai[0].state.indexError,/WinError/);
 const tasks=await f.invoke('taskSnapshot',{});assert.equal(tasks.ai.ready,true);assert.match(tasks.ai.indexError,/WinError/);
 await assert.rejects(f.invoke('index'),/WinError/);assert.equal(f.state.ai[0].state.ready,true);
 fail=false;await f.invoke('index');assert.equal(f.state.ai[0].state.indexError,undefined);assert.equal(f.state.ai[0].state.ready,true);
});

async function directRuntimeFixture(t,options={}) {
  const f=await fixture(t,options);
  const {createLibrary}=ownRequire('./library.cjs');
  const {Catalog}=ownRequire('./catalog.cjs');
  const source=path.join(f.temp,'direct-library');
  await createLibrary(source,'运行时直连');
  const catalog=new Catalog(source);
  for(const id of ['one','two'])await catalog.save({id,kind:'folder',name:id,folderId:''});
  const file=path.join(f.temp,'version.txt');
  await fs.writeFile(file,'version bytes');
  const asset=await catalog.importFile(file,'one','测试');
  await fs.mkdir(f.options.profileRoot,{recursive:true});
  let modelPath='';
  if(options.model) {
    modelPath=path.join(f.temp,'model');
    await fs.mkdir(modelPath);
    await fs.writeFile(path.join(modelPath,'manifest.json'),'{}');
  }
  await fs.writeFile(path.join(f.options.profileRoot,'settings.json'),JSON.stringify({libraryPath:source,modelPath}));
  await f.runtime.start();
  await f.invoke('syncCheckUpdates');
  return {...f,source,asset};
}
async function legacyRuntimeFixture(t) {
  const f=await fixture(t);
  const {createLibrary}=ownRequire('./library.cjs');
  const {Catalog}=ownRequire('./catalog.cjs');
  const {FolderWorkspace}=ownRequire('./folder-workspace.cjs');
  const source=path.join(f.temp,'legacy-source'),remote=path.join(f.temp,'legacy-remote');
  await createLibrary(source,'旧文件夹包');
  const catalog=new Catalog(source);
  await catalog.save({id:'old',kind:'folder',name:'旧目录',folderId:''});
  await FolderWorkspace.migrate(source,remote,path.join(f.temp,'legacy-migration'));
  await fs.mkdir(f.options.profileRoot,{recursive:true});
  await fs.writeFile(path.join(f.options.profileRoot,'settings.json'),JSON.stringify({libraryPath:remote}));
  await f.runtime.start();
  return {...f,remote};
}
test('普通文件夹编辑立即落盘，旧打包写入口拒绝',async t=>{
  const f=await directRuntimeFixture(t);
  const boot=await f.invoke('boot');
  assert.equal(boot.library.root,f.source);
  const row=(await f.invoke('catalogList')).records.find(item=>item.recordId==='one');
  await f.invoke('catalogSave',{payload:{...row.payload,name:'直接保存'},parents:row.heads});
  const {Catalog}=ownRequire('./catalog.cjs');
  const reopened=new Catalog(f.source);
  await reopened.scan();
  assert.equal(reopened.snapshot.records.find(item=>item.recordId==='one').payload.name,'直接保存');
  assert.ok(await fs.stat(path.join(f.source,'media',f.asset.file)));
  assert.equal(await fs.stat(path.join(f.source,'state.json')).catch(()=>null),null);
  assert.equal(await fs.stat(path.join(f.source,'packages')).catch(()=>null),null);
  assert.equal((await f.invoke('syncStatus')).mode,'direct-folder');
  for(const channel of ['syncSubmit','syncRetryTask','syncCancelTask','syncDiscardTask','syncCreateCheckpoint','syncCleanupHistory','syncRestoreAsDraft'])
    await assert.rejects(f.invoke(channel,{scopes:['folder-one'],message:'不能提交'}),/停用|只读/);
  await assert.rejects(f.invoke('syncChooseDirectory'),/停用/);
});
test('直接保存模式把特征与索引缓存写在本机而非共享资料库',async t=>{
  let exported=0;
  const f=await directRuntimeFixture(t,{model:true,featureSync:async()=>{exported++;return {sharedFeatures:1};}});
  for(let index=0;index<100&&!f.state.ai[0].state.ready;index++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(f.state.ai[0].state.ready,true);
  await f.invoke('index');
  assert.ok(exported>=1);
  assert.ok(f.state.featureRoots.length>=1);
  for(const roots of f.state.featureRoots){
    assert.ok(roots[0].startsWith(f.options.cacheRoot));
    assert.ok(!roots[0].startsWith(f.source));
  }
  assert.equal(await fs.stat(path.join(f.source,'features')).catch(()=>null),null);
  assert.equal(await fs.stat(path.join(f.source,'query-cache')).catch(()=>null),null);
  assert.equal(await fs.stat(path.join(f.source,'previews')).catch(()=>null),null);
});
test('旧文件夹包初次打开不创建空库，只提供只读迁移状态',async t=>{
  const f=await legacyRuntimeFixture(t);
  const boot=await f.invoke('boot');
  assert.equal(boot.library,null);
  assert.equal(boot.settings.legacyProject.syncRoot,f.remote);
  assert.equal(await fs.stat(path.join(f.options.profileRoot,'本地项目')).catch(()=>null),null);
  const status=await f.invoke('syncStatus');
  assert.equal(status.mode,'legacy-format3');
  assert.equal(status.connected,false);
  assert.equal(status.syncRoot,f.remote);
  assert.equal(await fs.stat(path.join(f.remote,'packages')).then(()=>true),true);
});

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitUntil(check, message, timeout = 5000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await check()) return;
    await sleep(20);
  }
  throw Error(message);
}
const opCount = (f, op) => f.state.aiOps.filter((name) => name === op).length;

test('目录状态由真实读取结果驱动，缺件显示等待文件到齐且查询状态不产生循环事件',async t=>{
  const f=await directRuntimeFixture(t);
  const win=f.runtime.getWindow();
  const events=[];
  win.webContents.send=(channel,payload)=>{if(channel==='quick:event')events.push(payload);};
  let status=await f.invoke('syncStatus');
  assert.equal(status.connected,true);
  assert.equal(status.state,'ready');
  assert.equal(status.writable,true);

  const manifestFile=path.join(f.source,'library.json');
  const offlineManifest=manifestFile+'.offline';
  await fs.rename(manifestFile,offlineManifest);
  await f.invoke('syncCheckUpdates');
  status=await f.invoke('syncStatus');
  assert.equal(status.connected,false);
  assert.equal(status.state,'folder-missing');
  assert.match(status.phase,/不可用/);

  const beforeQueries=events.filter((event)=>event.event==='storage').length;
  await f.invoke('syncStatus');
  await f.invoke('syncStatus');
  assert.equal(events.filter((event)=>event.event==='storage').length,beforeQueries,'syncStatus 不能再次广播 storage');

  await fs.rename(offlineManifest,manifestFile);
  await f.invoke('syncCheckUpdates');
  status=await f.invoke('syncStatus');
  assert.equal(status.connected,true);
  assert.equal(status.state,'ready');
  assert.match(status.phase,/已连接/);

  const manifest=await fs.readFile(manifestFile,'utf8');
  const parsed=JSON.parse(manifest);
  await fs.writeFile(manifestFile,JSON.stringify({...parsed,id:'identity-changed'},null,2));
  await f.invoke('syncCheckUpdates');
  status=await f.invoke('syncStatus');
  assert.equal(status.connected,false);
  assert.equal(status.state,'identity-changed');
  assert.match(status.phase,/标识已变化/);
  await fs.writeFile(manifestFile,manifest);
  await f.invoke('syncCheckUpdates');

  const missingHash=crypto.createHash('sha256').update('not-yet-synced').digest('hex');
  await f.invoke('save',{payload:{
    id:'late-system',name:'迟到原图系统',aliases:[],category:'',tags:[],description:'',
    gm:[],deleted:false,screens:[{
      id:'late-screen',name:'界面一',engines:['LateUI'],uiFigma:'',stitchFigma:'',
      images:[{id:'late-image',hash:missingHash,ext:'png',name:'迟到原图',current:true,createdAt:new Date().toISOString()}],
      coverId:'late-image',gm:[],
    }],
  },parents:[]});
  await f.invoke('syncCheckUpdates');
  status=await f.invoke('syncStatus');
  assert.equal(status.state,'waiting-files');
  assert.equal(status.missingFiles,1);
  assert.match(status.phase,/等待文件到齐/);
  await fs.writeFile(path.join(f.source,'assets',missingHash+'.png'),png);
  await f.invoke('syncCheckUpdates');
  status=await f.invoke('syncStatus');
  assert.equal(status.state,'ready');
  assert.equal(status.missingFiles,0);
});

test('5秒轮询只在可索引内容变化时调用AI，元数据与相同hash映射不重算向量',async t=>{
  const f=await directRuntimeFixture(t,{model:true,featureSync:async()=>({sharedFeatures:1})});
  await fs.mkdir(path.join(f.temp,'temp'),{recursive:true});
  await waitUntil(()=>f.state.ai[0].state.ready&&opCount(f,'index_status')>0,'initial index');
  const imageA=path.join(f.temp,'a.png');await fs.writeFile(imageA,png);
  const {Catalog}=ownRequire('./catalog.cjs');
  const catalog=new Catalog(f.source);
  const assetA=await catalog.importFile(imageA,'one','测试');
  await f.invoke('syncCheckUpdates');
  await sleep(1400);
  const settled={
    status:opCount(f,'index_status'),index:opCount(f,'index'),features:f.state.featureSyncCalls,
  };
  await sleep(5400);
  assert.equal(opCount(f,'index_status'),settled.status,'无变化轮询不能调用 index_status');
  assert.equal(opCount(f,'index'),settled.index,'无变化轮询不能调用 index');
  assert.equal(f.state.featureSyncCalls,settled.features,'无变化轮询不能调用 features.sync');

  const folderRow=(await catalog.scan()).records.find((row)=>row.recordId==='one');
  await catalog.save({...folderRow.payload,name:'只改名称'},folderRow.heads,'测试');
  await f.invoke('syncCheckUpdates');
  await sleep(1400);
  assert.equal(opCount(f,'index_status'),settled.status,'纯元数据修改不能触发索引');
  assert.equal(f.state.featureSyncCalls,settled.features);

  const sameHash=await catalog.importFile(imageA,'two','测试');
  await f.invoke('syncCheckUpdates');
  await sleep(1400);
  assert.equal(opCount(f,'index_status'),settled.status,'相同 hash 的新映射无需重复向量计算');
  assert.equal(f.state.featureSyncCalls,settled.features);
  const hash=sameHash.file.split('.')[0];
  await f.invoke('search',{image:png.toString('base64')});
  assert.equal(f.state.queryAllowed.filter((item)=>item===hash).length,2,'activeEntries 必须包含相同 hash 的新记录映射');

  const imageB=path.join(f.temp,'b.png');await fs.writeFile(imageB,Buffer.concat([png,Buffer.from('new')]));
  const assetB=await catalog.importFile(imageB,'one','测试');
  await f.invoke('syncCheckUpdates');
  await sleep(1400);
  assert.ok(opCount(f,'index_status')>settled.status,'新增图片必须触发索引核对');

  const rowB=(await catalog.scan()).records.find((row)=>row.recordId===assetB.id);
  await catalog.save({...rowB.payload,deleted:true},rowB.heads,'测试');
  const beforeDelete=opCount(f,'index_status');
  await f.invoke('syncCheckUpdates');
  await sleep(1400);
  assert.ok(opCount(f,'index_status')>beforeDelete,'删除图片必须触发索引核对');

  const imageC=path.join(f.temp,'c.png');await fs.writeFile(imageC,Buffer.concat([png,Buffer.from('replacement')]));
  const replacement=await catalog.importFile(imageC,'one','测试',false);
  const assetARow=(await catalog.scan()).records.find((row)=>row.recordId===assetA.id);
  assert.ok(assetARow);
  const beforeReplace=opCount(f,'index_status');
  await catalog.save({...assetARow.payload,file:replacement.file,type:replacement.type,size:replacement.size},assetARow.heads,'测试');
  await f.invoke('syncCheckUpdates');
  await sleep(1400);
  assert.ok(opCount(f,'index_status')>beforeReplace,'替换图片必须触发索引核对');

  const missingHash=crypto.createHash('sha256').update('late-original').digest('hex');
  await f.invoke('save',{payload:{
    id:'poll-late-system',name:'晚到原图',aliases:[],category:'',tags:[],description:'',gm:[],deleted:false,
    screens:[{id:'late-screen',name:'迟到界面',engines:['LateUI'],uiFigma:'',stitchFigma:'',coverId:'late-image',
      images:[{id:'late-image',hash:missingHash,ext:'png',name:'晚到图',current:true,createdAt:new Date().toISOString()}],gm:[]}],
  },parents:[]});
  await f.invoke('syncCheckUpdates');
  await sleep(1400);
  const beforeLate=opCount(f,'index_status');
  await fs.writeFile(path.join(f.source,'assets',missingHash+'.png'),png);
  await f.invoke('syncCheckUpdates');
  await sleep(1400);
  assert.ok(opCount(f,'index_status')>beforeLate,'迟到原图出现后必须触发索引');
  await f.invoke('search',{image:png.toString('base64')});
  assert.ok(f.state.queryAllowed.includes(missingHash),'迟到原图必须进入 activeEntries');

  await f.invoke('pauseIndex');
  const beforePaused=opCount(f,'index_status');
  const imageD=path.join(f.temp,'d.png');await fs.writeFile(imageD,Buffer.concat([png,Buffer.from('paused')]));
  await catalog.importFile(imageD,'two','测试');
  await f.invoke('syncCheckUpdates');
  await sleep(1400);
  assert.equal(opCount(f,'index_status'),beforePaused,'暂停期间不能静默继续索引');
  const beforeResume=opCount(f,'index_status');
  await f.invoke('index');
  assert.ok(opCount(f,'index_status')>beforeResume,'手动继续必须恢复索引');
});

test('临时特征同步失败不会消耗内容指纹，下一次目录检查会重试',async t=>{
  let shouldFail=false;
  const f=await directRuntimeFixture(t,{model:true,featureSync:async()=>{
    if(shouldFail){shouldFail=false;throw Error('transient feature failure')}
    return {sharedFeatures:1};
  }});
  await waitUntil(()=>f.state.ai[0].state.ready&&opCount(f,'index_status')>0,'initial index');
  const {Catalog}=ownRequire('./catalog.cjs');
  const catalog=new Catalog(f.source);
  const image=path.join(f.temp,'retry.png');
  await fs.writeFile(image,Buffer.concat([png,Buffer.from('retry')]));
  shouldFail=true;
  await catalog.importFile(image,'one','测试');
  await f.invoke('syncCheckUpdates');
  assert.match(f.state.ai[0].state.indexError||'',/transient feature failure/);
  const before=opCount(f,'index_status');
  await f.invoke('syncCheckUpdates');
  assert.ok(opCount(f,'index_status')>before,'临时失败后内容不变仍应重试索引');
  const afterRetry=opCount(f,'index_status');
  await f.invoke('syncCheckUpdates');
  assert.equal(opCount(f,'index_status'),afterRetry,'重试成功后无变化检查不能继续空转');
});

test('终态事件先于 index 返回值时，后续内容仍能继续索引',async t=>{
  const f=await directRuntimeFixture(t,{model:true,featureSync:async()=>({sharedFeatures:1})});
  await waitUntil(()=>f.state.ai[0].state.ready&&opCount(f,'index_status')>0,'initial index');
  const ai=f.state.ai[0],original=ai.call.bind(ai);
  let launches=0;
  ai.call=async(op,args)=>{
    if(op==='index_status')return {done:0,total:args.hashes.length};
    if(op==='index'){
      launches++;
      ai.emit('event',{event:'progress',phase:'索引完成',done:args.entries.length,total:args.entries.length});
      return {running:true,done:args.entries.length,total:args.entries.length};
    }
    return original(op,args);
  };
  const {Catalog}=ownRequire('./catalog.cjs');
  const catalog=new Catalog(f.source);
  const first=path.join(f.temp,'fast1.png');
  await fs.writeFile(first,Buffer.concat([png,Buffer.from('fast1')]));
  await catalog.importFile(first,'one','测试');
  await f.invoke('syncCheckUpdates');
  assert.equal(launches,1);
  const second=path.join(f.temp,'fast2.png');
  await fs.writeFile(second,Buffer.concat([png,Buffer.from('fast2')]));
  await catalog.importFile(second,'one','测试');
  await f.invoke('syncCheckUpdates');
  assert.equal(launches,2,'先到的完成事件不能把后到的 running 响应重新挂成永久运行');
});

test('先到的部分失败或暂停终态不会挂死，后续检查仍可完成索引',async t=>{
  const f=await directRuntimeFixture(t,{model:true,featureSync:async()=>({sharedFeatures:1})});
  await waitUntil(()=>f.state.ai[0].state.ready&&opCount(f,'index_status')>0,'initial index');
  const ai=f.state.ai[0],original=ai.call.bind(ai),terminals=['部分图片待重试','已暂停','索引完成'];
  let launches=0;
  ai.call=async(op,args)=>{
    if(op==='index_status')return {done:0,total:args.hashes.length};
    if(op==='index'){
      const phase=terminals[Math.min(launches,terminals.length-1)];
      launches++;
      ai.emit('event',{event:'progress',phase,done:0,total:args.entries.length});
      return {running:true,done:0,total:args.entries.length};
    }
    return original(op,args);
  };
  const {Catalog}=ownRequire('./catalog.cjs');
  const catalog=new Catalog(f.source);
  const image=path.join(f.temp,'terminal.png');
  await fs.writeFile(image,Buffer.concat([png,Buffer.from('terminal')]));
  await catalog.importFile(image,'one','测试');
  await f.invoke('syncCheckUpdates');
  assert.equal(launches,1);
  await f.invoke('syncCheckUpdates');
  assert.equal(launches,2,'部分失败终态后应允许下一次检查重试');
  await f.invoke('syncCheckUpdates');
  assert.equal(launches,3,'暂停终态后下一次检查仍能继续');
  await f.invoke('syncCheckUpdates');
  assert.equal(launches,3,'完成终态后无变化检查不应再次启动索引');
});


test('MCP reads Finder records and only writes an approved, unchanged revision',async t=>{
  const f=await directRuntimeFixture(t);
  const tools=new Map(f.runtime.getLocalTools().map(tool=>[tool.name,tool]));
  assert.equal(tools.size,4);
  const call=(name,args)=>tools.get('finder_'+name).run(args);
  const group=(await call('get',{id:'one'})).record;
  assert.equal(group.kind,'group');
  assert.equal((await call('search',{query:'one'})).records[0].id,group.id);
  let prompts=0;
  f.dialog.showMessageBox=async()=>{prompts++;return {response:0};};
  const denied=await call('create',{kind:'project',name:'取消的工程',parentId:'one'});
  assert.equal(denied.status,'cancelled');
  assert.equal((await call('search',{query:'取消的工程'})).records.length,0);
  f.dialog.showMessageBox=async()=>{prompts++;return {response:1};};
  const system=(await call('create',{kind:'system',name:'新系统',parentId:'one',engines:['测试工程'],maintainer:'维护者'})).record;
  assert.equal(system.parentId,'one');
  assert.equal(system.engines[0],'测试工程');
  assert.equal((await call('search',{query:'测试工程'})).records[0].id,system.id);
  await assert.rejects(call('update',{id:system.id,heads:system.heads,changes:{folderId:'two'}}));
  await assert.rejects(call('update',{id:system.id,heads:['stale'],changes:{name:'过期'}}),/更新|修改|刷新/);
  assert.equal(prompts,2);
  const updated=(await call('update',{id:system.id,heads:system.heads,changes:{maintainer:'新维护者'}})).record;
  assert.equal(updated.maintainer,'新维护者');
  assert.equal(updated.name,'新系统');
  assert.equal(prompts,3);
  f.dialog.showMessageBox=async()=>{
    const row=(await f.invoke('list')).records.find(item=>item.recordId===system.id);
    await f.invoke('save',{payload:{...row.payload,name:'另一个窗口'},parents:row.heads});
    return {response:1};
  };
  await assert.rejects(call('update',{id:system.id,heads:updated.heads,changes:{name:'加锁过期'}}),/更新|修改|刷新/);
  assert.equal((await call('get',{id:system.id})).record.name,'另一个窗口');
});

test('hosted browser uses scoped methods and media while native chrome remains hidden',async t=>{
  const f=await fixture(t);
  f.options.background=true;
  f.options.keepAliveOnClose=()=>true;
  await f.runtime.start();
  const win=f.runtime.getWindow();
  assert.equal(win.visible,undefined);
  const {library}=await f.runtime.invokeLocal('boot');
  assert.equal(library.manifest.name,'我的资料库');
  assert.equal(f.runtime.getWebRoot(),path.join(f.options.root,'dist'));
  await assert.rejects(f.runtime.invokeLocal('quit'),/网页/);
  await assert.rejects(f.runtime.invokeLocal('constructor'),/网页/);
  await assert.rejects(f.runtime.invokeLocal('openDataFolder'),/网页/);
  const events=await f.runtime.invokeLocal('events');
  await f.runtime.invokeLocal('catalogSave',{payload:{id:'browser-group',kind:'folder',name:'网页组',folderId:''},parents:[]});
  const changed=await f.runtime.invokeLocal('events',{after:events.cursor});
  assert.equal(changed.events.some(event=>event.event==='library-changed'),true);
  const hash='a'.repeat(64);
  await fs.writeFile(path.join(library.root,'assets',hash+'.png'),Buffer.from('fixture'));
  const url=`library://assets/${hash}.png?library=${library.manifest.id}`;
  const response=await f.runtime.readLocalMedia(url,{headers:{range:'bytes=1-3'}});
  assert.equal(response.status,206);
  assert.equal(await response.text(),'ixt');
  assert.equal((await f.runtime.readLocalMedia(url.replace('library:','https:'))).status,400);
  await f.runtime.show();
  assert.equal(win.visible,true);
});

test('hosted browser opens and creates a project with native selection from the no-library state',async t=>{
  const f=await legacyRuntimeFixture(t);
  f.runtime.getWindow().hide();
  assert.equal((await f.runtime.invokeLocal('boot')).library,null);
  const chosen=path.join(f.temp,'picked-library'), untrusted=path.join(f.temp,'supplied-by-page');
  await fs.mkdir(chosen);
  await fs.mkdir(untrusted);
  let picks=0;
  f.dialog.showOpenDialog=async (...args)=>{
    picks++;
    assert.equal(args.length,1,'hidden Finder must not own the dialog');
    assert.ok(args[0].properties.includes('openDirectory'));
    return {canceled:picks===1,filePaths:[chosen]};
  };
  assert.equal(await f.runtime.invokeLocal('chooseLibrary',{path:untrusted}),null);
  assert.equal((await f.runtime.invokeLocal('boot')).library,null);
  await f.runtime.invokeLocal('createLibrary',{path:untrusted});
  assert.equal((await f.runtime.invokeLocal('boot')).library.root,chosen);
  assert.equal(await fs.stat(path.join(untrusted,'library.json')).catch(()=>null),null);
  const other=path.join(f.temp,'second-library');
  await fs.mkdir(other);
  await ownRequire('./library.cjs').createLibrary(other,'已有资料库');
  f.options.parentWindow={isVisible:()=>true,isDestroyed:()=>false};
  f.dialog.showOpenDialog=async (owner,options)=>{
    assert.equal(owner,f.options.parentWindow);
    assert.ok(options.properties.includes('openDirectory'));
    return {canceled:false,filePaths:[other]};
  };
  await f.runtime.invokeLocal('chooseLibrary',{path:untrusted});
  assert.equal((await f.runtime.invokeLocal('boot')).library.root,other);
});

test('switching libraries selects a different index while reusing the loaded model', async t => {
  const f = await fixture(t, { featureSync: async () => ({sharedFeatures:0}) });
  const modelPath = path.join(f.temp, 'model');
  await fs.mkdir(modelPath);
  await fs.writeFile(path.join(modelPath, 'manifest.json'), '{}');
  await fs.mkdir(f.options.profileRoot, {recursive:true});
  await fs.writeFile(path.join(f.options.profileRoot,'settings.json'), JSON.stringify({modelPath}));
  await f.runtime.start();
  await waitUntil(() => f.state.selectedIndex, 'initial index selected');
  const first = f.state.selectedIndex;
  const next = path.join(f.temp, 'other-project');
  const manifest = await ownRequire('./library.cjs').createLibrary(next,'Other project',false,{organizedMedia:true});
  f.dialog.showOpenDialog = async () => ({canceled:false,filePaths:[next]});
  await f.invoke('chooseLibrary');
  const response = await f.runtime.sharedInference({text:'菜单'});
  assert.equal(response.clip[0],1);
  await waitUntil(() => f.state.selectedIndex && f.state.selectedIndex !== first, 'second index selected');
  assert.equal(f.state.selectedIndex, path.join(f.options.cacheRoot,manifest.id,'vectors'));
  assert.equal(f.state.aiLoads.length,1);
  assert.equal(f.state.ai[0].closed,undefined);
});
