// Assemble the existing fixed model pack; never download unpinned revisions.
const fs=require('node:fs/promises'),path=require('node:path');
const {valid,ModelDownload}=require('../server/model-download.cjs');
const manifest=require('../server/model-pack/manifest.json');
(async()=>{
  const target=path.resolve(process.argv[3]||'.local/bundled-model'),source=process.argv[2]&&path.resolve(process.argv[2]);
  if(source){
    const m=JSON.parse(await fs.readFile(path.join(source,'manifest.json'),'utf8'));
    if(JSON.stringify(m)!==JSON.stringify(manifest))throw Error('模型版本与固定清单不一致');
    for(const item of manifest.models.flatMap(m=>m.files)){
      if(!await valid(path.join(source,item.path),item))throw Error('模型文件校验失败：'+item.path);
    }
    await fs.cp(source,target,{recursive:true});
  }else{
    const parent=path.dirname(target),d=new ModelDownload({root:parent,installed:async()=>{}});
    d.start('official');await d.task;
    if(d.snapshot().status!=='complete')throw Error(d.snapshot().error);
    await fs.cp(d.target,target,{recursive:true});
  }
  for(const item of manifest.models.flatMap(m=>m.files))if(!await valid(path.join(target,item.path),item))throw Error('内置模型校验失败');
  console.log('内置模型已准备：'+target);
})().catch(e=>{console.error(e);process.exitCode=1});
