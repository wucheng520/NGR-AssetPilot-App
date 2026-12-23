module.exports = ({app,access,projects,store}) => {
  app.get('/api/projects/:project/tasks', async req => {
    const {project,u,role}=access(req), p=await projects.snapshot(project.id);
    const assets=projects.assets(p).filter(a=>!a.deleted&&a.current), byId=new Map(assets.map(a=>[a.id,a]));
    const folders=new Map(p.catalog.snapshot.records.filter(r=>r.payload.kind==='folder').map(r=>[r.recordId,r.payload]));
    const folderPath=id=>{const names=[],seen=new Set();while(id&&!seen.has(id)){seen.add(id);const f=folders.get(id);if(!f)break;names.unshift(f.name);id=f.folderId;}return names.join(' / ')||'根目录';};
    const stats={queued:0,running:0,complete:0,failed:0,cancelled:0};
    for(const r of store.db.prepare('SELECT state,COUNT(*) n FROM jobs WHERE project=? GROUP BY state').all(project.id))stats[r.state]=r.n;
    const page=Math.max(1,Math.floor(Number(req.query.page)||1)),size=30,q=String(req.query.q||'').slice(0,200).toLowerCase(),state=String(req.query.state||'');
    const items=[];let total=0;
    for(const j of store.db.prepare('SELECT id,kind,state,progress,error,body,created FROM jobs WHERE project=? ORDER BY created DESC,id DESC').iterate(project.id)){
      const a=byId.get(JSON.parse(j.body).assetId),name=a?.name||'素材已删除';
      if((state&&j.state!==state)||(q&&!name.toLowerCase().includes(q)))continue;
      if(total>= (page-1)*size&&items.length<size)items.push({id:j.id,state:j.state,progress:j.progress,error:j.error,created:j.created,name,folder:folderPath(a?.folderId),assetId:a?.id,thumbnail:a?.previewHash?`/api/projects/${project.id}/assets/${a.id}/file?variant=preview`:a?.type==='image'?`/api/projects/${project.id}/assets/${a.id}/file`:'',stage:'生成预览'});
      total++;
    }
    const engine=p.shared?.features.ai||projects.ai;
    const hashes=[...new Set(assets.flatMap(a=>[...(a.type==='image'&&a.file&&/\.(png|jpe?g|webp|gif|bmp)$/i.test(a.file)?[a.file.split('.')[0]]:[]),...(a.previewHash?[a.previewHash]:[]),...(a.frames||[]).map(f=>f.hash)]))];
    let index={done:0,total:hashes.length,known:false};
    if(engine.state.ready)try{index={...await engine.call('index_status',{hashes}),known:true};}catch{}
    const shared=p.shared?.features.status();
    return {items,page,pageSize:size,total,stats,index,ai:{ready:engine.state.ready,phase:engine.state.phase,error:shared?.error,paused:shared?.paused||engine.state.phase==='已暂停'},storage:shared?.storage,canManageModels:!!u.admin,canManage:!!u.admin||['admin','editor'].includes(role)};
  });
};
