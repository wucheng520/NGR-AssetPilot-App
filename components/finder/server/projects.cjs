const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { Library, createLibrary, textRank } = require("../desktop/library.cjs");
const { Catalog } = require("../desktop/catalog.cjs");
const { AI } = require("../desktop/ai.cjs");
class Projects {
  constructor(store, root) {
    this.store = store;
    this.root = root;
    this.opened = new Map();
    this.locks = new Map();
    this.ai = new AI({ packaged: false, resources: root, root });
    this.ai.on("event", (e) => {
      if (
        e.event === "progress" &&
        ["索引完成", "部分图片待重试"].includes(e.phase) &&
        this.indexDirty
      )
        this.scheduleIndex();
    });
    this.indexPromise = null;
    this.indexDirty = false;
    this.indexTimer = null;
  }
  scheduleIndex() {
    this.indexDirty = true;
    clearTimeout(this.indexTimer);
    if (this.ai.state.ready)
      this.indexTimer = setTimeout(() => {
        this.index().catch(() => {});
      }, 1500);
  }
  async lock(id, fn) {
    const old = this.locks.get(id) || Promise.resolve();
    const next = old.catch(() => {}).then(fn);
    this.locks.set(id, next);
    try {
      return await next;
    } finally {
      if (this.locks.get(id) === next) this.locks.delete(id);
    }
  }
  async open(id) {
    if (!/^[a-zA-Z0-9_-]{1,160}$/.test(id)) throw Error("无效项目");
    if (!this.opened.has(id))
      this.opened.set(
        id,
        (async () => {
          const row=this.store.db.prepare('SELECT * FROM projects WHERE id=?').get(id);
          const shared=row?.storage==='shared-folder'?await new (require('./shared-storage.cjs').SharedStorage)(this,row).open():null;
          const dir = shared?shared.root:path.join(this.store.dir, "projects", id),
            cache = path.join(this.store.dir, "cache", id);
          const readRoot=shared?shared.mirror:dir;
          const library = await new Library(readRoot, cache,{shared:!!shared}).open(),
            catalog = new Catalog(readRoot);
          await catalog.scan();
          const { watchRevisions } = require("../desktop/revision-cache.cjs");
          const watchers = shared?[]:[
            watchRevisions(path.join(dir, "revisions"), library.fileCache),
            watchRevisions(
              path.join(dir, "catalog", "revisions"),
              catalog.fileCache,
            ),
          ];
          const p={ id, dir, cache, library, catalog, watchers,shared };
          if(shared){shared.attach(p);shared.features=new (require('./shared-features.cjs').SharedFeatures)(shared);}
          p.readable = new (require('../desktop/readable-tree.cjs').ReadableTree)(dir, {
            guard: async()=>{if(p.migrating)throw Error('项目正在复制，素材目录稍后更新');await shared?.guard();},
            canWrite: ()=>!shared || shared.state.writable,
          });
          library.afterSave = catalog.afterSave = ()=>p.readable.sync(true);
          return p;
        })().catch(e=>{this.opened.delete(id);throw e;}),
      );
    return this.opened.get(id);
  }
  async create(name, user, demo = false) {
    if (typeof name !== "string" || !name.trim() || name.length > 100)
      throw Object.assign(Error("项目名称需为 1–100 个字符"), {
        statusCode: 400,
      });
    const id = crypto.randomUUID(),
      dir = path.join(this.store.dir, "projects", id);
    await createLibrary(dir, name, demo);
    if (demo)
      for (const folder of ["revisions", "assets"])
        for (const file of await fs.readdir(
          path.join(this.root, "demo", "library", folder),
        ))
          await fs.cp(
            path.join(this.root, "demo", "library", folder, file),
            path.join(dir, folder, file),
            { recursive: true, errorOnExist: true, force: false },
          );
    this.store.db
      .prepare("INSERT INTO projects(id,name,created) VALUES(?,?,?)")
      .run(id, name, new Date().toISOString());
    this.store.db
      .prepare("INSERT INTO members VALUES(?,?,?)")
      .run(id, user.id, "admin");
    this.store.event(id, user.id, "project-created", { name });
    return { id, name };
  }
  async activate(id){
    if(this.activeProject===id)return;
    this.activeProject=id;
    for(const [other,pending] of this.opened){
      const p=await pending,f=p.shared?.features;if(!f)continue;
      f.inactive=other!==id;
      if(f.inactive){void (async()=>{await f.loading?.catch(()=>{});await f.running?.catch(()=>{});if(f.inactive)f.ai.close();})();}
    }
  }
  async snapshot(id) {
    const p = await this.open(id);
    if (!p.scanning)
      p.scanning = Promise.all([p.library.scan(), p.catalog.scan()]).finally(
        () => (p.scanning = null),
      );
    await p.scanning;
    void p.readable.sync().catch(()=>{});
    if(p.shared){
      const settings=p.catalog.snapshot.records.find(r=>r.payload.kind==='project-settings');
      if(settings&&!settings.conflict)this.store.db.prepare('UPDATE projects SET name=?,settings=? WHERE id=?').run(settings.payload.name,JSON.stringify(settings.payload.settings||{}),id);
      void p.shared.previews(p).catch(()=>{});
    }
    return p;
  }
  async register(root,user){
    const {manifest:m,root:resolved}=await require('./shared-storage.cjs').inspect(root);
    const old=this.store.db.prepare('SELECT * FROM projects WHERE id=?').get(m.id);
    if(old&&old.storage!=='shared-folder')throw Error('项目 ID 与本机项目冲突');
    // Validate and populate a local snapshot before replacing a previous path mapping.
    const candidate=new (require('./shared-storage.cjs').SharedStorage)(this,{id:m.id,localPath:resolved});
    await candidate.open();await candidate.close();
    this.store.db.prepare("INSERT INTO projects(id,name,created,storage,localPath) VALUES(?,?,?,'shared-folder',?) ON CONFLICT(id) DO UPDATE SET localPath=excluded.localPath,deleted=0").run(m.id,m.name,m.createdAt,resolved);
    this.store.db.prepare('INSERT OR REPLACE INTO members VALUES(?,?,?)').run(m.id,user.id,'admin');
    const pending=this.opened.get(m.id);
    if(pending){const p=await pending;await p.readable?.close();await p.shared?.close();p.library.close();this.opened.delete(m.id);}
    this.store.db.prepare('INSERT OR REPLACE INTO config VALUES(?,?)').run('lastProject',m.id);
    return {...this.store.db.prepare('SELECT * FROM projects WHERE id=?').get(m.id),settings:{},role:'admin'};
  }
  async migrate(id,destination,user){
    const S=require('./shared-storage.cjs'),{modelSpace,copyModel}=require('./shared-features.cjs');
    const p=await this.snapshot(id);if(p.migrating)throw Error('项目正在复制');p.migrating=true;
    try {
      destination=S.absolute(destination);
      let ancestor=destination,tail=[];
      while(!await fs.stat(ancestor).catch(()=>null)){tail.unshift(path.basename(ancestor));const parent=path.dirname(ancestor);if(parent===ancestor)throw Error('目标目录不可用');ancestor=parent;}
      const resolved=path.join(await fs.realpath(ancestor),...tail);
      for(const protectedPath of [p.dir,p.cache,this.store.dir]){
        const base=await fs.realpath(protectedPath),relative=path.relative(base,resolved);
        if(!relative||(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative)))throw Error('共享目标不能放在原项目或本机服务数据目录内部，请选择独立空目录');
      }
      if(p.shared)await p.shared.identity();
      await fs.access(path.join(p.dir,'library.json'));
      const revisionStamp=async()=>JSON.stringify(await Promise.all(['revisions','catalog/revisions'].map(async d=>(await fs.readdir(path.join(p.dir,d)).catch(e=>{if(e.code==='ENOENT')return [];throw e;})).filter(n=>n.endsWith('.json')).sort())));
      const baseline=await revisionStamp();
      const row=this.store.db.prepare('SELECT * FROM projects WHERE id=?').get(id);
      const {root,manifest:m}=await S.create(destination,row.name);
      // A partially copied project is not openable. The completion marker is published last.
      await fs.rename(path.join(root,'library.json'),path.join(root,'library.pending.json'));
      for(const group of ['assets','media','revisions','catalog/revisions'])await S.copyTree(path.join(p.dir,group),path.join(root,group));
      await S.copyTree(path.join(p.cache,'preview'),path.join(root,'preview'));
      const cat=new Catalog(root);await cat.scan();
      const existing=cat.snapshot.records.find(r=>r.payload.kind==='project-settings');
      if(!existing)await cat.save({id:'project-settings',kind:'project-settings',name:row.name,settings:JSON.parse(row.settings)},[],user.name);
      const model=p.shared?.features.model||this.modelPath();
      if(await fs.stat(path.join(model,'manifest.json')).catch(()=>null)){
        const info=await copyModel(model,path.join(root,'models','packs'));
        await atomic(path.join(root,'models','active.json'),JSON.stringify({space:info.space}));
        const ai=p.shared?.features.ai||this.ai;
        let exportAI=ai,temporary;
        if(!ai.state.ready||ai.loadedSpace!==info.space){
          temporary=new AI({packaged:false,root:this.root,resources:this.root,python:require('./environment.cjs').python()});exportAI=temporary;
          // Legacy caches are proven compatible only with the fixed, bundled model/preprocessor.
          const compatible=info.space===modelSpace(require('./model-pack/manifest.json'));
          await exportAI.call('feature_open',{cache:compatible?path.join(this.store.dir,'ai-cache'):path.join(this.store.dir,'temp','no-compatible-vectors'),modelId:info.modelId});
        }
        try {
          const hashes=(await this.entries(p)).map(e=>e.hash),staging=path.join(this.store.dir,'temp',crypto.randomUUID());
          const {files}=await exportAI.call('feature_export',{space:info.space,hashes,directory:staging});
          const featureRoot=path.join(root,'features',info.space);await fs.mkdir(featureRoot,{recursive:true});
          for(const f of files){const file=f.hash+'.'+f.sha256+'.arrow';await S.copyVerified(f.path,path.join(featureRoot,file),f.sha256);await atomic(path.join(featureRoot,f.hash+'.json'),JSON.stringify({...f,path:undefined,file}));}
        }finally{temporary?.close();}
      }
      if(await revisionStamp()!==baseline)throw Error('复制期间源项目收到其他电脑修改，未切换项目。请使用新的空目录重试，源项目和本次副本均保留');
      await atomic(path.join(root,'library.json'),JSON.stringify(m));
      await fs.unlink(path.join(root,'library.pending.json'));
      return await this.register(root,user);
    }finally{p.migrating=false;}
  }
  async entries(p){
    const assets=this.assets(p).filter(a=>!a.deleted&&a.current),active=new Set(assets.map(a=>a.id));
    const entries=[...(await p.library.imageEntries()).entries.filter(e=>active.has('sys_'+e.imageId)),...(await p.catalog.imageEntries()).filter(e=>/\.(png|jpe?g|webp|gif|bmp)$/i.test(e.path))];
    for(const a of assets){
      if(a.previewHash)entries.push({hash:a.previewHash,path:path.join(p.cache,'preview',a.previewHash+'.'+(a.previewExt||'jpg'))});
      for(const f of a.frames||[])entries.push({hash:f.hash,path:path.join(p.cache,'preview',f.hash+'.jpg')});
    }return entries;
  }
  async file(p,group,file){return p.shared?p.shared.file(group,file):path.join(group==='preview'?p.cache:p.dir,group,file);}
  assets(p) {
    const rows = p.catalog.snapshot.records,
      overlays = new Map(rows.map((r) => [r.recordId, r])),
      items = [];
    for (const r of p.library.snapshot.records.filter(
      (r) => !r.payload.deleted,
    ))
      for (const screen of r.payload.screens)
        for (const im of screen.images) {
          const id = "sys_" + im.id,
            meta = overlays.get(id);
          items.push({
            id,
            kind: "asset",
            name: im.name,
            type: "image",
            file: im.hash + "." + im.ext,
            source: "assets",
            folderId: "system_" + r.recordId,
            tags: r.payload.tags,
            description: r.payload.description,
            rating: 0,
            status: "未标记",
            ...meta?.payload,
            current: im.current,
            systemId: r.recordId,
            screenId: screen.id,
            systemName: r.payload.name,
            screenName: screen.name,
            engines: screen.engines,
            uiFigma: screen.uiFigma,
            stitchFigma: screen.stitchFigma,
            gm: [...r.payload.gm, ...screen.gm],
            heads: meta?.heads || [],
          });
        }
    for (const r of rows)
      if (r.payload.kind === "asset" && r.payload.file)
        items.push({
          ...r.payload,
          source: "media",
          current: true,
          heads: r.heads,
        });
    return items;
  }
  modelPath() {
    return require('../desktop/model-paths.cjs').resolve(
      this.store.db
        .prepare("SELECT value FROM config WHERE key=?")
        .get("modelPath")?.value || require("./environment.cjs").modelPath(),{root:this.root,resources:this.root}
    );
  }
  async loadModels() {
    if (this.modelLoadPromise) return this.modelLoadPromise;
    this.modelLoadPromise = (async () => {
      this.ai.options.python = require("./environment.cjs").python();
      await this.ai.load(this.modelPath(), path.join(this.store.dir, "ai-cache"));
      this.scheduleIndex();
      return this.ai.state;
    })();
    try {
      return await this.modelLoadPromise;
    } finally {
      this.modelLoadPromise = null;
    }
  }
  async index() {
    if (!this.ai.state.ready) await this.loadModels();
    const entries = [];
    for (const row of this.store.db
      .prepare("SELECT id FROM projects WHERE deleted=0 AND storage='team'")
      .all()) {
      const p = await this.snapshot(row.id);
      entries.push(
        ...(await p.library.imageEntries()).entries,
        ...(await p.catalog.imageEntries()).filter((e) =>
          /\.(png|jpe?g|webp|gif|bmp)$/i.test(e.path),
        ),
      );
      for (const a of this.assets(p).filter((a) => !a.deleted && a.current)) {
        if (a.previewHash)
          entries.push({
            hash: a.previewHash,
            path: path.join(
              p.cache,
              "preview",
              a.previewHash + "." + (a.previewExt || "jpg"),
            ),
          });
        for (const frame of a.frames || [])
          entries.push({
            hash: frame.hash,
            path: path.join(p.cache, "preview", frame.hash + ".jpg"),
          });
      }
    }
    const result = await this.ai.call("index", { entries });
    this.indexDirty = !!result.alreadyRunning;
    return result;
  }
  async search(id, q) {
    const started = Date.now(),
      p = await this.snapshot(id),
      records = p.library.snapshot.records.filter((r) => !r.payload.deleted);
    const ai=p.shared?.features.ai||this.ai;
    let results = records
        .map((r) => ({
          ...r,
          score: textRank(r.payload, q.text || ""),
          reason: "字段匹配",
        }))
        .filter((r) => r.score > 0),
      assetMatches = [],
      error = "",
      query;
    try {
      if (q.image || (q.semantic && q.text)) {
        if (!ai.state.ready)
          throw Error("模型未就绪，请在团队设置中加载模型并建立索引");
        if (q.image) {
          const sharp = require("sharp");
          const bytes = Buffer.from(q.image, "base64");
          if (bytes.length > 30 * 1024 * 1024)
            throw Error("截图不能超过 30 MB");
          const png = await sharp(bytes, { limitInputPixels: 80000000 })
            .resize(2048, 2048, { fit: "inside", withoutEnlargement: true })
            .png()
            .toBuffer();
          query = path.join(
            this.store.dir,
            "temp",
            crypto.randomUUID() + ".png",
          );
          await fs.mkdir(path.dirname(query), { recursive: true });
          await fs.writeFile(query, png);
        }
        const assets = this.assets(p).filter((a) => !a.deleted && a.current),
          activeIds = new Set(assets.map(a=>a.id)),
          images = (await p.library.imageEntries()).entries.filter(e=>activeIds.has('sys_'+e.imageId)),
          allowed = new Set(images.map((i) => i.hash));
        for (const a of assets) {
          if (a.type === "image") allowed.add(a.file.split(".")[0]);
          for (const f of a.frames || []) allowed.add(f.hash);
          if (a.previewHash) allowed.add(a.previewHash);
        }
        const matches = await (p.shared ? (args)=>p.shared.features.query(args) : (args)=>ai.call('query',args))(
          query
            ? { image: query, allowed: [...allowed] }
            : { text: q.text || "", allowed: [...allowed] },
        );
        assetMatches = matches.matches || matches;
        const byId = new Map(
          results.filter((r) => !q.image).map((r) => [r.recordId, r]),
        );
        for (const [i, m] of assetMatches.entries()) {
          const hits = images.filter((e) => e.hash === m.hash);
          for (const hit of hits) {
            const rec = records.find((r) => r.recordId === hit.systemId);
            if (rec && !byId.has(rec.recordId))
              byId.set(rec.recordId, {
                ...rec,
                score: 100 - i,
                reason: "视觉/语义相似候选",
                imageId: hit.imageId,
                screenId: hit.screenId,
                match: m,
              });
          }
        }
        results = [...byId.values()];
        assetMatches = assetMatches.map((m) => ({
          ...m,
          hits: assets.flatMap((a) =>
            (a.frames || [])
              .filter((f) => f.hash === m.hash)
              .map((f) => ({ id: a.id, time: f.time })),
          ),
        }));
      }
    } catch (e) {
      error = e.message;
      if (q.image) results = [];
    } finally {
      if (query) await fs.unlink(query).catch(() => {});
    }
    return {
      results: results.sort((a, b) => b.score - a.score),
      assetMatches,
      error,
      ms: Date.now() - started,
    };
  }
  async close() {
    clearTimeout(this.indexTimer);
    this.ai.close();
    for (const pending of this.opened.values()) {
      const p = await pending;
      await p.readable?.close();
      await p.shared?.close();
      for (const w of p.watchers || []) w.close();
      p.library.close();
    }
  }
}
module.exports = { Projects };
const atomic=require('../desktop/library.cjs').atomicWrite;
