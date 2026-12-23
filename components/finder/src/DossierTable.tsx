import { useMemo, useState, useEffect, useRef, useId, type ReactNode } from "react";
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from "@tanstack/react-table";
import { SimilarityBadge, type Similarities } from "./SimilarityBadge";
import type { DossierEntity, DossierRow, DuplicateProjectName } from "./dossier";
import "./dossier.css";
import {moveColumn,normalizeColumnOrder} from "./columnOrder";
import {useDossierLayout,emptyLayout} from "./dossierLayout";
import { dossierValue, type DossierSort, type DossierSortKey } from "./dossierSort";
import type {BeginImageDelete} from "./ImageDelete";
import type { BeginImageRename } from "./ImageName";
import { DossierImages } from "./DossierImages";
import {DossierCell, type DossierBegin} from "./DossierCell";
import {
  Folder,
  Layers3,
  ArrowUpRight,
  Copy,
  Figma,
  Image as ImageIcon,
  ImageOff,
  Images,
  Table2,
  ChevronRight,
  Paperclip,
  ChevronDown,
  TriangleAlert,
} from "lucide-react";

const INITIAL_ROWS = 16;
const NEXT_ROWS = 24;

export function DossierTable({
  rows,
  duplicateProjects,
  assetFilters, assetFiltersActive,
  layoutKey,
  imageSearch=false,
  sorting,onSortingChange,canSimilaritySort,
  selected,
  readOnly,
  scope,
  onEnter,
  onBeginEdit,
  onSelect,
  onReview,
  onCopy,
  onOpen,
  imageURL,
  similarities,
  onPasteImages,
  onBeginRenameImage,
  onBeginDeleteImage,
}: {
  onBeginRenameImage: BeginImageRename;onBeginDeleteImage:BeginImageDelete;
  onPasteImages: (files: File[], folderId: string) => void;
  sorting:DossierSort;onSortingChange:(sort:DossierSort)=>void;canSimilaritySort:boolean;
  layoutKey: string;imageSearch?:boolean;
  rows: DossierRow[];
  duplicateProjects: DuplicateProjectName[];
  assetFilters: ReactNode;
  assetFiltersActive: boolean;
  selected: string[];
  readOnly: boolean;
  scope: string;
  onEnter: (id: string) => void;
  onBeginEdit: DossierBegin;
  onSelect: (asset: DossierEntity, additive: boolean, range: boolean) => void;
  onReview: (asset: DossierEntity) => void;
  onCopy: (text: string) => void;
  onOpen: (url: string) => void;
  imageURL: (asset: DossierEntity) => string | undefined;
  similarities: (asset: DossierEntity) => Similarities | undefined;
}) {
  const imageSortKey=sorting?.id==='images'?'images':canSimilaritySort?'similarity':'images';
  const sortKey=(column:string):DossierSortKey=>column==='images'?imageSortKey:column as DossierSortKey;
  const [layout,setLayout]=useDossierLayout(layoutKey);
  const container=useRef<HTMLElement>(null),scroll=useRef<HTMLDivElement>(null);
  const [columnDrop,setColumnDrop]=useState<{id:string;after:boolean}|null>(null);
  const [expandedRows,setExpandedRows]=useState<Set<string>>(()=>new Set());
  const [sizePanel,setSizePanel]=useState(false),[sizeColumn,setSizeColumn]=useState('name');
  const rowDrag=useRef<{id:string;y:number;height:number;element:HTMLTableRowElement;previous:string;custom:boolean}|null>(null);
  const labels:Record<string,string>={name:'名称',engines:'工程名',uiFigma:'Figma 链接',images:'图片附件',gm:'GM',maintainer:'系统维护者'};
  const headerMenuId = useId();
  const [filters, setFilters] = useState<Partial<Record<DossierSortKey, string>>>({});
  const visibleRows = useMemo(() => {
    const filtersInUse = Object.entries(filters)
      .map(([column, value]) => [column as DossierSortKey, value.trim().toLowerCase()] as const)
      .filter(([, value]) => value);
    if (!filtersInUse.length) return rows;
    return rows.filter(row => filtersInUse.every(([column, value]) => {
      const cell = dossierValue(row, column, similarities);
      return typeof cell === "number" ? String(cell) === value : String(cell ?? "").toLowerCase().includes(value);
    }));
  }, [rows, filters, similarities]);
  const [limit, setLimit] = useState(INITIAL_ROWS);
  const [density, setDensity] = useState(() =>
    localStorage.getItem("quick-interface.dossier-density") === "comfortable"
      ? "comfortable"
      : "compact",
  );
  useEffect(() => {
    localStorage.setItem("quick-interface.dossier-density", density);
  }, [density]);
  useEffect(() => {
    setLimit(INITIAL_ROWS);
    setExpandedRows(new Set());
  }, [scope]);
  const imagesByRow = useMemo(
    () =>
      new Map(
        rows.map((r) => [r.id, r.assets.filter((a) => a.type === "image")]),
      ),
    [rows],
  );
  type GroupField = "engines" | "figma" | "gm";
  const fieldValues = (group: DossierRow["groups"][number], field: GroupField) =>
    field === "engines"
      ? (group.engines || []).filter(Boolean)
      : field === "gm"
        ? (group.gm || [])
        : [group.uiFigma, group.stitchFigma, group.assemblyFigma].filter(Boolean);
  const fieldGroups = (row: DossierRow, field: GroupField) => {
    return row.groups
      .map((group) => ({ group, values: fieldValues(group, field) }))
      .filter((item, index) => index === 0 || item.values.length > 0);
  };
  const hiddenFieldCount = (row: DossierRow) =>
    (["engines", "figma", "gm"] as GroupField[]).reduce(
      (count, field) => {
        const total = fieldGroups(row, field).reduce(
          (sum, item) => sum + item.values.length,
          0,
        );
        return count + Math.max(0, total - 2);
      },
      0,
    );
  const grouped = (row: DossierRow, field: GroupField) => {
    if (!row.folder) return <span className="dossier-unset">—</span>;
    const groups = fieldGroups(row, field);
    if (!groups.length) return <span className="dossier-unset">—</span>;
    const expanded = expandedRows.has(row.id);
    let budget = expanded || field === "figma" ? Number.POSITIVE_INFINITY : 2;
    let shown = 0;
    return <>
      {groups.map(({ group, values }, index) => {
        if (!expanded && budget <= 0) return null;
        const take = expanded ? values.length : Math.min(values.length, budget);
        budget -= take;
        shown += take;
        return <section className="dossier-group" key={group.screenId || index}>
          {row.folder?.system && <small className="dossier-group-label">{group.name}</small>}
          <DossierCell folder={row.folder!} field={field} screenId={group.screenId} value={field === "figma" ? group : group[field]} readOnly={readOnly} onBegin={onBeginEdit}>
            {!values.length ? <span className="dossier-unset">{readOnly ? "—" : "添加"}</span> : field === "engines"
              ? (values as string[]).slice(0, take).map((value, valueIndex) => <span className="dossier-engine" key={valueIndex}><span>{value}</span><button title={`复制工程名：${value}`} onClick={() => onCopy(value)}><Copy size={11} /></button></span>)
              : field === "gm"
                ? values.slice(0, take).map((gm: any, valueIndex) => <div className="dossier-gm" key={gm.id || valueIndex}><b>{gm.name || "未命名指令"}</b><p>{gm.description}</p><details><summary>查看指令</summary><pre>{gm.command}</pre></details><button className="dossier-link" onClick={() => onCopy(gm.command)}><Copy size={12} />复制 GM</button></div>)
                : ([["UI",group.uiFigma],["UX",group.stitchFigma],["拼接",group.assemblyFigma]] as const).map(([role,url]) =>
                    url && <button key={role} type="button" className="dossier-figma" aria-label={`打开 ${role} Figma 链接`}
                      onClick={() => onOpen(url)}><Figma size={14} /><span>{role}</span><ArrowUpRight size={13}/></button>)}
          </DossierCell>
        </section>;
      })}
      {!expanded && shown < groups.reduce((sum, item) => sum + item.values.length, 0) && (
        <span className="dossier-summary-more">另有 {groups.reduce((sum, item) => sum + item.values.length, 0) - shown} 项，展开详情查看</span>
      )}
    </>;
  };
  const duplicateNamesByRow = new Map<string, string[]>();
  for (const match of duplicateProjects) {
    for (const entry of match.entries) {
      const names = duplicateNamesByRow.get(entry.id) || [];
      names.push(match.name);
      duplicateNamesByRow.set(entry.id, names);
    }
  }
  const columns: ColumnDef<DossierRow>[] = [
    {id:"rowNumber",header:"",size:42,minSize:42,maxSize:42,enableResizing:false,cell:({row})=><span className="dossier-row-number">{row.index+1}</span>},
    {
      id: "name",
      header: "名称",
      size: 190,
      cell: ({ row: { original: r } }) => (
        <>
          <div className="dossier-name">
            <span
              className={
                "dossier-folder-icon " + (r.folder?.system ? "system" : "")
              }
            >
              {r.folder?.system ? <Layers3 size={16} /> : <Folder size={16} />}
            </span>
            {r.folder ? <DossierCell folder={r.folder} field="name" value={r.name} readOnly={readOnly} onBegin={onBeginEdit}><b>{r.name}</b></DossierCell> : <b title={r.name}>{r.name}</b>}
          </div>
          {duplicateNamesByRow.has(r.id) &&
            <small className="dossier-duplicate-badge" title={duplicateNamesByRow.get(r.id)?.join("、")}>疑似重复</small>}
          {r.sourcePath&&<small className="dossier-folder-path" title={r.sourcePath}>{r.sourcePath}</small>}
          <small className="dossier-row-count">
            {r.matchedAssetIds&&`命中 ${r.matchedAssetIds.length} 项 · 共 `}
            {imagesByRow.get(r.id)!.length
              ? `${imagesByRow.get(r.id)!.length} 张图片`
              : "暂无图片"}
            {r.assets.length > imagesByRow.get(r.id)!.length &&
              ` · ${r.assets.length - imagesByRow.get(r.id)!.length} 个附件`}
          </small>
          {r.folder && (
            <div className="dossier-actions">
              <button onClick={() => onEnter(r.id)}>
                进入
                <ChevronRight size={12} />
              </button>
              {hiddenFieldCount(r) > 0 && (
                <button
                  className="dossier-expand-toggle"
                  aria-expanded={expandedRows.has(r.id)}
                  onClick={() => setExpandedRows((current) => {
                    const next = new Set(current);
                    if (next.has(r.id)) next.delete(r.id);
                    else next.add(r.id);
                    return next;
                  })}
                >
                  {expandedRows.has(r.id) ? "收起详情" : "展开详情"}
                </button>
              )}
            </div>
          )}
          {r.assets.some((a) => a.type !== "image") && (
            <details className="dossier-attachments">
              <summary>
                <Paperclip size={11} />
                查看视频、音频及附件
              </summary>
              {r.assets
                .filter((a) => a.type !== "image")
                .map((a) => (
                  <button
                    key={a.id}
                    onClick={() => onSelect(a, false, false)}
                    onDoubleClick={() => onReview(a)}
                  >
                    {a.name} · 查看
                  </button>
                ))}
            </details>
          )}
        </>
      ),
    },
    {
      id: "engines",
      header: "工程名",
      size: 172,
      cell: ({ row }) => grouped(row.original, "engines"),
    },
    {
      id: "uiFigma",
      header: "Figma 链接",
      size: 120,
      cell: ({ row }) => grouped(row.original, "figma"),
    },
    {
      id: "images",minSize:200,maxSize:2400,
      header: () => <span className="dossier-image-heading"><Images size={13}/>图片附件</span>,
      size: (density === "compact" ? 192 : 236) * 6,
      cell: ({row}) => <DossierImages key={row.original.id} row={row.original} images={imagesByRow.get(row.original.id)!}
        readOnly={readOnly} imageURL={imageURL} similarities={similarities} onAdd={onPasteImages} onReview={onReview} onBeginRename={onBeginRenameImage} onBeginDelete={onBeginDeleteImage}/>,
    },
    {
      id: "gm",
      header: "GM",
      size: 240,
      cell: ({ row }) => grouped(row.original, "gm"),
    },
    {
      id:"maintainer",
      header:"系统维护者",
      size:150,
      cell:({row:{original}}) => {
        const folder = original.folder;
        if (!folder) return <span className="dossier-unset">—</span>;
        const name = folder.system?.payload.maintainer ?? folder.maintainer;
        return <DossierCell folder={folder} field="maintainer" value={name} readOnly={readOnly} onBegin={onBeginEdit}>
          {name || <span className="dossier-unset">{readOnly ? "—" : "添加"}</span>}
        </DossierCell>;
      },
    },
  ];
  const data = useMemo(() => visibleRows.slice(0, limit), [visibleRows, limit]);
  const table = useReactTable({
    data,
    columns,
    defaultColumn:{minSize:80,maxSize:1400},
    state:{columnSizing:layout.columns,columnOrder:layout.order},
    onColumnSizingChange:update=>setLayout(previous=>({...previous,columns:typeof update==='function'?update(previous.columns):update})),
    columnResizeMode:'onEnd',
    getCoreRowModel: getCoreRowModel(),
    getRowId: (r) => r.id,
  });
  const shiftColumn=(direction:number)=>{
    const index=layout.order.indexOf(sizeColumn),target=layout.order[index+direction];if(!target||target==='rowNumber')return;
    setLayout(v=>({...v,order:moveColumn(v.order,sizeColumn,target,direction>0)}));
  };
  const firstColumn=table.getVisibleLeafColumns()[1]?.id==='name'?'name':undefined;
  const widthFor=(id:string,width:number)=>{const c=table.getColumn(id)!;return Math.round(Math.max(c.columnDef.minSize||80,Math.min(c.columnDef.maxSize||1400,width)));};
  const changeWidth=(id:string,width:number)=>setLayout(v=>({...v,columns:{...v.columns,[id]:widthFor(id,width)}}));
  const contentWidth=(id:string)=>{
    if(id==='images')return widthFor(id,Math.min(4,Math.max(1,...data.map(r=>imagesByRow.get(r.id)!.length)))*148+100);
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');if(!ctx)return 180;
    ctx.font=getComputedStyle(container.current!).font||'12px sans-serif';
    const values=data.flatMap(r=>id==='name'?[r.name]:id==='maintainer'?[r.folder?.system?.payload.maintainer ?? r.folder?.maintainer ?? '']:r.groups.flatMap(g=>id==='engines'?g.engines||[]:id==='gm'?(g.gm||[]).flatMap(x=>[x.name,x.description,x.command]):[g.uiFigma||'',g.stitchFigma||'',g.assemblyFigma||'']));
    const measured=values.flatMap(v=>String(v).split('\n')).reduce((n,line)=>Math.max(n,ctx.measureText(line).width),ctx.measureText(labels[id]||'').width);
    return widthFor(id,Math.min(900,Math.ceil(measured)+(id==='name'?78:44)));
  };
  const autoContent=()=>setLayout(v=>({...v,columns:Object.fromEntries(Object.keys(labels).map(id=>[id,contentWidth(id)]))}));
  const fitWindow=()=>{
    const ids=Object.keys(labels),mins=ids.map(id=>id==='images'?200:id==='name'||id==='engines'?120:100),weights=[1,1,.7,2.5,.7,1.2];
    const free=Math.max(0,(scroll.current?.clientWidth||900)-43-mins.reduce((a,b)=>a+b,0));
    setLayout(v=>({...v,columns:Object.fromEntries(ids.map((id,i)=>[id,widthFor(id,mins[i]+free*weights[i]/weights.reduce((a,b)=>a+b,0))]))}));
  };
  const stopRowDrag=(cancel=false)=>{
    const drag=rowDrag.current;if(!drag)return;rowDrag.current=null;
    if(cancel){drag.element.style.setProperty('--dossier-row-height',drag.previous);drag.element.classList.toggle('dossier-custom-row',drag.custom);return;}
    const height=parseFloat(drag.element.style.getPropertyValue('--dossier-row-height'))||drag.height;
    setLayout(v=>({...v,rowHeights:{...v.rowHeights,[drag.id]:height}}));
  };
  return (
    <section ref={container} className={"dossier-view " + density} aria-label="资料表">
      <div className="dossier-controls">
        <div className="dossier-title">
          <Table2 size={16} />
          <strong>资料表</strong>
          <span className="dossier-total">{visibleRows.length}</span>
          <span className="dossier-scope">{imageSearch?'仅命中文件夹 · 含全部直接图片':'包含子文件夹'}</span>
        </div>
        {duplicateProjects.length > 0 && (
          <details className="dossier-duplicates" key={scope}>
            <summary>
              <TriangleAlert size={13} aria-hidden="true" />
              {duplicateProjects.length} 个疑似重复工程名
            </summary>
            <ul className="dossier-duplicate-list">
              {duplicateProjects.map(match => (
                <li key={match.id}>
                  <strong>{match.name} · {match.entries.length} 条</strong>
                  <ul>
                    {match.entries.map((entry, index) => (
                      <li key={entry.id}>
                        <button type="button" onClick={event => {
                          event.currentTarget.closest("details")?.removeAttribute("open");
                          onEnter(entry.id);
                        }}>
                          {entry.path}
                          {match.entries.some(other => other.id !== entry.id && other.path === entry.path) &&
                            <small> · 第 {index + 1} 条</small>}
                        </button>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </details>
        )}
        <button className="dossier-size-button" aria-expanded={sizePanel} onClick={()=>setSizePanel(v=>!v)}>表格尺寸</button>
        <div className="dossier-density" role="group" aria-label="资料表密度">
          {[
            ["compact", "紧凑"],
            ["comfortable", "舒适"],
          ].map(([value, label]) => (
            <button
              key={value}
              aria-pressed={density === value}
              onClick={() => setDensity(value)}
            >
              {label}
            </button>
          ))}
        </div>

      </div>
      {sizePanel&&<div className="dossier-size-panel" role="group" aria-label="表格尺寸设置">
        <label>调整列<select aria-label="调整列" value={sizeColumn} onChange={e=>setSizeColumn(e.target.value)}>{Object.entries(labels).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
        <label>列宽（px）<input aria-label="列宽像素" type="number" min={table.getColumn(sizeColumn)?.columnDef.minSize||80} max={table.getColumn(sizeColumn)?.columnDef.maxSize||1400} value={table.getColumn(sizeColumn)?.getSize()||0} onChange={e=>{if(e.target.value)changeWidth(sizeColumn,e.target.valueAsNumber);}}/></label>
        <label>统一行高（px）<input aria-label="统一行高像素" type="number" min={64} max={800} placeholder="自动" value={layout.rowHeight??''} onChange={e=>{if(e.target.value&&Number.isFinite(e.target.valueAsNumber))setLayout(v=>({...v,rowHeight:Math.max(64,Math.min(800,e.target.valueAsNumber)),rowHeights:{}}));}}/></label>
        <button title="按当前已显示行的文字和图片估算列宽" onClick={autoContent}>按内容适应</button><button onClick={fitWindow}>适应窗口</button>
        <button onClick={()=>setLayout(v=>({...v,rowHeight:null,rowHeights:{}}))}>自动行高</button><button onClick={()=>setLayout(v=>({...emptyLayout(),order:v.order}))}>恢复默认尺寸</button>
        <button aria-label="选中列左移" disabled={layout.order.indexOf(sizeColumn)<=1} onClick={()=>shiftColumn(-1)}>列左移</button>
        <button aria-label="选中列右移" disabled={layout.order.indexOf(sizeColumn)>=layout.order.length-1} onClick={()=>shiftColumn(1)}>列右移</button>
        <button onClick={()=>setLayout(v=>({...v,order:normalizeColumnOrder(null)}))}>恢复默认列顺序</button>
        <small>拖动表头握柄调整列顺序；拖动分隔线调整列宽，双击按内容适应；拖动行号下边缘调整行高。设置仅保存在本机。</small>
      </div>}
      <div
        ref={scroll} className="dossier-scroll"
        onScroll={event => {
          const view = event.currentTarget;
          if (limit < visibleRows.length && view.scrollTop > 0 &&
              view.scrollTop + view.clientHeight >= view.scrollHeight - 240) {
            setLimit(Math.min(limit + NEXT_ROWS, visibleRows.length));
          }
        }}
        tabIndex={0}
        aria-label="资料表横向及纵向滚动区"
      >
        <table style={{ width: table.getTotalSize(), minWidth: '100%' }}>
          <thead>
            {table.getHeaderGroups().map((group) => (
              <tr key={group.id}>
                {group.headers.map((header, index) => (
                  <th
                    key={header.id}
                    data-column={header.column.id}
                    data-pinned={header.column.id===firstColumn}
                    className={columnDrop?.id===header.column.id?(columnDrop.after?'column-drop-after':'column-drop-before'):''}
                    onDragOver={e=>{
                      if(header.column.id==='rowNumber'||!Array.from(e.dataTransfer.types).includes('application/x-quick-column'))return;
                      e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect='move';
                      const rect=e.currentTarget.getBoundingClientRect(),after=e.clientX>rect.left+rect.width/2;
                      setColumnDrop(v=>v?.id===header.column.id&&v.after===after?v:{id:header.column.id,after});
                      const viewport=scroll.current?.getBoundingClientRect();if(viewport&&scroll.current){if(e.clientX>viewport.right-35)scroll.current.scrollLeft+=24;else if(e.clientX<viewport.left+85)scroll.current.scrollLeft-=24;}
                    }}
                    onDrop={e=>{
                      if(!Array.from(e.dataTransfer.types).includes('application/x-quick-column'))return;
                      e.preventDefault();e.stopPropagation();setColumnDrop(null);
                      try{const source=JSON.parse(e.dataTransfer.getData('application/x-quick-column'));if(source.project!==layoutKey)return;const rect=e.currentTarget.getBoundingClientRect(),after=e.clientX>rect.left+rect.width/2;setLayout(v=>({...v,order:moveColumn(v.order,source.id,header.column.id,after)}));}catch{}
                    }}
                    aria-sort={header.column.id!=='rowNumber'&&sorting?.id===sortKey(header.column.id)?sorting.desc?'descending':'ascending':'none'}
                    style={{
                      width: header.getSize(),
                      minWidth: header.getSize(),
                    }}
                  >
                    {index>0?<span className="dossier-column-heading" draggable
                      onDragStart={event => {
                        event.dataTransfer.setData('application/x-quick-column',JSON.stringify({project:layoutKey,id:header.column.id}));
                        event.dataTransfer.effectAllowed='move';
                      }}
                      onDragEnd={()=>setColumnDrop(null)}>
                      <span className="dossier-column-letter" aria-hidden="true">{String.fromCharCode(64+index)}</span>
                      <span className="dossier-sort-label">
                        <span className="dossier-sort-text">{flexRender(header.column.columnDef.header,header.getContext())}{header.column.id==='images'&&<small>{imageSortKey==='similarity'?'相似度':'数量'}</small>}</span>
                      </span>
                    </span>:null}
                    {index > 0 && (() => {
                      const column = header.column.id as DossierSortKey;
                      const label = labels[column];
                      const id = headerMenuId + column;
                      const active = Boolean(filters[column]?.trim() || (column === "images" && assetFiltersActive));
                      const key = sortKey(column);
                      return <>
                        <button type="button" className="dossier-column-dropdown" aria-label={label + "列菜单"}
                          data-active={active || sorting?.id === key} popoverTarget={id}
                          onClick={event => {
                            const bounds = event.currentTarget.getBoundingClientRect();
                            const panel = document.getElementById(id);
                            if (!panel) return;
                            panel.style.left = `${Math.max(8, Math.min(bounds.left, window.innerWidth - 300))}px`;
                            panel.style.top = `${Math.max(8, Math.min(bounds.bottom + 4, window.innerHeight - 190))}px`;
                          }}>
                          <ChevronDown size={14} aria-hidden="true" />
                        </button>
                        <div id={id} popover="auto" className="dossier-column-menu" aria-label={label + "排序和筛选"}>
                          <div className="dossier-column-actions">
                            <button onClick={() => onSortingChange({id:key, desc:false})}>升序</button>
                            <button onClick={() => onSortingChange({id:key, desc:true})}>降序</button>
                            {(sorting?.id === key || (column === "images" && sorting?.id === "similarity")) &&
                              <button onClick={() => onSortingChange(null)}>清除排序</button>}
                          </div>
                          {column === "images" && canSimilaritySort && <select aria-label="图片排序依据"
                            value={imageSortKey} onChange={event => onSortingChange({
                              id:event.target.value === "similarity" ? "similarity" : "images", desc:sorting?.desc ?? true,
                            })}>
                            <option value="images">图片数量</option>
                            <option value="similarity">图片相似度</option>
                          </select>}
                          <input aria-label={label + "筛选条件"}
                            placeholder={column === "images" ? "图片数量" : `查找${label}`}
                            type={column === "images" ? "number" : "search"} min={column === "images" ? 0 : undefined}
                            value={filters[column] || ""} onChange={event => {
                              setFilters(previous => ({...previous, [column]:event.target.value}));
                              setLimit(INITIAL_ROWS);
                            }}/>
                          {filters[column] && <button onClick={() => setFilters(previous => ({...previous, [column]:""}))}>清除筛选</button>}
                          {column === "images" && <details>
                            <summary>素材筛选</summary>
                            <div className="dossier-column-assets">{assetFilters}</div>
                          </details>}
                        </div>
                      </>;
                    })()}
                    {header.column.getCanResize()&&<div role="separator" aria-orientation="vertical" aria-label={'调整'+labels[header.column.id]+'列宽'} tabIndex={0}
                      title="拖动调整列宽，双击按内容适应" className={'dossier-col-resizer '+(header.column.getIsResizing()?'resizing':'')}
                      style={{transform:header.column.getIsResizing()?`translateX(${table.getState().columnSizingInfo.deltaOffset||0}px)`:undefined}}
                      onMouseDown={header.getResizeHandler()} onTouchStart={header.getResizeHandler()} onDoubleClick={()=>changeWidth(header.column.id,contentWidth(header.column.id))}
                      onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();changeWidth(header.column.id,header.getSize()+(e.key==='ArrowRight'?8:-8));}}}/>}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          {/* Invoke these hook-free renderers directly so selection updates preserve the button DOM and double-click events. */}
          <tbody>
            {table.getRowModel().rows.map((row) => (
              <tr
                key={row.id}
                data-folder-id={row.original.id}
                data-empty={imagesByRow.get(row.original.id)!.length === 0}
                className={layout.rowHeights[row.id]||layout.rowHeight?'dossier-custom-row':''}
                style={{'--dossier-row-height':`${layout.rowHeights[row.id]||layout.rowHeight||0}px`} as React.CSSProperties}
              >
                {row.getVisibleCells().map((cell) => (
                  <td key={cell.id} data-column={cell.column.id} data-pinned={cell.column.id===firstColumn} onClick={e=>{if(e.target===e.currentTarget)(e.currentTarget.querySelector('.dossier-cell-value.editable') as HTMLElement)?.click();}}>
                    <div className="dossier-cell-body">{typeof cell.column.columnDef.cell === "function"
                      ? cell.column.columnDef.cell(cell.getContext())
                      : flexRender(
                          cell.column.columnDef.cell,
                          cell.getContext(),
                        )}</div>
                    {cell.column.id==='rowNumber'&&<div className="dossier-row-resizer" role="separator" aria-orientation="horizontal" aria-label={`调整第 ${row.index+1} 行高度`} tabIndex={0} title="拖动调整行高，双击恢复自动行高"
                      onPointerDown={e=>{e.preventDefault();const element=e.currentTarget.closest('tr')!;rowDrag.current={id:row.id,y:e.clientY,height:element.getBoundingClientRect().height,element,previous:element.style.getPropertyValue('--dossier-row-height'),custom:element.classList.contains('dossier-custom-row')};e.currentTarget.setPointerCapture(e.pointerId);}}
                      onPointerMove={e=>{const d=rowDrag.current;if(!d)return;d.element.classList.add('dossier-custom-row');d.element.style.setProperty('--dossier-row-height',Math.round(Math.max(64,Math.min(800,d.height+e.clientY-d.y)))+'px');}}
                      onPointerUp={()=>stopRowDrag()} onPointerCancel={()=>stopRowDrag(true)}
                      onDoubleClick={()=>setLayout(v=>{const heights={...v.rowHeights};delete heights[row.id];return {...v,rowHeights:heights};})}
                      onKeyDown={e=>{if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();const height=layout.rowHeights[row.id]||layout.rowHeight||e.currentTarget.closest('tr')!.getBoundingClientRect().height;setLayout(v=>({...v,rowHeights:{...v.rowHeights,[row.id]:Math.max(64,Math.min(800,height+(e.key==='ArrowDown'?8:-8)))}}));}}}/>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!visibleRows.length && (
          <p className="dossier-empty">没有匹配的文件夹或素材</p>
        )}
      </div>
      {visibleRows.length > limit && (
        <button onClick={() => setLimit((n) => n + NEXT_ROWS)}>
          继续显示（{limit} / {visibleRows.length}）
        </button>
      )}
    </section>
  );
}
