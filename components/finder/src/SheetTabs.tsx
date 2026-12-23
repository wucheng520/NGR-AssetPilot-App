import {useEffect,useRef} from 'react';
import {Plus,Layers3} from 'lucide-react';
import {compareFolderNames} from './dossierSort';
import type {DossierEntity} from './dossier';
export function SheetTabs({folders,current,onSelect,onCreate,readOnly,onFolderMenu}:{onFolderMenu:(e:React.MouseEvent,id:string)=>void;folders:DossierEntity[];current:string;onSelect:(id:string)=>void;onCreate:()=>void;readOnly:boolean}){
 const strip=useRef<HTMLDivElement>(null);
 const live=folders.filter(f=>!f.deleted),byId=new Map(live.map(f=>[f.id,f]));
 const path=(id:string)=>{const parts:string[]=[],seen=new Set<string>();while(id&&!seen.has(id)){seen.add(id);const f=byId.get(id);if(!f)break;parts.unshift(f.name);id=f.folderId||'';}return parts.join(' / ');};
 const rootOf=(id:string)=>{const seen=new Set<string>();while(byId.get(id)?.folderId&&!seen.has(id)){seen.add(id);id=byId.get(id)!.folderId!;}return id;};
 const active=rootOf(current),roots=live.filter(f=>!f.folderId||!byId.has(f.folderId)).sort((a,b)=>compareFolderNames(a.name,b.name));
 useEffect(()=>{strip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({block:'nearest',inline:'nearest'});},[active]);
 return <nav className="seek-sheet-bar" aria-label="工作表分类">
  <button className="seek-sheet-add" title="新建分类" aria-label="新建分类" disabled={readOnly} onClick={onCreate}><Plus size={17}/></button>
  <label className="seek-sheet-picker" title="全部分类，包含子文件夹"><Layers3 size={16}/><select aria-label="跳转分类" value={current==='trash'?'':current} onChange={e=>onSelect(e.target.value)}><option value="">所有分类</option>{live.map(f=><option key={f.id} value={f.id}>{path(f.id)}</option>)}</select></label>
  <div className="seek-sheet-tabs" role="tablist" aria-label="资料分类" ref={strip} onKeyDown={e=>{const tabs=Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]'));const i=tabs.indexOf(e.target as HTMLButtonElement);if(i<0)return;const next=e.key==='ArrowRight'?(i+1)%tabs.length:e.key==='ArrowLeft'?(i-1+tabs.length)%tabs.length:e.key==='Home'?0:e.key==='End'?tabs.length-1:-1;if(next>=0){e.preventDefault();tabs[next].focus();tabs[next].click();}}}>
   <button role="tab" aria-selected={!current} onClick={()=>onSelect('')}>全部资料</button>
   {roots.map(f=><button key={f.id} role="tab" aria-selected={active===f.id} title={path(f.id)} onContextMenu={e=>onFolderMenu(e,f.id)} onClick={()=>onSelect(f.id)}>{f.name}</button>)}
  </div>
  {!!current&&current!=='trash'&&<span className="seek-sheet-location" title={path(current)}>{byId.get(current)?.name}</span>}
 </nav>;
}
