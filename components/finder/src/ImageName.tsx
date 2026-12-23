import {useRef,useState} from 'react';
import {Check,X} from 'lucide-react';
import type {DossierEntity} from './dossier';
export type BeginImageRename=(asset:DossierEntity)=>(name:string)=>Promise<void>;
export function ImageName({asset,readOnly,onBegin}:{asset:DossierEntity;readOnly:boolean;onBegin:BeginImageRename}){
 const [editing,setEditing]=useState(false),[draft,setDraft]=useState(''),[saving,setSaving]=useState(false),[error,setError]=useState('');
 const commit=useRef<ReturnType<BeginImageRename>|null>(null),locked=useRef(false);
 const begin=()=>{if(readOnly||locked.current)return;try{commit.current=onBegin(asset);setDraft(asset.name);setError('');setEditing(true);}catch(e){setError((e as Error).message);}};
 const save=async()=>{
  if(locked.current)return;
  let name=draft.trim();const ext=asset.name.match(/\.[a-z0-9]{1,16}$/i)?.[0]||'';
  if(ext&&!/\.[a-z0-9]{1,16}$/i.test(name))name+=ext;
  if(!name||name===ext){setError('图片名称不能为空');return;}
  if(name.length>200||/[<>:"/\\|?*\x00-\x1f]/.test(name)||/[. ]$/.test(name)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)){setError('名称含无效字符、保留字，或超过 200 个字符');return;}
  if(ext&&!name.toLowerCase().endsWith(ext.toLowerCase())){setError('请保留原图片扩展名 '+ext);return;}
  if(readOnly){setError('当前只读，修改尚未保存');return;}
  if(name===asset.name){setEditing(false);return;}
  locked.current=true;setSaving(true);setError('');
  try{await commit.current!(name);setEditing(false);}catch(e){setError((e as Error).message);}finally{locked.current=false;setSaving(false);}
 };
 return <div className="image-name-editor" onClick={e=>e.stopPropagation()} onPaste={e=>e.stopPropagation()} onKeyDown={e=>{e.stopPropagation();if(editing&&e.key==='Enter'){e.preventDefault();void save();}if(editing&&e.key==='Escape'){e.preventDefault();if(!saving){setEditing(false);setError('');}}}}>
  {editing?<><input autoFocus aria-label="编辑图片名称" value={draft} disabled={saving} onFocus={e=>{const ext=asset.name.match(/\.[a-z0-9]{1,16}$/i)?.[0]||'';e.target.setSelectionRange(0,Math.max(0,e.target.value.length-ext.length));}} onChange={e=>setDraft(e.target.value)}/><div className="image-name-actions"><button aria-label="保存图片名称" disabled={saving||readOnly} onClick={()=>void save()}><Check size={12}/>{saving?'保存中':'保存'}</button><button aria-label="取消图片改名" disabled={saving} onClick={()=>{setEditing(false);setError('');}}><X size={12}/></button></div></>:<button className="image-name-value" disabled={readOnly} title={readOnly?asset.name:'点击修改图片名称：'+asset.name} aria-label={'修改图片名称：'+asset.name} onClick={begin}>{asset.name}</button>}
  {error&&<small className="image-name-error" role="alert">{error}</small>}
 </div>;
}
