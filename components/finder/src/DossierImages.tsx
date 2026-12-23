import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Plus,Images,X,ChevronLeft,ChevronRight,ImageOff,Trash2} from 'lucide-react';
import type {DossierEntity,DossierRow} from './dossier';
import {ImageDeleteConfirm,type BeginImageDelete} from './ImageDelete';
import {ImageName,type BeginImageRename} from './ImageName';
import {SimilarityBadge,type Similarities} from './SimilarityBadge';

type Props={onBeginDelete:BeginImageDelete;onBeginRename:BeginImageRename;row:DossierRow;images:DossierEntity[];readOnly:boolean;imageURL:(a:DossierEntity)=>string|undefined;similarities:(a:DossierEntity)=>Similarities|undefined;onAdd:(files:File[],folder:string)=>void;onReview:(a:DossierEntity)=>void};
export function DossierImages({row,images,readOnly,imageURL,similarities,onAdd,onReview,onBeginRename,onBeginDelete}:Props){
 const input=useRef<HTMLInputElement>(null),region=useRef<HTMLDivElement>(null);
 const [deleting,setDeleting]=useState<{asset:DossierEntity;commit:()=>Promise<void>}|null>(null),[deleteError,setDeleteError]=useState('');
 const requestDelete=(asset:DossierEntity)=>{if(readOnly)return;try{setDeleting({asset,commit:onBeginDelete(asset)});setDeleteError('');}catch(e){setDeleteError((e as Error).message);}};
 const strip=useRef<HTMLDivElement>(null);
 const [previewCount,setPreviewCount]=useState(4);
 useEffect(()=>{
   const view=strip.current;
   if(!view||images.length<=4)return;
   const extend=()=>{
     const item=view.firstElementChild as HTMLElement|null;
     if(!item?.offsetWidth)return;
     const stride=item.offsetWidth+(parseFloat(getComputedStyle(view).columnGap)||0);
     const needed=Math.ceil((view.scrollLeft+view.clientWidth)/stride)+2;
     setPreviewCount(n=>Math.max(n,Math.min(20,needed)));
   };
   const observer=new ResizeObserver(extend);
   observer.observe(view);
   view.addEventListener('scroll',extend,{passive:true});
   return ()=>{observer.disconnect();view.removeEventListener('scroll',extend);};
 },[row.id,images.length]);
 const [album,setAlbum]=useState<string|null>(null);
 const writable=!readOnly&&!!row.folder&&!row.folder.system;
 const add=(files:File[])=>{if(writable){const pictures=files.filter(f=>f.type.startsWith('image/'));if(pictures.length)onAdd(pictures,row.folder!.id);}};
 return <>
  <div ref={region} className="dossier-image-attachments" tabIndex={0} role="group" aria-label={`图片附件：${row.name}`} title="点击空白区域后 Ctrl + V 可持续添加图片；点击缩略图打开画册"
   onClick={e=>{if(e.target===e.currentTarget)region.current?.focus();}}
   onPaste={e=>{e.stopPropagation();e.preventDefault();add(Array.from(e.clipboardData.files));}}
   onDragOver={e=>{e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect=writable?'copy':'none';}}
   onDrop={e=>{e.preventDefault();e.stopPropagation();add(Array.from(e.dataTransfer.files));}}>
   <input ref={input} hidden type="file" accept="image/*" multiple onChange={e=>{add(Array.from(e.target.files||[]));e.target.value='';}}/>
   <button className="dossier-attachment-add" disabled={!writable} aria-label={`添加图片到 ${row.name}`} title="选择多张图片；也可点击区域后直接粘贴" onClick={()=>input.current?.click()}><Plus size={19}/></button>
   <div ref={strip} className="dossier-attachment-strip">
    {images.slice(0,previewCount).map(a=><div className={'dossier-attachment-item '+(row.matchedAssetIds?.includes(a.id)?'search-matched':'')} key={a.id} onContextMenu={e=>{if((e.target as HTMLElement).closest('input,textarea'))return;e.preventDefault();e.stopPropagation();requestDelete(a);}}>
      <button className="dossier-attachment-thumb" title={a.name} aria-label={`打开画册：${a.name}`} onClick={()=>setAlbum(a.id)}><AttachmentImage src={imageURL(a)} fallback={a.url} name={a.name}/></button>
      {!readOnly&&<button className="dossier-image-delete" title={'删除图片：'+a.name} aria-label={'删除图片：'+a.name} onClick={()=>requestDelete(a)}><Trash2 size={13}/></button>}
      <ImageName asset={a} readOnly={readOnly} onBegin={onBeginRename}/>{row.matchedAssetIds?.includes(a.id)&&<span className="dossier-hit-label">命中</span>}<SimilarityBadge values={!row.matchedAssetIds||row.matchedAssetIds.includes(a.id)?similarities(a):undefined}/>
    </div>)}
    {!images.length&&<span className="dossier-attachment-hint">点击此区域后 Ctrl + V 粘贴图片，也可拖入图片</span>}
   </div>
   {!!images.length&&<button className="dossier-album-open" onClick={()=>setAlbum(images[0].id)}><Images size={16}/>共 {images.length} 张 · 查看全部</button>}
  </div>
  {deleteError&&<small role="alert">{deleteError}</small>}
  {deleting&&createPortal(<ImageDeleteConfirm key={deleting.asset.id} asset={deleting.asset} commit={deleting.commit} close={()=>setDeleting(null)} readOnly={readOnly}/>,document.body)}
  {album!==null&&createPortal(<Album onDelete={requestDelete} matchedIds={row.matchedAssetIds} readOnly={readOnly} onBeginRename={onBeginRename} name={row.name} images={images} initial={album} imageURL={imageURL} onReview={onReview} close={()=>{setAlbum(null);requestAnimationFrame(()=>region.current?.focus());}}/>,document.body)}
 </>;
}
function AttachmentImage({src, fallback, name}: {src?: string; fallback?: string; name: string}) {
 return <RetryingImage key={JSON.stringify([src, fallback])} src={src} fallback={fallback} name={name} />;
}

const RETRY_DELAYS = [1500, 5000, 15000];
function RetryingImage({src, fallback, name}: {src?: string; fallback?: string; name: string}) {
 const [attempt, setAttempt] = useState(0);
 const [failed, setFailed] = useState(false);
 const [useOriginal, setUseOriginal] = useState(false);
 const file = useOriginal ? fallback : src || fallback;
 useEffect(() => {
  if (!file || !failed || attempt >= RETRY_DELAYS.length) return;
  const timer = setTimeout(() => {
   setAttempt(value => value + 1);
   setFailed(false);
  }, RETRY_DELAYS[attempt]);
  return () => clearTimeout(timer);
 }, [file, failed, attempt]);

 if (!file || failed) {
  const retrying = Boolean(file && attempt < RETRY_DELAYS.length);
  return <span className="dossier-attachment-missing"
    title={retrying ? "图片暂未加载，正在重试" : "请检查资料库文件夹是否已同步完整"}>
    <ImageOff size={20}/>{retrying ? "正在重试预览" : "暂无法预览"}
  </span>;
 }
 const url = attempt ? new URL(file, document.baseURI) : null;
 if (url) url.searchParams.set("previewRetry", String(attempt));
 return <img src={url?.href ?? file} alt={name} loading="lazy" onError={() => {
  if (!useOriginal && fallback && fallback !== file) setUseOriginal(true);
  else setFailed(true);
 }} />;
}
function Album({name,images,initial,imageURL,close,onReview,readOnly,onBeginRename,matchedIds,onDelete}:{onDelete:(asset:DossierEntity)=>void;matchedIds?:string[];readOnly:boolean;onBeginRename:BeginImageRename;name:string;images:DossierEntity[];initial:string;imageURL:Props['imageURL'];close:()=>void;onReview:Props['onReview']}){
 const dialog=useRef<HTMLDialogElement>(null),[active,setActive]=useState(initial),[limit,setLimit]=useState(80);
 const index=Math.max(0,images.findIndex(a=>a.id===active)),image=images[index];
 useEffect(()=>{dialog.current?.showModal();return()=>dialog.current?.close();},[]);
 useEffect(()=>{setLimit(n=>Math.max(n,index+1));},[index]);
 useEffect(()=>{if(!images.length)close();},[images.length]);
 const step=(delta:number)=>{if(images.length)setActive(images[(index+delta+images.length)%images.length].id);};
 return <dialog ref={dialog} className="dossier-album" aria-label={`${name} · 图片画册`} onCancel={e=>{e.preventDefault();close();}} onKeyDown={e=>{e.stopPropagation();if(e.key==='ArrowLeft'){e.preventDefault();step(-1);}if(e.key==='ArrowRight'){e.preventDefault();step(1);}}} onPaste={e=>e.stopPropagation()}>
  <header><strong>{name} · 图片画册</strong><span>{images.length?index+1:0} / {images.length}</span><button aria-label="关闭画册" onClick={close}><X size={20}/></button></header>
  <div className="dossier-album-stage">
   <button aria-label="上一张" disabled={images.length<2} onClick={()=>step(-1)}><ChevronLeft/></button>
   {image?<AttachmentImage src={image.url||imageURL(image)} name={image.name}/>:<p>暂无图片</p>}
   <button aria-label="下一张" disabled={images.length<2} onClick={()=>step(1)}><ChevronRight/></button>
  </div>
  <footer>{image&&!readOnly&&<button onClick={()=>onDelete(image)}><Trash2 size={14}/>删除图片</button>}{image&&<ImageName key={image.id} asset={image} readOnly={readOnly} onBegin={onBeginRename}/>}{image&&<button onClick={()=>{close();onReview(image);}}>查看原图与详情</button>}</footer>
  <div className="dossier-album-thumbnails">{images.slice(0,limit).map((a,i)=><button key={a.id} aria-label={`第 ${i+1} 张：${a.name}`} aria-pressed={i===index} data-matched={matchedIds?.includes(a.id)} title={matchedIds?.includes(a.id)?'本次搜索命中：'+a.name:a.name} onClick={()=>setActive(a.id)}><AttachmentImage src={imageURL(a)} fallback={a.url} name={a.name}/></button>)}{images.length>limit&&<button onClick={()=>setLimit(n=>n+80)}>加载更多（{limit}/{images.length}）</button>}</div>
 </dialog>;
}
