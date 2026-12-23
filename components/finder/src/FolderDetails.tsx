type Data = { engines?: string[]; uiFigma?: string; stitchFigma?: string; gm?: {name:string;description:string;command:string}[]; [key:string]:any };
export function FolderFields({value,onChange}:{value:Data;onChange:(v:any)=>void}) {
  const update=(key:string,v:any)=>onChange({...value,[key]:v});
  return <div className="folder-system-fields">
    <h3>系统资料</h3>
    <label>工程名（每行一个）<textarea value={(value.engines||[]).join('\n')} onChange={e=>update('engines',e.target.value.split('\n'))}/></label>
    <label>UI Figma<input type="url" placeholder="https://www.figma.com/…" value={value.uiFigma||''} onChange={e=>update('uiFigma',e.target.value)}/></label>
    <label>UX Figma<input type="url" placeholder="https://www.figma.com/…" value={value.stitchFigma||''} onChange={e=>update('stitchFigma',e.target.value)}/></label>
    <label>拼接 Figma<input type="url" placeholder="https://www.figma.com/…" value={value.assemblyFigma||''} onChange={e=>update('assemblyFigma',e.target.value)}/></label>
    <h4>GM 指令</h4>
    {(value.gm||[]).map((g,i)=><fieldset key={i}><legend>指令 {i+1}</legend>{(['name','description','command'] as const).map((k)=><label key={k}>{({name:'名称',description:'用途说明',command:'指令原文'})[k]}<textarea rows={k==='command'?3:1} value={g[k]} onChange={e=>update('gm',value.gm!.map((v,n)=>n===i?{...v,[k]:e.target.value}:v))}/></label>)}<button type="button" onClick={()=>update('gm',value.gm!.filter((_,n)=>n!==i))}>删除指令</button></fieldset>)}
    <button type="button" onClick={()=>update('gm',[...(value.gm||[]),{id:crypto.randomUUID(),name:'',description:'',command:''}])}>添加 GM 指令</button>
  </div>;
}
export function FolderDetails({value,edit,copy,open,readOnly}:{value:Data;edit:()=>void;copy:(s:string)=>void;open:(s:string)=>void;readOnly:boolean}) {
  return <div className="seek-detail-body folder-details"><h3>{value.name}</h3><button className="primary" disabled={readOnly} onClick={edit}>编辑系统资料</button>
    <section><h4>工程名</h4>{value.engines?.filter(Boolean).length?value.engines.filter(Boolean).map((s,i)=><button key={i} title="复制工程名" onClick={()=>copy(s)}>{s}</button>):<p>未填写</p>}</section>
    <section><h4>设计链接</h4>{[['UI Figma',value.uiFigma],['UX Figma',value.stitchFigma],['拼接 Figma',value.assemblyFigma]].map(([label,url])=><div key={label}><span>{label}： </span>{url?<button onClick={()=>open(url)}>打开链接 ↗</button>:<span>未填写</span>}</div>)}</section>
    <section><h4>GM 指令</h4>{value.gm?.length?value.gm.map((g,i)=><div className="folder-gm" key={i}><b>{g.name||'未命名指令'}</b><p>{g.description}</p><pre>{g.command}</pre><button onClick={()=>copy(g.command)}>复制 GM</button></div>):<p>未填写</p>}</section>
    {readOnly&&<p>当前项目为只读，暂不能修改资料。</p>}
  </div>;
}
