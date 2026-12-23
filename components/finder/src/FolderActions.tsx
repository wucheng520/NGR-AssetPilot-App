import {useEffect,useRef,useState} from 'react';import {createPortal} from 'react-dom';
import {Pencil,Trash2,X,ArrowUpToLine,ImageOff,FolderInput,FolderOpen} from 'lucide-react';

export type FolderMoveAction = {
  count: number;
  destinations: { id: string; path: string }[];
  apply: (target: string) => Promise<void>;
};
export type FolderActionContext={id:string;name:string;x:number;y:number;childCount:number;assetCount:number;canMoveUp:boolean;moveUpDestination:string;apply:(action:'rename'|'delete'|'moveUp',name?:string)=>Promise<void>;selectionCount:number;move?:FolderMoveAction;openLocalFolder?:()=>void};

export function FolderActions({context,close,readOnly}:{context:FolderActionContext;close:()=>void;readOnly:boolean}){
  const [mode,setMode]=useState<''|'rename'|'delete'|'moveUp'|'moveTo'>('');
  const multiple = context.selectionCount > 1;
  const openLocalFolder = multiple ? undefined : context.openLocalFolder;
  let content;
  if (mode === 'moveTo' && context.move) {
    content = <FolderMoveDialog move={context.move} close={close} readOnly={readOnly} />;
  } else if (mode && mode !== 'moveTo') {
    content = <FolderActionDialog context={context} mode={mode} close={close} readOnly={readOnly} />;
  } else {
    content = <div className="folder-context-shade" onClick={close}
      onContextMenu={event=>{event.preventDefault();close();}} onKeyDown={event=>{if(event.key==='Escape')close();}}>
      <div role="menu" aria-label={multiple ? `已选 ${context.selectionCount} 项的操作` : '文件夹操作：'+context.name}
        className="folder-context-menu"
        style={{left:Math.max(4,Math.min(context.x,window.innerWidth-190)),top:Math.max(4,Math.min(context.y,window.innerHeight-(multiple?62:openLocalFolder?225:190)))}}
        onClick={event=>event.stopPropagation()}>
        {openLocalFolder && <button role="menuitem" autoFocus onClick={()=>{close();openLocalFolder();}}>
          <FolderOpen size={14}/>打开本地文件夹
        </button>}
        <button role="menuitem" autoFocus={!openLocalFolder&&!readOnly&&Boolean(context.move?.destinations.length)}
          disabled={readOnly||!context.move?.destinations.length}
          title={!context.move ? '旧版游戏系统不能移动' : undefined} onClick={()=>setMode('moveTo')}>
          <FolderInput size={14}/>移动到…
        </button>
        {!multiple && <>
          <button role="menuitem" autoFocus={!openLocalFolder&&!readOnly&&!context.move?.destinations.length} disabled={readOnly} onClick={()=>setMode('rename')}><Pencil size={14}/>重命名文件夹</button>
          <button role="menuitem" disabled={readOnly||!context.canMoveUp} title={context.canMoveUp?'移动到：'+context.moveUpDestination:'已在最顶层'} onClick={()=>setMode('moveUp')}><ArrowUpToLine size={14}/>上移一层级</button>
          <button role="menuitem" disabled={readOnly} onClick={()=>setMode('delete')}><Trash2 size={14}/>删除文件夹</button>
        </>}
      </div>
    </div>;
  }
  return createPortal(content, document.body);
}

function FolderMoveDialog({move, close, readOnly}:{move:FolderMoveAction;close:()=>void;readOnly:boolean}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [target, setTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const destinations = move.destinations.filter(item=>item.path.toLowerCase().includes(query.trim().toLowerCase()));
  useEffect(()=>{dialog.current?.showModal();return()=>dialog.current?.close();},[]);
  const submit = async () => {
    if (target === null || busy || readOnly) return;
    setError('');
    setBusy(true);
    try {
      await move.apply(target);
      close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  };
  return <dialog ref={dialog} className="folder-action-dialog" aria-label="移动到文件夹"
    onCancel={event=>{event.preventDefault();if(!busy)close();}}>
    <header><strong>移动到文件夹</strong><button type="button" aria-label="关闭文件夹操作" disabled={busy} onClick={close}><X size={17}/></button></header>
    <p>移动 {move.count} 个文件夹，子文件夹和附件会一起移动。</p>
    <input type="search" aria-label="搜索目标文件夹" placeholder="搜索文件夹名称或路径" value={query} disabled={busy}
      onChange={event=>{setQuery(event.target.value);setTarget(null);}} />
    <label>目标文件夹
      <select className="folder-move-targets" aria-label="目标文件夹" size={7} value={target ?? '#'}
        onChange={event=>setTarget(event.target.value)} disabled={busy}>
        <option value="#" disabled>{destinations.length ? '选择一个文件夹' : '没有匹配的文件夹'}</option>
        {destinations.map(item=><option key={item.id} value={item.id} title={item.path}>{item.path}</option>)}
      </select>
    </label>
    {error && <p role="alert" className="folder-action-error">{error}</p>}
    <footer>
      <button type="button" disabled={busy} onClick={close}>取消</button>
      <button type="button" disabled={busy||readOnly||target===null} onClick={()=>void submit()}>{busy?'正在移动…':'确认移动'}</button>
    </footer>
  </dialog>;
}
function FolderActionDialog({context,mode,close,readOnly}:{context:FolderActionContext;mode:'rename'|'delete'|'moveUp';close:()=>void;readOnly:boolean}){
 const dialog=useRef<HTMLDialogElement>(null);const [confirmMove,setConfirmMove]=useState(false);const [name,setName]=useState(context.name),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{dialog.current?.showModal();return()=>dialog.current?.close();},[]);
 const save=async()=>{if(busy||readOnly)return;if(mode==='moveUp'&&!confirmMove){setConfirmMove(true);return;}const next=name.trim();if(mode==='rename'&&(!next||next.length>200||/[<>:"/\\|?*\x00-\x1f]/.test(next)||/[. ]$/.test(next))){setError('请输入有效的文件夹名称（1–200 个字符，不含路径字符）');return;}setBusy(true);setError('');try{await context.apply(mode,next);close();}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
 return <dialog ref={dialog} className="folder-action-dialog" aria-label={mode==='rename'?'重命名文件夹':mode==='moveUp'?'上移一层级':'删除文件夹'} onCancel={e=>{e.preventDefault();if(!busy)close();}}>
  <header><strong>{mode==='rename'?'重命名文件夹':mode==='moveUp'?'上移一层级':'删除文件夹'}</strong><button aria-label="关闭文件夹操作" disabled={busy} onClick={close}><X size={17}/></button></header>
  {mode==='rename'?<label>文件夹名称<input aria-label="文件夹新名称" autoFocus value={name} disabled={busy} onFocus={e=>e.target.select()} onChange={e=>setName(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();void save();}}}/></label>:mode==='moveUp'?<p>{confirmMove?'请再次确认：':'即将'}把“{context.name}”移动到“{context.moveUpDestination}”下。<br/>包含 {context.childCount} 个子文件夹、{context.assetCount} 个素材，将一起移动，并同步磁盘目录。</p>:<p>将“{context.name}”移入已删除文件夹？<br/>包含 {context.childCount} 个子文件夹、{context.assetCount} 个素材，将一起从正常浏览和搜索中隐藏。<br/>可以从文件列表旁的“已删除文件夹”入口恢复，原始素材会保留。</p>}
  {error&&<p role="alert" className="folder-action-error">{error}</p>}<footer><button disabled={busy} onClick={close}>取消</button><button disabled={busy||readOnly} onClick={()=>void save()}>{busy?'保存中…':mode==='rename'?'保存名称':mode==='moveUp'?(confirmMove?'确认上移一层级':'继续移动'):'确认删除'}</button></footer>
 </dialog>;
}
export type TrashEntry={id:string;name:string;status?:'ready'|'modified'|'missing'|'legacy';statusText?:string;thumbnailURL?:string};
export function FolderTrash({items,restore,close,readOnly,kind='folders',openFolder}:{kind?:'folders'|'images';items:TrashEntry[];restore:(id:string)=>Promise<void>;close:()=>void;readOnly:boolean;openFolder?:()=>Promise<void>}){
 const noun=kind==='images'?'图片':'文件夹';
 const dialog=useRef<HTMLDialogElement>(null),[busy,setBusy]=useState(''),[opening,setOpening]=useState(false),[error,setError]=useState('');useEffect(()=>{dialog.current?.showModal();return()=>dialog.current?.close();},[]);
 return createPortal(<dialog ref={dialog} className="folder-action-dialog" aria-label={'已删除'+noun} onPaste={e=>e.stopPropagation()} onCancel={e=>{e.preventDefault();if(!busy&&!opening)close();}}><header><strong>已删除{noun}</strong><button aria-label={'关闭已删除'+noun} disabled={!!busy||opening} onClick={close}><X size={17}/></button></header>{error&&<p role="alert" className="folder-action-error">{error}</p>}<div className="folder-trash-list">{items.map(f=><div className="folder-trash-item" data-status={f.status||''} key={f.id}>{kind==='images'&&<span className="folder-trash-thumb">{f.thumbnailURL?<img src={f.thumbnailURL} alt={f.name} loading="lazy"/>:<ImageOff size={22}/>}</span>}<span className="folder-trash-meta"><b title={f.name}>{f.name}</b>{f.statusText&&<small>{f.statusText}</small>}</span><button disabled={readOnly||!!busy||opening} onClick={async()=>{setBusy(f.id);setError('');try{await restore(f.id);}catch(e){setError((e as Error).message);}finally{setBusy('');}}}>{busy===f.id?'恢复中…':'恢复'+noun}</button></div>)}{!items.length&&<p>没有已删除的{noun}。</p>}</div>{kind==='images'&&openFolder&&<footer><button className="folder-trash-open" disabled={opening||!!busy} onClick={async()=>{setOpening(true);setError('');try{await openFolder();}catch(e){setError((e as Error).message);}finally{setOpening(false);}}}>{opening?'打开中…':'打开图片回收站文件夹'}</button></footer>}</dialog>,document.body);
}
