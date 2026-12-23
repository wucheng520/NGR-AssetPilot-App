const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const {AI}=require('../desktop/ai.cjs');
const {atomicWrite,hash}=require('../desktop/library.cjs');
const {ModelDownload,valid}=require('./model-download.cjs');
const {copyVerified,lease}=require('./shared-storage.cjs');
const PREPROCESS='qif-exif-rgb-clip224-dino224-v1';
const pack=require('./model-pack/manifest.json');
function modelSpace(m){return hash(JSON.stringify(m)+'\n'+PREPROCESS);}
async function manifest(root){
  const m=JSON.parse(await fs.readFile(path.join(root,'manifest.json'),'utf8'));
  if(!/^[a-zA-Z0-9_-]{1,100}$/.test(m.id)||!Array.isArray(m.models)||m.models.length!==2)throw Error('模型清单不兼容');
  for(const f of m.models.flatMap(m=>m.files)) {
    if(!f.path||path.isAbsolute(f.path)||f.path.split(/[\\/]/).includes('..')||! /^[a-f0-9]{64}$/.test(f.sha256))throw Error('模型文件路径或校验和无效');
  }
  return m;
}
async function copyModel(source,targetRoot,check=async()=>{}) {
  const m=await manifest(source),space=modelSpace(m),target=path.join(targetRoot,space);
  await fs.mkdir(target,{recursive:true});
  for(const f of m.models.flatMap(m=>m.files)){
    await check();
    if(!await valid(path.join(source,f.path),f))throw Error('模型校验失败：'+f.path);
    await copyVerified(path.join(source,f.path),path.join(target,f.path),f.sha256);
  }
  for(const name of ['Chinese-CLIP-LICENSE.txt','DINOv2-LICENSE.txt']) await fs.copyFile(path.join(source,name),path.join(target,name)).catch(()=>{});
  await check();await atomicWrite(path.join(target,'manifest.json'),JSON.stringify(m));
  return {space,path:target,modelId:m.id};
}
class SharedFeatures {
  constructor(storage) {
    this.s=storage;this.p=storage.projects;this.ai=new AI({packaged:false,root:this.p.root,resources:this.p.root,python:require('./environment.cjs').python()});
    this.paused=false;this.closed=false;this.querying=0;this.imported=new Set();this.exported=false;
    this.download=new ModelDownload({root:path.join(storage.root,'models','downloads'),installed:async root=>this.install(root)});
    const work=this.download.work.bind(this.download);
    this.download.work=async source=>{
      await this.s.guard();
      for(;;){
        this.download.checkCancelled();
        try{return await lease(path.join(this.s.root,'tasks','model-download'),async check=>{
          const oldCheck=this.download.checkCancelled.bind(this.download);
          // The downloader checks before every file and final publish; lease loss also cancels transfers.
          const timer=setInterval(()=>check().catch(()=>this.download.cancel()),1000);
          try{await check();await work(source);await check();}finally{clearInterval(timer);}
        });}catch(e){if(e.code!=='ELOCKED')throw e;this.download.state.phase='等待其他电脑下载模型';await new Promise(r=>setTimeout(r,1000));}
      }
    };
    this.timer=setInterval(()=>this.tick().catch(e=>{this.error=e.message;}),5000);this.timer.unref();
  }
  async install(source) {
    await this.s.guard();
    const m=await manifest(source),space=modelSpace(m);
    return lease(path.join(this.s.root,'tasks','model-'+space),async check=>{
      const info=await copyModel(source,path.join(this.s.root,'models','packs'),async()=>{await check();await this.s.guard();});
      await this.s.publish(path.join(this.s.root,'models','active.json'),JSON.stringify({space:info.space}));
      await this.prepare();return this.status();
    });
  }
  async prepare() {
    let choice;
    try{
      await this.s.identity();
      const active=path.join(this.s.root,'models','active.json');
      try{choice=JSON.parse(await fs.readFile(active,'utf8'));}catch(e){
        if(e.code!=='ENOENT')throw e;
        const builtin=require('./environment.cjs').bundledModelPath();
        if(!builtin)throw Error('共享项目尚未配置模型，且软件内置模型不可用');
        this.ai.state.phase='正在准备内置模型';
        if(this.s.state.writable){await this.install(builtin);choice=JSON.parse(await fs.readFile(active,'utf8'));}
        else{
          const info=await copyModel(builtin,path.join(this.s.local,'models'));
          await atomicWrite(path.join(this.s.local,'model.json'),JSON.stringify(info));
          this.space=info.space;this.model=info.path;return info;
        }
      }
      if(!/^[a-f0-9]{64}$/.test(choice.space))throw Error('模型版本无效');
      const source=path.join(this.s.root,'models','packs',choice.space);
      if(modelSpace(await manifest(source))!==choice.space)throw Error('模型版本校验失败');
      this.ai.state.phase='从共享目录校验并准备本机模型';
      const info=await copyModel(source,path.join(this.s.local,'models'));
      await atomicWrite(path.join(this.s.local,'model.json'),JSON.stringify(info));
    }catch(e){if(this.s.state.connected)throw e;}
    const info=JSON.parse(await fs.readFile(path.join(this.s.local,'model.json'),'utf8').catch(()=>{throw Error('共享项目尚未配置模型，请在线下载或选择已有模型包');}));
    if(!/^[a-f0-9]{64}$/.test(info.space))throw Error('本机模型缓存无效');
    this.space=info.space;this.model=path.join(this.s.local,'models',info.space);
    return info;
  }
  async load() {
    if(this.loading)return this.loading;
    this.loading=(async()=>{
      this.paused=true;await this.running;
      await this.prepare();
      await this.ai.load(this.model,path.join(this.s.local,'vector-cache',this.space));
      this.imported.clear();this.exported=false;this.paused=false;this.error='';
      await this.syncFeatures();void this.tick();return this.status();
    })().finally(()=>{this.loading=null;});return this.loading;
  }
  status(){return {...this.ai.state,path:this.model||'',storage:this.s.status(),space:this.space,error:this.error||'',download:this.download.snapshot(),paused:this.paused};}
  async readFeature(h,root=path.join(this.s.root,'features',this.space)) {
    const meta=JSON.parse(await fs.readFile(path.join(root,h+'.json'),'utf8'));
    if(meta.protocol!==1||meta.space!==this.space||meta.preprocess!==PREPROCESS||meta.hash!==h||! /^[a-f0-9]{64}$/.test(meta.sha256)||meta.file!==h+'.'+meta.sha256+'.arrow'||meta.size>32768)throw Error('共享特征版本或清单无效');
    const file=path.join(root,meta.file);
    if(!await valid(file,{size:meta.size,sha256:meta.sha256}))throw Error('共享特征校验失败');
    return {...meta,path:file};
  }
  async syncFeatures() {
    if(!this.ai.state.ready||!this.space)return;
    const cached=path.join(this.s.local,'features',this.space);await fs.mkdir(cached,{recursive:true});
    const root=this.s.state.connected?path.join(this.s.root,'features',this.space):cached;
    const names=await fs.readdir(root).catch(e=>{if(e.code==='ENOENT')return [];throw e;});let count=0;
    this.ai.state.phase='同步已有识别结果';
    for(const name of names) {
      if(!/^[a-f0-9]{64}\.json$/.test(name))continue;
      const h=name.slice(0,-5);
      try {
        if(this.imported.has(h)){count++;continue;}
        await this.importOne(h,root);count++;
      }catch(e){this.error='忽略未完整或不兼容的特征：'+e.message;}
    }
    this.s.state.sharedFeatures=count;this.ai.state.done=count;
  }
  async importOne(h,root=path.join(this.s.root,'features',this.space)){
    if(this.imported.has(h))return;
    const cached=path.join(this.s.local,'features',this.space),f=await this.readFeature(h,root);
    if(root!==cached){await copyVerified(f.path,path.join(cached,f.file),f.sha256);await atomicWrite(path.join(cached,h+'.json'),JSON.stringify({...f,path:undefined}));}
    await this.ai.call('feature_import',{space:this.space,files:[{...f,path:path.join(cached,f.file)}]});
    this.imported.add(h);this.s.state.sharedFeatures=this.imported.size;this.ai.state.done=this.imported.size;
  }
  async publish(h,result,check) {
    await check();await this.s.guard();
    const root=path.join(this.s.root,'features',this.space);await fs.mkdir(root,{recursive:true});
    // Existing valid artifacts win. A crashed/partitioned claimant never overwrites them.
    if(await this.readFeature(h).catch(()=>null))return;
    const name=h+'.'+result.sha256+'.arrow';
    const tmp=path.join(root,name+'.'+crypto.randomUUID()+'.tmp');
    try {
      await copyVerified(result.path,tmp,result.sha256);
      await check();await this.s.guard();
      await fs.rename(tmp,path.join(root,name));
      await check();await this.s.publish(path.join(root,h+'.json'),JSON.stringify({...result,path:undefined,file:name}));
    }finally{await fs.unlink(tmp).catch(()=>{});}
  }
  async entries() {return this.p.entries(await this.p.snapshot(this.s.row.id));}
  async tick() {
    if(this.running||this.closed||this.inactive||this.paused||this.loading||this.querying)return;
    if(!this.ai.state.ready){
      if(Date.now()-(this.autoAttempt||0)<30000)return;
      this.autoAttempt=Date.now();
      if(require('./environment.cjs').bundledModelPath()||await fs.stat(path.join(this.s.root,'models','active.json')).catch(()=>null)||await fs.stat(path.join(this.s.local,'model.json')).catch(()=>null)){
        try{await this.load();}catch(e){this.error=e.message;}
      }
      return;
    }
    this.running=this.work().catch(e=>{this.error=e.message;}).finally(()=>{this.running=null;});return this.running;
  }
  async work() {
    await this.s.sync(true);await this.syncFeatures();
    if(!this.s.state.writable)return;
    const entries=await this.entries(),unique=[...new Map(entries.map(e=>[e.hash,e])).values()];
    this.s.state.pending=unique.filter(e=>!this.imported.has(e.hash)).length;this.ai.state.total=unique.length;
    for(const e of unique) {
      if(this.closed||this.inactive||this.paused||this.querying)break;
      if(this.imported.has(e.hash))continue;
      try {
        await lease(path.join(this.s.root,'tasks',this.space+'-'+e.hash),async check=>{
          if(await this.readFeature(e.hash).catch(()=>null))return;
          // Export local results first; this is also how an index cache rebuild avoids encoding.
          const staging=path.join(this.s.local,'feature-stage');await fs.mkdir(staging,{recursive:true});
          const old=await this.ai.call('feature_export',{space:this.space,hashes:[e.hash],directory:staging});
          let result=old.files[0];
          if(!result){
            if(this.querying||this.closed||this.paused)return;
            this.ai.state.phase='自动识别新增图片';
            const output=path.join(staging,e.hash+'.arrow');
            result={...await this.ai.call('feature_encode',{space:this.space,hash:e.hash,image:e.path,output}),path:output};
          }
          await this.publish(e.hash,result,check);
        });
      }catch(err){if(err.code!=='ELOCKED')this.error=err.message;}
      await this.importOne(e.hash).catch(()=>{});
      this.s.state.pending=unique.filter(e=>!this.imported.has(e.hash)).length;
      // Give foreground screenshot requests the next slot between images.
      await new Promise(r=>setTimeout(r,50));
    }
    this.ai.state.phase=this.paused?'已暂停':this.s.state.pending?'等待识别任务完成':'共享识别结果已同步';
  }
  async query(args){this.querying++;try{return await this.ai.call('query',args);}finally{this.querying--;}}
  async close(){this.closed=true;clearInterval(this.timer);await this.download.close();await this.loading?.catch(()=>{});await this.running?.catch(()=>{});this.ai.close();}
}
module.exports={SharedFeatures,modelSpace,copyModel,manifest,PREPROCESS};
