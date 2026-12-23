// Legacy feature helper. Runtime callers point its first two roots at the
// per-library local cache; a live LanceDB/SQLite database is never shared.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {atomicWrite}=require('./library.cjs');
const PREPROCESS='qif-exif-rgb-clip224-dino224-v1';
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
class GitFeatures {
  constructor(root,local,ai,manifest){this.root=root;this.local=local;this.ai=ai;this.space=digest(JSON.stringify(manifest)+'\n'+PREPROCESS);this.imported=new Set();this.published=new Set();}
  async sync(entries){
    if(this.running)return this.running;
    this.running=this.work(entries).finally(()=>{this.running=null});return this.running;
  }
  async work(entries){
    const folder=path.join(this.root,'features',this.space),stage=path.join(this.local,'feature-stage',this.space);
    await fs.mkdir(stage,{recursive:true});
    const hashes=[...new Set(entries.map(e=>e.hash))],warnings=[];
    for(const hash of hashes){
      if(!/^[a-f0-9]{64}$/.test(hash))throw Error('图片哈希无效');
      try{
        const m=JSON.parse(await fs.readFile(path.join(folder,hash+'.json'),'utf8'));
        if(m.protocol!==1||m.space!==this.space||m.preprocess!==PREPROCESS||m.hash!==hash||! /^[a-f0-9]{64}$/.test(m.sha256)||m.file!==m.sha256.slice(0,32)+'.arrow'||m.size>32768)throw Error('特征版本或清单无效');
        if(this.imported.has(m.sha256)){this.published.add(hash);continue;}
        const bytes=await fs.readFile(path.join(folder,m.file));
        if(bytes.length!==m.size||digest(bytes)!==m.sha256)throw Error('特征尚未同步完整');
        const local=path.join(stage,m.file);await atomicWrite(local,bytes);
        await this.ai.call('feature_import',{space:this.space,files:[{...m,path:local}]});
        this.imported.add(m.sha256);this.published.add(hash);
      }catch(e){if(e.code!=='ENOENT')warnings.push(hash+': '+e.message);}
    }
    const missing=hashes.filter(h=>!this.published.has(h));
    for(let i=0;i<missing.length;i+=32){
      const exported=await this.ai.call('feature_export',{space:this.space,hashes:missing.slice(i,i+32),directory:stage});
      for(const item of exported.files){
        const bytes=await fs.readFile(item.path);if(digest(bytes)!==item.sha256)throw Error('本机特征校验失败');
        const file=item.sha256.slice(0,32)+'.arrow';
        await atomicWrite(path.join(folder,file),bytes);
        const {path:unused,...meta}=item;
        await atomicWrite(path.join(folder,item.hash+'.json'),JSON.stringify({...meta,file}));
        this.published.add(item.hash);
      }
    }
    return {sharedFeatures:this.published.size,space:this.space,warnings};
  }
}
module.exports={GitFeatures,PREPROCESS};
