import { createPortal } from "react-dom";
import { FolderFields, FolderDetails } from "./FolderDetails";
import { TaskIndicator } from "./TaskCenter";
import { SimilarityBadge, type Similarities } from "./SimilarityBadge";
import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  Search,
  Folder,
  FolderPlus,
  FolderOpen,
  Settings2,
  Plus,
  Upload,
  RefreshCw,
  Share2,
  LayoutGrid,
  ArrowDownUp,
  Filter,
  Image,
  Music,
  Film,
  File,
  Trash2,
  MessageSquare,
  Copy,
  Link,
  PanelLeft,
  PanelRight,
  Star,
  ScanLine,
  X,
  ChevronDown,
  ChevronRight,
  Database,
} from "lucide-react";
import type { LibraryState, RecordView } from "./types";
import "./seek.css";
import { AdvancedFilter } from "./AdvancedFilter";
import { matchesFilter } from "../shared/filters.mjs";
import { SequencePlayer } from "./SequencePlayer";
import { Review } from "./Review";
import { AssetPreview } from "./AssetPreview";
import {compareDossierRows,compareFolderNames,compareValues,type DossierSort} from "./dossierSort";
import {similarityScore} from "./similarityScore";
import { DossierTable } from "./DossierTable";
import {FolderActions,FolderTrash,type FolderActionContext,type FolderMoveAction,type TrashEntry} from "./FolderActions";
import { SheetTabs } from "./SheetTabs";
import type {DossierBegin} from "./DossierCell";
import { buildDossierRows,buildImageSearchRows, findDuplicateProjectNames, makeFolderContains, matchesFolderMetadata, type DossierEntity } from "./dossier";
const api = window.quickUI;
// Temporarily hide these sidebar entries; keep their functionality for later.
const showSidebarCollectionsAndSharing = false;
const assetURL = (group: string, file: string, lib: string) =>
  api.assetURL?.(group, file, lib) ||
  `library://${group}/${file}?library=${lib}`;
type Entity = {
  id: string;
  kind: string;
  name: string;
  folderId?: string;
  file?: string;
  type?: string;
  size?: number;
  rating?: number;
  tags?: string[];
  status?: string;
  description?: string;
  deleted?: boolean;
  createdAt?: string;
  assetId?: string;
  filter?: any;
  [key: string]: any;
};
type Row = {
  recordId: string;
  payload: Entity;
  heads: string[];
  conflict: boolean;
  updatedAt: string;
  editor: string;
};
type Asset = Entity & {
  url?: string;
  system?: RecordView;
  screen?: any;
  heads: string[];
  conflict?: boolean;
};
const size = (n = 0) =>
  n > 1048576
    ? (n / 1048576).toFixed(1) + " MB"
    : n > 1024
      ? (n / 1024).toFixed(1) + " KB"
      : n + " B";
const date = (s?: string) => (s ? new Date(s).toLocaleString("zh-CN") : "—");
export function SeekWorkspace({
  assetMatches,
  lib,
  text,
  setText,
  queryImage,
  setQueryImage,
  onCrop,
  results,
  searching,
  error,
  onEdit,
  onSettings,
  onMcp,
  onLibrary,
  onHistory,
  onTrash,
  disabled,
  tell,
}: {
  assetMatches: { hash: string; similarities?: Similarities; hits?: { id: string; time: number }[] }[];
  lib: LibraryState;
  text: string;
  setText: (s: string) => void;
  queryImage: string;
  setQueryImage: (s: string) => void;
  onCrop: () => void;
  results: RecordView[];
  searching: boolean;
  error: string;
  onEdit: (r: RecordView | null) => void;
  onSettings: () => void;
  onMcp?: () => void;
  onLibrary: () => void;
  onHistory: (r: RecordView) => void;
  onTrash: () => void;
  disabled: boolean;
  tell: (s: string) => void;
}) {
  const [zoom, setZoom] = useState("");
  const [dossierSort,setDossierSort]=useState<DossierSort>(null);
  useEffect(()=>{if(!queryImage)setDossierSort(v=>v?.id==='similarity'?null:v);},[queryImage]);
  const [searchScope, setSearchScope] = useState("all");
  const screenshotInput = useRef<HTMLInputElement>(null);
  const [uploadHover, setUploadHover] = useState(false);
  const dragDepth = useRef(0);
  const uploadLock = useRef(false);
  const [review, setReview] = useState<Asset | null>(null);
  const [sequence, setSequence] = useState(false),
    [folderLimit, setFolderLimit] = useState(200);
  const [advanced, setAdvanced] = useState<any>({
    mode: "all",
    conditions: [],
  });
  const [rename, setRename] = useState(false),
    [renameTemplate, setRenameTemplate] = useState("{name}_{n}");
  const [selectionBox, setSelectionBox] = useState<any>(null);
  const selectionStart = useRef<any>(null);
  const moveAssets = async (ids: string[], folderId: string) => {
    for (const id of ids) {
      const a = assets.find((a) => a.id === id);
      if (a) {
        const { url, system, screen, heads, conflict, ...payload } = a;
        await save({ ...payload, folderId });
      }
    }
  };
  const [extension, setExtension] = useState(""),
    [minSize, setMinSize] = useState(""),
    [showExt, setShowExt] = useState(true);
  const [rows, setRows] = useState<Row[]>([]),
    [warnings, setWarnings] = useState<string[]>([]),
    [folder, setFolder] = useState(""),
    [selected, setSelected] = useState<string[]>([]),
    [tab, setTab] = useState("详情"),
    [menu, setMenu] = useState(""),
    [view, setView] = useState(() => {
      const saved = localStorage.getItem("quick-interface.view");
      const applied = localStorage.getItem("quick-interface.dossier-default") === "1";
      return applied && saved && ["grid", "table", "dossier"].includes(saved) ? saved : "dossier";
    }),
    [fit, setFit] = useState("contain"),
    [ratio, setRatio] = useState("16/9"),
    [cardSize, setCardSize] = useState("M"),
    [flat, setFlat] = useState(false),
    [fields, setFields] = useState(["名称", "文件大小"]),
    [sort, setSort] = useState("name"),
    [desc, setDesc] = useState(false),
    [type, setType] = useState(""),
    [tag, setTag] = useState(""),
    [rating, setRating] = useState(0),
    [status, setStatus] = useState(""),
    [commentFilter, setCommentFilter] = useState(""),
    [left, setLeft] = useState(() => localStorage.getItem("quick-interface.folders-visible") !== "false"),
    [right, setRight] = useState(false),
    [comment, setComment] = useState(""),
    [editing, updateEditing] = useState<Entity | null>(null),
    [busy, setBusy] = useState(false),
    [limit, setLimit] = useState(120),
    [expanded, setExpanded] = useState<string[]>([]);
  const [treeSelection, setTreeSelection] = useState<string[]>([]);
  const treeAnchor = useRef("");
  const editingBase=useRef<{id:string|null;heads:string[]}>({id:null,heads:[]});
  const setEditing=(value:Entity|null)=>{
    if((value?.id||null)!==editingBase.current.id)editingBase.current={id:value?.id||null,heads:[...(rows.find(r=>r.recordId===value?.id)?.heads||[])]};
    updateEditing(value);
  };
  const refreshState = useMemo(() => ({
    active: false, dirty: false, forceDisk: false, pending: null as Promise<void> | null,
    revision: undefined as number | undefined,
  }), [lib.manifest.id]);
  function refresh(forceDisk = false) {
    const state = refreshState;
    if (!state.active) return Promise.resolve();
    state.dirty = true;
    state.forceDisk ||= forceDisk;
    if (!state.pending) state.pending = Promise.resolve().then(async () => {
      try {
        while (state.active && state.dirty) {
          state.dirty = false;
          try {
            const refreshDisk = state.forceDisk;
            state.forceDisk = false;
            const result = await api.catalogList({ refreshDisk, observedLibrary: lib.manifest.id, revision: state.revision });
            if (!state.active || result.unchanged) continue;
            state.revision = result.viewRevision;
            setRows(result.records);
            setWarnings([...result.warnings, ...(result.pending ? [`${result.pending} 条修订等待同步`] : [])]);
          } catch (error) {
            if (state.active) tell(String(error));
          }
        }
      } finally { state.pending = null; }
    });
    return state.pending;
  }
  useEffect(() => {
    refreshState.active = true;
    setFolder("");
    setSelected([]);
    setDossierSort(null);
    setTreeSelection([]);
    setFolderMenu(null);
    const unsubscribe = api.onEvent((e: any) => {
      if (e.event === "library-changed") void refresh();
    });
    void refresh();
    return () => { refreshState.active = false; unsubscribe(); };
  }, [refreshState]);
  const run = async (fn: () => Promise<any>) => {
    setBusy(true);
    try {
      return await fn();
    } catch (e) {
      tell(String(e));
    } finally {
      setBusy(false);
    }
  };
  const save = async (p: Entity, parents?:string[]) => {
    const r = rows.find((r) => r.recordId === p.id);
    await api.catalogSave({ payload: p, parents: parents || r?.heads || [] });
    await refresh();
  };
  const [imageTrash,setImageTrash]=useState(false),[imageTrashMeta,setImageTrashMeta]=useState<{rootPath:string;items:TrashEntry[]}|null>(null);
  const loadImageTrash=async()=>{const result=await api.catalogImageTrash();setImageTrashMeta(result);return result;};
  const openImageTrash=async()=>{setImageTrash(true);setImageTrashMeta(null);try{await loadImageTrash();}catch(e){tell(String(e));}};
  const beginImageToggle=(asset:import('./dossier').DossierEntity,deleted:boolean)=>{
    const record=rows.find(r=>r.recordId===asset.id);const {url,system,screen,heads,conflict,...raw}=asset;
    const payload=structuredClone(record?.payload||raw),parents=[...(record?.heads||[])],project=lib.manifest.id,serverProject=api.projectId;
    return async()=>{
      if(dossierProject.current!==project||api.projectId!==serverProject)throw Error('项目已切换，请返回原项目重试');
      if(!deleted&&hiddenByFolder(payload.folderId))throw Error('请先恢复该图片所属的文件夹');
      if(record?.payload.kind==='asset'&&record.payload.file&&api.catalogImageDelete&&api.catalogImageRestore){
        const result=deleted?await api.catalogImageDelete({id:asset.id,parents}):await api.catalogImageRestore({id:asset.id,parents});
        setSelected(v=>v.filter(id=>id!==asset.id));
        if(!deleted){
          // The restore transaction has committed. Remove the row from the trash
          // immediately; the later list refresh is only reconciliation.
          setRows(current=>current.map(row=>row.recordId===asset.id?{...row,payload:{...row.payload,deleted:false,...(result?.file?{file:result.file}:{})}}:row));
          setImageTrashMeta(current=>current?{...current,items:current.items.filter(item=>item.id!==asset.id)}:current);
        }
        let warning=result?.warning||'';
        try{await refresh();}catch(e){warning=(warning?warning+'；':'')+'列表刷新失败：'+(e as Error).message;}
        if(imageTrash)try{await loadImageTrash();}catch(e){warning=(warning?warning+'；':'')+'回收站列表刷新失败：'+(e as Error).message;}
        if(deleted)tell(warning?'图片已移入回收站；'+warning:(result?.shared?'图片已移入回收站；原件仍被其他记录共用，已单独保存回收副本':'图片已移入回收站'));
        else tell(warning?'图片已恢复；'+warning:(result?.modified?'图片已恢复；检测到回收站文件被手动修改，已按新内容保存':'图片已恢复'));
        return;
      }
      await api.catalogSave({payload:{...payload,deleted},parents});setSelected(v=>v.filter(id=>id!==asset.id));await refresh();if(imageTrash)await loadImageTrash();tell(deleted?'图片已移入回收站':'图片已恢复');
    };
  };
  const beginImageRename = (asset: import('./dossier').DossierEntity) => {
    const record=rows.find(r=>r.recordId===asset.id);
    const {url,system,screen,heads,conflict,...raw}=asset;
    const payload=structuredClone(record?.payload||raw),parents=[...(record?.heads||[])];
    const project=lib.manifest.id,serverProject=api.projectId;
    return async(name:string)=>{
      if(dossierProject.current!==project||api.projectId!==serverProject)throw Error('项目已切换，请返回原项目后再保存');
      await api.catalogSave({payload:{...payload,name},parents});await refresh();
    };
  };
  const dossierWrites=useRef(new Map<string,Promise<void>>());
  const dossierOwnEdits=useRef<any[]>([]);
  const dossierProject=useRef(lib.manifest.id);dossierProject.current=lib.manifest.id;
  const beginDossierEdit:DossierBegin = folder => {
    const system=folder.system as RecordView|undefined,row=rows.find(r=>r.recordId===folder.id);
    if(!system&&!row)throw Error('文件夹已不存在，请刷新资料');
    const base=structuredClone(system?system.payload:row!.payload),baseHeads=[...(system?system.heads:row!.heads)];
    const projectId=lib.manifest.id,serverProject=api.projectId,key=projectId+'/'+(system?'system/':'folder/')+base.id;
    const same=(a:string[],b:string[])=>JSON.stringify([...a].sort())===JSON.stringify([...b].sort());
    const apply=(payload:any,{field,value,screenId}:any)=>{
      const target = system && screenId && field !== 'maintainer'
        ? payload.screens.find((screen:any) => screen.id === screenId)
        : payload;
      if (!target) throw Error('界面已不存在，请刷新资料');
      if (field === 'figma') {
        target.uiFigma = value.uiFigma;
        target.assemblyFigma = value.assemblyFigma;
        target.stitchFigma = value.stitchFigma;
      } else target[field] = value;
    };
    return change=>{
      const previous=dossierWrites.current.get(key);
      const job=(async()=>{
        await previous?.catch(()=>{});
        if(dossierProject.current!==projectId||api.projectId!==serverProject)throw Error('项目已切换，请返回原项目后再修改');
        const payload=structuredClone(base);let parents=[...baseHeads];
        // Only advance over this client's own successful writes. Remote changes
        // still hit the normal backend revision check and keep the user's draft.
        for(const own of dossierOwnEdits.current){if(own.key===key&&same(own.parents,parents)){apply(payload,own.change);parents=[own.head];}}
        apply(payload,change);
        const revision=system?await api.save({payload,parents}):await api.catalogSave({payload,parents});
        dossierOwnEdits.current.push({key,parents,head:revision.id,change:structuredClone(change)});
        dossierOwnEdits.current=dossierOwnEdits.current.slice(-64);
        await refresh();
      })();
      dossierWrites.current.set(key,job);
      const clear=()=>{if(dossierWrites.current.get(key)===job)dossierWrites.current.delete(key);};
      void job.then(clear,clear);return job;
    };
  };
  const loadImage = async (file: File) => {
    if (!file.type.startsWith("image/"))
      return tell("截图搜索请选择图片；素材可拖入下方区域上传");
    if (file.size > 30 * 1024 * 1024) return tell("截图不能超过 30 MB");
    const r = new FileReader();
    r.onload = () => {
      setSearchScope("image");
      setText("");
      setQueryImage(String(r.result));
      setFolder("");
      setSelected([]);
    };
    r.readAsDataURL(file);
  };
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      if (disabled || editing || zoom || review || sequence || (e.target as Element)?.closest(".dossier-editor")) return;
      const file = [...(e.clipboardData?.files || [])].find((f) =>
        f.type.startsWith("image/"),
      );
      if (file) {
        e.preventDefault();
        loadImage(file);
      }
    };
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, [disabled, editing, zoom, review, sequence]);
  const assets = useMemo(() => {
    const list: Asset[] = [];
    const rowMap = new Map(rows.map((r) => [r.recordId, r]));
    for (const system of lib.records.filter((r) => !r.payload.deleted))
      for (const screen of system.payload.screens)
        for (const im of screen.images.some((i) => i.current)
          ? screen.images.filter((i) => i.current)
          : [
              {
                id: "empty_" + screen.id,
                name: screen.name,
                hash: "",
                ext: "png",
                createdAt: system.updatedAt,
              },
            ]) {
          const id = "sys_" + im.id,
            row = rowMap.get(id);
          list.push({
            id,
            kind: "asset",
            name: im.name,
            type: "image",
            folderId: "system_" + system.recordId,
            tags: system.payload.tags,
            rating: 0,
            status: "未标记",
            description: system.payload.description,
            createdAt: im.createdAt,
            ...row?.payload,
            url: im.hash
              ? assetURL("assets", `${im.hash}.${im.ext}`, lib.manifest.id)
              : undefined,
            system,
            screen,
            heads: row?.heads || [],
            conflict: row?.conflict,
          });
        }
    for (const row of rows.filter(
      (r) => r.payload.kind === "asset" && r.payload.file,
    ))
      list.push({
        ...row.payload,
        heads: row.heads,
        conflict: row.conflict,
        url: assetURL("media", row.payload.file!, lib.manifest.id),
      });
    return list;
  }, [lib, rows]);
  const imageTrashEntries=useMemo(()=>{
    const byId=new Map((imageTrashMeta?.items||[]).map(item=>[item.id,item]));
    return assets.filter(a=>a.deleted&&a.type==='image').map((asset):TrashEntry=>{
      const meta=byId.get(asset.id);
      return meta?{...meta,name:asset.name,thumbnailURL:meta.thumbnailURL||''}:{id:asset.id,name:asset.name,status:'legacy',statusText:'旧版软删除：使用工作区原件恢复',thumbnailURL:asset.url||''};
    });
  },[assets,imageTrashMeta]);
  const allFolders: Entity[] = useMemo(() => [
    ...lib.records
      .map((r) => ({
        id: "system_" + r.recordId,
        kind: "folder",
        name: r.payload.name,
        folderId: r.payload.folderId || "",
        system: r,
        deleted: r.payload.deleted,
      })),
    ...rows
      .filter((r) => r.payload.kind === "folder")
      .map((r) => r.payload),
  ], [lib.records,rows]);
  const allFolderMap=useMemo(()=>new Map(allFolders.map(f=>[f.id,f])),[allFolders]);
  const hiddenByFolder=(id='')=>{const seen=new Set<string>();while(id&&!seen.has(id)){seen.add(id);const f=allFolderMap.get(id);if(f?.deleted)return true;id=f?.folderId||'';}return false;};
  const folders=useMemo(()=>allFolders.filter(f=>!hiddenByFolder(f.id)),[allFolders,allFolderMap]);
  const [folderMenu,setFolderMenu]=useState<FolderActionContext|null>(null),[folderTrash,setFolderTrash]=useState(false);
  const [workspaceMenu,setWorkspaceMenu]=useState<{x:number;y:number}|null>(null);
  const collections = rows.filter(
    (r) => r.payload.kind === "collection" && !r.payload.deleted,
  );
  const comments = rows.filter(
    (r) => r.payload.kind === "comment" && !r.payload.deleted,
  );
  useEffect(() => { localStorage.setItem("quick-interface.folders-visible", String(left)); }, [left]);
  useEffect(() => {
    localStorage.setItem("quick-interface.view", view);
    localStorage.setItem("quick-interface.dossier-default", "1");
  }, [view]);
  const dossierActive = view === "dossier" && folder !== "trash";
  const containsFolder = useMemo(()=>makeFolderContains(folders),[folders]);
  const duplicateNames = useMemo(()=>dossierActive && !queryImage ? findDuplicateProjectNames(folders) : [],[dossierActive,queryImage,folders]);
  const duplicateProjects = dossierActive && !queryImage
    ? duplicateNames.filter(match =>
      !folder || match.entries.some(entry => containsFolder(folder, entry.id)))
    : [];

  const dossierMetadata = dossierActive && text && !queryImage
    ? folders.filter(f => matchesFolderMetadata(f, text, searchScope)).map(f => f.id) : [];
  const folderData = rows.find(r => r.recordId === folder && !r.payload.deleted)?.payload;
  const folderReadOnly = disabled || lib.storage?.writable === false || (api.team && !["admin","editor"].includes(api.role));
  const folderMatches = text && !queryImage ? folders.filter(f=>{
            const q=text.trim().toLowerCase();
            const gm=(f.gm||[]).flatMap((g:any)=>[g.name,g.description,g.command]);
            const fields=searchScope==='gm'?gm:searchScope==='engine'?(f.engines||[]):searchScope==='all'?[f.name,...(f.engines||[]),...gm]:searchScope==='name'?[f.name]:[];
            return fields.join(' ').toLowerCase().includes(q);
          }) : [];
  const active = assets.find((a) => a.id === selected[0]);
  const systemAtFolder = lib.records.find(
    (r) => "system_" + r.recordId === folder,
  );
  const filtered = assets
    .filter((a) => {
      if (folder === "trash" ? !a.deleted : !!a.deleted || hiddenByFolder(a.folderId)) return false;
      if (!matchesFilter(a, advanced)) return false;
      if (dossierActive && folder && !containsFolder(folder, a.folderId)) return false;
      if (folder && folder !== "trash" && !flat && !dossierActive && a.folderId !== folder)
        return false;
      if (
        extension &&
        !a.name
          .toLowerCase()
          .endsWith("." + extension.toLowerCase().replace(/^\./, ""))
      )
        return false;
      if (minSize && (a.size || 0) < Number(minSize) * 1048576) return false;
      if (
        (type && a.type !== type) ||
        (tag && !a.tags?.some((t) => t.includes(tag))) ||
        (a.rating || 0) < rating ||
        (status && a.status !== status)
      )
        return false;
      if (
        commentFilter &&
        !comments.some(
          (c) =>
            c.payload.assetId === a.id &&
            c.payload.name.includes(commentFilter),
        )
      )
        return false;
      if (queryImage && a.file)
        return assetMatches.some(
          (m) =>
            m.hash === (a.previewHash || a.file!.split(".")[0]) ||
            !!m.hits?.some((h) => h.id === a.id),
        );
      if (queryImage)
        return (
          !!a.system &&
          results.some(
            (r) =>
              r.recordId === a.system!.recordId &&
              (!r.imageId || "sys_" + r.imageId === a.id),
          )
        );
      if (text) {
        const q = text.trim().toLowerCase();
        const names = [a.name, a.system?.payload.name, a.screen?.name, ...(a.system?.payload.aliases || [])];
        const engines = [...(a.screen?.engines || []), ...(a.engines || [])];
        const gm = [...(a.system?.payload.gm || []), ...(a.screen?.gm || []), ...(a.gm || [])]
          .flatMap((g: any) => [g.name, g.description, g.command]);
        const tags = [a.description, ...(a.tags || []), a.system?.payload.category, a.system?.payload.description];
        const fields = searchScope === "name" ? names : searchScope === "engine" ? engines : searchScope === "gm" ? gm : searchScope === "tags" ? tags : [...names, ...engines, ...gm, ...tags];
        return (
          (dossierActive && dossierMetadata.some(id => containsFolder(id, a.folderId))) ||
          fields
            .join(" ")
            .toLowerCase()
            .includes(q) ||
          (searchScope === "all" && !!a.system && results.some((r) => r.recordId === a.system!.recordId))
        );
      }
      return true;
    })
    .sort((a, b) => {
      if (queryImage || text) {
        const rank = (x: Asset) => {
          if (x.file) {
            const i = assetMatches.findIndex(
              (m) =>
                m.hash === (x.previewHash || x.file!.split(".")[0]) ||
                !!m.hits?.some((h) => h.id === x.id),
            );
            return i < 0 ? 0 : 100 - i;
          }
          const r = results.find((r) => r.recordId === x.system?.recordId);
          return (r?.score || 0) + (r?.screenId === x.screen?.id ? 1 : 0);
        };
        const delta = rank(b) - rank(a);
        if (delta) return delta;
      }
      const av = a[sort] || "",
        bv = b[sort] || "";
      return (
        (typeof av === "number"
          ? av - Number(bv)
          : String(av).localeCompare(String(bv), "zh-CN", { numeric: true })) *
        (desc ? -1 : 1)
      );
    });
  const assetSimilarity=(a:import('./dossier').DossierEntity)=>!queryImage?undefined:assetMatches.find(m=>m.hash===(a.previewHash||a.file?.split('.')[0])||m.hits?.some(h=>h.id===a.id))?.similarities||results.find(r=>r.recordId===a.system?.recordId&&'sys_'+r.imageId===a.id)?.match?.similarities;
  const canSimilaritySort=assets.some(a=>similarityScore(assetSimilarity(a))!==undefined);
  const dossierRestricted = !!(queryImage || type || tag || rating || status || commentFilter || extension || minSize || advanced.conditions?.length);
  const availableFolderAssets=queryImage?assets.filter(a=>!a.deleted&&!hiddenByFolder(a.folderId)&&(!!a.file||!!a.url)):[];
  const dossierRows = dossierActive ? (queryImage?buildImageSearchRows({folders,matchedAssets:filtered,availableAssets:availableFolderAssets}):buildDossierRows({
    folders, assets: filtered, folder,
    filtered: !!text.trim() || dossierRestricted,
    metadataMatches: dossierRestricted ? [] : dossierMetadata,
  })).sort((a, b) => {
    if(dossierSort)return compareDossierRows(a,b,dossierSort,assetSimilarity);
    if (text || queryImage) {
      const rank = (r: typeof a) => r.assets.length ? filtered.findIndex(asset => asset.id === r.assets[0].id) : Number.MAX_SAFE_INTEGER;
      const delta = rank(a) - rank(b);
      if (delta) return delta;
    }
    const value = (r: typeof a) => sort === "name" ? r.name : r.folder?.[sort] || "";
    const av = value(a), bv = value(b);
    return (typeof av === "number" ? av - Number(bv) : String(av).localeCompare(String(bv), "zh-CN", { numeric: true })) * (desc ? -1 : 1);
  }).map(r => ({ ...r, assets: (dossierSort?.id==='similarity'?[...r.assets].sort((a,b)=>compareValues(r.matchedAssetIds&&!r.matchedAssetIds.includes(a.id)?undefined:similarityScore(assetSimilarity(a)),r.matchedAssetIds&&!r.matchedAssetIds.includes(b.id)?undefined:similarityScore(assetSimilarity(b)),dossierSort.desc)):r.assets).map(a => {
    const names: string[] = [];
    let parent = a.folderId;
    const seen = new Set<string>();
    while (parent && !seen.has(parent)) {
      seen.add(parent);
      const f = folders.find(f => f.id === parent);
      if (!f) break;
      names.unshift(f.name);
      parent = f.folderId;
    }
    return { ...a, sourcePath: names.join(" / ") };
  }) })) : [];
  const selectDossierAsset = (asset: DossierEntity, additive: boolean, range: boolean) => {
    if (range && selected.length) {
      const from = filtered.findIndex(a => a.id === selected[selected.length - 1]);
      const to = filtered.findIndex(a => a.id === asset.id);
      if (from >= 0 && to >= 0) setSelected([...new Set([...selected, ...filtered.slice(Math.min(from, to), Math.max(from, to) + 1).map(a => a.id)])]);
      else setSelected([asset.id]);
    } else setSelected(additive ? selected.includes(asset.id) ? selected.filter(id => id !== asset.id) : [...selected, asset.id] : [asset.id]);
    setRight(true);
  };
  useEffect(
    () => setLimit(120),
    [folder, text, queryImage, type, tag, rating, status, searchScope],
  );
  const selectFolder = (id: string) => {
    setFolder(id);
    treeAnchor.current = id;
    setTreeSelection(id ? [id] : []);
    setSelected([]);
    setText("");
    setQueryImage("");
    setMenu("");
  };
  const editAsset = (a: Asset) => {
    const { url, system, screen, heads, conflict, ...p } = a;
    setEditing(p);
  };
  const changeSelected = async (patch: Partial<Entity>) => {
    for (const id of selected) {
      const a = assets.find((a) => a.id === id);
      if (a) {
        const { url, system, screen, heads, conflict, ...p } = a;
        await save({ ...p, ...patch });
      }
    }
  };
  const pick = async () => {
    await api.catalogImport({ folderId: folder === "trash" ? "" : folder });
    await refresh();
  };
  const pickDirectory = async () => {
    const target = folder === "trash" ? "" : folder;
    try {
      const imported = await api.catalogImport({ folderId: target, directory: true, imagesOnly: true });
      if (imported?.length) {
        selectFolder(target);
        tell(`已导入 ${imported.length} 张图片，保留原文件名和子文件夹结构`);
      }
    } finally { await refresh(); }
  };
  const uploadFiles = async (files: File[], targetFolder: string, preserveContext = false) => {
    if (!files.length || uploadLock.current || busy || disabled) return;
    if (targetFolder === "trash") return tell("请先选择要上传到的文件夹");
    uploadLock.current = true;
    await run(async () => {
      try {
        if(api.upload)await api.upload(files, targetFolder);
        else for(let i=0;i<files.length;i++){
          const file=files[i];
          if(file.size>128*1024*1024)throw Error('拖入文件超过 128 MB，请使用导入按钮选择原文件');
          const base64=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(Error('无法读取文件'));reader.readAsDataURL(file);});
          await api.importBytes({name:file.name,base64,folderId:targetFolder,done:i,total:files.length});
        }
        if (!preserveContext) selectFolder(targetFolder);
        tell(`已上传 ${files.length} 个文件`);
      } finally {
        await refresh();
      }
    });
    uploadLock.current = false;
  };
  const searchDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!disabled && !editing && e.dataTransfer.files[0]) loadImage(e.dataTransfer.files[0]);
  };
  const createEntry = (type: "group" | "system" | "project") => {
    let parent = allFolderMap.get(folder);
    const visited = new Set<string>();
    while (parent && (parent.system || parent.folderType === "project") && !visited.has(parent.id)) {
      visited.add(parent.id);
      parent = allFolderMap.get(parent.folderId || "");
    }
    if (parent && visited.has(parent.id)) parent = undefined;
    setEditing({
      id: crypto.randomUUID(),
      kind: type === "system" ? "system" : "folder",
      ...(type !== "system" ? { folderType: type } : {}),
      name: "",
      folderId: parent?.id || "",
    });
  };
  const creatingFolder = editing?.kind === "folder" && !rows.some(r => r.recordId === editing.id);
  const creatingSystem = editing?.kind === "system";
  const creationTitle = creatingSystem ? "新建系统" : creatingFolder
    ? editing.folderType === "project" ? "新建工程" : "新建组"
    : "";
  const exportSelected = async () => {
    if (!selected.length && !folder) return tell("请先选择素材或文件夹");
    const r = await api.catalogExport({
      ids: selected.length ? selected : [folder],
    });
    if (r) tell(`已导出 ${r.count} 个素材：${r.path}`);
  };
  const folderCommit=(id:string)=>{
    const target=allFolderMap.get(id);if(!target)throw Error('文件夹已不存在');
    const record=target.system||rows.find(r=>r.recordId===id);if(!record)throw Error('文件夹已不存在');
    const payload=structuredClone(record.payload),parents=[...record.heads],project=lib.manifest.id,serverProject=api.projectId;
    const parent=allFolderMap.get(target.folderId||''),destination=parent?.folderId||'';
    const parentRecord=parent?.system||rows.find(r=>r.recordId===parent?.id),parentHeads=[...(parentRecord?.heads||[])];
    return async(action:'rename'|'delete'|'restore'|'moveUp',name?:string)=>{
      if(dossierProject.current!==project||api.projectId!==serverProject)throw Error('项目已切换，请返回原项目重试');
      if(action==='restore'&&payload.folderId&&hiddenByFolder(payload.folderId))throw Error('请先恢复上级文件夹');
      if(action==='moveUp'){
        if(target.system||!target.folderId||!parent)throw Error('该文件夹已在最顶层，无法继续上移');
        const fresh=await api.catalogList();const byId=new Map<string,any>(fresh.records.map((r:any)=>[r.recordId,r]));
        if(!parent.system){const current=byId.get(parent.id);if(!current||current.payload.deleted||JSON.stringify([...current.heads].sort())!==JSON.stringify([...parentHeads].sort()))throw Error('上级文件夹已被修改，请关闭窗口后重试');}
        const seen=new Set<string>();let cursor=destination;
        while(cursor){if(seen.has(cursor)||cursor===id)throw Error('文件夹层级无效');seen.add(cursor);const ancestor=byId.get(cursor);if(!ancestor){if(allFolderMap.get(cursor)?.system)break;throw Error('目标文件夹已不存在');}if(ancestor.payload.deleted)throw Error('目标文件夹已删除，请先恢复');cursor=ancestor.payload.folderId||'';}
        if(dossierProject.current!==project||api.projectId!==serverProject)throw Error('项目已切换，请返回原项目重试');
      }
      const next=action==='rename'?{...payload,name}:action==='moveUp'?{...payload,folderId:destination}:{...payload,deleted:action==='delete'};
      const result = target.system ? await api.save({payload:next,parents}) : await api.catalogSave({payload:next,parents});
      if(action==='delete'&&(folder===id||containsFolder(id,folder)))selectFolder(target.folderId||'');
      if(action==='moveUp')setExpanded(v=>[...new Set([...v,destination])]);
      await refresh();
      tell(result?.cleanupPending ? '文件夹已保存，部分旧副本暂未清理' :
        action==='moveUp'?'文件夹已上移一层级':action==='rename'?'文件夹已重命名':
        action==='delete'?'文件夹已删除，可从已删除文件夹恢复':'文件夹及其内容已恢复');
    };
  };
  const prepareFolderMove = (ids: string[]): FolderMoveAction | undefined => {
    const roots = ids.filter(id => !ids.some(other => other !== id && containsFolder(other, id)));
    const byId = new Map(rows.map(row => [row.recordId, row]));
    const requested = roots.map(id => byId.get(id));
    if (requested.some(row => !row || row.payload.deleted || row.payload.kind !== "folder")) return;
    const sources = requested.filter((row): row is Row => Boolean(row));
    const project = lib.manifest.id, serverProject = api.projectId;
    const sameProject = () => dossierProject.current === project && api.projectId === serverProject;
    const pathFor = (id: string, lookup: Map<string, Entity>) => {
      const parts: string[] = [];
      const visited = new Set<string>();
      while (id) {
        const node = lookup.get(id);
        if (!node || node.deleted || visited.has(id)) return null;
        visited.add(id);
        parts.unshift(node.name);
        id = node.folderId || "";
      }
      return parts.join(" / ");
    };
    const includeTarget = (id: string) =>
      sources.some(row => (row.payload.folderId || "") !== id) &&
      !roots.some(source => containsFolder(source, id));
    const destinations = [
      ...(includeTarget("") ? [{ id: "", path: lib.manifest.name + "（根目录）" }] : []),
      ...folders.filter(candidate => !candidate.system && includeTarget(candidate.id))
        .flatMap(candidate => {
          const path = pathFor(candidate.id, allFolderMap);
          return path === null ? [] : [{ id: candidate.id, path }];
        })
        .sort((a, b) => compareFolderNames(a.path, b.path)),
    ];
    return {
      count: sources.length,
      destinations,
      async apply(target) {
        if (!sameProject()) throw Error("资料库已切换，请重新选择");
        if (!destinations.some(destination => destination.id === target)) throw Error("请选择有效的目标文件夹");
        setBusy(true);
        let saved = 0;
        let cleanupPending = false;
        try {
          const fresh = await api.catalogList();
          const live = new Map<string, Row>(fresh.records.map((row: Row) => [row.recordId, row]));
          const freshFolders = [...folders.filter(node => node.system),
            ...[...live.values()].map(row => row.payload).filter(node => node.kind === "folder")];
          if (pathFor(target, new Map(freshFolders.map(node => [node.id, node]))) === null) {
            throw Error("目标文件夹已移动或删除，请重新选择");
          }
          const freshContains = makeFolderContains(freshFolders);
          if (roots.some(id => freshContains(id, target))) throw Error("不能移动到自身或子文件夹");
          const pending = sources.flatMap(before => {
            const current = live.get(before.recordId);
            if (!current || current.payload.deleted || current.payload.kind !== "folder") throw Error("选中的文件夹已删除，请重新选择");
            if ((current.payload.folderId || "") === target) return [];
            if (JSON.stringify([...current.heads].sort()) !== JSON.stringify([...before.heads].sort())) {
              throw Error(`“${current.payload.name}”已被修改，请刷新后重新选择`);
            }
            return [current];
          });
          for (const source of pending) {
            if (!sameProject()) throw Error("资料库已切换，请重新选择");
            const result = await api.catalogSave({payload:{...source.payload,folderId:target},parents:source.heads});
            if (result?.cleanupPending) cleanupPending = true;
            saved++;
          }
          if (target) setExpanded(current=>[...new Set([...current,target])]);
          setTreeSelection([]);
          treeAnchor.current = "";
          tell(`已移动 ${sources.length} 个文件夹${cleanupPending ? "，部分旧副本暂未清理" : ""}`);
        } catch (error) {
          if (saved) throw Error(`已移动 ${saved} 个文件夹，其余请重试。 ${(error as Error).message}`);
          throw error;
        } finally {
          if (sameProject()) await refresh();
          setBusy(false);
        }
      },
    };
  };
  const openFolderMenu=(e:React.MouseEvent,id:string)=>{
    e.preventDefault();e.stopPropagation();
    if (busy) return;
    const target=allFolderMap.get(id);
    if (!target) return;
    const openLocalFolder = !target.system && lib.manifest.mediaLayout === "system-project" &&
      typeof api.catalogOpenFolder === "function"
      ? () => { void run(() => api.catalogOpenFolder({id, project:lib.manifest.id})); }
      : undefined;
    if (folderReadOnly && !openLocalFolder) return;
    const ids = folderReadOnly ? [id] : treeSelection.includes(id) ? treeSelection : [id];
    if (!treeSelection.includes(id)) {
      setTreeSelection(ids);
      treeAnchor.current = id;
    }
    const apply=folderCommit(id);
    const parent=allFolderMap.get(target.folderId||'');
    setFolderMenu({id,name:target.name,canMoveUp:!!parent&&!target.system,moveUpDestination:allFolderMap.get(parent?.folderId||'')?.name||lib.manifest.name,x:e.clientX,y:e.clientY,childCount:folders.filter(f=>f.id!==id&&containsFolder(id,f.id)).length,assetCount:assets.filter(a=>!a.deleted&&containsFolder(id,a.folderId)).length,apply,selectionCount:ids.length,move:prepareFolderMove(ids),openLocalFolder});
  };
  const moveFolder = async (id: string, target: string) => {
    if (folderReadOnly || busy) return;
    const source = folders.find(f=>f.id===id);
    if (!source || source.system || source.folderId === target || (!source.folderId && !target)) return;
    if (target === id || containsFolder(id,target)) return tell("文件夹不能移动到自身或子文件夹");
    if (target && folders.find(f=>f.id===target)?.system) return tell("暂不支持移动到旧版游戏系统中");
    const destination = folders.find(f=>f.id===target)?.name || lib.manifest.name;
    if (!window.confirm(`将“${source.name}”移动到“${destination}”下？`)) return;
    if (!window.confirm(`再次确认移动：${source.name} → ${destination}。子文件夹和素材将一起移动，并调整磁盘目录。`)) return;
    const record = rows.find(r=>r.recordId===id);
    if (!record) return;
    await run(async()=>{await save({...record.payload,folderId:target},record.heads);await refresh();setExpanded(v=>[...new Set([...v,target])]);tell("文件夹移动成功");});
  };
  const dropFolder = (e: React.DragEvent, target: string) => {
    const id=e.dataTransfer.getData("application/x-quick-folder");
    if (!id) return false;
    e.preventDefault();e.stopPropagation();void moveFolder(id,target);return true;
  };
  const visibleTree = useMemo(() => {
  const treeChildren = new Map<string, Entity[]>();
  for (const node of folders) {
    const parent = node.folderId || "";
    const children = treeChildren.get(parent) || [];
    children.push(node);
    treeChildren.set(parent, children);
  }
  const visible: { folder: Entity; depth: number }[] = [];
  const collectTree = (parent = "", depth = 0, seen = new Set<string>()) => {
    const children = treeChildren.get(parent) || [];
    children.sort((a, b) => compareFolderNames(a.name, b.name));
    for (const node of children.slice(0, folderLimit)) {
      if (seen.has(node.id)) continue;
      visible.push({ folder: node, depth });
      if (expanded.includes(node.id)) collectTree(node.id, depth + 1, new Set([...seen, node.id]));
    }
  };
  if (left) collectTree();
    return visible;
  }, [folders, folderLimit, expanded, left]);
  const selectTreeFolder = (id: string, range: boolean) => {
    if (range) {
      const start = visibleTree.findIndex(row=>row.folder.id === treeAnchor.current);
      const end = visibleTree.findIndex(row=>row.folder.id === id);
      if (start >= 0 && end >= 0) {
        setTreeSelection(visibleTree.slice(Math.min(start,end),Math.max(start,end)+1).map(row=>row.folder.id));
        return;
      }
    }
    selectFolder(id);
  };
  const tree = visibleTree.map(({ folder: f, depth }) => (
    <div
      key={f.id}
      className={"seek-tree-row " + (treeSelection.includes(f.id) || folder === f.id ? "chosen" : "")}
      onContextMenu={e=>openFolderMenu(e,f.id)}
      draggable={!folderReadOnly && !busy && !f.system}
      onDragStart={e=>{e.stopPropagation();e.dataTransfer.setData("application/x-quick-folder",f.id);e.dataTransfer.effectAllowed="move";}}
      onDragOver={(e) => {e.preventDefault();e.dataTransfer.dropEffect="move";}}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if(dropFolder(e,f.id))return;
        const ids = e.dataTransfer.getData("application/x-quick-assets");
        if (ids) run(() => moveAssets(JSON.parse(ids), f.id));
        else uploadFiles([...e.dataTransfer.files], f.id);
      }}
      style={{ paddingLeft: 12 + depth * 14 }}
    >
      <button
        title={"展开 " + f.name}
        onClick={() =>
          setExpanded(
            expanded.includes(f.id)
              ? expanded.filter((x) => x !== f.id)
              : [...expanded, f.id],
          )
        }
      >
        <ChevronRight
          size={11}
          style={{
            transform: expanded.includes(f.id) ? "rotate(90deg)" : "",
          }}
        />
      </button>
      <button aria-pressed={treeSelection.includes(f.id)} onClick={event => selectTreeFolder(f.id, event.shiftKey)}>
        <Folder size={14} />
        <span>{f.name}</span>
      </button>
    </div>
  ));
  const assetFilterFields = (<>
                <input
                  placeholder="文件格式，如 png"
                  value={extension}
                  onChange={(e) => setExtension(e.target.value)}
                />
                <input
                  type="number"
                  min="0"
                  placeholder="最小大小 MB"
                  value={minSize}
                  onChange={(e) => setMinSize(e.target.value)}
                />
                <select
                  aria-label="素材类型"
                  value={type}
                  onChange={(e) => setType(e.target.value)}
                >
                  {[
                    ["", "全部类型"],
                    ["image", "图片"],
                    ["video", "视频"],
                    ["audio", "音频"],
                    ["attachment", "附件"],
                  ].map(([v, n]) => (
                    <option key={v} value={v}>
                      {n}
                    </option>
                  ))}
                </select>
                <input
                  placeholder="标签包含"
                  value={tag}
                  onChange={(e) => setTag(e.target.value)}
                />
                <select
                  aria-label="最低评分"
                  value={rating}
                  onChange={(e) => setRating(Number(e.target.value))}
                >
                  {[0, 1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n ? `${n} 星及以上` : "全部评分"}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="状态"
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                >
                  {[
                    "",
                    ...(api.statuses || [
                      "未标记",
                      "待制作",
                      "制作中",
                      "待审核",
                      "已完成",
                    ]),
                  ].map((n: string) => (
                    <option key={n} value={n}>
                      {n || "全部状态"}
                    </option>
                  ))}
                </select>
                <input
                  placeholder="评论包含"
                  value={commentFilter}
                  onChange={(e) => setCommentFilter(e.target.value)}
                />
                <button
                  onClick={() => {
                    setType("");
                    setTag("");
                    setRating(0);
                    setStatus("");
                    setCommentFilter("");
                    setExtension("");
                    setMinSize("");
                    setAdvanced({ mode: "all", conditions: [] });
                  }}
                >
                  重置
                </button>
  </>);
  const assetFiltersActive = Boolean(type || tag || rating || status || commentFilter || extension || minSize ||
    advanced.conditions?.length || advanced.color);
  return (
    <div
      className="seek-shell"
      data-tree={left ? "open" : "closed"}
      data-details={right ? "open" : "closed"}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
      }}
    >
      {folderMenu&&<FolderActions key={folderMenu.id} context={folderMenu} close={()=>setFolderMenu(null)} readOnly={folderReadOnly||busy}/>}
      {workspaceMenu&&createPortal(
        <div className="folder-context-shade" onClick={()=>setWorkspaceMenu(null)} onContextMenu={e=>{e.preventDefault();setWorkspaceMenu(null);}}>
          <div role="menu" aria-label="当前目录操作" className="folder-context-menu" style={{left:Math.max(4,Math.min(workspaceMenu.x,window.innerWidth-190)),top:Math.max(4,Math.min(workspaceMenu.y,window.innerHeight-112))}} onClick={e=>e.stopPropagation()}>
            <button role="menuitem" disabled={folderReadOnly||busy} onClick={()=>{setWorkspaceMenu(null);onEdit(null);}}>新建游戏系统</button>
            {folderData&&!folderData.system&&<button role="menuitem" disabled={folderReadOnly||busy} onClick={()=>{setWorkspaceMenu(null);setEditing({...folderData});}}>编辑当前文件夹</button>}
          </div>
        </div>,document.body)}
      {imageTrash&&<FolderTrash kind="images" items={imageTrashEntries} restore={async id=>{const asset=assets.find(a=>a.id===id);if(!asset)throw Error('图片已不存在，请刷新');await beginImageToggle(asset,false)();}} openFolder={()=>api.catalogImageTrashOpen()} close={()=>setImageTrash(false)} readOnly={folderReadOnly||busy}/>}
      {folderTrash&&<FolderTrash items={allFolders.filter(f=>f.deleted).map(f=>({id:f.id,name:f.name}))} restore={id=>folderCommit(id)('restore')} close={()=>setFolderTrash(false)} readOnly={folderReadOnly||busy}/>}
      <header className="seek-top">
        {!left && <button className="seek-tree-expand" title="展开文件夹栏" aria-label="展开文件夹栏" onClick={()=>setLeft(true)}><PanelLeft size={17}/></button>}
        <div className="seek-breadcrumbs">
          {api.brand && <small title={api.brand}>{api.brand}</small>}
          <button onClick={onLibrary} title={lib.manifest.name}>
            <Database size={17} />
            <span>{lib.manifest.name}</span>
            <ChevronRight size={13} />
          </button>
          <span className="seek-current-folder" title={folder === "trash" ? "回收站" : folders.find((f) => f.id === folder)?.name || "全部素材"}>
            {folder === "trash"
              ? "回收站"
              : folders.find((f) => f.id === folder)?.name || "全部素材"}
          </span>
        </div>
        <div className="seek-toolbar" role="toolbar" aria-label="素材工具栏">
          <div className="seek-view-tools">
            <button
              type="button"
              popoverTarget="seek-layout-menu"
              onClick={event => {
                setMenu("");
                const trigger = event.currentTarget.getBoundingClientRect();
                const dropdown = document.getElementById("seek-layout-menu");
                if (dropdown) {
                  dropdown.style.left = trigger.left + "px";
                  dropdown.style.top = trigger.bottom + 4 + "px";
                }
              }}
            >
              <LayoutGrid size={14} />
              布局
              <ChevronDown size={13} />
            </button>
            <div id="seek-layout-menu" popover="auto" className="seek-create-menu seek-layout-menu" aria-label="布局选项">
              {([["grid", "卡片"], ["table", "表格"], ["dossier", "资料表"]] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={view === value}
                  className={view === value ? "chosen" : ""}
                  onClick={event => {
                    setView(value);
                    event.currentTarget.parentElement?.hidePopover();
                  }}
                >
                  {label}
                </button>
              ))}
              {!dossierActive && (
                <div className="seek-layout-settings">
                  <label>
                    填充
                    <select value={fit} onChange={(e) => setFit(e.target.value)}>
                      <option value="contain">适应</option>
                      <option value="cover">填充</option>
                    </select>
                  </label>
                  <label>
                    比例
                    <select
                      value={ratio}
                      onChange={(e) => setRatio(e.target.value)}
                    >
                      {["16/9", "1/1", "9/16"].map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    尺寸
                    <select
                      value={cardSize}
                      onChange={(e) => setCardSize(e.target.value)}
                    >
                      {["S", "M", "L"].map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={showExt}
                      onChange={(e) => setShowExt(e.target.checked)}
                    />
                    扩展名标识
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={flat}
                      onChange={(e) => setFlat(e.target.checked)}
                    />
                    平铺全部文件
                  </label>
                  <details>
                    <summary>显示字段</summary>
                    {["名称", "文件大小", "状态", "描述", "评分", "标签"].map((f) => (
                      <label key={f}>
                        <input
                          type="checkbox"
                          checked={fields.includes(f)}
                          onChange={(e) =>
                            setFields(
                              e.target.checked
                                ? [...fields, f]
                                : fields.filter((x) => x !== f),
                            )
                          }
                        />
                        {f}
                      </label>
                    ))}
                  </details>
                </div>
              )}
            </div>
            {[
              ["排序", ArrowDownUp],
              ["筛选", Filter],
            ].filter(() => !dossierActive).map(([label, Icon]: any) => (
              <button
                key={label}
                title={label}
                aria-label={label}
                aria-expanded={menu === label}
                className={menu === label ? "chosen" : ""}
                onClick={() => setMenu(menu === label ? "" : label)}
              >
                <Icon size={14} />
                <span>{label}</span>
              </button>
            ))}
          </div>
          <div className="seek-search" onDragOver={e => e.preventDefault()} onDrop={searchDrop}>
            <select aria-label="搜索范围" value={searchScope} onChange={e => {
              const scope = e.target.value;
              setSearchScope(scope);
              if (scope === "image") {
                setText("");
                screenshotInput.current?.click();
              } else {
                setQueryImage("");
              }
            }}>
              <option value="all">全部字段</option>
              <option value="name">名称 / 别名</option>
              <option value="engine">工程名</option>
              <option value="gm">GM 指令</option>
              <option value="tags">标签 / 说明</option>
              <option value="image">截图搜索</option>
            </select>
            <Search size={15} />
            <input
              id="seek-search"
              aria-label="搜索素材"
              placeholder={searchScope === "image" ? "Ctrl + V 粘贴或拖入截图搜索" : searchScope === "all" ? "搜索名称、工程名、GM… · Ctrl + V 粘贴截图搜索" : `搜索${searchScope === "engine" ? "工程名" : searchScope === "gm" ? "GM 名称、用途或指令" : searchScope === "name" ? "名称或别名" : "标签或说明"}…`}
              value={text}
              onChange={(e) => {
                if (searchScope === "image") { setSearchScope("all"); setQueryImage(""); }
                setText(e.target.value);
              }}
            />
            {text && (
              <button title="清空文字" onClick={() => setText("")}>
                <X size={13} />
              </button>
            )}
          </div>
          <div className="seek-file-tools">
            <input hidden type="file" accept="image/*" ref={screenshotInput}
              onChange={e=>{if(e.target.files?.[0])loadImage(e.target.files[0]);e.target.value="";}} />
            <button title="刷新" onClick={() => run(() => refresh(true))}>
              <RefreshCw size={16} />
            </button>
          </div>
        </div>
        <div className="seek-top-actions" role="group" aria-label="任务与设置">
          <button title="已删除图片" aria-label="已删除图片" onClick={()=>void openImageTrash()}><Trash2 size={17}/></button>
          <TaskIndicator project={api.projectId || lib.manifest.id} open={() => api.team ? api.teamTasks() : window.dispatchEvent(new Event("quick-tasks-open"))} />
          {onMcp && <button title="本机 MCP" aria-label="本机 MCP" onClick={onMcp}>MCP</button>}
          <button title="设置" aria-label="设置" onClick={onSettings}><Settings2 size={18}/></button>
        </div>
        <button className="seek-details-toggle" title="切换详情栏" onClick={() => setRight(!right)}>
          <PanelRight size={17} />
        </button>
      </header>
      {left && (
        <aside className="seek-tree" onContextMenu={e=>{if((e.target as HTMLElement).closest(".seek-tree-row"))return;e.preventDefault();e.stopPropagation();setWorkspaceMenu({x:e.clientX,y:e.clientY});}}>
          <div className="seek-label">
            <span>文件列表</span>
            <button title="已删除文件夹" onClick={()=>setFolderTrash(true)}><Trash2 size={14}/></button>
            <button title="收起文件夹栏" onClick={()=>setLeft(false)}><PanelLeft size={15}/></button>
            <button type="button" title="新建" aria-label="新建" popoverTarget="seek-create-menu"
              disabled={busy || folderReadOnly}
              onClick={event => {
                const rect = event.currentTarget.getBoundingClientRect();
                const menu = document.getElementById("seek-create-menu");
                if (menu) { menu.style.left = rect.left + "px"; menu.style.top = rect.bottom + 4 + "px"; }
              }}><FolderPlus size={15} /></button>
            <div id="seek-create-menu" popover="auto" className="seek-create-menu" aria-label="新建类型">
              {([["group","新建组"],["system","新建系统"],["project","新建工程"]] as const).map(([type,label]) => (
                <button key={type} type="button" onClick={event => {
                  event.currentTarget.parentElement?.hidePopover();
                  createEntry(type);
                }}>{label}</button>
              ))}
            </div>
          </div>
          <button
            className={"seek-root " + (!folder ? "chosen" : "")}
            onDragOver={e=>e.preventDefault()}
            onDrop={e=>{dropFolder(e,"");}}
            title="可将文件夹拖到这里移到根目录"
            onClick={() => selectFolder("")}
          >
            <Folder size={15} />
            {lib.manifest.name}
          </button>
          <div className="seek-tree-scroll" onKeyDown={event=>{
            if (event.key === "Escape" && treeSelection.length > 1) setTreeSelection(folder ? [folder] : []);
          }}>
            {tree}
            {folders.length > folderLimit && (
              <button onClick={() => setFolderLimit(folderLimit + 200)}>
                显示更多文件夹
              </button>
            )}
          </div>
          {showSidebarCollectionsAndSharing && <>
          <section>
            <div className="seek-label">
              智能文件夹
              <button
                title="保存当前筛选为智能文件夹"
                onClick={() =>
                  setEditing({
                    id: crypto.randomUUID(),
                    kind: "collection",
                    name: "",
                    filter: {
                      type,
                      tag,
                      rating,
                      status,
                      commentFilter,
                      extension,
                      minSize,
                      ...advanced,
                    },
                  })
                }
              >
                <Plus size={14} />
              </button>
            </div>
            {collections.map((r) => (
              <button
                key={r.recordId}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setEditing(r.payload);
                }}
                onClick={() => {
                  selectFolder("");
                  setFlat(true);
                  setAdvanced({
                    mode: r.payload.filter.mode || "all",
                    conditions: r.payload.filter.conditions || [],
                    color: r.payload.filter.color || "",
                  });
                  setType(r.payload.filter.type);
                  setTag(r.payload.filter.tag);
                  setRating(r.payload.filter.rating);
                  setStatus(r.payload.filter.status);
                  setCommentFilter(r.payload.filter.commentFilter || "");
                  setExtension(r.payload.filter.extension || "");
                  setMinSize(r.payload.filter.minSize || "");
                }}
              >
                <Filter size={14} />
                {r.payload.name}
              </button>
            ))}
            {!collections.length && <small>保存筛选条件，自动归集素材</small>}
          </section>
          <section>
            <div className="seek-label">分享</div>
            <button
              onClick={() => (api.team ? api.shareList() : run(exportSelected))}
            >
              <Share2 size={14} />
              {api.team ? "所有分享链接" : "导出离线资料包"}
            </button>
            <small>
              {api.team ? "密码 · 有效期 · 访问权限" : "权限由 ArtHub 管理"}
            </small>
          </section>
          </>}
        </aside>
      )}
      <main className="seek-work">
        {menu && menu !== "操作" && !(dossierActive && (menu === "排序" || menu === "筛选")) && (
          <div className="seek-options">
            {menu === "排序" && !dossierActive && (
              <>
                <select value={sort} onChange={(e) => setSort(e.target.value)}>
                  {[
                    ["name", "名称"],
                    ["createdAt", "创建时间"],
                    ["size", "文件大小"],
                    ["type", "类型"],
                    ["rating", "评分"],
                  ].map(([v, n]) => (
                    <option key={v} value={v}>
                      {n}
                    </option>
                  ))}
                </select>
                <label>
                  <input
                    type="checkbox"
                    checked={desc}
                    onChange={(e) => setDesc(e.target.checked)}
                  />
                  降序
                </label>
              </>
            )}
            {menu === "筛选" && !dossierActive && assetFilterFields}
          </div>
        )}
        {menu === "筛选" && !dossierActive && (
          <AdvancedFilter value={advanced} onChange={setAdvanced} />
        )}
        <div className="seek-query" onDragOver={e => e.preventDefault()} onDrop={searchDrop}>
          {queryImage ? (
            <>
              <img src={queryImage} />
              <span>截图相似候选 · 按命中界面排序</span>
              <button onClick={onCrop}>裁剪</button>
              <button onClick={() => setQueryImage("")}>移除</button>
            </>
          ) : null}
          {searching && <span>正在搜索…</span>}
          {error && <span className="seek-warning">{error}
            {/模型|索引/.test(error) && <span className="seek-model-guide"> · <button className="seek-text-link" onClick={() => api.team ? api.chooseModels() : onSettings()}>前往配置模型 →</button><small>下载模型后，加载并建立索引即可开始图搜</small></span>}
          </span>}
          {busy && <span>正在处理…</span>}
        </div>
        {warnings.length > 0 && (
          <div className="seek-warning">{warnings.join("；")}</div>
        )}
        <div className={"seek-content" + (uploadHover ? " upload-hover" : "")}
          onDragEnter={e => {
            if (!e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            e.stopPropagation();
            dragDepth.current++;
            if (!busy && !disabled && !editing && folder !== "trash") setUploadHover(true);
          }}
          onDragOver={e => {
            if (!e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = busy || disabled || editing || folder === "trash" ? "none" : "copy";
          }}
          onDragLeave={e => {
            e.stopPropagation();
            dragDepth.current = Math.max(0, dragDepth.current - 1);
            if (!dragDepth.current) setUploadHover(false);
          }}
          onDrop={e => {
            e.preventDefault();
            e.stopPropagation();
            dragDepth.current = 0;
            setUploadHover(false);
            if (!editing) uploadFiles([...e.dataTransfer.files], folder);
          }}
        >
          {uploadHover && <div className="seek-upload-hint" role="status"><Upload size={26}/><strong>松开鼠标上传到当前文件夹</strong><span>支持多张图片、视频、音频和附件</span></div>}
          <div className="seek-section-title"
            onContextMenu={e=>{e.preventDefault();e.stopPropagation();setWorkspaceMenu({x:e.clientX,y:e.clientY});}}>
            {folder === "trash" ? "回收站" : queryImage ? "命中素材" : "文件"} · {filtered.length}
            <div className="spacer" />
            {selected.length > 0 && (
              <>
                <span>已选中 {selected.length} 项</span>
                <button onClick={() => setMenu(menu === "操作" ? "" : "操作")}>
                  批量操作
                </button>
              </>
            )}
            {folder === "trash" && (
              <button onClick={onTrash}>已删除的游戏系统</button>
            )}
            {systemAtFolder && (
              <>
                <button onClick={() => onEdit(systemAtFolder)}>编辑系统</button>
                <button onClick={() => onHistory(systemAtFolder)}>
                  系统历史 / 冲突
                </button>
              </>
            )}
          </div>
          {menu === "操作" && (
            <div className="seek-options">
              <button
                onClick={() =>
                  run(() => changeSelected({ deleted: folder !== "trash" }))
                }
              >
                {folder === "trash" ? "恢复" : "移入回收站"}
              </button>
              <select
                aria-label="移动到文件夹"
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value)
                    run(() =>
                      changeSelected({
                        folderId:
                          e.target.value === "root" ? "" : e.target.value,
                      }),
                    );
                }}
              >
                <option value="">移动到…</option>
                <option value="root">资料库根目录</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
              <button
                onClick={() =>
                  run(() =>
                    api.team
                      ? api.offlineExport({ ids: selected })
                      : exportSelected(),
                  )
                }
              >
                导出所选
              </button>
              <button
                onClick={() =>
                  run(async () => {
                    for (const id of selected) {
                      const a = assets.find((a) => a.id === id);
                      if (a?.file) {
                        const { url, system, screen, heads, conflict, ...p } =
                          a;
                        await save({
                          ...p,
                          id: crypto.randomUUID(),
                          name: "副本-" + p.name,
                        });
                      } else tell("系统效果图请在系统编辑器中添加副本");
                    }
                  })
                }
              >
                复制素材
              </button>
              <button onClick={() => setRename(true)}>批量重命名</button>
              {selected.filter(
                (id) => assets.find((a) => a.id === id)?.type === "image",
              ).length > 1 && (
                <button onClick={() => setSequence(true)}>序列播放</button>
              )}
              <button onClick={() => setSelected(filtered.map((a) => a.id))}>
                全选当前结果
              </button>
              <button onClick={() => setSelected([])}>取消选择</button>
            </div>
          )}
          {dossierActive ? <DossierTable key={lib.manifest.id}
            imageSearch={!!queryImage} sorting={dossierSort} onSortingChange={setDossierSort} canSimilaritySort={canSimilaritySort}
            assetFiltersActive={assetFiltersActive}
            assetFilters={<>{assetFilterFields}<AdvancedFilter value={advanced} onChange={setAdvanced} /></>}
            layoutKey={lib.manifest.id} rows={dossierRows} selected={selected} readOnly={folderReadOnly} duplicateProjects={duplicateProjects}
            scope={JSON.stringify([lib.manifest.id, folder, text, queryImage, type, tag, rating, status, commentFilter, extension, minSize, advanced])}
            onEnter={selectFolder}
            onPasteImages={(files, id)=>void uploadFiles(files,id,true)}
            onBeginDeleteImage={a=>beginImageToggle(a,true)} onBeginRenameImage={beginImageRename}
            onBeginEdit={beginDossierEdit}
            onSelect={selectDossierAsset}
            onReview={a => { const original = assets.find(asset => asset.id === a.id); if (original) setReview({ ...original, initialTime: assetMatches.flatMap(m => m.hits || []).find(h => h.id === a.id)?.time }); }}
            onCopy={text => run(() => api.copy({ text }))}
            onOpen={url => run(() => api.openFigma({ url }))}
            imageURL={a => a.previewHash ? assetURL("preview", `${a.previewHash}.${a.previewExt || "jpg"}`, lib.manifest.id) : a.url}
            similarities={assetSimilarity}
          /> : <>
          {view === "dossier" && folder === "trash" && <p className="dossier-muted">回收站按原素材表格展示，可选择素材恢复。</p>}
          {text && !queryImage && <div className="seek-folder-grid">{folderMatches.map(f=><button key={f.id} onClick={()=>{selectFolder(f.id);setRight(true);}}><Folder size={24}/><span>{f.name}</span></button>)}</div>}
          {!text && !queryImage && !flat && folder !== "trash" && (
            <div className="seek-folder-grid">
              {folders
                .filter((f) => (f.folderId || "") === folder)
                .slice(0, folderLimit)
                .map((f) => (
                  <button key={f.id} onClick={() => selectFolder(f.id)}>
                    <Folder size={24} />
                    <span>{f.name}</span>
                    <ChevronRight size={13} />
                  </button>
                ))}
            </div>
          )}
          <div
            className={"seek-assets " + (view === "dossier" ? "table" : view)}
            onPointerDown={(e) => {
              if (
                (e.target as HTMLElement).closest(".seek-card") ||
                e.button !== 0
              )
                return;
              e.currentTarget.setPointerCapture(e.pointerId);
              selectionStart.current = {
                x: e.clientX,
                y: e.clientY,
                base: e.ctrlKey ? selected : [],
              };
              setSelectionBox({ x: e.clientX, y: e.clientY, w: 0, h: 0 });
            }}
            onPointerMove={(e) => {
              const start = selectionStart.current;
              if (!start) return;
              const rect = {
                x: Math.min(start.x, e.clientX),
                y: Math.min(start.y, e.clientY),
                w: Math.abs(e.clientX - start.x),
                h: Math.abs(e.clientY - start.y),
              };
              setSelectionBox(rect);
              const ids = [
                ...e.currentTarget.querySelectorAll<HTMLElement>(".seek-card"),
              ]
                .filter((el) => {
                  const b = el.getBoundingClientRect();
                  return (
                    b.left < rect.x + rect.w &&
                    b.right > rect.x &&
                    b.top < rect.y + rect.h &&
                    b.bottom > rect.y
                  );
                })
                .map((el) => el.dataset.id!);
              setSelected([...new Set<string>([...start.base, ...ids])]);
            }}
            onPointerUp={() => {
              selectionStart.current = null;
              setSelectionBox(null);
            }}
            style={
              {
                "--card-width":
                  cardSize === "S"
                    ? "145px"
                    : cardSize === "L"
                      ? "280px"
                      : "205px",
                "--ratio": ratio,
                "--fit": fit,
              } as React.CSSProperties
            }
          >
            {filtered.slice(0, limit).map((a) => (
              <article
                tabIndex={0}
                data-id={a.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(
                    "application/x-quick-assets",
                    JSON.stringify(selected.includes(a.id) ? selected : [a.id]),
                  );
                  e.dataTransfer.effectAllowed = "move";
                }}
                role="button"
                aria-label={a.name}
                key={a.id}
                className={
                  "seek-card " + (selected.includes(a.id) ? "selected" : "")
                }
                onClick={(e) => {
                  if (e.shiftKey && selected.length) {
                    const from = filtered.findIndex(
                        (x) => x.id === selected[selected.length - 1],
                      ),
                      to = filtered.findIndex((x) => x.id === a.id);
                    setSelected([
                      ...new Set([
                        ...selected,
                        ...filtered
                          .slice(Math.min(from, to), Math.max(from, to) + 1)
                          .map((a) => a.id),
                      ]),
                    ]);
                  } else
                    setSelected(
                      e.ctrlKey || e.metaKey
                        ? selected.includes(a.id)
                          ? selected.filter((x) => x !== a.id)
                          : [...selected, a.id]
                        : [a.id],
                    );
                  setRight(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    setSelected([a.id]);
                    setRight(true);
                  }
                }}
                onDoubleClick={() =>
                  setReview({
                    ...a,
                    initialTime: assetMatches
                      .flatMap((m) => m.hits || [])
                      .find((h) => h.id === a.id)?.time,
                  })
                }
                onContextMenu={(e) => {
                  e.preventDefault();
                  setSelected([a.id]);
                  setMenu("操作");
                }}
              >
                <div className="seek-thumb">
                  {queryImage && <SimilarityBadge values={
                    assetMatches.find(m => m.hash === (a.previewHash || a.file?.split('.')[0]) || m.hits?.some(h => h.id === a.id))?.similarities
                    || results.find(r => r.recordId === a.system?.recordId && 'sys_' + r.imageId === a.id)?.match?.similarities
                  } />}
                  {a.type === "image" ? (
                    a.url ? (
                      <img
                        loading="lazy"
                        src={
                          a.previewHash
                            ? assetURL(
                                "preview",
                                a.previewHash + "." + (a.previewExt || "jpg"),
                                lib.manifest.id,
                              )
                            : a.url
                        }
                        alt=""
                      />
                    ) : (
                      <span>未添加图片</span>
                    )
                  ) : a.type === "video" ? (
                    a.previewHash ? (
                      <img
                        loading="lazy"
                        src={assetURL(
                          "preview",
                          `${a.previewHash}.${a.previewExt || "jpg"}`,
                          lib.manifest.id,
                        )}
                        alt=""
                      />
                    ) : (
                      <Film size={38} />
                    )
                  ) : a.type === "audio" ? (
                    <Music size={38} />
                  ) : (
                    <File size={38} />
                  )}
                  {showExt && (
                    <span className="seek-ext">
                      {a.name.split(".").pop()?.slice(0, 8)}
                    </span>
                  )}
                  {a.conflict && <strong>存在冲突</strong>}
                </div>
                <div className="seek-card-info">
                  {queryImage &&
                    a.type === "video" &&
                    assetMatches
                      .flatMap((m) => m.hits || [])
                      .find((h) => h.id === a.id) && (
                      <small>
                        命中视频{" "}
                        {assetMatches
                          .flatMap((m) => m.hits || [])
                          .find((h) => h.id === a.id)!
                          .time.toFixed(1)}{" "}
                        秒
                      </small>
                    )}
                  {fields.includes("名称") && <b title={a.name}>{a.name}</b>}
                  {a.system && (
                    <small>
                      {a.system.payload.name} · {a.screen.name}
                    </small>
                  )}
                  {fields.includes("文件大小") && (
                    <small>
                      {a.size
                        ? size(a.size)
                        : a.screen?.engines[0] || "系统效果图"}
                    </small>
                  )}
                  {fields.includes("评分") && (
                    <small>{"★".repeat(a.rating || 0) || "未评分"}</small>
                  )}
                  {fields.includes("状态") && <small>{a.status}</small>}
                  {fields.includes("描述") && <small>{a.description}</small>}
                  {fields.includes("标签") && (
                    <small>{a.tags?.join(" · ")}</small>
                  )}
                </div>
              </article>
            ))}
          </div>
          {!filtered.length && !folderMatches.length && (
            <div className="seek-empty">
              <Image size={38} />
              <h3>{text || queryImage ? "没有匹配素材" : "此处暂无素材"}</h3>
              <p>拖入图片即可上传到当前文件夹，也可点击右上角上传按钮。</p>
            </div>
          )}
          {filtered.length > limit && (
            <button onClick={() => setLimit(limit + 120)}>
              继续显示（{limit} / {filtered.length}）
            </button>
          )}
          </>}
        </div>
        {view === "dossier" && <SheetTabs onFolderMenu={openFolderMenu} folders={folders} current={folder} readOnly={folderReadOnly||busy}
          onSelect={selectFolder} onCreate={()=>setEditing({id:crypto.randomUUID(),kind:'folder',name:'',folderId:''})}/>}
      </main>
      {right && (
        <aside className="seek-details">
          <div className="seek-detail-tabs">
            {["评论", "详情"].map((t) => (
              <button
                key={t}
                className={tab === t ? "chosen" : ""}
                onClick={() => setTab(t)}
              >
                {t}
              </button>
            ))}
          </div>
          {active ? (
            <div className="seek-detail-body" key={active.id}>
              {tab === "评论" ? (
                <>
                  <button
                    onClick={() =>
                      run(async () => {
                        const count = await api.catalogCommentsExport({
                          ids: [active.id],
                        });
                        if (count !== undefined) tell(`已导出 ${count} 条评论`);
                      })
                    }
                  >
                    导出评论 CSV
                  </button>
                  <h3>
                    评论 ·{" "}
                    {
                      comments.filter((c) => c.payload.assetId === active.id)
                        .length
                    }
                  </h3>
                  {comments
                    .filter((c) => c.payload.assetId === active.id)
                    .map((c) => (
                      <div className="seek-comment" key={c.recordId}>
                        <b>{c.editor || "本机用户"}</b>
                        <small>{date(c.updatedAt)}</small>
                        <p>{c.payload.name}</p>
                        <button
                          onClick={() =>
                            run(() => save({ ...c.payload, deleted: true }))
                          }
                        >
                          删除
                        </button>
                      </div>
                    ))}
                  <textarea
                    placeholder={
                      api.team ? "添加团队评论" : "添加评论（随 Git 同步）"
                    }
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                  />
                  <button
                    className="primary"
                    disabled={!comment.trim() || busy}
                    onClick={() =>
                      run(async () => {
                        await save({
                          id: crypto.randomUUID(),
                          kind: "comment",
                          assetId: active.id,
                          name: comment.trim(),
                        });
                        setComment("");
                      })
                    }
                  >
                    <MessageSquare size={14} />
                    保存评论
                  </button>
                </>
              ) : (
                <>
                  <div
                    className="seek-preview"
                    onDoubleClick={() => setReview(active)}
                  >
                    {active.url ? (
                      <AssetPreview asset={active as any} />
                    ) : (
                      <span>未添加图片</span>
                    )}
                  </div>
                  <h3>{active.name}</h3>
                  <div className="seek-detail-actions">
                    <button
                      className="review-open"
                      onClick={() => setReview(active)}
                    >
                      审阅 / 标注
                    </button>
                    <button onClick={() => editAsset(active)}>编辑资料</button>
                    {active.file && (
                      <button
                        title="替换文件"
                        onClick={() =>
                          run(() => api.catalogReplace({ id: active.id }))
                        }
                      >
                        <Plus size={15} />
                      </button>
                    )}
                    {active.file && (
                      <button
                        title="重新生成预览"
                        onClick={() =>
                          run(() => api.catalogPreview({ id: active.id }))
                        }
                      >
                        <RefreshCw size={15} />
                      </button>
                    )}
                    {active.file && (
                      <button
                        onClick={() =>
                          run(() => api.catalogReveal({ id: active.id }))
                        }
                      >
                        <Folder size={15} />
                      </button>
                    )}
                  </div>
                  <section>
                    <h4>基础信息</h4>
                    {active.mediaWarning && (
                      <p className="seek-warning">{active.mediaWarning}</p>
                    )}
                    <dl>
                      <dt>素材类型</dt>
                      <dd>
                        {
                          {
                            image: "图片",
                            video: "视频",
                            audio: "音频",
                            attachment: "工程附件",
                          }[active.type || ""]
                        }
                      </dd>
                      <dt>创建时间</dt>
                      <dd>{date(active.createdAt)}</dd>
                      <dt>文件大小</dt>
                      <dd>{active.size ? size(active.size) : "系统图片"}</dd>
                      <dt>文件夹</dt>
                      <dd>
                        {folders.find((f) => f.id === active.folderId)?.name ||
                          "根目录"}
                      </dd>
                      <dt>分辨率</dt>
                      <dd>
                        {active.metadata?.width
                          ? `${active.metadata.width} × ${active.metadata.height}`
                          : "—"}
                      </dd>
                      <dt>时长</dt>
                      <dd>
                        {active.metadata?.duration
                          ? `${Number(active.metadata.duration).toFixed(1)} 秒`
                          : "—"}
                      </dd>
                      <dt>编码</dt>
                      <dd>
                        {[
                          active.metadata?.videoCodec,
                          active.metadata?.audioCodec,
                        ]
                          .filter(Boolean)
                          .join(" / ") || "—"}
                      </dd>
                      <dt>评分</dt>
                      <dd>
                        {[1, 2, 3, 4, 5].map((n) => (
                          <button
                            key={n}
                            title={`${n} 星`}
                            onClick={() =>
                              run(() =>
                                changeSelected({
                                  rating: active.rating === n ? 0 : n,
                                }),
                              )
                            }
                          >
                            <Star
                              size={14}
                              fill={
                                (active.rating || 0) >= n ? "#e7b55b" : "none"
                              }
                            />
                          </button>
                        ))}
                      </dd>
                      <dt>状态</dt>
                      <dd>{active.status || "未标记"}</dd>
                      <dt>标签</dt>
                      <dd>{active.tags?.join(" · ") || "—"}</dd>
                    </dl>
                    <p>{active.description || "暂无描述"}</p>
                  </section>
                  {active.system && (
                    <section>
                      <h4>游戏系统 · {active.system.payload.name}</h4>
                      <p>{active.screen.name}</p>
                      {active.screen.engines.map((s: string) => (
                        <button
                          key={s}
                          onClick={() => run(() => api.copy({ text: s }))}
                        >
                          <Copy size={13} />
                          {s}
                        </button>
                      ))}
                      {[
                        ["UI Figma", active.screen.uiFigma],
                        ["UX Figma", active.screen.stitchFigma],
                        ["拼接 Figma", active.screen.assemblyFigma],
                      ].map(([name, url]) => (
                        <button
                          key={name}
                          disabled={!url}
                          onClick={() => run(() => api.openFigma({ url }))}
                        >
                          <Link size={13} />
                          {name}
                        </button>
                      ))}
                      <h4>GM 指令</h4>
                      {[...active.system.payload.gm, ...active.screen.gm].map(
                        (g: any) => (
                          <button
                            title={g.description}
                            key={g.id}
                            onClick={() =>
                              run(() => api.copy({ text: g.command }))
                            }
                          >
                            <Copy size={13} />
                            {g.name || g.command}
                          </button>
                        ),
                      )}
                      <button onClick={() => onEdit(active.system!)}>
                        编辑系统资料
                      </button>
                      <button onClick={() => onHistory(active.system!)}>
                        系统历史 / 冲突
                      </button>
                    </section>
                  )}
                  <button
                    onClick={() =>
                      run(() => changeSelected({ deleted: !active.deleted }))
                    }
                  >
                    <Trash2 size={14} />
                    {active.deleted ? "恢复素材" : "移入回收站"}
                  </button>
                </>
              )}
            </div>
          ) : folderData ? (
            <FolderDetails value={folderData} edit={()=>setEditing({...folderData})} readOnly={folderReadOnly} copy={s=>run(()=>api.copy({text:s}))} open={url=>run(()=>api.openFigma({url}))}/>
          ) : (
            <div className="seek-detail-body">
              <div className="seek-project-icon">
                {api.logo ? (
                  <img
                    src={api.logo}
                    alt="项目图标"
                    style={{ maxWidth: 120, maxHeight: 120 }}
                  />
                ) : (
                  <Database size={48} />
                )}
              </div>
              <h3>{lib.manifest.name}</h3>
              <section>
                <h4>资料库信息</h4>
                <dl>
                  <dt>游戏系统</dt>
                  <dd>
                    {lib.records.filter((r) => !r.payload.deleted).length}
                  </dd>
                  <dt>素材数量</dt>
                  <dd>{assets.filter((a) => !a.deleted).length}</dd>
                  <dt>同步方式</dt>
                  <dd>{lib.storage?.storage==='shared-folder'?'NAS 共享文件夹':api.team ? "团队服务器" : "Git 文件夹同步"}</dd>
                  <dt>本地模型</dt>
                  <dd>{lib.ai.ready ? "已就绪" : lib.ai.phase}</dd>
                </dl>
                <p className="seek-path">{lib.root}</p>
                <button onClick={onLibrary}>切换 / 新建资料库</button>
              </section>
            </div>
          )}
        </aside>
      )}
      {selectionBox && (
        <div
          className="seek-selection"
          style={{
            left: selectionBox.x,
            top: selectionBox.y,
            width: selectionBox.w,
            height: selectionBox.h,
          }}
        />
      )}
      {rename && (
        <div className="overlay">
          <section
            className="modal seek-modal"
            role="dialog"
            aria-label="批量重命名"
          >
            <header>
              <h2>批量重命名</h2>
              <button onClick={() => setRename(false)}>关闭</button>
            </header>
            <div className="modal-body">
              <label>
                名称规则
                <input
                  value={renameTemplate}
                  onChange={(e) => setRenameTemplate(e.target.value)}
                />
              </label>
              <p>{"{name} 原名称，{n} 序号；保留原文件扩展名。"}</p>
              {selected.slice(0, 5).map((id, i) => {
                const a = assets.find((a) => a.id === id)!;
                const ext = a.name.includes(".")
                  ? "." + a.name.split(".").pop()
                  : "";
                return (
                  <p key={id}>
                    {a.name} →{" "}
                    {renameTemplate
                      .replaceAll(
                        "{name}",
                        a.name.slice(0, ext ? -ext.length : undefined),
                      )
                      .replaceAll("{n}", String(i + 1)) + ext}
                  </p>
                );
              })}
              <button
                className="primary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    for (const [i, id] of selected.entries()) {
                      const a = assets.find((a) => a.id === id)!;
                      const {
                        url,
                        system,
                        screen,
                        heads,
                        conflict,
                        ...payload
                      } = a;
                      const ext = a.name.includes(".")
                        ? "." + a.name.split(".").pop()
                        : "";
                      await save({
                        ...payload,
                        name:
                          renameTemplate
                            .replaceAll(
                              "{name}",
                              a.name.slice(0, ext ? -ext.length : undefined),
                            )
                            .replaceAll("{n}", String(i + 1)) + ext,
                      });
                    }
                    setRename(false);
                  })
                }
              >
                应用到 {selected.length} 项
              </button>
            </div>
          </section>
        </div>
      )}
      {sequence &&
        createPortal(
          <SequencePlayer
            assets={
              assets.filter(
                (a) => selected.includes(a.id) && a.type === "image",
              ) as any
            }
            close={() => setSequence(false)}
          />,
          document.body,
        )}
      {review &&
        createPortal(
          <Review
            asset={review as any}
            library={lib.manifest.id}
            close={() => setReview(null)}
            tell={tell}
          />,
          document.body,
        )}
      {zoom && (
        <div className="lightbox" onClick={() => setZoom("")}>
          <button title="关闭大图" onClick={() => setZoom("")}>
            <X />
          </button>
          <img src={zoom} />
        </div>
      )}
      {editing && (
        <div className="overlay">
          <section
            className="modal seek-modal"
            role="dialog"
            aria-label={creationTitle || "编辑素材"}
          >
            <header>
              <h2>
                {creationTitle || (editing.kind === "folder"
                  ? "文件夹"
                  : editing.kind === "collection"
                    ? "智能文件夹"
                    : "素材资料")}
              </h2>
              <button aria-label="关闭" onClick={() => setEditing(null)}>
                <X size={18} />
              </button>
            </header>
            <form className="modal-body" onSubmit={e => {
              e.preventDefault();
              if (busy || !editing.name.trim() || ((editing.kind === "folder" || creatingSystem) && folderReadOnly)) return;
              run(async () => {
                const name = editing.name.trim();
                if (creatingSystem) {
                  await api.save({payload:{
                    id:editing.id, name, aliases:[], category:"", tags:[], description:"", gm:[], screens:[],
                    ...(editing.folderId ? {folderId:editing.folderId} : {}),
                  }, parents:[]});
                  await refresh();
                } else await save({...editing, name},editingBase.current.heads);
                if (creationTitle && editing.folderId) setExpanded(previous => [...new Set([...previous, editing.folderId!])]);
                setEditing(null);
              });
            }}>
              <label>
                名称
                <input
                  autoFocus
                  required
                  value={editing.name}
                  onChange={(e) =>
                    setEditing({ ...editing, name: e.target.value })
                  }
                />
              </label>
              {editing.kind !== "collection" && (
                <label>
                  {creationTitle ? "所属组" : "所属文件夹"}
                  <select
                    value={editing.folderId || ""}
                    onChange={(e) =>
                      setEditing({ ...editing, folderId: e.target.value })
                    }
                  >
                    <option value="">根目录</option>
                    {folders
                      .filter((f) => f.id !== editing.id && (!creationTitle || (!f.system && f.folderType !== "project")))
                      .map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              {editing.kind === "folder" && editing.folderType !== "group" && <FolderFields value={editing} onChange={setEditing}/>}
              {editing.kind === "asset" && (
                <>
                  <label>
                    标签（逗号分隔）
                    <input
                      value={editing.tags?.join(", ") || ""}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          tags: e.target.value
                            .split(/[,，]/)
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                    />
                  </label>
                  <label>
                    状态
                    <select
                      value={editing.status || "未标记"}
                      onChange={(e) =>
                        setEditing({ ...editing, status: e.target.value })
                      }
                    >
                      {(
                        api.statuses || [
                          "未标记",
                          "待制作",
                          "制作中",
                          "待审核",
                          "已完成",
                        ]
                      ).map((s: string) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    描述
                    <textarea
                      aria-label="描述"
                      value={editing.description || ""}
                      onChange={(e) =>
                        setEditing({ ...editing, description: e.target.value })
                      }
                    />
                  </label>
                </>
              )}
              <button
                className="primary"
                type="submit"
                disabled={!editing.name.trim() || busy || (editing.kind === "folder" && folderReadOnly)}
              >
                {creationTitle ? "创建" : "保存"}
              </button>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
