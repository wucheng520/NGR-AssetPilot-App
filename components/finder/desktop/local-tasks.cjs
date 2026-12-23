const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {atomicWrite}=require('./library.cjs');
class LocalTasks {
  constructor(file){this.file=file;this.jobs=[];this.ready=this.load();this.writes=Promise.resolve();}
  async load(){try{this.jobs=JSON.parse(await fs.readFile(this.file,'utf8'));for(const j of this.jobs)if(['queued','running'].includes(j.state)){j.state='failed';j.error='程序关闭中断，可重试';}}catch(e){if(e.code!=='ENOENT')throw e;}}
  save(){this.writes=this.writes.catch(()=>{}).then(()=>atomicWrite(this.file,JSON.stringify(this.jobs)));return this.writes;}
  async run(asset,fn){await this.ready;const job={id:crypto.randomUUID(),assetId:asset.id,name:asset.name,folder:asset.folderId||'根目录',stage:'生成预览',state:'running',created:new Date().toISOString(),canCancel:false};this.jobs.unshift(job);await this.save();try{const result=await fn();job.state='complete';return result;}catch(e){job.state='failed';job.error=e.message;throw e;}finally{await this.save();}}
  async snapshot(args,catalog,library,ai){await this.ready;await catalog.scan();const stats={queued:0,running:0,complete:0,failed:0,cancelled:0};for(const j of this.jobs)stats[j.state]++;
    const records=new Map(catalog.snapshot.records.map(r=>[r.recordId,r.payload]));
    const items=this.jobs.filter(j=>(!args.state||j.state===args.state)&&j.name.toLowerCase().includes((args.q||'').toLowerCase()));
    const hashes=[...new Set([...(await library.imageEntries()).entries,...await catalog.imageEntries()].map(e=>e.hash))];
    const index=ai.state.ready?{...await ai.call('index_status',{hashes}),known:true}:{total:hashes.length,done:0,known:false};
    const page=Math.max(1,args.page||1);return {stats,items:items.slice((page-1)*30,page*30).map(j=>({...j,folder:records.get(j.folder)?.name||j.folder})),total:items.length,page,pageSize:30,index,ai:{...ai.state,paused:ai.state.phase==='已暂停'},canManage:true};
  }
}
module.exports={LocalTasks};
