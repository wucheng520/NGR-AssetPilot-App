import {useEffect,useRef,useState} from 'react';import type {DossierEntity} from './dossier';
export type BeginImageDelete=(asset:DossierEntity)=>()=>Promise<void>;
export function ImageDeleteConfirm({asset,commit,close,readOnly}:{asset:DossierEntity;commit:()=>Promise<void>;close:()=>void;readOnly:boolean}){
 const dialog=useRef<HTMLDialogElement>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{dialog.current?.showModal();return()=>dialog.current?.close();},[]);
 return <dialog ref={dialog} className="folder-action-dialog" aria-label="删除图片" onPaste={e=>e.stopPropagation()} onCancel={e=>{e.preventDefault();if(!busy)close();}}><header><strong>删除图片</strong></header><p>将“{asset.name}”移入图片回收站？可从顶部“已删除图片”入口恢复。</p>{error&&<p role="alert" className="folder-action-error">{error}</p>}<footer><button disabled={busy} onClick={close}>取消</button><button disabled={readOnly||busy} onClick={async()=>{if(busy||readOnly)return;setBusy(true);setError('');try{await commit();close();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>{busy?'删除中…':'确认删除图片'}</button></footer></dialog>;
}
