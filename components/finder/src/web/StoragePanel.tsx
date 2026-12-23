import React,{useEffect,useState} from 'react';
import {request,projectURL} from './bridge';
export default function StoragePanel({project,onSelect}:{project:any;onSelect:(p:any)=>void}) {
  const [folder,setFolder]=useState(''),[name,setName]=useState('共享资料库'),[status,setStatus]=useState<any>(null),[listing,setListing]=useState<any>(null),[busy,setBusy]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState('');
  async function run(label:string,fn:()=>Promise<any>){setBusy(label);setError('');setNotice('');try{return await fn();}catch(e){setError(String(e));}finally{setBusy('');}}
  useEffect(()=>{let stop=false;const refresh=()=>project&&request(projectURL('/storage')).then(s=>{if(!stop)setStatus(s);}).catch(e=>{if(!stop)setError(String(e));});refresh();const t=setInterval(refresh,5000);return()=>{stop=true;clearInterval(t);};},[project?.id]);
  const browse=(p:string)=>run('读取目录…',async()=>setListing(await request('/api/storage/browse?path='+encodeURIComponent(p))));
  const selectFolder=()=>run('选择项目目录…',async()=>{
    const native=(window as any).quickStorage;
    if(native){const p=await native.chooseDirectory();if(p)setFolder(p);}
    else setListing(await request('/api/storage/browse?path='+encodeURIComponent(folder)));
  });
  const action=(type:string,label:string)=>run(label,async()=>{
    const p=await request('/api/storage/'+type,'POST',{path:folder,name,project:project?.id});
    setNotice('项目已校验并打开');onSelect(p);
  });
  return <div className="team-form storage-panel">
    <h3>项目与存储</h3>
    <p className="muted">每台电脑运行本机服务，选择同一个 NAS 项目文件夹。共享原文件、修订、模型和识别结果；账号与查询数据库保存在本机。</p>
    {status&&<section className="storage-status" aria-label="项目存储状态">
      <strong>{status.storage==='shared-folder'?'共享文件夹项目':'团队服务器项目'}</strong>
      <p>当前工作区（项目文件夹）</p><code>{status.path}</code>
      <div className="storage-actions"><button disabled={!!busy||!status.connected} onClick={()=>run('正在打开工作区…',()=>request(projectURL('/storage/reveal'),'POST',{kind:'workspace'}))}>打开工作区文件夹</button><button onClick={()=>run('复制路径…',()=>window.quickUI.copy({text:status.path}))}>复制工作区路径</button></div>
      {status.localCache&&<><p>本机查询与预览缓存</p><code>{status.localCache}</code><button disabled={!!busy} onClick={()=>run('正在打开本机缓存…',()=>request(projectURL('/storage/reveal'),'POST',{kind:'cache'}))}>打开本机缓存文件夹</button></>}
      <p role="status">{status.phase}</p>
      {status.error&&<p className="warning">{status.error}</p>}
      <p>权限：{status.writable?'可读写':'只读'}{status.storage==='shared-folder'&&`　已同步特征：${status.sharedFeatures??'加载后统计'}　待识别：${status.pending??'加载后统计'}`}</p>
      {status.model&&<p>模型：{status.model.ready?'已加载':status.model.phase||'未配置'}</p>}
      {!!status.pendingFiles&&<p>有 {status.pendingFiles} 条资料等待原文件完整到达。</p>}
      {status.readable&&<div className="readable-status">
        <strong>直接浏览素材</strong>
        {status.readable.path&&status.readable.mode!=='on-demand'&&<code>{status.readable.path}</code>}
        {status.readable.path&&<button disabled={!!busy||!status.connected} onClick={()=>run('正在打开素材目录…',()=>request(projectURL('/storage/reveal'),'POST',{kind:'media'}))}>打开素材文件夹</button>}
        <p role="status">{status.readable.phase}　{status.readable.files??0} 个文件</p>
        <p className="muted">{status.readable.mode==='on-demand'?'打开时在本机缓存生成或更新浏览副本，保留软件中的文件夹层级和文件原名。':'“素材”目录跟随软件中的文件夹层级，保留文件原名。同名文件加序号，改名、移动、删除和恢复会同步更新。浏览副本额外占用一份当前素材空间。'}</p>
        <p className="muted">直接在 NAS 修改文件不会导入软件，请通过软件管理资料。</p>
        {status.readable.error&&<p className="warning" role="alert">{status.readable.error}</p>}
        {status.readable.warnings?.length>0&&<details><summary>查看目录命名与同步提示（{status.readable.warnings.length}）</summary>{status.readable.warnings.map((w:string,i:number)=><p key={i}>{w}</p>)}</details>}
        <button disabled={!!busy||!status.writable} onClick={()=>run('正在整理素材目录…',async()=>{
          const readable=await request(projectURL('/storage/readable'),'POST',{});
          setStatus((s:any)=>({...s,readable}));
        })}>{status.readable.mode==='on-demand'?'检查共享副本清理':'立即同步素材目录'}</button>
      </div>}
    </section>}
    <label>项目文件夹（本机目录、映射盘或 UNC 路径）<div className="storage-path"><input value={folder} onChange={e=>setFolder(e.target.value)} placeholder={'例如 '+String.fromCharCode(92,92)+'NAS\\团队共享\\游戏UI项目'} aria-label="项目文件夹"/><button disabled={!!busy} onClick={selectFolder}>浏览文件夹</button></div></label>
    {listing&&<section className="storage-browser" aria-label="目录浏览器">
      <p>{listing.path||'此电脑'} <button onClick={()=>browse(listing.parent)} disabled={!!busy}>上一级</button></p>
      <div>{listing.directories.map((d:any)=><button key={d.path} onClick={()=>browse(d.path)} disabled={!!busy}>📁 {d.name}</button>)}</div>
      <button disabled={!listing.path||!!busy} onClick={()=>{setFolder(listing.path);setListing(null);}}>选择此文件夹</button><button onClick={()=>setListing(null)}>取消</button>
    </section>}
    <label>新项目名称<input value={name} onChange={e=>setName(e.target.value)} maxLength={100}/></label>
    <div className="storage-actions">
      <button disabled={!!busy||!folder} onClick={()=>action('open','正在校验并打开项目…')}>打开项目文件夹</button>
      <button disabled={!!busy||!folder||!name.trim()} onClick={()=>action('create','正在创建共享项目…')}>在空目录新建共享项目</button>
      <button disabled={!!busy||!folder||!project} onClick={()=>action('copy','正在复制并校验，完成后自动切换；原项目保留…')}>复制当前项目到共享目录</button>
    </div>
    <p className="muted">新建和复制需选择空目录。普通素材文件夹不会被转换。复制期间请保持设置窗口打开，源项目暂停修改；校验成功后才会切换。</p>
    {busy&&<p role="status">{busy}</p>}{notice&&<p role="status">{notice}</p>}{error&&<p role="alert" className="team-error">{error}</p>}
  </div>;
}
