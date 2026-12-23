const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const pack = require('./model-pack/manifest.json');
const SOURCES = {official:'https://huggingface.co', mirror:'https://hf-mirror.com'};

async function valid(file, item) {
  try {
    if ((await fs.stat(file)).size !== item.size) return false;
    const hash = crypto.createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    return hash.digest('hex') === item.sha256;
  } catch(e) { if (e.code === 'ENOENT') return false; throw e; }
}

class ModelDownload {
  constructor({root, installed, manifest = pack, downloadFile}) {
    this.manifest = manifest;
    this.target = path.resolve(root, manifest.id);
    this.installed = installed;
    this.downloadFile = downloadFile || ((...args)=>this.curl(...args));
    this.files = manifest.models.flatMap(m=>m.files.map(f=>({...f,repository:m.repository,revision:m.revision,name:f.path.slice(m.name.length+1)})));
    for (const f of this.files) {
      if (!f.path || path.isAbsolute(f.path) || f.path.split(/[\\/]/).includes('..')) throw Error('无效模型清单路径');
    }
    this.state = {status:'idle',phase:'未开始在线下载',done:0,total:this.files.reduce((s,f)=>s+f.size,0),file:'',error:'',source:'mirror',path:this.target};
  }
  get active() { return !!this.task; }
  snapshot() { return {...this.state,active:this.active}; }
  start(source='mirror') {
    if (!SOURCES[source]) throw Error('不支持的下载源');
    if (this.active) return this.snapshot();
    this.cancelled = false;
    this.state = {...this.state,status:'downloading',phase:'检查已有文件',done:0,file:'',error:'',source};
    this.task = this.work(source).catch(e=>{
      this.state.status = this.cancelled ? 'cancelled' : 'error';
      this.state.phase = this.cancelled ? '下载已取消，可继续下载' : '下载失败，可重试或切换下载源';
      this.state.error = this.cancelled ? '' : String(e.message).slice(0,400);
    }).finally(()=>{this.task=null;});
    return this.snapshot();
  }
  checkCancelled() { if (this.cancelled) throw Error('下载已取消'); }
  async work(source) {
    await fs.mkdir(this.target,{recursive:true});
    let done=0;
    for(const f of this.files) {
      this.checkCancelled();
      const target=path.join(this.target,f.path),part=target+'.part';
      this.state.file=f.path;
      this.state.phase='校验已有文件';
      if (!await valid(target,f)) {
        await fs.mkdir(path.dirname(target),{recursive:true});
        if (!await valid(part,f)) {
          const bytes=await fs.stat(part).then(s=>s.size).catch(()=>0);
          // Only reset this downloader's own incomplete staging file after corruption.
          if (bytes>=f.size) await fs.truncate(part,0);
          this.checkCancelled();
          this.state.phase='正在下载';
          const report=()=>fs.stat(part).then(s=>{this.state.done=done+Math.min(s.size,f.size)}).catch(()=>{});
          const timer=setInterval(report,400);
          try {
            await this.downloadFile(`${SOURCES[source]}/${f.repository}/resolve/${f.revision}/${f.name}?download=true`,part,f);
            this.checkCancelled();
          } finally { clearInterval(timer); await report(); }
        }
        this.state.phase='校验下载文件';
        if (!await valid(part,f)) {
          await fs.truncate(part,0).catch(()=>{});
          throw Error('文件校验失败：'+f.path+'，请重试或更换下载源');
        }
        this.checkCancelled();
        await fs.rename(part,target);
      }
      done+=f.size;
      this.state.done=done;
    }
    this.checkCancelled();
    for(const name of ['Chinese-CLIP-LICENSE.txt','DINOv2-LICENSE.txt'])
      await fs.copyFile(path.join(__dirname,'model-pack',name),path.join(this.target,name));
    await fs.writeFile(path.join(this.target,'manifest.json.part'),JSON.stringify(this.manifest,null,2));
    this.checkCancelled();
    await fs.rename(path.join(this.target,'manifest.json.part'),path.join(this.target,'manifest.json'));
    await this.installed(this.target);
    this.state={...this.state,status:'complete',phase:'下载并校验完成',done:this.state.total,error:'',file:''};
  }
  curl(url,file,item) {
    return new Promise((resolve,reject)=>{
      const child=spawn(process.platform==='win32'?'curl.exe':'curl',[
        '--fail','--location','--proto','=https','--proto-redir','=https',
        '--retry','3','--retry-delay','2','--connect-timeout','30','--max-time','3600',
        '--speed-limit','1024','--speed-time','90','--continue-at','-',
        '--max-filesize',String(item.size),'--silent','--show-error','--output',file,url,
      ],{windowsHide:true,stdio:['ignore','ignore','pipe']});
      this.child=child;
      let error='';
      child.stderr.on('data',b=>{error=(error+b).slice(-800)});
      child.once('error',e=>{if(this.child===child)this.child=null;reject(e.code==='ENOENT'?Error('系统未找到 curl，请安装 curl 后重试'):e)});
      child.once('close',code=>{if(this.child===child)this.child=null;code===0?resolve():reject(Error('下载中断（'+code+'）：'+error.replace(/https?:\/\/\S+/g,'[下载地址]')))});
    });
  }
  cancel() { this.cancelled=true; this.child?.kill(); return this.snapshot(); }
  async close() { this.cancel(); await this.task; }
}
module.exports={ModelDownload,valid};
