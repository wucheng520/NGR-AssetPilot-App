// Shared folders contain immutable, verified files. Databases and credentials stay local.
const fs = require('node:fs/promises');
const {createReadStream, watch} = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const lockfile = require('proper-lockfile');
const {atomicWrite, validRevision} = require('../desktop/library.cjs');
const {Catalog,BATCH} = require('../desktop/catalog.cjs');
const {valid} = require('./model-download.cjs');
const fail = message => Object.assign(Error(message), {statusCode:409});
const json = async file => JSON.parse(await fs.readFile(file,'utf8'));
async function bounded(promise,ms=2500){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(fail('共享目录响应超时')),ms);})]);}finally{clearTimeout(timer);}}
async function digest(file) {
  const h=crypto.createHash('sha256');
  for await(const b of createReadStream(file)) h.update(b);
  return h.digest('hex');
}
function absolute(input) {
  if(typeof input!=='string'||!path.isAbsolute(input)||input.includes('\0')) throw fail('请输入完整目录路径或 UNC 共享路径');
  return path.resolve(input);
}
async function inspect(input) {
  const root=absolute(input), m=await json(path.join(root,'library.json')).catch(()=>{throw fail('这不是共享项目目录，请选择项目文件夹；普通素材目录不会自动转换');});
  if(m.format!==2||m.storage!=='shared-folder'||m.featureProtocol!==1||! /^[a-zA-Z0-9_-]{1,100}$/.test(m.id)) throw fail('共享项目版本不兼容，请使用支持此格式的新版客户端');
  return {root,manifest:m};
}
async function copyVerified(source,target,expected) {
  const st=await fs.stat(source);
  if(!st.isFile()) throw fail('只能读取普通文件');
  const sha=expected || await digest(source);
  if(await valid(target,{size:st.size,sha256:sha})) return;
  await fs.mkdir(path.dirname(target),{recursive:true});
  const tmp=target+'.'+crypto.randomUUID()+'.tmp';
  try {
    await fs.copyFile(source,tmp);
    if(!await valid(tmp,{size:st.size,sha256:sha})) throw fail('复制校验失败：'+path.basename(source));
    await fs.rename(tmp,target);
  } finally {await fs.unlink(tmp).catch(()=>{});}
}
async function lease(target,fn,options={}) {
  let lost=false;
  const release=await lockfile.lock(target,{realpath:false,stale:120000,update:10000,retries:0,...options,onCompromised:()=>{lost=true;}});
  const check=async()=>{
    if(lost) throw fail('共享任务租约已失效，停止发布');
    const st=await fs.stat(target+'.lock');
    if(Date.now()-st.mtimeMs>120000) throw fail('共享任务租约已过期');
  };
  try{return await fn(check);}finally{await release().catch(()=>{});}
}
async function create(input,name) {
  const root=absolute(input);
  await fs.mkdir(root,{recursive:true});
  if((await fs.readdir(root)).length) throw fail('新建项目必须选择空文件夹，已有资料不会覆盖');
  return lease(root,async check=>{
    if((await fs.readdir(root)).length) throw fail('文件夹已被其他电脑使用');
    for(const d of ['revisions','assets','media','catalog/revisions','preview','features','models','tasks']) await fs.mkdir(path.join(root,d),{recursive:true});
    const manifest={format:2,storage:'shared-folder',featureProtocol:1,minClient:'0.5.0',id:crypto.randomUUID(),name:String(name||'共享资料库').trim().slice(0,100),createdAt:new Date().toISOString(),demo:false};
    await check();
    await atomicWrite(path.join(root,'library.json'),JSON.stringify(manifest));
    return {root,manifest};
  });
}
class SharedStorage {
  constructor(projects,row) {
    this.projects=projects;this.row=row;this.root=absolute(row.localPath);
    this.local=path.join(projects.store.dir,'cache',row.id);
    this.mirror=path.join(this.local,'shared');
    this.state={storage:'shared-folder',path:this.root,connected:false,writable:false,phase:'检查共享目录',sharedFeatures:null,pending:null};
    this.verified=new Map();this.closed=false;
  }
  async identity() {
    const {manifest}=await inspect(this.root);
    if(manifest.id!==this.row.id) throw fail('共享目录的项目身份已变化，请重新选择正确项目');
    return manifest;
  }
  async writable() {
    await this.identity();
    const file=path.join(this.root,'tasks','probe-'+crypto.randomUUID()+'.tmp');
    await fs.writeFile(file,'',{flag:'wx'});
    await fs.unlink(file);
  }
  async guard() {
    try {await bounded(this.writable());this.state.connected=true;this.state.writable=true;}
    catch(e){this.state.writable=false;this.state.error=e.message;throw fail('共享目录不可写，当前为只读缓存。'+e.message);}
  }
  async publish(file,data) {
    await this.guard();
    const rel=path.relative(this.root,file);
    if(rel.startsWith('..')||path.isAbsolute(rel)) throw fail('无效共享写入路径');
    const tmp=file+'.'+crypto.randomUUID()+'.tmp';
    try {
      await fs.writeFile(tmp,data,{flag:'wx'});
      await this.guard();
      await fs.rename(tmp,file);
      this.lastSync=0;
    }finally{await fs.unlink(tmp).catch(()=>{});}
  }
  async open() {
    for(const d of ['revisions','assets','media','catalog/revisions','preview']) await fs.mkdir(path.join(this.mirror,d),{recursive:true});
    await this.sync(true);
    const cached=await json(path.join(this.mirror,'library.json')).catch(()=>{throw fail('共享目录不可用，且这台电脑还没有此项目的缓存');});
    if(cached.id!==this.row.id) throw fail('本机缓存项目身份不符');
    try{this.watcher=watch(this.root,{recursive:true},()=>{this.lastSync=0;});this.watcher.on('error',()=>{this.lastSync=0;});}catch{}
    this.timer=setInterval(()=>this.sync(true).catch(()=>{}),5000);this.timer.unref();
    return this;
  }
  async references(r,kind) {
    const refs=kind==='revisions'?r.payload.screens.flatMap(s=>s.images.map(i=>['assets',i.hash+'.'+i.ext,i.hash])):r.payload.file?[['media',r.payload.file,r.payload.file.split('.')[0]]]:[];
    for(const [group,file,sha] of refs) {
      const source=path.join(this.root,group,file), st=await fs.stat(source),key=source+':'+st.size+':'+st.mtimeMs;
      if(!this.verified.has(key)) {
        if(await digest(source)!==sha) throw Error('原文件未完整到达');
        this.verified.set(key,true);
      }
    }
  }
  async sync(force=false) {
    if(!force&&this.syncing&&!this.state.connected)return;
    if(!this.syncing){
      if(!force && Date.now()-(this.lastSync||0)<1500) return;
      this.syncing=this.doSync().finally(()=>{this.syncing=null;this.lastSync=Date.now();});
    }
    try{await bounded(this.syncing);}catch(e){
      const changed=this.state.connected;
      this.state.connected=false;this.state.writable=false;this.state.phase='共享目录不可用，当前为只读缓存';this.state.error=e.message;
      if(changed&&!this.closed)this.projects.store.event(this.row.id,'','shared-offline',{});
    }
  }
  async doSync() {
    const before=JSON.stringify([this.state.connected,this.state.writable,this.state.phase]);let changed=false;
    try {
      const manifest=await this.identity();
      this.state.connected=true;this.state.error='';this.state.pendingFiles=0;
      try{await this.writable();this.state.writable=true;}catch{this.state.writable=false;}
      await atomicWrite(path.join(this.mirror,'library.json'),JSON.stringify(manifest));
      const catalog = new Catalog(this.mirror);
      for(const group of ['revisions','catalog/revisions']) {
        const names=await fs.readdir(path.join(this.root,group));
        const present=new Set(await fs.readdir(path.join(this.mirror,group)));
        for(const name of names) {
          const isCatalog = group === 'catalog/revisions';
          if ((!/^[\w-]+\.json$/.test(name) && !(isCatalog && BATCH.test(name))) || present.has(name)) continue;
          try {
            const raw = await fs.readFile(path.join(this.root,group,name), 'utf8');
            const revisions = isCatalog ? catalog.decodeRevisions(raw, name) : [validRevision(JSON.parse(raw))];
            if (!isCatalog && name !== revisions[0].id+'.json') throw Error('修订文件名不符');
            for (const revision of revisions) await this.references(revision, group);
            await atomicWrite(path.join(this.mirror,group,name),raw);changed=true;
          } catch {this.state.pendingFiles++;}
        }
      }
      this.state.connected=true;this.state.phase=this.state.writable?'共享目录已连接':'共享目录只读，暂停修改和上传';
    } catch(e) {
      this.state.connected=false;this.state.writable=false;this.state.phase='共享目录不可用，当前为只读缓存';this.state.error=e.message;
    }
    if(!this.closed&&(changed||before!==JSON.stringify([this.state.connected,this.state.writable,this.state.phase]))) this.projects.store.event(this.row.id,'','shared-sync',{});
    if(this.p?.readable && this.state.writable && !this.closed) void this.p.readable.sync().catch(()=>{});
  }
  attach(p) {
    this.p=p;
    for(const obj of [p.library,p.catalog]) {
      obj.writeRoot=this.root;obj.assetRoot=this.root;
      obj.beforeScan=()=>this.sync();obj.beforeWrite=async()=>{await this.guard();await this.sync(true);};obj.publish=(...args)=>this.publish(...args);
    }
  }
  async file(group,file) {
    if(!['assets','media','preview'].includes(group)||! /^[a-f0-9]{64}\.[a-z0-9]{1,16}$/.test(file)) throw fail('无效文件地址');
    const cached=path.join(group==='preview'?this.local:this.mirror,group,file);
    if(this.state.connected) {
      try {
        await this.identity();
        const source=path.join(this.root,group,file);
        await copyVerified(source,cached,group==='preview'?undefined:file.split('.')[0]);
      }catch(e){if(!await fs.stat(cached).catch(()=>null))throw fail('文件尚未同步或共享目录不可用，原文件未缓存');}
    }
    await fs.access(cached).catch(()=>{throw fail('共享目录不可用，此原文件尚未缓存');});
    return cached;
  }
  async previews(p) {
    if(!this.state.connected)return;
    if(this.previewing)return this.previewing;
    this.previewing=this.cachePreviews(p).finally(()=>{this.previewing=null;});return this.previewing;
  }
  async cachePreviews(p){
    for(const a of this.projects.assets(p)) {
      if(a.deleted)continue;
      const files=[a.previewHash&&a.previewHash+'.'+(a.previewExt||'jpg'),...(a.frames||[]).map(f=>f.hash+'.jpg')].filter(Boolean);
      for(const file of files) if(!await fs.stat(path.join(this.local,'preview',file)).catch(()=>null)) await this.file('preview',file).catch(()=>{});
    }
  }
  async publishPreviews(out) {
    const files=[out.previewHash&&out.previewHash+'.'+(out.previewExt||'jpg'),out.proxy,out.document,...(out.frames||[]).map(f=>f.hash+'.jpg')].filter(Boolean);
    for(const file of files){await this.guard();await copyVerified(path.join(this.local,'preview',file),path.join(this.root,'preview',file));}
  }
  status(){return {...this.state};}
  async close(){this.closed=true;clearInterval(this.timer);this.watcher?.close();await this.syncing;await this.previewing;await this.features?.close();}
}
async function copyTree(source,target) {
  for(const entry of await fs.readdir(source,{withFileTypes:true}).catch(e=>{if(e.code==='ENOENT')return [];throw e;})) {
    if(entry.isSymbolicLink())throw fail('迁移目录包含链接，请先移除链接');
    if(entry.name.endsWith('.tmp')||entry.name.endsWith('.part')||entry.name.endsWith('.lock'))continue;
    const from=path.join(source,entry.name),to=path.join(target,entry.name);
    if(entry.isDirectory()){await fs.mkdir(to,{recursive:true});await copyTree(from,to);}
    else if(entry.isFile())await copyVerified(from,to);
  }
}
async function browse(input) {
  if(!input){
    const paths=process.platform==='win32'?Array.from({length:26},(_,i)=>String.fromCharCode(65+i)+':\\'):['/'];
    const dirs=[];for(const p of paths)if(await fs.stat(p).catch(()=>null))dirs.push({name:p,path:p});
    return {path:'',parent:'',directories:dirs};
  }
  const root=absolute(input),items=await fs.readdir(root,{withFileTypes:true});
  return {path:root,parent:path.dirname(root)===root?'':path.dirname(root),directories:items.filter(e=>e.isDirectory()&&!e.isSymbolicLink()).map(e=>({name:e.name,path:path.join(root,e.name)})).sort((a,b)=>a.name.localeCompare(b.name,'zh'))};
}
module.exports={SharedStorage,inspect,create,copyVerified,copyTree,lease,digest,absolute,browse};
