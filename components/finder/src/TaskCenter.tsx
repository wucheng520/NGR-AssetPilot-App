import {type ReactNode,useEffect,useState,useSyncExternalStore} from 'react';
import {ChevronDown, CircleAlert, CircleCheck, History, Images, ListTodo, LoaderCircle, ScanSearch, Upload} from 'lucide-react';
import './tasks.css';
const resources=new Map<string,any>();
function resource(id:string){
  if(resources.has(id))return resources.get(id);
  const r:any={value:{data:null,upload:null,error:''},listeners:new Set(),timer:null,off:null,query:{page:1,state:'',q:''},revision:0};
  r.publish=(patch:any)=>{r.value={...r.value,...patch};r.listeners.forEach((fn:any)=>fn());};
  r.poll=async()=>{
    const revision=++r.revision;clearTimeout(r.timer);
    try{const data=await window.quickUI.taskSnapshot({...r.query,project:id});if(revision===r.revision&&r.listeners.size)r.publish({data,error:''});}
    catch(e){if(revision===r.revision&&r.listeners.size)r.publish({error:String(e)});}
    if(revision===r.revision&&r.listeners.size)r.timer=setTimeout(r.poll,active(r.value)?2000:10000);
  };
  r.subscribe=(fn:any)=>{
    r.listeners.add(fn);
    if(r.listeners.size===1){r.off=window.quickUI.onEvent((e:any)=>{
      if(e.project&&e.project!==id)return;
      if(e.event==='upload-progress'){r.publish({upload:e});r.poll();}
      if(e.event==='library-changed')r.pollSoon();
    });r.poll();}
    return ()=>{r.listeners.delete(fn);if(!r.listeners.size){++r.revision;clearTimeout(r.timer);r.off?.();}};
  };
  r.pollSoon=()=>{clearTimeout(r.timer);r.timer=setTimeout(r.poll,300);};
  r.filter=(patch:any)=>{r.query={...r.query,...patch};r.publish({});r.pollSoon();};
  resources.set(id,r);return r;
}
function active(v:any){const d=v.data;return v.upload?.state==='running'||d?.stats?.queued>0||d?.stats?.running>0||(d?.ai?.ready&&!d?.ai?.paused&&d?.index?.known&&d.index.done<d.index.total);}
function stage(v:any){const d=v.data,u=v.upload;
  if(u?.state==='failed')return {label:`上传失败 · 已上传 ${u.done}/${u.total}`,error:true};
  if(u?.state==='running')return {label:`上传文件 ${u.done}/${u.total}`,done:u.done,total:u.total};
  if(d?.ai?.indexError)return {label:'图搜索引失败，点击重试',error:true};
  if(d?.stats.failed)return {label:`${d.stats.failed} 个任务需处理`,error:true};
  if(d?.storage?.connected===false)return {label:'共享目录离线',error:true};
  if(d?.stats.running||d?.stats.queued){const s=d.stats;return {label:`生成预览 ${s.complete}/${s.complete+s.running+s.queued}`,done:s.complete,total:s.complete+s.running+s.queued};}
  if(d?.index?.total&&!d.ai.ready)return {label:'等待模型就绪',waiting:true};
  if(d?.index?.total&&!d.index.known)return {label:'正在核对图搜索引',waiting:true};
  if(d?.index?.known&&d.index.done<d.index.total)return {label:d.ai.paused?'图搜索引已暂停':`建立图搜索引 ${d.index.done}/${d.index.total}`,done:d.index.done,total:d.index.total};
  return {label:'处理任务',idle:true};
}
function useTasks(id:string){const r=resource(id);const value=useSyncExternalStore(r.subscribe,()=>r.value);return {...value,r};}
function Bar({done,total}:{done?:number;total?:number}){return <progress max={total||1} value={total!==undefined&&done!==undefined?done:undefined}/>;}
export function TaskIndicator({project,open}:{project:string;open:()=>void}){
  const v=useTasks(project),s=stage(v);const [finished,setFinished]=useState(false),[wasActive,setWasActive]=useState(false);
  useEffect(()=>{setFinished(false);setWasActive(false);},[project]);
  useEffect(()=>{if(!s.idle){setWasActive(true);setFinished(false);}else if(wasActive){setFinished(true);setWasActive(false);const t=setTimeout(()=>setFinished(false),5000);return ()=>clearTimeout(t);}},[s.idle]);
  const failed=!!(s.error||v.error),label=v.error?'任务状态暂不可用':finished?'处理完成':s.label;
  const hint=`打开处理任务 · ${label}${v.data?.stats?.queued>0?` · 另有 ${v.data.stats.queued} 项排队`:''}`;
  const Icon=failed?CircleAlert:finished?CircleCheck:ListTodo;
  return <button className={'task-indicator '+(failed?'task-error':!s.idle?'task-active':'')} title={hint} aria-label={hint} onClick={open}><Icon size={19} aria-hidden="true"/>{!s.idle&&!failed&&<Bar done={s.done} total={s.total}/>}</button>;
}
const taskLabels = {
  queued: '等待中',
  running: '处理中',
  complete: '已完成',
  failed: '需处理',
  cancelled: '已取消',
};

type PreviewTask = {
  id: string;
  name: string;
  folder?: string;
  stage?: string;
  state: keyof typeof taskLabels;
  thumbnail?: string;
  error?: string;
  canCancel?: boolean;
  progress?: number;
};

function TaskStep({icon: Icon, label, children, action}: {
  icon: typeof ScanSearch;
  label: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return <section className="task-step">
    <Icon className="task-step-icon" size={19} aria-hidden="true"/>
    <div className="task-step-content">
      <h4>{label}</h4>
      {children}
    </div>
    {action}
  </section>;
}

function TaskErrorDetails({message}: {message?: string}) {
  if (!message) return null;
  return <details className="task-error-details">
    <summary>错误详情</summary>
    <p>{message}</p>
  </details>;
}

export function TaskCenter({project, onModels}: {project: string; onModels: () => void}) {
  const v = useTasks(project), d = v.data;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      await v.r.poll();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!d) return <div className="task-center"><p role="status">{v.error || '正在读取任务…'}</p></div>;

  const {stats, index, ai} = d;
  const upload = v.upload;
  const offline = d.storage?.connected === false;
  const uploadFailed = upload?.state === 'failed';
  const uploading = upload?.state === 'running';
  const previewPending = stats.running + stats.queued;
  const previewNeedsAttention = stats.failed > 0;
  const indexError = ai.indexError || ai.error;
  const modelFailed = !ai.ready && !indexError && /WinError|找不到|Failed to|失败|已退出/i.test(ai.phase || '');
  const checking = ai.ready && !index.known && index.total > 0;
  const indexing = ai.ready && index.known && index.done < index.total;
  const searchBusy = (checking || indexing) && !indexError && !ai.paused && !offline;
  const searchNeedsAttention = Boolean(indexError || modelFailed);
  const canManageIndex = d.canManageModels ?? d.canManage;

  let searchStatus = '暂无可搜索的图片';
  let searchAction: ReactNode;
  if (indexError) {
    searchStatus = '准备失败';
    if (ai.ready && canManageIndex) {
      searchAction = <button disabled={busy || offline} onClick={() => run(() => window.quickUI.index())}>重试准备</button>;
    }
  } else if (!ai.ready) {
    searchStatus = modelFailed ? '图搜模型加载失败' : '需要先配置图搜模型';
  } else if (ai.paused) {
    searchStatus = '新图片的搜索准备已暂停';
    if (canManageIndex) {
      searchAction = <button disabled={busy || offline} onClick={() => run(() => window.quickUI.index())}>继续准备</button>;
    }
  } else if (searchBusy) {
    searchStatus = checking ? '正在检查哪些图片可以搜索' : `正在准备搜索 · ${index.done} / ${index.total} 张`;
    if (canManageIndex) {
      searchAction = <button disabled={busy} onClick={() => run(() => window.quickUI.pauseIndex())}>暂停准备</button>;
    }
  } else if (offline && (checking || indexing)) {
    searchStatus = '共享目录恢复连接后继续准备';
  } else if (index.known && index.done > 0) {
    searchStatus = `已可搜索 ${index.done} 张图片`;
  }
  if (!ai.ready) {
    searchAction = <button onClick={onModels}>前往模型设置</button>;
  }

  const needsAttention = uploadFailed || previewNeedsAttention || searchNeedsAttention;
  const working = uploading || (!offline && previewPending > 0) || searchBusy;
  const searchWaiting = index.total > 0 && (!ai.ready || (ai.paused && (!index.known || indexing)));
  const StatusIcon = offline || needsAttention ? CircleAlert :
    working ? LoaderCircle : searchWaiting ? ScanSearch : CircleCheck;
  let summary = '没有待处理的任务';
  let hint = '添加文件后，处理进度会显示在这里。';
  if (offline) {
    summary = '共享目录离线';
    hint = '当前可查看本机缓存，恢复连接后可继续处理。';
  } else if (needsAttention) {
    summary = '有任务需要处理';
    hint = '请查看下方失败的项目。';
  } else if (working) {
    summary = '正在处理文件';
    hint = '可继续浏览资料，进度会在这里更新。';
  } else if (searchWaiting) {
    summary = '等待准备截图搜索';
    hint = '';
  }
  const showActiveRecords = previewPending > 0 || previewNeedsAttention;
  const hasHistory = d.total > 0 || stats.complete > 0 || stats.cancelled > 0;
  const showRecords = showActiveRecords || (hasHistory && historyOpen);

  return <div className="task-center">
    <div className="task-overview" data-tone={offline || needsAttention ? 'warning' : 'ready'} role="status">
      <div className="task-overview-icon"><StatusIcon size={25} aria-hidden="true"/></div>
      <div>
        <h3>{summary}</h3>
        {hint && <p>{hint}</p>}
      </div>
    </div>
    {(error || v.error) && <p role="alert" className="task-inline-error">{error || v.error}</p>}

    <div className="task-steps">
      {(uploading || uploadFailed) && <TaskStep icon={Upload} label={uploadFailed ? '上传失败' : '上传文件'}>
        <p>{upload.done}/{upload.total} 个文件已上传</p>
        {uploading && <>
          <progress aria-label="文件上传进度" max={upload.total || 1} value={upload.done}/>
          <small>关闭页面会中断上传。</small>
        </>}
        {uploadFailed && <>
          <p className="task-inline-error">剩余 {upload.total - upload.done} 个未上传，请重新选择这些文件。</p>
          <TaskErrorDetails message={upload.error}/>
        </>}
      </TaskStep>}
      {(previewPending > 0 || previewNeedsAttention) && <TaskStep icon={Images} label="生成预览">
        <p>{[
          stats.running > 0 && `${stats.running} 项处理中`,
          stats.queued > 0 && `${stats.queued} 项等待`,
          stats.failed > 0 && `${stats.failed} 项失败`,
        ].filter(Boolean).join(' · ')}</p>
      </TaskStep>}
      <TaskStep icon={ScanSearch} label="截图搜索" action={searchAction}>
        <p className={searchNeedsAttention ? 'task-inline-error' : undefined}>{searchStatus}</p>
        {searchBusy && <progress aria-label="截图搜索准备进度" max={index.total || 1} value={index.known ? index.done : undefined}/>}
        <TaskErrorDetails message={indexError || (modelFailed ? ai.phase : '')}/>
      </TaskStep>
    </div>

    {(showActiveRecords || hasHistory) && <section className="task-records">
      <div className="task-records-header">
        {showActiveRecords ? <h4>文件处理记录</h4> : <button
          className="task-history-toggle" aria-expanded={showRecords} onClick={() => setHistoryOpen(!historyOpen)}
        >
          <History size={16} aria-hidden="true"/>
          {showRecords ? '收起处理记录' : '查看处理记录'}
          <ChevronDown size={15} aria-hidden="true"/>
        </button>}
      </div>
      {showRecords && <>
        <div className="task-filters">
          <input aria-label="搜索任务文件名" placeholder="搜索文件名" value={v.r.query.q} onChange={e => v.r.filter({q: e.target.value, page: 1})}/>
          <select aria-label="任务状态" value={v.r.query.state} onChange={e => v.r.filter({state: e.target.value, page: 1})}>
            <option value="">全部状态</option>
            {Object.entries(taskLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div className="task-list">
          {d.items.map((item: PreviewTask) => <article key={item.id}>
            {item.thumbnail && <img src={item.thumbnail} alt="" loading="lazy"/>}
            <div className="task-file">
              <b>{item.name}</b>
              <small>{[item.folder, item.stage].filter(Boolean).join(' · ')}</small>
              {item.state === 'running' && !offline &&
                <progress aria-label={`预览进度 ${item.name}`} max={1} value={item.progress}/>}
              {item.error && <p className="task-inline-error">{item.error}</p>}
            </div>
            <span className="task-badge" data-state={item.state}>{taskLabels[item.state]}</span>
            {d.canManage && item.state === 'failed' && <button
              disabled={busy || offline} onClick={() => run(() => window.quickUI.taskAction({id: item.id, action: 'retry'}))}
            >重试</button>}
            {d.canManage && item.canCancel !== false && ['queued', 'running'].includes(item.state) && <button
              disabled={busy} onClick={() => run(() => window.quickUI.taskAction({id: item.id, action: 'cancel'}))}
            >取消</button>}
          </article>)}
          {!d.items.length && <p className="task-empty">没有符合条件的任务</p>}
        </div>
        {(d.page > 1 || d.total > d.pageSize) && <footer>
          <button disabled={d.page <= 1} onClick={() => v.r.filter({page: d.page - 1})}>上一页</button>
          <span>第 {d.page} 页 · 共 {d.total} 项</span>
          <button disabled={d.page * d.pageSize >= d.total} onClick={() => v.r.filter({page: d.page + 1})}>下一页</button>
        </footer>}
      </>}
    </section>}
  </div>;
}
