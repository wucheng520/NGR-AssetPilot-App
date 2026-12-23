const fs=require('node:fs'),path=require('node:path');
function available(root){
  if(!root)return false;
  try{
    const m=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'));
    return m.format===1&&(m.models?.length===2||(m.backend==='tensorrt-rtx'&&m.engines?.length===3))&&m.models.every(model=>model.files?.length&&model.files.every(f=>{
      if(!f.path||path.isAbsolute(f.path)||f.path.split(/[\\/]/).includes('..'))return false;
      const s=fs.statSync(path.join(root,f.path));return s.isFile()&&s.size===f.size;
    }));
  }catch{return false;}
}
function bundled({resources,root}){
  return [resources&&path.join(resources,'bundled-model'),root&&path.join(root,'..','桌面端','resources','bundled-model'),root&&path.join(root,'..','win-unpacked','resources','bundled-model')].filter(Boolean).find(available);
}
function resolve(configured,options){return available(configured)?configured:bundled(options)||configured;}
module.exports={available,bundled,resolve};
