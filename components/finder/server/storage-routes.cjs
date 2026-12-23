const S=require('./shared-storage.cjs');
const {z}=require('zod');
async function openDirectory(folder){
  if(process.platform!=='win32')throw Error('此入口需要 Windows 本机服务');
  const {spawn}=require('node:child_process');
  await new Promise((resolve,reject)=>{const child=spawn('explorer.exe',[folder],{stdio:'ignore',windowsHide:true});child.once('error',reject);child.once('spawn',()=>{child.unref();resolve();});});
}
function register(app,{projects,store,local,admin,access,fail,revealDirectory=openDirectory}) {
  const onlyLocal=req=>{if(!local(req))fail(403,'目录浏览和项目选择仅允许本机访问');return admin(req);};
  app.get('/api/storage/browse',async req=>{onlyLocal(req);return S.browse(req.query.path||'');});
  app.post('/api/storage/inspect',async req=>{onlyLocal(req);return S.inspect(req.body?.path);});
  app.post('/api/storage/create',async req=>{
    const u=onlyLocal(req),b=z.object({path:z.string().max(2000),name:z.string().min(1).max(100)}).parse(req.body);
    const {root}=await S.create(b.path,b.name);return projects.register(root,u);
  });
  app.post('/api/storage/open',async req=>{const u=onlyLocal(req);return projects.register(req.body?.path,u);});
  app.post('/api/storage/copy',async req=>{
    const u=onlyLocal(req),b=z.object({path:z.string().max(2000),project:z.string().regex(/^[\w-]{1,160}$/)}).parse(req.body);
    access({...req,params:{project:b.project}},'admin');
    return projects.migrate(b.project,b.path,u);
  });
  app.get('/api/projects/:project/storage',async req=>{
    access(req);const p=await projects.snapshot(req.params.project);
    const readable = local(req) ? p.readable.status() : {phase:p.readable.status().phase};
    const paths=local(req)?{localCache:p.shared?.local||p.cache}:{};
    return p.shared?{...p.shared.status(),...paths,readable,model:p.shared.features.status(),settingsHeads:p.catalog.snapshot.records.find(r=>r.payload.kind==='project-settings')?.heads||[]}:{storage:'team',path:local(req)?p.dir:'服务器目录',...paths,connected:true,writable:true,phase:'团队服务器模式',readable};
  });
  app.post('/api/projects/:project/storage/reveal',async req=>{
    onlyLocal(req);access(req);const p=await projects.snapshot(req.params.project);
    const kind=z.enum(['workspace','cache','media']).parse(req.body?.kind||'workspace');
    const target=kind==='cache'?(p.shared?.local||p.cache):kind==='media'
      ? await p.readable.openView(p.cache, async()=>{
        if(p.migrating)fail(409,'项目正在复制，请稍后打开素材目录');
        await p.shared?.identity();
      })
      : p.dir;
    if(!target||!(await require('node:fs/promises').stat(target).catch(()=>null))?.isDirectory())fail(409,'文件夹当前不可用，请检查共享目录连接');
    await revealDirectory(target);return {ok:true,path:target};
  });
  app.post('/api/projects/:project/storage/readable',async req=>{
    onlyLocal(req);access(req,'admin');const p=await projects.snapshot(req.params.project);
    return p.readable.sync(true);
  });
  app.post('/api/storage/recent',async req=>{onlyLocal(req);const id=z.string().regex(/^[\w-]{1,160}$/).parse(req.body?.id);if(!store.db.prepare('SELECT id FROM projects WHERE id=?').get(id))fail(404,'项目不存在');store.db.prepare('INSERT OR REPLACE INTO config VALUES(?,?)').run('lastProject',id);return {ok:true};});
}
module.exports={register};
