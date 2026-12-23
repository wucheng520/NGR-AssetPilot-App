const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  clipboard,
  globalShortcut,
  Tray,
  Menu,
  nativeImage,
  protocol,
  net,
  session: electronSession,
} = require("electron");
const fs = require("node:fs/promises");
const fss = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { pathToFileURL } = require("node:url");
const { Readable } = require("node:stream");
const sendFile = require("@fastify/send");
const chokidar = require("chokidar");
const {
  Library,
  createLibrary,
  atomicWrite,
  textRank,
} = require("./library.cjs");
const { AI } = require("./ai.cjs");
const { Catalog } = require("./catalog.cjs");
const { createInspector } = require("./media.cjs");
const { RuntimeComponents } = require("./runtime-components.cjs");
const { buildFinderTools } = require("./finder-tools.cjs");
const {
  recycleRoot,
  recycleFilePath,
  entryFor,
  readIndex,
  listTrash,
  trashImage,
  restoreImage,
} = require("./image-recycle.cjs");
const {
  summarizeEntries,
  classifyStorageError,
} = require("./index-schedule.cjs");

function registerFinderScheme(targetProtocol = protocol) {
  targetProtocol.registerSchemesAsPrivileged([{scheme:"library", privileges:{secure:true,standard:true,supportFetchAPI:true,stream:true}}]);
}

// Loading this module never starts a window or modifies the owning Electron app.
function createFinderRuntime(options = {}) {
const hosted = options.hosted === true;
// Per-window Windows chrome only. No application/nativeTheme value is changed.
const nativeTitleBar = process.platform === "win32";
const titleBarHeight = 28;
const titleBarColors = {
  light: { color: "#ffffff", symbolColor: "#1b2428" },
  dark: { color: "#202223", symbolColor: "#c5c7cb" },
};
const root = path.resolve(options.root || path.join(__dirname, ".."));
const resources = path.resolve(options.resourcesRoot || (app.isPackaged ? process.resourcesPath : root));
const mediaController = new AbortController();
let runtimeComponents;
let importingAiBundle = false;
let uninstallingModel = false;
let stoppingModelWorker = false;
const activeResources = () => runtimeComponents?.ready() ? runtimeComponents.directory : resources;
const inspectMedia = (file, type, previewRoot) => {
  const mediaRoot = activeResources();
  if (type === "image" && !fss.existsSync(path.join(mediaRoot, "media-tools", "ffprobe.exe"))) {
    const image = nativeImage.createFromPath(file);
    return image.isEmpty?.() === false ? {metadata:image.getSize()} : {};
  }
  return createInspector(mediaRoot, {signal:mediaController.signal})(file, type, previewRoot);
};
const runtimeVersion = options.version || require(path.join(root, "package.json")).version;
const pageFile = path.join(root, "dist", "index.html");
const pageURL = pathToFileURL(pageFile).href;
let runtimeSession, startPromise, initializing, disposed = false, disposal, ownsProtocol = false;
let registeredShortcut = null;
let suggestedLibraryPath;
const registeredChannels = [];
const activeRequests = new Set(), backgroundTasks = new Set();
function trackBackground(task) {
  const promise = Promise.resolve(task);backgroundTasks.add(promise);
  promise.then(()=>backgroundTasks.delete(promise),()=>backgroundTasks.delete(promise));
  return promise;
}
const runtimeProtocol = () => runtimeSession.protocol;
const checkAlive = () => {if(disposed)throw Error('扩展已关闭');};
let catalog;
let modelManager;
let standaloneMcp;
let readable;
let legacyProject;
let runtimeWrites = Promise.resolve();
const localMutationMethods=new Set(['save','restore','catalogSave','catalogImport','catalogReplace',
  'catalogPreview','taskAction','pickImages','addImage','importBytes','catalogImageDelete','catalogImageRestore']);
const browserMethods=new Set(['boot','list','projectStatus','refreshProject','taskSnapshot','taskAction',
  'catalogList','catalogSave','catalogPreview','catalogImageTrash',
  'catalogImageDelete','catalogImageRestore','save','history','restore','addImage','importBytes','settings',
  'models','loadModels','index','pauseIndex','rebuildIndex','search','syncStatus','syncCheckUpdates','asset',
  'chooseLibrary','createLibrary']);
const queuedMethods=new Set([...localMutationMethods,'chooseLibrary','createLibrary','createDemo','syncMigrate','rebuildIndex','catalogOpenFolder']);
function withRuntimeWrite(operation) {
  const task = runtimeWrites.catch(()=>{}).then(operation);
  runtimeWrites = task;
  return task;
}
async function runRequest(operation,needsWrite=false) {
  const execute=async()=>{checkAlive();return operation();};
  const task=needsWrite?withRuntimeWrite(execute):Promise.resolve().then(execute);
  activeRequests.add(task);
  try{return await task;}finally{activeRequests.delete(task);}
}
let lastViewSnapshot, viewRevision = 0, lastPublishedDiskSignature;
let features, featureExport, pollTimer, refreshing = false;
let storageState = {storage:'direct-folder',connected:false,writable:false,state:'read-error',phase:'尚未检查资料库文件夹',missingFiles:0,pendingRevisions:0,waitingCount:0,error:''};
let win,
  tray,
  library,
  watcher,
  ai,
  quitting = false,
  settings = {},
  settingsFile,
  cacheRoot,
  scanTimer;
let activeEntries = [];
let indexContentHash = null;
let indexInFlightHash = null;
let indexMappingHash = null;
let indexOperation = null;
let indexWorkerRunning = false;
let indexTerminalSeq = 0;
let indexTerminalPhase = "";
let generation = 0;
let indexGeneration = -1;
let loadedModelPath;
const finderIndexReady = () => ai.state.ready && indexGeneration === generation;
let loading = false;
let pendingIndex = false;
let indexPaused = false;
const browserEvents=[];
const browserEventStream=crypto.randomUUID();
let browserEventSequence=0;
const emit = (data) => {
  if (win && !win.isDestroyed()) win.webContents.send("quick:event", data);
  if (hosted) {
    browserEvents.push({sequence:++browserEventSequence,data});
    if (browserEvents.length>128) browserEvents.shift();
  }
};
function connectedStorage(missingFiles = 0, pendingRevisions = 0, writable = true) {
  const waitingCount = missingFiles + pendingRevisions;
  return {
    storage: "direct-folder",
    connected: true,
    writable,
    state: waitingCount ? "waiting-files" : "ready",
    phase: waitingCount
      ? `已连接 · 等待文件到齐（缺 ${missingFiles} 个原件，${pendingRevisions} 条修订尚未到齐）`
      : writable
        ? "普通文件夹 · 已连接（本地可写）"
        : "普通文件夹 · 已连接（本地只读）",
    missingFiles,
    pendingRevisions,
    waitingCount,
    error: "",
  };
}
function storageFailure(error) {
  const failure = classifyStorageError(error);
  const phase = failure.state === "folder-missing"
    ? "资料库文件夹暂时不可用（找不到目录或 library.json）；可点击“检查文件更新”重试"
    : failure.state === "permission-denied"
      ? "没有读取资料库文件夹的权限；恢复权限后点击“检查文件更新”重试"
      : failure.state === "identity-changed"
        ? "资料库标识已变化，请重新打开资料库"
        : "资料库文件读取失败；可点击“检查文件更新”重试";
  return {
    ...storageState,
    storage: "direct-folder",
    ...failure,
    connected: false,
    phase,
    missingFiles: 0,
    pendingRevisions: 0,
    waitingCount: 0,
    checkedAt: new Date().toISOString(),
  };
}
function storageChanged(next) {
  const { checkedAt: _next, localFeatures: _nextFeatures, ...nextComparable } = next;
  const { checkedAt: _old, localFeatures: _oldFeatures, ...oldComparable } = storageState;
  return JSON.stringify(nextComparable) !== JSON.stringify(oldComparable);
}
function publishStorage(next) {
  const changed = storageChanged(next);
  storageState = next;
  if (changed) emit({ event: "storage", ...storageState });
}
async function collectIndexSnapshot({ refresh = true } = {}) {
  const lib = library, cat = catalog;
  const libState = await lib.imageEntries();
  const catalogEntries = await cat.imageEntries({ refresh });
  const expectedCatalogEntries = cat.snapshot.records.filter(
    (record) => record.payload.kind === "asset" && !record.payload.deleted && record.payload.type === "image" && record.payload.file,
  ).length;
  const entries = [...libState.entries, ...catalogEntries];
  for (const record of cat.snapshot.records) {
    const payload = record.payload;
    if (!payload.deleted && payload.type === "video" && /^[a-f0-9]{64}$/.test(payload.previewHash || "")) {
      const file = path.join(cacheRoot, lib.manifest.id, "previews", payload.previewHash + ".jpg");
      try {
        await fs.access(file);
        entries.push({ hash: payload.previewHash, path: file, imageId: payload.id, systemId: payload.id, screenId: "" });
      } catch {}
    }
  }
  return {
    entries,
    missingFiles: libState.missing + Math.max(0, expectedCatalogEntries - catalogEntries.length),
    pendingRevisions: (lib.snapshot.pending || 0) + (cat.snapshot.pending || 0),
    ...summarizeEntries(entries),
  };
}
function localCachePath(...parts) {
  return path.join(cacheRoot,assertLibrary().manifest.id,...parts);
}
function assertLibrary() {
  checkAlive();
  if (!library) throw new Error("请先打开或新建资料库");
  return library;
}
function imageTrashItems(items) {
  const lib = assertLibrary(), id = lib.manifest.id;
  return items.map((item) => {
    let thumbnailURL = "";
    if (item.storage === "recycle" && item.stored)
      thumbnailURL =
        "library://recycle/" +
        encodeURIComponent(item.recordId) +
        "/" +
        encodeURIComponent(item.stored) +
        "?library=" +
        encodeURIComponent(id) +
        "&v=" +
        encodeURIComponent(item.mtimeMs || 0);
    else if (item.storage === "workspace" && item.file)
      thumbnailURL =
        "library://media/" +
        item.file +
        "?library=" +
        encodeURIComponent(id) +
        "&v=" +
        encodeURIComponent(item.mtimeMs || 0);
    return { ...item, thumbnailURL };
  });
}
async function persist() {
  await atomicWrite(settingsFile, JSON.stringify(settings, null, 2));
}
async function switchLibrary(dir, { needsSyncSetup = false } = {}) {
  checkAlive();
  const sourceRoot=await fs.realpath(dir).catch(error=>error.code==='ENOENT'?path.resolve(dir):Promise.reject(error));
  const manifest=JSON.parse(await fs.readFile(path.join(sourceRoot,'library.json'),'utf8'));
  if(manifest.format===3) {
    legacyProject={syncRoot:sourceRoot,projectId:manifest.id,name:manifest.name||'旧文件夹包'};
    const error=Error('旧文件夹包为只读迁移来源。请使用“迁移旧文件夹包到普通资料库”，不会自动创建空资料库。');
    error.code='LEGACY_FORMAT3';
    throw error;
  }
  const catalogOptions = await require("./catalog-current.cjs").prepareDesktopCatalog(sourceRoot);
  checkAlive();
  generation++;
  clearInterval(pollTimer);
  clearTimeout(scanTimer);
  await watcher?.close();
  await readable?.close();
  await detachFinderIndex();
  library?.close();
  legacyProject=null;
  library = await new Library(sourceRoot, cacheRoot).open();
  checkAlive();
  library.beforeWrite = checkAlive;
  catalog = new Catalog(library.root, { ...catalogOptions, currentWritesOnly: true });
  catalog.beforeWrite = checkAlive;
  await catalog.scan();
  checkAlive();
  readable = new (require('./readable-tree.cjs').ReadableTree)(library.root);
  library.afterSave = catalog.afterSave = ()=>readable.sync(true);
  await readable.sync(true);
  checkAlive();
  settings.libraryPath = library.root;
  settings.needsSyncSetup = needsSyncSetup;
  settings.legacyProject = null;
  await persist();
  const indexSnapshot = await collectIndexSnapshot({ refresh: false });
  activeEntries = indexSnapshot.entries;
  indexContentHash = null;
  indexInFlightHash = null;
  indexMappingHash = indexSnapshot.mappingHash;
  indexOperation = null;
  indexWorkerRunning = false;
  pendingIndex = false;
  checkAlive();
  watcher = chokidar.watch(
    [
      path.join(sourceRoot, "revisions"),
      path.join(sourceRoot, "assets"),
      path.join(sourceRoot, "catalog"),
      path.join(sourceRoot, "media"),
    ],
    {
      ignoreInitial: true,
      awaitWriteFinish: { stabilityThreshold: 1200, pollInterval: 200 },
      ignored: /(^|[\\/])\..*|\.tmp$|\.lock(?:[\\/]|$)/,
    },
  );
  watcher.on("all", () => {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(()=>trackBackground(refreshFromDisk()), 700);
  });
  pollTimer=setInterval(()=>trackBackground(refreshFromDisk()),5000);pollTimer.unref();
  storageState={
    ...connectedStorage(indexSnapshot.missingFiles,indexSnapshot.pendingRevisions),
    path:library.root,
    checkedAt:new Date().toISOString(),
  };
  lastPublishedDiskSignature = diskSignature(library, catalog);
  emit({ event: "library-changed" });
  if (settings.modelPath)
    trackBackground(loadModels()).catch(reportModelError);
  return library.manifest;
}
function diskSignature(lib, cat) {
  return JSON.stringify([lib.snapshot, cat.snapshot].map(s => [
    s.records.map(r=>[r.recordId,r.heads]), s.pending, s.warnings,
  ]));
}
async function refreshFromDisk(){
  if(disposed||refreshing||!library)return;
  if(fss.existsSync(path.join(library.root,'.git','index.lock')))return;
  refreshing=true;
  const gen = generation, lib = library, cat = catalog;
  let nextStorage=null,indexSnapshot=null,shouldIndex=false;
  try{
    const m=JSON.parse(await fs.readFile(path.join(lib.root,'library.json'),'utf8'));
    if(m.id!==lib.manifest.id){
      const error=Error('资料库标识已变化，请重新打开资料库');error.code='LIBRARY_IDENTITY_CHANGED';throw error;
    }
    let writable=true;
    try{await fs.access(lib.root,fss.constants.W_OK);}catch(error){if(error.code==='EACCES'||error.code==='EPERM'||error.code==='ENOENT')throw error;writable=false;}
    await lib.scan();await cat.scan();checkAlive();
    if (gen !== generation) return;
    indexSnapshot=await collectIndexSnapshot({ refresh: false });
    if (gen !== generation) return;
    const mappingChanged=indexSnapshot.mappingHash!==indexMappingHash;
    activeEntries=indexSnapshot.entries;
    indexMappingHash=indexSnapshot.mappingHash;
    const after=diskSignature(lib,cat);
    nextStorage={...connectedStorage(indexSnapshot.missingFiles,indexSnapshot.pendingRevisions,writable),path:lib.root,checkedAt:new Date().toISOString()};
    if(lastPublishedDiskSignature!==after||mappingChanged){
      await readable.sync();
      if(gen===generation){lastPublishedDiskSignature=after;emit({event:'library-changed'});}
    }
    shouldIndex=finderIndexReady()&&!indexPaused&&!indexOperation&&!indexWorkerRunning
      &&indexSnapshot.contentHash!==indexContentHash&&indexSnapshot.contentHash!==indexInFlightHash;
  }catch(e){
    if(disposed || gen !== generation)return;
    nextStorage={...storageFailure(e),path:lib.root};
  }finally{
    refreshing=false;
    if(nextStorage && gen === generation)publishStorage(nextStorage);
  }
  // Index failures belong to the AI state, not to folder connectivity.
  if(shouldIndex && gen === generation)try{await startIndex({snapshot:indexSnapshot});}catch(e){emit({event:'error',message:'图搜索引失败：'+e.message});}
}
function reportModelError(error) {
  if (disposed || error.code === "LIBRARY_CHANGED") return;
  if (!ai.state.ready) ai.state = { ready: false, phase: error.message };
  else ai.state = { ...ai.state, indexError: error.message };
  emit({ event: "error", message: error.message });
}
function checkIndexGeneration(gen) {
  checkAlive();
  if(gen !== generation) {
    const error = Error("资料库已切换");
    error.code = "LIBRARY_CHANGED";
    throw error;
  }
}
async function detachFinderIndex() {
  indexPaused = true;
  indexGeneration = -1;
  features = null;
  await Promise.allSettled([indexLoad?.promise, indexOperation, featureExport].filter(Boolean));
  if (ai.state.ready) await ai.call("select_index");
  indexContentHash = indexInFlightHash = null;
  indexWorkerRunning = pendingIndex = false;
}
let modelLoadPromise, indexLoad;
function ensureModelLoaded() {
  checkAlive();
  if (stoppingModelWorker) throw Error("正在卸载模型");
  if (ai.state.ready && loadedModelPath === settings.modelPath) return Promise.resolve(ai.state);
  if (!settings.modelPath) throw Error("请先选择独立模型包文件夹");
  if (!modelLoadPromise) {
    const modelPath = settings.modelPath;
    loading = true;
    modelLoadPromise = ai.load(modelPath, path.join(cacheRoot, "shared-inference"))
      .then(result => { loadedModelPath = modelPath; return result; })
      .finally(() => { modelLoadPromise = null; loading = false; });
  }
  return modelLoadPromise;
}
function loadModels() {
  const gen = generation;
  if (indexLoad?.gen === gen) return indexLoad.promise;
  const promise = loadModelsOnce(gen).finally(() => {
    if (indexLoad?.promise === promise) indexLoad = null;
  });
  indexLoad = { gen, promise };
  return promise;
}
async function loadModelsOnce(gen) {
  const lib = assertLibrary();
  const result = await ensureModelLoaded();
  checkIndexGeneration(gen);
  if (!finderIndexReady()) {
    const manifest = JSON.parse(await fs.readFile(path.join(settings.modelPath, "manifest.json"), "utf8"));
    checkIndexGeneration(gen);
    const local = path.join(cacheRoot, lib.manifest.id);
    const index = await ai.call("select_index", { cache: path.join(local, "vectors") });
    checkIndexGeneration(gen);
    ai.state = { ...ai.state, ...index };
    features = new (require("./git-features.cjs").GitFeatures)(path.join(local, "features"), local, ai, manifest);
    indexGeneration = gen;
    indexPaused = false;
  }
  try { await startIndex(); }
  catch (error) { reportModelError(error); }
  checkIndexGeneration(gen);
  return result;
}
function startIndex(options={}) {
  if(indexOperation)return indexOperation;
  const gen = generation;
  const operation=(async()=>{
    try {
      const snapshot=options.snapshot||await collectIndexSnapshot();
      checkIndexGeneration(gen);
      activeEntries=snapshot.entries;
      indexMappingHash=snapshot.mappingHash;
      const result=await performIndex(snapshot, gen);
      checkIndexGeneration(gen);
      delete ai.state.indexError;
      return result;
    }
    catch(e) {if(e.code !== "LIBRARY_CHANGED" && ai.state.ready)ai.state={...ai.state,indexError:e.message};throw e;}
  })();
  const wrapped=operation.finally(()=>{if(indexOperation===wrapped)indexOperation=null;});
  indexOperation=wrapped;
  return wrapped;
}
async function performIndex(snapshot, gen) {
  checkIndexGeneration(gen);
  if(indexPaused)return {running:false,paused:true};
  assertLibrary();
  if (!finderIndexReady()) throw new Error("AI 索引尚未加载");
  if (features) {
    const localFeatures = await features.sync(snapshot.entries);
    checkIndexGeneration(gen);
    storageState = { ...storageState, localFeatures: localFeatures.sharedFeatures };
  }
  if(indexPaused)return {running:false,paused:true};
  const indexed=await ai.call('index_status',{hashes:snapshot.entries.map(e=>e.hash)});
  checkIndexGeneration(gen);
  if(indexed.done===indexed.total){
    if(indexPaused)return {running:false,paused:true,...indexed};
    indexContentHash=snapshot.contentHash;
    indexInFlightHash=null;
    indexWorkerRunning=false;
    pendingIndex=false;
    return {running:false,...indexed};
  }
  if(indexPaused)return {running:false,paused:true,...indexed};
  pendingIndex=false;
  const terminalBefore=indexTerminalSeq;
  const result = await ai.call("index", { entries: snapshot.entries });
  checkIndexGeneration(gen);
  const terminalDuringCall=indexTerminalSeq>terminalBefore;
  if(indexPaused)return {...result,running:false,paused:true};
  if(terminalDuringCall){
    // The worker starts its thread before returning running:true. A terminal
    // event emitted during the call must win over the later response.
    if(indexTerminalPhase==='索引完成'&&!result.alreadyRunning)indexContentHash=snapshot.contentHash;
    indexInFlightHash=null;
    indexWorkerRunning=false;
    pendingIndex=false;
    return result;
  }
  if(result.running===false&&result.done===result.total){
    indexContentHash=snapshot.contentHash;
    indexInFlightHash=null;
    indexWorkerRunning=false;
    pendingIndex=false;
    return result;
  }
  pendingIndex=!!result.alreadyRunning;
  indexWorkerRunning=true;
  indexInFlightHash=result.alreadyRunning?null:snapshot.contentHash;
  return result;
}
async function list() {
  const lib = assertLibrary();
  const { missing } = await lib.imageEntries();
  return {
    manifest: lib.manifest,
    root: lib.root,
    records: lib.snapshot.records,
    warnings: lib.snapshot.warnings,
    pending: lib.snapshot.pending,
    missing,
    ai: ai.state,
    storage: storageState,
  };
}
function registerShortcut(shortcut) {
  if (hosted) return;
  if (typeof shortcut !== "string" || shortcut.length > 100)
    throw new Error("快捷键格式不正确");
  const old = settings.shortcut;
  if (registeredShortcut) globalShortcut.unregister(registeredShortcut);
  registeredShortcut = null;
  let registered = false;
  try {
    registered = globalShortcut.register(shortcut, () => {
      win.show();
      win.focus();
      emit({ event: "focus-search" });
    });
  } catch {}
  if (registered) registeredShortcut = shortcut;
  if (!registered) {
    if (old) {
      const restored = globalShortcut.register(old, () => {
        win.show();
        win.focus();
      });
      if (restored) registeredShortcut = old;
    }
    throw new Error("快捷键格式无效或已被占用；已保留原快捷键配置");
  }
}
function icon() {
  return nativeImage.createFromPath(
    path.join(__dirname, "assets", "lingtu-search-256.png"),
  );
}
const localTaskStores = new Map();
function localTasks(){assertLibrary();const file=localCachePath('processing-tasks.json');if(!localTaskStores.has(file))localTaskStores.set(file,new (require('./local-tasks.cjs').LocalTasks)(file));return localTaskStores.get(file);}
let updater;
const handlers = {
  windowTheme: (theme) => {
    if (!nativeTitleBar) return false;
    if (theme !== "light" && theme !== "dark") throw Error("未知窗口主题");
    if (!win || win.isDestroyed()) throw Error("窗口不可用");
    win.setTitleBarOverlay({ ...titleBarColors[theme], height: titleBarHeight });
    return true;
  },
  importBytes: async a=>{
    assertLibrary();
    if(typeof a.name!=='string'||!a.name||a.name!==path.basename(a.name)||typeof a.base64!=='string'||a.base64.length>180*1024*1024)throw Error('导入文件无效或过大，请使用导入按钮选择原文件');
    const dir=await fs.mkdtemp(path.join(app.getPath('temp'),'qif-import-'));
    try{
      const file=path.join(dir,a.name);await fs.writeFile(file,Buffer.from(a.base64,'base64'));
      emit({event:'upload-progress',project:library.manifest.id,state:'running',done:a.done||0,total:a.total||1,name:a.name});
      const p=await catalog.importFile(file,a.folderId||'',settings.editor);
      await localTasks().run(p,async()=>{
        if(['image','video','audio'].includes(p.type)){
          const info=await inspectMedia(catalog.filePath(p.file),p.type,localCachePath('previews'));
          const row=catalog.snapshot.records.find(r=>r.recordId===p.id);await catalog.save({...p,...info},row.heads,settings.editor);
        }
      });
      emit({event:'upload-progress',project:library.manifest.id,state:(a.done||0)+1===(a.total||1)?'complete':'running',done:(a.done||0)+1,total:a.total||1});
      emit({event:'library-changed'});if(ai.state.ready)void startIndex().catch(()=>{});return p;
    }finally{await fs.rm(dir,{recursive:true,force:true});}
  },
  projectStatus:()=>({path:library?.root,...storageState}),
  refreshProject:async()=>{await refreshFromDisk();return handlers.boot();},
  updater: async(a)=>{
    if (hosted) {
      if (!a?.action || a.action === "status") return {current:runtimeVersion, hosted:true, installable:false, phase:"host-managed"};
      throw Error("扩展更新由 AI资源领航管理，请在宿主的扩展管理中更新");
    }
    if(!['status','source','check','download','install'].includes(a?.action))throw Error('未知更新操作');
    if(!updater){updater=new (require('./updater.cjs').Updater)({root:app.isPackaged?path.dirname(app.getPath('exe')):null,cache:path.join(app.getPath('userData'),'updates'),current:app.getVersion(),script:path.join(__dirname,'apply-desktop-update.ps1'),flavor:'desktop-rtx',onInstall:()=>app.exit(0)});}
    return updater[a.action](a.repository);
  },
  localMcp: async({action='status'}={})=>{
    if (hosted) throw Error('请在 AI资源领航中管理 MCP');
    if (!standaloneMcp) standaloneMcp=require('./finder-mcp.cjs').createStandaloneMcp({
      getTools:runtime.getLocalTools,version:runtimeVersion,
    });
    switch(action) {
      case 'status': return standaloneMcp.status();
      case 'enable': return standaloneMcp.enable();
      case 'disable': return standaloneMcp.disable();
      case 'copyToken': {
        const token=standaloneMcp.token();
        if (!token) throw Error('请先开启 MCP');
        clipboard.writeText(token);
        return standaloneMcp.status();
      }
      default: throw Error('未知 MCP 操作');
    }
  },
  taskSnapshot: async a => localTasks().snapshot(a||{},catalog,library,ai),
  taskAction: async a => {const tasks=localTasks();await tasks.ready;const job=tasks.jobs.find(j=>j.id===a.id);if(!job||a.action!=='retry'||job.state!=='failed')throw Error('此任务不能重试');await handlers.catalogPreview({id:job.assetId});job.state='complete';job.error='';await tasks.save();return {ok:true};},
  catalogList: async (request) => {
    assertLibrary();
    // openLibrary, successful writes and the external-change watcher publish a scanned snapshot.
    // Explicit reads (including conflict checks) still go to disk.
    if (request?.observedLibrary) {
      if (request.observedLibrary !== library.manifest.id) throw Error("资料库已切换");
      if (request.refreshDisk || !catalog.snapshot) await catalog.scan();
      if (request.observedLibrary !== library.manifest.id) throw Error("资料库已切换");
      if (lastViewSnapshot !== catalog.snapshot) {
        lastViewSnapshot = catalog.snapshot;
        viewRevision++;
      }
      if (request.revision === viewRevision) return { unchanged: true };
      return { ...catalog.snapshot, viewRevision };
    }
    return catalog.scan();
  },
  catalogCommentsExport: async (a) => {
    assertLibrary();
    await catalog.scan();
    const comments = catalog.snapshot.records.filter(
      (r) =>
        r.payload.kind === "comment" &&
        a.ids.includes(r.payload.assetId) &&
        !r.payload.deleted,
    );
    const d = await dialog.showSaveDialog(win, {
      title: "导出评论（Excel 可打开）",
      defaultPath: "素材评论.csv",
      filters: [{ name: "CSV", extensions: ["csv"] }],
    });
    if (d.canceled) return;
    checkAlive();
    const cell = (v) =>
      '"' +
      String(v ?? "")
        .replace(/^[=+@\-\t\r]/, "'$&")
        .replace(/"/g, '""') +
      '"';
    const lines = [
      ["素材 ID", "作者", "时间", "评论"],
      ...comments.map((r) => [
        r.payload.assetId,
        r.editor,
        r.updatedAt,
        r.payload.name,
      ]),
    ];
    await fs.writeFile(
      d.filePath,
      "\ufeff" + lines.map((row) => row.map(cell).join(",")).join("\r\n"),
    );
    return comments.length;
  },
  catalogSave: async (a) => {
    assertLibrary();
    const r = await catalog.save(a.payload, a.parents, settings.editor);
    emit({ event: "library-changed" });
    return r;
  },
  catalogImport: async (a) => {
    assertLibrary();
    const c = catalog;
    const d = await dialog.showOpenDialog(win, {
      title: a?.directory ? "导入文件夹内所有图片（包含子文件夹）" : "导入素材（复制原文件）",
      properties: a?.directory ? ["openDirectory"] : ["openFile", "multiSelections"],
    });
    if (d.canceled) return [];
    checkAlive();
    const files = [];
    const extensions = new Set(require('./image-extensions.json'));
    const collect = async (dir) => {
      checkAlive();
      for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) await collect(file);
        else if (entry.isFile() && extensions.has(path.extname(file).slice(1).toLowerCase())) files.push(file);
      }
    };
    if (a?.directory) await collect(d.filePaths[0]);
    else files.push(...d.filePaths);
    if (a?.directory && !files.length) throw Error('所选文件夹及子文件夹中没有可导入的图片');
    const result = [];
    let uploaded=0;
    try {
    for (const file of files) {
      checkAlive();
      emit({event:"upload-progress",project:library.manifest.id,state:"running",done:uploaded,total:files.length,name:path.basename(file)});
      let destination = a?.folderId || '';
      if (a?.directory) {
        const relative = path.relative(path.dirname(d.filePaths[0]), path.dirname(file));
        for (const name of relative.split(path.sep)) {
          checkAlive();
          await c.scan();
          let f = c.snapshot.records.find(r => r.payload.kind === 'folder' && !r.payload.deleted && r.payload.name === name && (r.payload.folderId || '') === destination)?.payload;
          if (!f) {
            f = { id: crypto.randomUUID(), kind: 'folder', name, folderId: destination };
            await c.save(f, [], settings.editor);
          }
          destination = f.id;
        }
      }
      const p = await c.importFile(file, destination, settings.editor);
      uploaded++;
      await localTasks().run(p,async()=>{
      if (["video", "audio", "image"].includes(p.type)) {
        const info = await inspectMedia(
          c.filePath(p.file),
          p.type,
          localCachePath("previews"),
        );
        const row = c.snapshot.records.find((r) => r.recordId === p.id);
        await c.save({ ...p, ...info }, row.heads, settings.editor);
      }
      });
      result.push(p);
    }
    emit({event:"upload-progress",project:library.manifest.id,state:"complete",done:uploaded,total:files.length});
    } catch(e) {emit({event:"upload-progress",project:library.manifest.id,state:"failed",done:uploaded,total:files.length,error:e.message});throw e;} finally {emit({event:"library-changed"});}
    if(ai.state.ready)void startIndex().catch(()=>{});
    return result;
  },
  catalogImageTrash: async () => {
    assertLibrary();
    const base = localCachePath();
    const items = await listTrash({ catalog, cacheRoot: base });
    return { rootPath: recycleRoot(base), items: imageTrashItems(items) };
  },
  catalogImageTrashOpen: async () => {
    assertLibrary();
    const root = recycleRoot(localCachePath());
    await fs.mkdir(root, { recursive: true });
    const error = await shell.openPath(root);
    if (error) throw Error(error);
    return root;
  },
  catalogImageDelete: async (a) => {
    assertLibrary();
    const result = await trashImage({
      catalog,
      library,
      cacheRoot: localCachePath(),
      id: a?.id,
      parents: a?.parents || [],
      editor: settings.editor,
    });
    emit({ event: "library-changed" });
    return result;
  },
  catalogImageRestore: async (a) => {
    assertLibrary();
    const result = await restoreImage({
      catalog,
      library,
      cacheRoot: localCachePath(),
      id: a?.id,
      parents: a?.parents || [],
      editor: settings.editor,
    });
    emit({ event: "library-changed" });
    return result;
  },
  catalogOpenFolder: async (a) => {
    const lib = assertLibrary();
    if (a?.project !== lib.manifest.id) throw Error("资料库已切换，请重新选择文件夹");
    await catalog.scan();
    const relative = catalog.mediaFolders?.get(a?.id);
    if (!relative) throw Error("文件夹已删除或尚未同步");
    const mediaPath = "media/" + relative;
    const folder = await readable.safe(lib.root, mediaPath);
    const stat = await fs.stat(folder).catch(error => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (stat && !stat.isDirectory()) throw Error("本地路径被文件占用，无法打开文件夹");
    if (!stat) {
      if (!storageState.writable) throw Error("资料库当前无法写入，尚未建立本地文件夹");
      checkAlive();
      await fs.mkdir(folder, { recursive: true });
    }
    await readable.safe(lib.root, mediaPath);
    checkAlive();
    const error = await shell.openPath(folder);
    if (error) throw Error(error);
  },
  catalogReveal: async (a) => {
    assertLibrary();
    await catalog.scan();
    const p = catalog.snapshot.records.find(
      (r) => r.recordId === a.id,
    )?.payload;
    if (!p?.file) throw Error("素材不存在");
    shell.showItemInFolder(catalog.filePath(p.file, p.folderId));
  },
  catalogPreview: async (a) => {
    assertLibrary();
    await catalog.scan();
    const r = catalog.snapshot.records.find((r) => r.recordId === a.id);
    if (!r?.payload.file) throw Error("素材不存在");
    const p = r.payload;
    const info = await inspectMedia(
      catalog.filePath(p.file),
      p.type,
      localCachePath("previews"),
    );
    const updated = {...p, ...info};
    if (!info.mediaWarning) delete updated.mediaWarning;
    await catalog.save(updated, r.heads, settings.editor);
    emit({ event: "library-changed" });
  },
  catalogReplace: async (a) => {
    assertLibrary();
    const c = catalog;
    await c.scan();
    const old = c.snapshot.records.find((r) => r.recordId === a.id);
    if (!old?.payload.file) throw Error("系统效果图请在系统编辑器中更新");
    const d = await dialog.showOpenDialog(win, {
      title: "选择替换文件",
      properties: ["openFile"],
    });
    if (d.canceled) return;
    checkAlive();
    const p = await c.importFile(
      d.filePaths[0],
      old.payload.folderId,
      settings.editor,
      false,
    );
    const info = await inspectMedia(
      c.filePath(p.file),
      p.type,
      localCachePath("previews"),
    );
    await c.save(
      {
        ...old.payload,
        file: p.file,
        type: p.type,
        size: p.size,
        previewHash: null,
        metadata: null,
        ...info,
      },
      old.heads,
      settings.editor,
    );
    emit({ event: "library-changed" });
  },
  catalogExport: async (a) => {
    const lib = assertLibrary(),
      c = catalog;
    await c.scan();
    const d = await dialog.showOpenDialog(win, {
      title: "选择离线分享包保存位置",
      properties: ["openDirectory"],
    });
    if (d.canceled) return null;
    checkAlive();
    const dest = path.join(
      d.filePaths[0],
      "离线素材包-" + crypto.randomUUID().slice(0, 8),
    );
    await fs.mkdir(path.join(dest, "files"), { recursive: true });
    const exported = [];
    for (const id of a.ids || []) {
      checkAlive();
      let p = c.snapshot.records.find((r) => r.recordId === id)?.payload,
        source;
      if (p?.file) source = c.filePath(p.file);
      else {
        for (const r of lib.snapshot.records)
          for (const s of r.payload.screens)
            for (const im of s.images)
              if ("sys_" + im.id === id) {
                p = {
                  ...p,
                  id,
                  name: im.name,
                  type: "image",
                  system: r.payload.name,
                  engines: s.engines,
                  uiFigma: s.uiFigma,
                  stitchFigma: s.stitchFigma,
                  assemblyFigma: s.assemblyFigma,
                  gm: [...r.payload.gm, ...s.gm],
                  file: im.hash + "." + im.ext,
                };
                source = lib.assetPath(im);
              }
      }
      if (!p || !source) continue;
      await fs.copyFile(source, path.join(dest, "files", p.file));
      exported.push({
        ...p,
        comments: c.snapshot.records
          .filter(
            (r) =>
              r.payload.kind === "comment" &&
              r.payload.assetId === id &&
              !r.payload.deleted,
          )
          .map((r) => r.payload),
      });
    }
    checkAlive();
    await fs.writeFile(
      path.join(dest, "资料.json"),
      JSON.stringify(exported, null, 2),
    );
    const escaped = JSON.stringify(exported).replace(/</g, "\\u003c");
    await fs.writeFile(
      path.join(dest, "index.html"),
      `<!doctype html><meta charset="utf-8"><title>离线素材包</title><style>body{background:#202122;color:#eee;font:15px system-ui;padding:32px}article{padding:20px;border-bottom:1px solid #444}img,video{max-width:640px;max-height:360px}pre{white-space:pre-wrap}a{color:#65acff}</style><h1>离线素材包</h1><p>资料为导出时的副本。评论不会写回原资料库。</p><main></main><script>const data=${escaped};for(const p of data){const a=document.createElement('article'),h=document.createElement('h2');h.textContent=p.name;a.append(h);if(['image','video','audio'].includes(p.type)){const m=document.createElement(p.type==='image'?'img':p.type);m.src='files/'+p.file;m.controls=true;a.append(m)}const l=document.createElement('a');l.textContent='下载原文件';l.href='files/'+p.file;l.download=p.name;a.append(l);const pre=document.createElement('pre');pre.textContent=JSON.stringify(p,null,2);a.append(pre);document.querySelector('main').append(a)}</script>`,
    );
    shell.showItemInFolder(path.join(dest, "index.html"));
    return { path: dest, count: exported.length };
  },
  boot: async () => ({
    settings: {
      ...settings,
      hosted, version:runtimeVersion,
      shortcutActive: hosted ? undefined : globalShortcut.isRegistered(settings.shortcut),
      legacyProject: legacyProject || settings.legacyProject || null,
    },
    library: library ? await list() : null,
  }),
  list,
  save: async (a) => {
    const r = await assertLibrary().save(
      a.payload,
      a.parents,
      settings.editor,
      settings.device,
      { merge: !!a.merge },
    );
    emit({ event: "library-changed" });
    return r;
  },
  history: (a) => assertLibrary().history(a.recordId),
  restore: async (a) => {
    const lib = assertLibrary();
    const revision = lib.history(a.recordId).find((x) => x.id === a.revisionId);
    if (!revision) throw new Error("历史版本不存在");
    const current = lib.snapshot.records.find((x) => x.recordId === a.recordId);
    if (current.conflict) throw new Error("请先合并当前冲突");
    return lib.save(
      { ...revision.payload, deleted: false },
      current.heads,
      settings.editor,
      settings.device,
    );
  },
  pickImages: async () => {
    assertLibrary();
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: "添加效果图",
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp"] }],
    });
    if (canceled) return [];
    checkAlive();
    const results = [];
    for (const file of filePaths) {
      checkAlive();
      results.push(
        await library.addImage(await fs.readFile(file), path.basename(file)),
      );
    }
    return results;
  },
  addImage: (a) =>
    assertLibrary().addImage(Buffer.from(a.base64, "base64"), a.name),
  chooseLibrary: async () => {
    const d = await showLibraryPicker({
      title: "选择资料库文件夹（可由 ArtHub 直接同步）",
      defaultPath: suggestedLibraryPath,
      properties: ["openDirectory"],
    });
    if(d.canceled)return null;
    try {return await switchLibrary(d.filePaths[0]);}
    catch(error) {
      if(error.code==='LEGACY_FORMAT3') {
        settings.legacyProject={...legacyProject};
        await persist();
        emit({event:'library-changed'});
      }
      throw error;
    }
  },
  syncChooseDirectory: async () => {
    throw Error('文件夹包创建与人工提交已停用；请直接打开普通资料库文件夹，或使用“迁移旧文件夹包”。');
  },
  syncDismissSetup: async () => {
    settings.needsSyncSetup=false;
    await persist();
    return true;
  },
  syncMigrate: async () => {
    const sourcePick=await dialog.showOpenDialog(win,{title:'选择旧的 ArtHub 文件夹包项目（只读）',properties:['openDirectory']});
    if(sourcePick.canceled)return null;
    const sourceRoot=await fs.realpath(sourcePick.filePaths[0]);
    const old=JSON.parse(await fs.readFile(path.join(sourceRoot,'library.json'),'utf8'));
    if(old.format!==3||old.storage!=='folder-packages')
      throw Error('所选目录不是旧的文件夹包项目');
    const sourceKey=crypto.createHash('sha256').update(sourceRoot.toLowerCase()).digest('hex').slice(0,24);
    let dataRoot=settings.folderProjects?.[sourceKey]?.dataRoot;
    if(!dataRoot) {
      const candidate=path.join(settings.packageDataRoot || path.join(cacheRoot,'folder-workspaces'),old.id,sourceKey);
      if(fss.existsSync(path.join(candidate,'state.json')))dataRoot=candidate;
    }
    if(!dataRoot) {
      const warning=await dialog.showMessageBox(win,{type:'warning',buttons:['取消','继续迁移'],defaultId:0,cancelId:0,
        message:'没有找到这个旧项目的本机工作区。',
        detail:'将继续只读迁移旧同步目录中已完整提交的数据。旧本机未提交草稿若在其他位置，不会被自动发现；旧目录不会被删除。'});
      if(warning.response!==1)return null;
    }
    const targetPick=await dialog.showOpenDialog(win,{title:'选择空文件夹作为迁移后的普通资料库',properties:['openDirectory','createDirectory']});
    if(targetPick.canceled)return null;
    const target=targetPick.filePaths[0];
    emit({event:'sync-changed'});
    const migrated=await require('./direct-sync-migrate.cjs').migrateLegacyProject({
      syncRoot:sourceRoot,dataRoot,target,cacheRoot,
    });
    await switchLibrary(migrated.target);
    settings.libraryPath=migrated.target;
    settings.legacyProject=null;
    await persist();
    emit({event:'library-changed'});
    emit({event:'sync-changed'});
    return {...migrated,manifest:library.manifest};
  },
  syncStatus: async () => {
    const legacy=legacyProject || settings.legacyProject || null;
    const cache=library ? localCachePath() : cacheRoot;
    const legacyOnly=!!legacy&&!library;
    const connected=!!library&&storageState.connected===true;
    return {
      mode: legacyOnly ? 'legacy-format3' : 'direct-folder',
      syncRoot: library?.root || legacy?.syncRoot || '',
      dataRoot: cache,
      connected,
      writable: connected&&storageState.writable===true,
      state: legacyOnly ? 'legacy' : storageState.state || 'read-error',
      phase: legacyOnly ? '检测到旧文件夹包，只能只读迁移' : storageState.phase,
      missingFiles: connected?storageState.missingFiles||0:0,
      pendingRevisions: connected?storageState.pendingRevisions||0:0,
      waitingCount: connected?storageState.waitingCount||0:0,
      checkedAt: storageState.checkedAt||'',
      checking: false,
      error: connected?'':storageState.error||'',
      pendingScopes: [],
      waiting: [],
      conflicts: [],
      prepared: null,
      legacy,
    };
  },
  syncSubmit: async () => { throw Error('人工提交与文件夹包发布已停用；普通保存会直接写入资料库文件夹，由 ArtHub 同步。'); },
  syncRetryTask: async () => { throw Error('文件夹包发布重试已停用。'); },
  syncCancelTask: async () => { throw Error('文件夹包发布已停用。'); },
  syncDiscardTask: async () => { throw Error('文件夹包发布已停用。'); },
  syncHistory: async () => [],
  syncImportLateCommit: async () => { throw Error('旧文件夹包写入已停用；请使用“迁移旧文件夹包”只读复制。'); },
  syncCreateCheckpoint: async () => { throw Error('文件夹包检查点已停用。'); },
  syncCleanupHistory: async () => { throw Error('文件夹包历史清理已停用。'); },
  syncRestoreAsDraft: async () => { throw Error('旧文件夹包写入已停用；请使用“迁移旧文件夹包”只读复制。'); },
  syncChooseDataDirectory: async () => { throw Error('文件夹包本机工作区已停用；普通资料库直接使用共享文件夹和本机缓存。'); },
  syncCheckUpdates: async () => {
    if(library)await refreshFromDisk();
    return handlers.boot();
  },
  createLibrary: async (a) => {
    const d = await showLibraryPicker({
      title: "选择一个空文件夹作为新资料库（可由 ArtHub 直接同步）",
      properties: ["openDirectory", "createDirectory"],
    });
    if (d.canceled) return null;
    checkAlive();
    await createLibrary(d.filePaths[0], a?.name, false, { organizedMedia: true, currentCatalog: true });
    return switchLibrary(d.filePaths[0]);
  },
  createDemo: async () => {
    const d = await dialog.showOpenDialog(win, {
      title: "选择空文件夹保存演示资料库（可由 ArtHub 同步）",
      properties: ["openDirectory", "createDirectory"],
    });
    if (d.canceled) return null;
    checkAlive();
    const dest = d.filePaths[0];
    if ((await fs.readdir(dest)).length)
      throw new Error("请选择空文件夹，不会覆盖现有资料");
    await fs.cp(path.join(resources, "demo", "library"), dest, {
      recursive: true,
      force: false,
      errorOnExist: true,
    });
    const manifest = JSON.parse(
      await fs.readFile(path.join(dest, "library.json"), "utf8"),
    );
    manifest.id = crypto.randomUUID();
    await atomicWrite(
      path.join(dest, "library.json"),
      JSON.stringify(manifest, null, 2),
    );
    return switchLibrary(dest);
  },
  settings: () => ({
    ...settings,
    hosted, version:runtimeVersion,
      shortcutActive: hosted ? undefined : globalShortcut.isRegistered(settings.shortcut),
    legacyProject: legacyProject || settings.legacyProject || null,
  }),
  updateSettings: async (a) => {
    if (typeof a.editor === "string")
      settings.editor = a.editor.trim().slice(0, 200) || "未命名维护者";
    if (
      !hosted && a.shortcut &&
      (a.shortcut !== settings.shortcut ||
        !globalShortcut.isRegistered(a.shortcut))
    ) {
      registerShortcut(a.shortcut);
      settings.shortcut = a.shortcut;
    }
    await persist();
    return {
      ...settings,
      hosted, version:runtimeVersion,
      shortcutActive: hosted ? undefined : globalShortcut.isRegistered(settings.shortcut),
    };
  },
  models: async (a = {}) => {
    if (uninstallingModel && a.action !== 'status') throw Error('正在卸载模型');
    if (importingAiBundle && !['status', 'cancel'].includes(a.action || 'status'))
      throw Error('离线扩展包正在导入');
    switch(a.action || 'status') {
      case 'status': return modelStatus();
      case 'uninstall': {
        if (modelManager.busy || runtimeComponents.status().busy) throw Error("模型正在处理，请稍候");
        const previous = settings.modelPath;
        if (!modelManager.owns(previous)) throw Error("此模型不是由快速找界面安装");
        uninstallingModel = true;
        let stopped = false;
        try {
          const { response } = await dialog.showMessageBox(win, {
            type: "question",
            buttons: ["取消", "卸载模型"],
            defaultId: 0,
            cancelId: 0,
            message: "卸载当前 AI 搜图模型？",
            detail: "卸载后需重新下载或导入模型才能使用 AI 搜图。资料库和导入用的 ZIP 会保留。",
          });
          if (response !== 1) break;
          checkAlive();
          generation++;
          stoppingModelWorker = true;
          stopped = true;
          ai.close();
          await detachFinderIndex();
          loadedModelPath = null;
          await modelManager.uninstall(previous, async () => {
            settings.modelPath = "";
            try {
              await persist();
            } catch (error) {
              settings.modelPath = previous;
              throw error;
            }
          });
        } finally {
          uninstallingModel = stoppingModelWorker = false;
          if (stopped) {
            emit({ event: "library-changed" });
            if (settings.modelPath && library && !disposed) {
              void trackBackground(loadModels()).catch(reportModelError);
            }
          }
        }
        break;
      }
      case 'download-all': {
        if (modelManager.busy || loading) throw Error('模型正在处理，请稍候');
        await runtimeComponents.install();
        checkAlive();
        if (!settings.modelPath) modelManager.download();
        else if (!ai.state.ready) await loadModels();
        return modelStatus();
      }
      case 'import-zip': {
        if (modelManager.busy || loading) throw Error('模型正在处理，请稍候');
        const picked = await dialog.showOpenDialog(win, {
          title:'导入 ZIP 包',
          properties:['openFile'],
          filters:[{name:'ZIP', extensions:['zip']}],
        });
        if (picked.canceled) return modelStatus();
        checkAlive();
        const file = picked.filePaths[0];
        // The runtime installer verifies the pinned hash before extracting any files.
        if ((await fs.stat(file)).size === runtimeComponents.status().bytes) {
          await runtimeComponents.install(file);
          if (settings.modelPath && !ai.state.ready) await loadModels();
        } else {
          if (importingAiBundle || modelManager.busy || loading) throw Error('模型正在处理，请稍候');
          importingAiBundle = true;
          try {
            const imported = await require('./ai-bundle.cjs').importBundle(file, {
              runtimeComponents, modelManager, checkAlive, additionalComponents: options.additionalAiComponents,
            });
            if (!imported) modelManager.import(file, true);
          } finally {
            importingAiBundle = false;
          }
        }
        return modelStatus();
      }
      case 'download-runtime':
      case 'import-runtime': {
        let file;
        if (a.action === 'import-runtime') {
          const picked = await dialog.showOpenDialog(win, {
            title:'选择官方 0.7.5 扩展 ZIP',
            properties:['openFile'],
            filters:[{name:'ZIP', extensions:['zip']}],
          });
          if (picked.canceled) return modelStatus();
          file = picked.filePaths[0];
        }
        await runtimeComponents.install(file);
        if (settings.modelPath && !ai.state.ready) await loadModels();
        return modelStatus();
      }
      case 'download': if(loading) throw Error('模型加载中，请稍候'); return modelManager.download();
      case 'cancel': return modelManager.cancel();
      case 'open': {
        const dir = settings.modelPath || modelManager.root;
        await fs.mkdir(dir, {recursive:true});
        const error = await shell.openPath(dir); if(error) throw Error(error);
        return modelManager.status();
      }
      default: throw Error('未知模型操作');
    }
    return modelStatus();
  },
  chooseModels: async (a = {}) => {
    if (uninstallingModel) throw Error("正在卸载模型");
    if(modelManager.busy || loading) throw Error('模型正在处理，请稍候');
    const d = await dialog.showOpenDialog(win, {
      title: a.zip ? '导入 RTX 模型 ZIP 包' : '导入包含 manifest.json 的 RTX 模型文件夹',
      properties: [a.zip ? 'openFile' : 'openDirectory'],
      ...(a.zip ? {filters:[{name:'RTX 模型包', extensions:['zip']}]} : {}),
    });
    if (d.canceled) return null;
    checkAlive();
    return modelManager.import(d.filePaths[0], !!a.zip);
  },
  loadModels,
  index: async () => {
    indexPaused=false;
    if(indexOperation)await indexOperation.catch(()=>{});
    return startIndex();
  },
  pauseIndex: async () => {
    indexPaused=true;
    indexInFlightHash=null;
    indexWorkerRunning=false;
    pendingIndex=false;
    return ai.call("pause");
  },
  rebuildIndex: async () => {
    const lib = assertLibrary();
    const d = await dialog.showMessageBox(win, {
      type: "question",
      buttons: ["取消", "重建"],
      defaultId: 0,
      message: "重建本机索引？",
      detail:
        "原始资料和图片不变。旧索引保留为备份，重建完成前可使用文字搜索。",
    });
    if (d.response !== 1) return null;
    checkAlive();
    generation++;
    await detachFinderIndex();
    const vectorPath = localCachePath("vectors");
    try {
      await fs.rename(vectorPath, vectorPath + ".backup-" + Date.now());
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    return loadModels();
  },
  search: async (a) => {
    const lib = assertLibrary();
    const gen = generation;
    const records = lib.snapshot.records.filter(
      (r) =>
        !r.payload.deleted &&
        (!a.category || r.payload.category === a.category) &&
        (!a.tag || r.payload.tags.includes(a.tag)),
    );
    const q = String(a.text || "").slice(0, 1000);
    let matches = [],
      ms = 0,
      error = null,
      temp;
    try {
      if (a.image) {
        if (!finderIndexReady()) throw new Error("图片搜索需要加载资料库索引");
        const bytes = Buffer.from(a.image, "base64");
        if (bytes.length > 30 * 1024 * 1024) throw new Error("搜索图片过大");
        temp = path.join(
          app.getPath("temp"),
          "quick-query-" + crypto.randomUUID() + ".png",
        );
        await fs.writeFile(temp, bytes);
        checkIndexGeneration(gen);
        const r = await ai.call("query", {
          image: temp,
          allowed: activeEntries.map((e) => e.hash),
        });
        matches = r.matches;
        ms = r.ms;
      } else if (q && a.semantic && finderIndexReady()) {
        const r = await ai.call("query", {
          text: q,
          allowed: activeEntries.map((e) => e.hash),
        });
        matches = r.matches;
        ms = r.ms;
      }
    } catch (e) {
      error = e.message;
    } finally {
      if (temp) await fs.unlink(temp).catch(() => {});
    }
    if (gen !== generation) throw new Error("资料库已切换，请重新搜索");
    if (q && a.semantic && !finderIndexReady() && !a.image && !error)
      error = "AI 尚未加载，当前仅搜索已填写的文字字段";
    const ranks = new Map(matches.map((m, i) => [m.hash, { ...m, rank: i }]));
    const results = records
      .map((r) => {
        let best = null;
        let screenId = null;
        let imageId = null;
        for (const s of r.payload.screens)
          for (const im of s.images.filter((x) => x.current)) {
            const match = ranks.get(im.hash);
            if (match && (!best || match.rank < best.rank)) {
              best = match;
              screenId = s.id;
              imageId = im.id;
            }
          }
        const lexical = textRank(r.payload, q);
        if (!a.image && q.trim()) {
          const needle = q.trim().toLowerCase();
          const screenMatches = r.payload.screens
            .map((s) => {
              const names = [s.name, ...s.engines].map((x) => x.toLowerCase());
              const score = names.includes(needle)
                ? 3
                : names.some((x) => x.includes(needle))
                  ? 2
                  : s.gm.some((g) =>
                        [g.name, g.description, g.command]
                          .join(" ")
                          .toLowerCase()
                          .includes(needle),
                      )
                    ? 1
                    : 0;
              return { s, score };
            })
            .filter((x) => x.score > 0)
            .sort((a, b) => b.score - a.score);
          if (screenMatches.length) {
            const matchedScreen = screenMatches[0].s;
            screenId = matchedScreen.id;
            imageId =
              matchedScreen.images.find(
                (im) => im.current && im.id === matchedScreen.coverId,
              )?.id ||
              matchedScreen.images.find((im) => im.current)?.id ||
              null;
          }
        }
        const score = a.image
          ? best
            ? 100 - best.rank
            : 0
          : lexical + (best ? 40 / (best.rank + 1) : 0);
        return {
          ...r,
          score,
          screenId,
          imageId,
          match: best,
          reason: a.image
            ? "图片相似候选"
            : lexical >= 1000
              ? "名称 / 工程名精确匹配"
              : lexical > 0 && q
                ? "资料文字匹配"
                : best
                  ? "中文语义候选"
                  : "全部资料",
        };
      })
      .filter((r) => (a.image ? !!r.match : !q || r.score > 0))
      .sort(
        (a, b) =>
          b.score - a.score ||
          a.payload.name.localeCompare(b.payload.name, "zh-CN"),
      );
    return {
      results,
      ms,
      error,
      queryImage: !!a.image,
    assetMatches: matches,
    };
  },
  copy: async (a) => {
    if (typeof a.text !== "string" || a.text.length > 100000)
      throw new Error("复制内容无效");
    await clipboard.writeText(a.text);
    return true;
  },
  openFigma: async (a) => {
    let u;
    try {
      u = new URL(a.url);
    } catch {
      throw new Error("请填写有效的 Figma 链接");
    }
    if (
      u.protocol !== "https:" ||
      !["figma.com", "www.figma.com"].includes(u.hostname) ||
      u.username ||
      u.password
    )
      throw new Error("仅支持 https://www.figma.com 的工程链接");
    await shell.openExternal(u.href);
    return true;
  },
  openDataFolder: async (a) => {
    const lib = assertLibrary();
    const cache = localCachePath();
    const folder = a?.kind === 'cache' ? cache
      : a?.kind === 'assets' ? await readable.openView(cache, checkAlive) : lib.root;
    const error = await shell.openPath(folder);
    if (error) throw Error(error);
  },
  asset: (a) => {
    assertLibrary().assetPath(a);
    return (
      "library://assets/" +
      a.hash +
      "." +
      a.ext +
      "?library=" +
      library.manifest.id
    );
  },
  ackTray: async () => {
    settings.trayNotice = true;
    await persist();
  },
  quit: () => {
    if (hosted) { void dispose(); return true; }
    quitting = true;
    app.quit();
    return true;
  },
};

async function handleLibraryRequest(req) {
  try {
    if (!['GET','HEAD'].includes(req.method || 'GET')) return new Response('Method not allowed',{status:405});
    const u = new URL(req.url);
    if (u.protocol !== 'library:') return new Response('Invalid media URL',{status:400});
    if (!library || u.searchParams.get('library') !== library.manifest.id || u.username || u.password || u.port)
      return new Response('Not found',{status:404});
    let file;
    if (u.hostname === 'media') file = catalog.filePath(decodeURIComponent(u.pathname.slice(1)));
    else if (u.hostname === 'preview' && /^\/[a-f0-9]{64}\.jpg$/.test(u.pathname))
      file = localCachePath('previews',u.pathname.slice(1));
    else if (u.hostname === 'recycle') {
      const match=/^\/([a-zA-Z0-9_-]{1,160})\/([^/]+)$/.exec(u.pathname);
      if(!match)return new Response('Invalid recycle asset',{status:400});
      const recordId=decodeURIComponent(match[1]),stored=decodeURIComponent(match[2]);
      await catalog.scan();
      const row=catalog.snapshot.records.find(r=>r.recordId===recordId);
      const meta=row?.payload?.deleted?entryFor(await readIndex(localCachePath()),recordId,row.payload):null;
      if(!meta||meta.stored!==stored)return new Response('Not found',{status:404});
      file=recycleFilePath(localCachePath(),recordId,meta);
    }
    else if (u.hostname === 'assets') {
      const match = /^\/([a-f0-9]{64})\.(png|jpg|webp)$/.exec(u.pathname);
      if (!match) return new Response('Invalid asset',{status:400});
      file = library.assetPath({hash:match[1],ext:match[2]});
    } else return new Response('Not found',{status:404});
    // Node's file streams support Windows long paths; Chromium file: fetch does not.
    const response = await sendFile({method:req.method || 'GET',headers:Object.fromEntries(req.headers)},
      encodeURIComponent(path.basename(file)),{root:path.dirname(file),index:false,dotfiles:'deny',cacheControl:false});
    const headers = new Headers(response.headers);
    headers.set('Content-Security-Policy',"default-src 'none'; sandbox");
    headers.set('X-Content-Type-Options','nosniff');
    const noBody = req.method === 'HEAD' || [204,205,304].includes(response.statusCode);
    if(noBody)response.stream.destroy();
    return new Response(noBody ? null : Readable.toWeb(response.stream),{status:response.statusCode,headers});
  } catch { return new Response('Pending sync',{status:404}); }
}
function trustedSender(event) {
  if (!win || win.isDestroyed() || event.sender !== win.webContents) return false;
  const frame = event.senderFrame, main = event.sender.mainFrame;
  if (!frame || !main || frame !== main) return false;
  const current = frame.url || event.sender.getURL();
  return current === (options.devURL || pageURL);
}
function modelStatus() {
  return {
    ...modelManager.status(),
    modelPath: settings.modelPath || "",
    canUninstall: modelManager.owns(settings.modelPath),
    uninstalling: uninstallingModel,
    runtime: runtimeComponents.status(),
  };
}
function nativeDialogParent() {
  return [win,options.parentWindow].find(window=>window&&!window.isDestroyed()&&window.isVisible());
}
function showLibraryPicker(pickerOptions) {
  const owner=nativeDialogParent();
  return owner?dialog.showOpenDialog(owner,pickerOptions):dialog.showOpenDialog(pickerOptions);
}
async function snapshotForLocalTools() {
  const lib=assertLibrary();
  const manifest=JSON.parse(await fs.readFile(path.join(lib.root,'library.json'),'utf8'));
  if (manifest.id!==lib.manifest.id) throw Error('资料库标识已变化，请重新打开资料库');
  const writable=await fs.access(lib.root,fss.constants.W_OK).then(()=>true,()=>false);
  const systems=await lib.scan();
  const folders=await catalog.scan();
  return {name:manifest.name,identity:manifest.id,generation,writable,systems:systems.records,catalog:folders.records};
}
let confirmingLocalWrite=false;
async function confirmLocalWrite({operation,kind,name,parent,library,preview,signal}) {
  checkAlive();
  if (confirmingLocalWrite) throw Error('请先完成桌面上的快速找界面写入确认');
  confirmingLocalWrite=true;
  try {
    const prompt={
      type:'question',title:'快速找界面 · MCP 写入确认',message:`允许${operation}${kind}？`,
      detail:`资料库：${JSON.stringify(library)}\n所属组：${JSON.stringify(parent)}\n资料：${JSON.stringify(name)}\n\n${preview}`,
      buttons:['取消','确认写入'],defaultId:0,cancelId:0,noLink:true,
      signal:signal?AbortSignal.any([mediaController.signal,signal]):mediaController.signal,
    };
    const owner=nativeDialogParent();
    const result=await (owner?dialog.showMessageBox(owner,prompt):dialog.showMessageBox(prompt));
    return result.response===1;
  } finally {confirmingLocalWrite=false;}
}
const localTools=buildFinderTools({
  begin:async operation=>{await start();return runRequest(operation);},
  snapshot:snapshotForLocalTools,queue:withRuntimeWrite,confirm:confirmLocalWrite,
  save:(kind,payload,parents)=>handlers[kind==='system'?'save':'catalogSave']({payload,parents}),
});
function readBrowserEvents({after,stream}={}) {
  const reset=(stream&&stream!==browserEventStream) || after>browserEventSequence
    || (Number.isSafeInteger(after)&&after<(browserEvents[0]?.sequence||1)-1);
  const events=reset?[{event:'library-changed'}]:Number.isSafeInteger(after)
    ?browserEvents.filter(item=>item.sequence>after).map(item=>item.data):[];
  return {cursor:browserEventSequence,stream:browserEventStream,events};
}
async function invokeLocal(method,args) {
  if (!hosted || (method!=='events' && !browserMethods.has(method))) throw Error('网页无法执行此操作，请使用桌面窗口');
  if (method==='models'&&args?.action&&args.action!=='status') throw Error('请在桌面窗口管理模型');
  if (method==='importBytes'&&(typeof args?.name!=='string' || !args.name || require('sanitize-filename')(args.name)!==args.name))
    throw Error('文件名无效');
  await start();
  if (method==='events') return readBrowserEvents(args||{});
  if (method==='chooseLibrary'||method==='createLibrary') args=undefined;
  return runRequest(()=>handlers[method](args),queuedMethods.has(method));
}
async function readLocalMedia(url,{method='GET',headers}={}) {
  await start();
  return runRequest(()=>handleLibraryRequest({url,method,headers:new Headers(headers)}));
}
async function initialize() {
  if (disposed) throw Error('扩展已关闭');
  const dataRoot = path.resolve(options.profileRoot || process.env.QUICK_UI_USER_DATA || path.join(app.getPath('appData'),'QuickInterfaceFinder'));
  settingsFile = path.join(dataRoot,'settings.json');
  cacheRoot = path.resolve(options.cacheRoot || (process.env.QUICK_UI_USER_DATA ? path.join(dataRoot,'cache') : path.join(process.env.LOCALAPPDATA || dataRoot,'QuickInterfaceFinder','cache')));
  await fs.mkdir(dataRoot,{recursive:true});
  try { settings = JSON.parse(await fs.readFile(settingsFile,'utf8')); }
  catch(e) {
    if (e.code !== 'ENOENT') throw Error('扩展设置无法读取：'+e.message);
    // Host settings never share editor/device/shortcut/session values with the standalone app.
    if (hosted && options.inheritSettingsFile) {
      try {
        const previous = JSON.parse(await fs.readFile(options.inheritSettingsFile,'utf8'));
        if (typeof previous.libraryPath === 'string' && path.isAbsolute(previous.libraryPath)) {
          suggestedLibraryPath = previous.libraryPath;
        }
      } catch(e) { if(e.code !== 'ENOENT') throw Error('原独立版路径配置无法读取：'+e.message); }
    }
  }
  settings = {device:crypto.randomUUID(),editor:process.env.USERNAME || '维护者',shortcut:'CommandOrControl+Shift+Space',...settings};
  if (!hosted) settings.modelPath = process.env.QUICK_UI_MODEL_PATH || settings.modelPath || '';
  runtimeSession = options.session || (hosted ? electronSession.fromPartition('persist:quick-interface-finder-extension') : electronSession.defaultSession);
  runtimeSession.setPermissionRequestHandler?.((_w,_p,cb)=>cb(false));
  runtimeSession.setPermissionCheckHandler?.(()=>false);
  runtimeSession.setDevicePermissionHandler?.(()=>false);
  const portableWorker = fss.existsSync(path.join(resources,'worker','python.exe'));
  const componentBase = process.env.QUICK_UI_USER_DATA || options.componentRoot ||
    path.join(process.env.LOCALAPPDATA || dataRoot, 'QuickInterfaceFinder');
  runtimeComponents = new RuntimeComponents(path.join(componentBase, 'components'), (url, request) => net.fetch(url, request));
  ai = new AI({packaged:hosted || portableWorker || app.isPackaged,resources,resolveResources:activeResources,root});
  // Late continuations from an interrupted feature sync must not restart a disposed worker.
  const aiCall = ai.call.bind(ai);
  ai.call = (...args) => {
    if (disposed || stoppingModelWorker) return Promise.reject(Error(disposed ? "扩展已关闭" : "正在卸载模型"));
    return aiCall(...args);
  };
  modelManager = new (require('./model-manager.cjs').ModelManager)({
    root:path.join(hosted ? dataRoot : (process.env.QUICK_UI_USER_DATA ? dataRoot : (process.env.LOCALAPPDATA || dataRoot)),hosted ? 'models' : 'QuickInterfaceFinder/models'),
    source:require('./model-source.json'),fetcher:(url,opts)=>net.fetch(url,opts),
    notify:state=>emit({event:'model-task',...state}),
    onInstalled:async modelPath=>{
      if (disposed) throw Error('扩展已关闭');
      if (loading || indexLoad) throw Error('模型加载中，请等待完成后再导入');
      const previous = settings.modelPath;
      generation++;
      try {
        await detachFinderIndex();
        ai.close();
        settings.modelPath = modelPath;
        await persist();
      } catch (error) {
        settings.modelPath = previous;
        if (previous && library && !disposed) void trackBackground(loadModels()).catch(reportModelError);
        throw error;
      }
      emit({event:'library-changed'});
      void trackBackground(loadModels()).catch(reportModelError);
    },
  });
  ai.on('event',event=>{
    if(disposed)return;
    const indexing=event.event==='progress'&&['索引完成','已暂停','部分图片待重试'].includes(event.phase);
    if(indexing||event.event==='error'){
      indexTerminalSeq++;
      indexTerminalPhase=indexing?event.phase:'error';
      if(indexing&&event.phase==='索引完成'&&indexInFlightHash)indexContentHash=indexInFlightHash;
      indexInFlightHash=null;
      indexWorkerRunning=false;
      if(event.event==='error'||event.phase==='已暂停'||event.phase==='部分图片待重试')pendingIndex=false;
    }
    emit(event);
    if (event.event === 'progress' && event.phase === '索引完成' && features && finderIndexReady()) {
      const task = features.sync(activeEntries).finally(() => { if (featureExport === task) featureExport = null; });
      featureExport = task;
      void trackBackground(task).catch(reportModelError);
    }
    if(event.event==='progress'&&event.phase==='索引完成'&&pendingIndex){pendingIndex=false;setTimeout(()=>{if(!disposed&&finderIndexReady())trackBackground(startIndex()).catch(e=>emit({event:'error',message:e.message}));},250);}
  });
  // Scheme privilege registration belongs to the application bootstrap, before app.ready.
  if (disposed) throw Error('扩展已关闭');
  runtimeProtocol().handle('library',handleLibraryRequest);
  ownsProtocol = true;
  for (const [method,fn] of Object.entries(handlers)) {
    const channel='quick:'+method;
    ipcMain.handle(channel,async(event,arg)=>{
      if(disposed || !trustedSender(event)) throw Error('未知窗口或页面');
      // quit starts disposal itself and must never wait on its own IPC promise.
      if(method === 'quit')return fn(arg);
      return runRequest(()=>fn(arg),queuedMethods.has(method));
    });
    registeredChannels.push(channel);
  }
  win = new BrowserWindow({fullscreen:true,width:1530,height:980,minWidth:1080,minHeight:720,backgroundColor:'#f5f7f8',show:false,title:'快速找界面',icon:icon(),
    ...(nativeTitleBar ? {
      titleBarStyle: 'hidden',
      titleBarOverlay: { ...titleBarColors.light, height: titleBarHeight },
    } : {}),
    ...(options.parentWindow ? {parent:options.parentWindow} : {}),
    webPreferences:{preload:path.join(__dirname,'preload.cjs'),session:runtimeSession,contextIsolation:true,nodeIntegration:false,nodeIntegrationInSubFrames:false,sandbox:true,webSecurity:true,webviewTag:false,spellcheck:false}});
  // Affect only this workbench; the host owns its application menu.
  win.removeMenu?.();
  win.once('ready-to-show',()=>{if(!disposed&&!options.background)win.show();});
  win.on('page-title-updated',event=>{event.preventDefault();win.setTitle('快速找界面 · '+runtimeVersion+(hosted?' · AI资源领航扩展':' · 桌面版'));});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  const preventNavigation=(e,url)=>{if(url!==(options.devURL || pageURL))e.preventDefault();};
  win.webContents.on('will-navigate',preventNavigation);
  win.webContents.on('will-redirect',preventNavigation);
  win.webContents.on('will-attach-webview',e=>e.preventDefault());
  if(hosted) {
    win.on('close',event=>{
      if (!disposed&&options.keepAliveOnClose?.()) {event.preventDefault();win.hide();}
    });
    win.on('closed',()=>{void dispose();});
  }
  else {
    win.on('close',e=>{
      if(!quitting){e.preventDefault();win.hide();if(!settings.trayNotice){tray?.displayBalloon({title:'快速找界面仍在运行',content:'点击托盘图标或按呼出快捷键打开；托盘菜单可彻底退出。'});settings.trayNotice=true;void persist();}}
    });
    tray=new Tray(icon());tray.setToolTip('快速找界面');
    tray.setContextMenu(Menu.buildFromTemplate([{label:'打开快速找界面',click:()=>{win.show();win.focus();}},{label:'退出',click:()=>{quitting=true;app.quit();}}]));
    tray.on('double-click',()=>{win.show();win.focus();});
    try {registerShortcut(settings.shortcut);}catch{}
  }
  await persist();
  checkAlive();
  const initial = !hosted && process.env.QUICK_UI_LIBRARY_PATH || settings.libraryPath;
  if(initial)try {
    await switchLibrary(initial, {
      needsSyncSetup: initial === settings.libraryPath && settings.needsSyncSetup === true,
    });
  }
  catch(e){
    ai.state.phase=e.message;
    if(e.code==='LEGACY_FORMAT3') {
      settings.legacyProject={...legacyProject};
    } else {
      settings.libraryPath='';
    }
    await persist();
  }
  checkAlive();
  if(!library && !legacyProject){
    const dir=path.join(dataRoot,'本地项目');
    if(!fss.existsSync(path.join(dir,'library.json'))){await fs.mkdir(dir,{recursive:true});checkAlive();await createLibrary(dir, '我的资料库', false, { currentCatalog: true });}
    await switchLibrary(dir, { needsSyncSetup: true });
  }
  if(disposed)throw Error('扩展已关闭');
  if(options.devURL)await win.loadURL(options.devURL);else await win.loadFile(pageFile);
  return runtime;
}
async function start() {
  if(disposed)throw Error('扩展已关闭');
  if(!startPromise){initializing=initialize();startPromise=initializing.catch(async error=>{await dispose();throw error;});}
  return startPromise;
}
async function show() {
  await start();
  if(!win || win.isDestroyed())throw Error('扩展窗口已关闭');
  if(win.isMinimized())win.restore();win.show();win.focus();return runtime;
}
function dispose() {
  if(disposal)return disposal;
  disposed=true;quitting=true;generation++;
  modelManager?.cancel();ai?.close();mediaController.abort();
  clearInterval(pollTimer);clearTimeout(scanTimer);
  disposal=Promise.resolve().then(async()=>{
    await standaloneMcp?.disable();
    // Destroy first so an owned native picker cannot keep shutdown waiting for user input.
    if(win&&!win.isDestroyed())win.destroy();
    await initializing?.catch(()=>{});
    modelManager?.cancel();ai?.close();
    if(registeredShortcut){globalShortcut.unregister(registeredShortcut);registeredShortcut=null;}
    await watcher?.close();
    await Promise.allSettled([...activeRequests,...backgroundTasks,...(modelManager?.work ? [modelManager.work] : [])]);
    await readable?.close();
    ai?.removeAllListeners();library?.close();
    for(const channel of registeredChannels)ipcMain.removeHandler(channel);
    registeredChannels.length=0;
    if(ownsProtocol){runtimeProtocol().unhandle('library');ownsProtocol=false;}
    tray?.destroy();tray=null;
    if(win&&!win.isDestroyed())win.destroy();
    options.onClosed?.();
  });
  return disposal;
}
async function sharedInference(input) {
  await start();
  return runRequest(async () => {
    checkAlive();
    await ensureModelLoaded();
    if (input === "status") return { modelId: ai.state.modelId, fingerprint: ai.loadedSpace, device: ai.state.device };
    if (input?.expectedFingerprint && input.expectedFingerprint !== ai.loadedSpace)
      throw Error("共享模型发生变化，请重新分析图库");
    if (typeof input?.text === 'string' && input.text.trim() && input.text.length <= 200) {
      return ai.call('embed', { text: input.text.trim() });
    }
    if (Buffer.isBuffer(input?.image) && input.image.length > 0 && input.image.length <= 20 * 1024 * 1024) {
      return ai.call('embed', { imageBase64: input.image.toString('base64'), background: input.background === true });
    }
    throw Error('请选择有效图片或输入 1–200 个字符');
  });
}
const runtime = {start,show,dispose,sharedInference,getWindow:()=>win,getWebRoot:()=>path.dirname(pageFile),
  getLocalTools:()=>localTools,invokeLocal,readLocalMedia};
return runtime;
}

// Standalone ownership stays here; a host importing the factory never enters this block.
if(require.main === module || (process.type === 'browser' && typeof app.getAppPath === 'function' &&
    path.resolve(app.getAppPath(),'desktop','main.cjs').toLowerCase() === __filename.toLowerCase())){
  const profile=path.resolve(process.env.QUICK_UI_USER_DATA || path.join(app.getPath('appData'),'QuickInterfaceFinder'));
  fss.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
  registerFinderScheme(protocol);
  if(!app.requestSingleInstanceLock())app.quit();
  else {
    let runtime;
    app.on('second-instance',()=>{void runtime?.show();});
    app.whenReady().then(async()=>{
      Menu.setApplicationMenu(null);
      runtime=createFinderRuntime({profileRoot:profile,devURL:process.env.QUICK_UI_DEV_URL});
      await runtime.start();
    }).catch(e=>{dialog.showErrorBox('启动失败',e.stack || e.message);app.quit();});
    app.on('before-quit',()=>{void runtime?.dispose();});
  }
}
module.exports={createFinderRuntime,registerFinderScheme,localAccessVersion:1};
