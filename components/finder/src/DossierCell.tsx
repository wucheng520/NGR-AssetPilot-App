import {useRef, useState, useLayoutEffect, type ReactNode} from 'react';
import {Check, X, Plus, Trash2} from 'lucide-react';
import type {DossierEntity} from './dossier';

export type DossierField = 'name' | 'engines' | 'figma' | 'maintainer' | 'gm';
export type DossierChange = {field:DossierField; value:any; screenId?:string};
export type DossierBegin = (folder:DossierEntity) => (change:DossierChange) => Promise<void>;
const names:Record<DossierField,string>={name:'名称',engines:'工程名',figma:'Figma 链接',maintainer:'系统维护者',gm:'GM'};

// Capture the revision baseline when editing starts, never when saving.
export function DossierCell({folder,field,screenId,value,readOnly,onBegin,children}:{
  folder:DossierEntity;field:DossierField;screenId?:string;value:any;readOnly:boolean;onBegin:DossierBegin;children:ReactNode;
}) {
  const [editing,setEditing]=useState(false),[draft,setDraft]=useState<any>(''),[error,setError]=useState(''),[saving,setSaving]=useState(false);
  const live=useRef(false),locked=useRef(false),original=useRef<any>(undefined),commit=useRef<ReturnType<DossierBegin>|null>(null);
  const view=useRef<HTMLDivElement>(null),textarea=useRef<HTMLTextAreaElement>(null),minimumHeight=useRef(36);
  useLayoutEffect(()=>{
    const input=textarea.current;if(!editing||!input)return;
    const maximum=Math.max(120,Math.min(600,window.innerHeight*.6));
    input.style.height='auto';input.style.height=Math.min(maximum,Math.max(minimumHeight.current,input.scrollHeight+2))+'px';
  },[editing,draft]);
  const label=names[field],multiline=field==='gm'||field==='engines';
  const normalized=(v:any)=>field==='figma'?{
    uiFigma:String(v?.uiFigma || '').trim(),assemblyFigma:String(v?.assemblyFigma || '').trim(),stitchFigma:String(v?.stitchFigma || '').trim()
  }:field==='engines'?(typeof v==='string'?v.split('\n'):v||[]).map((s:string)=>s.trim()).filter(Boolean):field==='gm'?v||[]:String(v||'').trim();
  const begin=()=>{
    if(readOnly||live.current)return;
    try {
      minimumHeight.current=Math.min(Math.max(120,Math.min(600,window.innerHeight*.6)),Math.max(36,view.current?.getBoundingClientRect().height||36));
      commit.current=onBegin(folder);original.current=structuredClone(normalized(value));
      setDraft(field==='engines'?(value||[]).join('\n'):field==='gm'?structuredClone(value||[]):field==='figma'?normalized(value):value||'');
      setError('');live.current=true;setEditing(true);
    }catch(e){setError((e as Error).message);}
  };
  const cancel=()=>{if(locked.current)return;live.current=false;setEditing(false);setError('');};
  const save=async()=>{
    if(!live.current||locked.current)return;
    const next=normalized(draft);
    if(JSON.stringify(next)===JSON.stringify(original.current)){cancel();return;}
    if(readOnly){setError('当前为只读，修改尚未保存。恢复连接或权限后可继续保存。');return;}
    if(field==='name'&&!next){setError('名称不能为空');return;}
    if(field==='figma'){
      for(const link of [next.uiFigma,next.stitchFigma,next.assemblyFigma]){
        if(!link)continue;
        try{const url=new URL(link);if(url.protocol!=='https:'||!(url.hostname==='figma.com'||url.hostname.endsWith('.figma.com')))throw Error();}
        catch{setError('请填写有效的 Figma 链接');return;}
      }
    }
    locked.current=true;setSaving(true);setError('');
    try{await commit.current!({field,value:next,screenId});live.current=false;setEditing(false);}
    catch(e){setError((e as Error).message);}
    finally{locked.current=false;setSaving(false);}
  };
  if(!editing)return <div ref={view} className={'dossier-cell-value '+(readOnly?'readonly':'editable')} role="group" aria-label={`${label}：${folder.name}`} aria-disabled={readOnly} tabIndex={readOnly?-1:0}
    title={readOnly?'只读':`点击修改${label}`} onClick={e=>{if(!(e.target as HTMLElement).closest('button,a,summary,details[open] summary'))begin();}}
    onKeyDown={e=>{if(e.target===e.currentTarget&&(e.key==='Enter'||e.key==='F2')){e.preventDefault();begin();}}}>
    {children}{error&&<small role="alert" className="dossier-cell-error">{error}</small>}
  </div>;
  const inputProps={autoFocus:true,disabled:saving,'aria-label':`编辑${label}`,onChange:(e:any)=>{setDraft(field==='engines'?e.target.value:e.target.value.replace(/[\r\n]+/g,' '));setError('');}};
  return <div data-field={field} className="dossier-editor" role="group" aria-label={`${folder.name} · 编辑${label}`} onPaste={e=>e.stopPropagation()}
    onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node)&&!error)void save();}}
    onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();cancel();}else if(e.key==='Enter'&&(!multiline||e.ctrlKey||e.metaKey)){e.preventDefault();void save();}}}>
    {field==='figma'?(['uiFigma','stitchFigma','assemblyFigma'] as const).map((key,index)=><label key={key}>
      {({uiFigma:'UI Figma',stitchFigma:'UX Figma',assemblyFigma:'拼接 Figma'})[key]}
      <input type="url" aria-label={({uiFigma:'UI Figma',stitchFigma:'UX Figma',assemblyFigma:'拼接 Figma'})[key]} autoFocus={index===0} disabled={saving}
        maxLength={2000} value={draft[key]} onChange={e=>{setDraft({...draft,[key]:e.target.value});setError('');}}/>
    </label>):field==='gm'?<>
      {(draft as any[]).map((g,i)=><fieldset key={g.id||i}><legend>指令 {i+1}</legend>
        {(['name','description','command'] as const).map((key)=><label key={key}>{({name:'名称',description:'用途说明',command:'指令原文'})[key]}
          <textarea autoFocus={i===0&&key==='name'} disabled={saving} rows={key==='command'?3:1} value={g[key]||''} aria-label={`GM ${i+1} ${key}`} onChange={e=>{setDraft(draft.map((v:any,n:number)=>n===i?{...v,[key]:e.target.value}:v));setError('');}}/>
        </label>)}
        <button type="button" disabled={saving} title="删除这条 GM" onClick={()=>setDraft(draft.filter((_:any,n:number)=>n!==i))}><Trash2 size={12}/>删除</button>
      </fieldset>)}
      <button type="button" autoFocus={!draft.length} disabled={saving} onClick={()=>setDraft([...draft,{id:crypto.randomUUID(),name:'',description:'',command:''}])}><Plus size={12}/>添加 GM</button>
    </>:<textarea {...inputProps} ref={textarea} rows={1} wrap="soft" style={{minHeight:minimumHeight.current}}
      maxLength={field==='name'?(folder.system?300:1000):field==='engines'?undefined:200}
      placeholder={field==='engines'?'每行一个工程名':field==='name'?'名称':'系统维护者姓名'} value={draft} onFocus={e=>{if(field!=='engines')e.target.select();}}/>}

    <div className="dossier-editor-actions"><button type="button" disabled={saving||readOnly} onClick={()=>void save()}><Check size={12}/>{saving?'保存中…':'保存'}</button><button type="button" disabled={saving} onClick={cancel}><X size={12}/>取消</button></div>
    {error?<small role="alert" className="dossier-cell-error">{error}（修改仍保留在此处）</small>:<small>{multiline?'Ctrl+Enter 保存':'Enter 保存'} · Esc 取消</small>}
  </div>;
}
