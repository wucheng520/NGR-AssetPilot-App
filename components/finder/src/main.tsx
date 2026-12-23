import "./finder-web-bridge";
import React, { useState, useEffect, useRef, useMemo } from "react";
import { TaskCenter } from "./TaskCenter";
import { AppLogo } from "./AppLogo";
import { createRoot } from "react-dom/client";
import {
  Search,
  ScanLine,
  Layers,
  FolderOpen,
  Plus,
  Image as ImageIcon,
  Grid2X2,
  List,
  ChevronRight,
  Copy,
  ExternalLink,
  Command,
  Clock3,
  X,
  ArrowUpRight,
  SlidersHorizontal,
  Check,
  Pause,
  Play,
  RefreshCw,
  Trash2,
  History,
  AlertTriangle,
  Download,
  FolderPlus,
  Link,
  Tag,
  FileImage,
  Maximize2,
  Crop,
  Save,
  Upload,
  CheckCircle2,
} from "lucide-react";
import type {
  System,
  Screen,
  GM,
  Picture,
  RecordView,
  LibraryState,
  Settings,
  AIState,
  Revision,
} from "./types";
import "./style.css";
import { UpdateSettings } from "./UpdateSettings";
import { ModelSettings } from "./ModelSettings";
import { SeekWorkspace } from "./SeekWorkspace";
import { DesktopTitleBar } from "./DesktopTitleBar";
import { FinderMcpSettings } from "./FinderMcpSettings";
import "./theme.css";
const api = window.quickUI;
const uuid = () => crypto.randomUUID();
const clone = <T,>(x: T): T => structuredClone(x);
const blankScreen = (): Screen => ({
  id: uuid(),
  name: "",
  engines: [],
  uiFigma: "",
  stitchFigma: "",
  images: [],
  coverId: "",
  gm: [],
});
const blankSystem = (): System => ({
  id: uuid(),
  name: "",
  aliases: [],
  category: "",
  tags: [],
  description: "",
  gm: [],
  screens: [],
  deleted: false,
});
const split = (s: string) =>
  s
    .split(/[，,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
const date = (s: string) =>
  new Date(s).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
const imageUrl = (image: Picture, library: string) =>
  api.assetURL?.("assets", `${image.hash}.${image.ext}`, library) ||
  `library://assets/${image.hash}.${image.ext}?library=${library}`;
const toData = (file: File): Promise<string> =>
  new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = rej;
    r.readAsDataURL(file);
  });
function Pic({
  image,
  lib,
  className = "",
  onClick,
}: {
  image?: Picture;
  lib: string;
  className?: string;
  onClick?: () => void;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [image?.hash, lib]);
  return image && !failed ? (
    <img
      className={className}
      src={imageUrl(image, lib)}
      alt={image.name}
      loading="lazy"
      onError={() => setFailed(true)}
      onClick={onClick}
    />
  ) : (
    <div className={"empty-image " + className} onClick={onClick}>
      <ImageIcon size={26} />
      <span>{image ? "图片待同步" : "未添加图片"}</span>
    </div>
  );
}
function Modal({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        className={"modal " + (wide ? "wide" : "")}
        role="dialog"
        aria-label={title}
      >
        <header>
          <h2>{title}</h2>
          <button className="icon" title="关闭" onClick={onClose}>
            <X size={20} />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}
type Tab = "search" | "library";
type BrowseState = {
  text: string;
  queryImage: string;
  category: string;
  tag: string;
  view: "grid" | "table";
  selected: string;
  screenId: string;
  page: number;
  results: RecordView[];
  ms: number;
  queryError: string;
  scroll: number;
};
const emptyBrowse = (): BrowseState => ({
  text: "",
  queryImage: "",
  category: "",
  tag: "",
  view: "grid",
  selected: "",
  screenId: "",
  page: 60,
  results: [],
  ms: 0,
  queryError: "",
  scroll: 0,
});
export function App() {
  useEffect(()=>{const open=()=>setDialog("tasks");window.addEventListener("quick-tasks-open",open);return ()=>window.removeEventListener("quick-tasks-open",open);},[]);
  const [assetMatches, setAssetMatches] = useState<{ hash: string }[]>([]);
  const [activeTab, setActiveTab] = useState<Tab>("search");
  const tabStates = useRef<Record<Tab, BrowseState>>({
    search: emptyBrowse(),
    library: emptyBrowse(),
  });
  const resultsScroll = useRef<HTMLDivElement>(null);
  const restoringScroll = useRef(false);
  const restoringScreen = useRef(false);
  const [lib, setLib] = useState<LibraryState | null>(null),
    [settings, setSettings] = useState<Settings>({ editor: "", shortcut: "" }),
    [booted, setBooted] = useState(false),
    [text, setText] = useState(""),
    [queryImage, setQueryImage] = useState(""),
    [cropImage, setCropImage] = useState(""),
    [category, setCategory] = useState(""),
    [tag, setTag] = useState(""),
    [view, setView] = useState<"grid" | "table">("grid"),
    [results, setResults] = useState<RecordView[]>([]),
    [selected, setSelected] = useState(""),
    [screenId, setScreenId] = useState(""),
    [page, setPage] = useState(60),
    [searching, setSearching] = useState(false),
    [ms, setMs] = useState(0),
    [semantic, setSemantic] = useState(true),
    [ai, setAI] = useState<AIState>({
      ready: false,
      phase: "未加载模型",
      done: 0,
      total: 0,
    }),
    [editor, setEditor] = useState<RecordView | null | false>(false),
    [dialog, setDialog] = useState(""),
    [history, setHistory] = useState<Revision[]>([]),
    [lightbox, setLightbox] = useState<Picture | null>(null),
    [toast, setToast] = useState(""),
    [queryError, setQueryError] = useState("");
  const input = useRef<HTMLInputElement>(null),
    fileInput = useRef<HTMLInputElement>(null),
    request = useRef(0),
    toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const home = activeTab === "search" && !text.trim() && !queryImage;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !dialog &&
        editor === false &&
        !cropImage &&
        !lightbox
      )
        setSelected("");
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [dialog, editor, cropImage, lightbox]);
  const switchTab = (next: Tab) => {
    if (next === activeTab) return;
    tabStates.current[activeTab] = {
      text,
      queryImage,
      category,
      tag,
      view,
      selected,
      screenId,
      page,
      results,
      ms,
      queryError,
      scroll: resultsScroll.current?.scrollTop || 0,
    };
    const v = tabStates.current[next];
    request.current++;
    setActiveTab(next);
    setText(v.text);
    setQueryImage(v.queryImage);
    setCategory(v.category);
    setTag(v.tag);
    setView(v.view);
    setSelected(v.selected);
    setScreenId(v.screenId);
    setPage(v.page);
    setResults(v.results);
    setMs(v.ms);
    setQueryError(v.queryError);
    setSearching(false);
    restoringScroll.current = true;
    restoringScreen.current = true;
  };
  useEffect(() => {
    if (booted && activeTab === "search" && !dialog && editor === false)
      input.current?.focus();
  }, [booted, activeTab, !!lib]);
  useEffect(() => {
    if (restoringScroll.current && resultsScroll.current) {
      resultsScroll.current.scrollTop = tabStates.current[activeTab].scroll;
      restoringScroll.current = false;
    }
  }, [activeTab, results]);
  const tell = (s: string) => {
    setToast(s);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 4500);
  };
  const act = async (fn: () => Promise<any>, success?: string) => {
    try {
      const r = await fn();
      if (success) tell(success);
      return r;
    } catch (e) {
      tell((e as Error).message);
      return null;
    }
  };
  const refresh = async () => {
    try {
      const r = await api.boot();
      setSettings(r.settings);
      setLib(r.library);
      if (r.library) setAI(r.library.ai);
    } catch (e) {
      tell((e as Error).message);
    } finally {
      setBooted(true);
    }
  };
  useEffect(() => {
    refresh();
    return api.onEvent((e: any) => {
      if (e.event === "library-changed") refresh();
      if (e.event === "progress") {
        setAI((a) => ({ ...a, ...e }));
        if (e.phase === "索引完成") refresh();
      }
      if (e.event === "error") tell(e.message);
      if (e.event === "focus-search") input.current?.focus();
    });
  }, []);
  useEffect(() => {
    if (!lib) return;
    if (home) {
      request.current++;
      setResults([]);
      setSelected("");
      setSearching(false);
      setQueryError("");
      return;
    }
    const token = ++request.current;
    const timer = setTimeout(
      async () => {
        setSearching(true);
        try {
          const r = await api.search({
            text,
            image: queryImage ? queryImage.split(",")[1] : undefined,
            category,
            tag,
            semantic,
          });
          if (token !== request.current) return;
          setResults(r.results);
          setAssetMatches(r.assetMatches || []);
          setMs(r.ms);
          setQueryError(r.error || "");
          if (!restoringScroll.current) setPage((p) => Math.max(60, p));
          setSelected((prev) =>
            r.results.some((x: RecordView) => x.recordId === prev) ? prev : "",
          );
        } catch (e) {
          if (token === request.current) setQueryError((e as Error).message);
        } finally {
          if (token === request.current) setSearching(false);
        }
      },
      text ? 380 : 20,
    );
    return () => {
      clearTimeout(timer);
      request.current++;
    };
  }, [lib, text, queryImage, category, tag, semantic, activeTab, ai.ready]);
  const loadQuery = async (file: File) => {
    if (!file.type.startsWith("image/")) return tell("请选择图片");
    if (file.size > 30 * 1024 * 1024) return tell("图片不能超过 30 MB");
    const data = await toData(file);
    switchTab("search");
    setText("");
    setQueryImage(data);
    setSelected("");
  };
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      if (lib || editor !== false || dialog || cropImage) return;
      const file = [...(e.clipboardData?.files || [])].find((f) =>
        f.type.startsWith("image/"),
      );
      if (file) {
        e.preventDefault();
        loadQuery(file);
      }
    };
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, [
    editor,
    dialog,
    cropImage,
    activeTab,
    text,
    queryImage,
    category,
    tag,
    view,
    selected,
    screenId,
    results,
  ]);
  const resultRecord = results.find((r) => r.recordId === selected);
  const liveRecord = lib?.records.find((r) => r.recordId === selected);
  const record = liveRecord ? { ...resultRecord, ...liveRecord } : undefined;
  useEffect(() => {
    if (restoringScreen.current) {
      restoringScreen.current = false;
      return;
    }
    if (record)
      setScreenId(record.screenId || record.payload.screens[0]?.id || "");
  }, [activeTab, selected, record?.screenId]);
  const screen =
    record?.payload.screens.find((s) => s.id === screenId) ||
    record?.payload.screens[0];
  const currentPictures = screen?.images.filter((x) => x.current) || [];
  const cover =
    currentPictures.find((x) => x.id === record?.imageId) ||
    currentPictures.find((x) => x.id === screen?.coverId) ||
    currentPictures[0];
  const categories = useMemo(
    () =>
      [
        ...new Set(
          lib?.records
            .filter((r) => !r.payload.deleted)
            .map((r) => r.payload.category)
            .filter(Boolean) || [],
        ),
      ].sort(),
    [lib],
  );
  const tags = useMemo(
    () =>
      [
        ...new Set(
          lib?.records
            .filter((r) => !r.payload.deleted)
            .flatMap((r) => r.payload.tags) || [],
        ),
      ].sort(),
    [lib],
  );
  const openHistory = async () => {
    if (!record) return;
    const h = await act(() => api.history({ recordId: record.recordId }));
    if (h) {
      setHistory(h);
      setDialog("history");
    }
  };
  const copy = (s: string) => act(() => api.copy({ text: s }), "已复制");
  const choose = async (kind: string) => {
    const r = await act(() => api[kind]());
    if (r) {
      tabStates.current = { search: emptyBrowse(), library: emptyBrowse() };
      setCategory("");
      setTag("");
      setText("");
      setQueryImage("");
      setSelected("");
      await refresh();
      setDialog("");
    }
  };
  const hasConfiguredLibrary = Boolean(lib && !settings.needsSyncSetup);
  if (!booted)
    return (
      <div className="loading">
        <Layers size={34} />
        <p>正在打开资料库…</p>
      </div>
    );
  return (
    <div className="app">
      {lib && hasConfiguredLibrary && (
        <SeekWorkspace
          onTrash={() => setDialog("trash")}
          assetMatches={assetMatches}
          lib={{ ...lib, ai }}
          text={text}
          setText={setText}
          queryImage={queryImage}
          setQueryImage={setQueryImage}
          onCrop={() => setCropImage(queryImage)}
          results={results}
          searching={searching}
          error={queryError}
          onEdit={setEditor}
          onSettings={() =>
            api.team ? api.teamSettings() : setDialog("settings")
          }
          onMcp={!settings.hosted && api.localMcp ? () => setDialog("mcp") : undefined}
          onLibrary={() =>
            api.team ? api.teamLibrary() : setDialog("library")
          }
          onHistory={async (r) => {
            setSelected(r.recordId);
            setHistory(await api.history({ recordId: r.recordId }));
            setDialog("history");
          }}
          disabled={editor !== false || !!dialog || !!cropImage}
          tell={tell}
        />
      )}
      {!hasConfiguredLibrary && (
        <>
          <main
            className={
              "main " + (home ? "search-home" : "") + " tab-" + activeTab
            }
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (editor === false && !dialog && e.dataTransfer.files[0])
                loadQuery(e.dataTransfer.files[0]);
            }}
          >
            {activeTab === "library" && (
              <header className="topbar">
                <div>
                  <h1>系统资料库</h1>
                  <p>管理系统、界面与工程资料</p>
                </div>
                <div className="top-actions">
                  <button onClick={() => setDialog("trash")}>
                    <Trash2 size={16} />
                    回收站
                  </button>
                  <button
                    className="primary"
                    disabled={!lib}
                    onClick={() => setEditor(null)}
                  >
                    <Plus size={17} />
                    新建系统
                  </button>
                </div>
              </header>
            )}
            {!lib || settings.needsSyncSetup ? (
              <div className="welcome">
                <div className="welcome-icon">
                  <Layers size={42} />
                </div>
                <h2>选择工作区</h2>
                {settings.legacyProject && (
                  <div className="notice" role="status">
                    检测到旧文件夹包「{settings.legacyProject.name}
                    」。它不会自动创建空资料库，请只读迁移为普通文件夹。
                    <button
                      onClick={() =>
                        act(() => api.syncMigrate()).then((result) => {
                          if (result) void refresh();
                        })
                      }
                    >
                      迁移旧文件夹包
                    </button>
                  </div>
                )}
                <div className="welcome-actions">
                  <button
                    className="primary"
                    onClick={() => choose("chooseLibrary")}
                  >
                    <FolderOpen size={18} />
                    添加工作区
                  </button>
                  <button onClick={() => choose("createLibrary")}>
                    <FolderPlus size={18} />
                    创建工作区
                  </button>
                </div>
              </div>
            ) : (
              <>
                <section className="search-area">
                  {home && (
                    <div className="search-intro">
                      <div className="hero-icon">
                        <Search size={28} strokeWidth={1.5} />
                      </div>
                      <h1>找到你想找的界面</h1>
                      <p>一个名字，或一张截图。</p>
                    </div>
                  )}
                  <div className="search-row">
                    <Search size={23} />
                    <input
                      ref={input}
                      aria-label="搜索系统"
                      placeholder={
                        activeTab === "search"
                          ? "搜索系统、工程名，或描述你记得的界面"
                          : "搜索资料库"
                      }
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                    />
                    {text && (
                      <button
                        className="icon"
                        title="清除文字"
                        onClick={() => setText("")}
                      >
                        <X size={16} />
                      </button>
                    )}

                    <button
                      className="image-search"
                      onClick={() => fileInput.current?.click()}
                    >
                      <ScanLine size={18} />
                      截图搜索
                    </button>
                  </div>
                  <input
                    ref={fileInput}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    hidden
                    onChange={(e) => {
                      if (e.target.files?.[0]) loadQuery(e.target.files[0]);
                      e.target.value = "";
                    }}
                  />
                  {home && (
                    <button
                      className="paste-zone"
                      onClick={() => fileInput.current?.click()}
                    >
                      <div className="paste-icon">
                        <ImageIcon size={25} strokeWidth={1.5} />
                      </div>
                      <strong>
                        <kbd>Ctrl</kbd>
                        <span>+</span>
                        <kbd>V</kbd> 粘贴截图搜索
                      </strong>
                      <span>也可以拖入图片，或点击选择</span>
                    </button>
                  )}
                  {activeTab === "library" && (
                    <div className="library-filters">
                      <select
                        aria-label="筛选分类"
                        value={category}
                        onChange={(e) => setCategory(e.target.value)}
                      >
                        <option value="">全部分类</option>
                        {categories.map((c) => (
                          <option key={c}>{c}</option>
                        ))}
                      </select>
                      <select
                        aria-label="筛选标签"
                        value={tag}
                        onChange={(e) => setTag(e.target.value)}
                      >
                        <option value="">全部标签</option>
                        {tags.map((t) => (
                          <option key={t}>{t}</option>
                        ))}
                      </select>
                    </div>
                  )}
                  {queryImage && (
                    <div className="query-preview">
                      <img src={queryImage} />
                      <div>
                        <b>正在按截图查找</b>
                        <small>结果为相似候选，请结合工程资料确认</small>
                      </div>
                      <button onClick={() => setCropImage(queryImage)}>
                        <Crop size={14} />
                        裁剪
                      </button>
                      <button onClick={() => fileInput.current?.click()}>
                        替换
                      </button>
                      <button
                        className="icon"
                        title="取消截图搜索"
                        onClick={() => setQueryImage("")}
                      >
                        <X size={16} />
                      </button>
                    </div>
                  )}
                </section>
                {!home && (
                  <section
                    className="workspace"
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const f = e.dataTransfer.files[0];
                      if (f) loadQuery(f);
                    }}
                  >
                    <div className="results-panel">
                      <div className="results-toolbar">
                        <div>
                          <strong>
                            {activeTab === "search"
                              ? "搜索结果"
                              : category || "全部系统"}
                          </strong>
                          <span className="count">{results.length}</span>
                          {tag && (
                            <button
                              className="filter-pill"
                              onClick={() => setTag("")}
                            >
                              {tag}
                              <X size={12} />
                            </button>
                          )}
                          <small>
                            {searching
                              ? "搜索中…"
                              : ms
                                ? `本地检索 ${(ms / 1000).toFixed(2)} 秒`
                                : text || queryImage
                                  ? "匹配结果"
                                  : "按系统浏览"}
                          </small>
                        </div>
                        {activeTab === "library" && (
                          <div className="view-toggle">
                            <button
                              title="卡片视图"
                              className={view === "grid" ? "selected" : ""}
                              onClick={() => setView("grid")}
                            >
                              <Grid2X2 size={16} />
                            </button>
                            <button
                              title="表格视图"
                              className={view === "table" ? "selected" : ""}
                              onClick={() => setView("table")}
                            >
                              <List size={17} />
                            </button>
                          </div>
                        )}
                      </div>
                      {queryError && (
                        <div className="notice">
                          <AlertTriangle size={16} />
                          {queryError}
                          <button onClick={() => setDialog("settings")}>
                            设置模型
                          </button>
                        </div>
                      )}
                      {(lib.pending > 0 ||
                        lib.missing > 0 ||
                        lib.warnings.length > 0) && (
                        <div className="notice">
                          同步待完成：{lib.pending} 个修订、{lib.missing} 张图片
                          {lib.warnings.length > 0 &&
                            `，${lib.warnings.length} 条校验提示`}
                          <button onClick={() => setDialog("diagnostics")}>
                            查看
                          </button>
                        </div>
                      )}
                      <div className="results-scroll" ref={resultsScroll}>
                        {searching && !results.length ? (
                          <div className="empty-results" role="status">
                            <Search size={30} />
                            <h3>正在查找…</h3>
                            <p>正在本机检索你的资料库</p>
                          </div>
                        ) : !results.length ? (
                          <div className="empty-results">
                            <ScanLine size={40} />
                            <h3>
                              {text || queryImage
                                ? "暂未找到匹配资料"
                                : "这里还没有系统资料"}
                            </h3>
                            <p>
                              {text || queryImage
                                ? "换一个关键词或裁剪关键区域，再试一次。"
                                : "点击“新建系统”，开始填写第一条资料。"}
                            </p>
                          </div>
                        ) : activeTab === "search" || view === "grid" ? (
                          <div className="cards">
                            {results.slice(0, page).map((r) => {
                              const s =
                                r.payload.screens.find(
                                  (x) => x.id === r.screenId,
                                ) || r.payload.screens[0];
                              const im =
                                s?.images.find((x) => x.id === r.imageId) ||
                                s?.images.find(
                                  (x) => x.id === s.coverId && x.current,
                                ) ||
                                s?.images.find((x) => x.current);
                              return (
                                <button
                                  data-reason={r.reason}
                                  key={r.recordId}
                                  className={
                                    "card " +
                                    (selected === r.recordId ? "active" : "")
                                  }
                                  onClick={() => setSelected(r.recordId)}
                                >
                                  <div className="card-picture">
                                    <Pic image={im} lib={lib.manifest.id} />
                                    <span
                                      className={
                                        "screen-count " +
                                        (activeTab === "search" ? "hidden" : "")
                                      }
                                    >
                                      <Layers size={11} />
                                      {r.payload.screens.length} 个界面
                                    </span>
                                    {r.conflict && (
                                      <span className="conflict-badge">
                                        待合并
                                      </span>
                                    )}
                                  </div>
                                  <div className="card-body">
                                    <div>
                                      <h3>{r.payload.name}</h3>
                                      <ArrowUpRight size={15} />
                                    </div>
                                    <span className="card-screen">
                                      {s?.name || "未添加界面"}
                                    </span>
                                    <p>{s?.engines[0] || "未填写工程名"}</p>
                                    <footer
                                      className={
                                        activeTab === "search"
                                          ? "search-card-footer"
                                          : ""
                                      }
                                    >
                                      <span>
                                        {r.payload.category || "未分类"}
                                      </span>
                                      <small>
                                        {text || queryImage
                                          ? r.reason
                                          : r.payload.tags
                                              .slice(0, 2)
                                              .join(" / ")}
                                      </small>
                                    </footer>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <table className="records-table">
                            <thead>
                              <tr>
                                <th>系统 / 界面</th>
                                <th>系统工程名</th>
                                <th>分类</th>
                                <th>状态</th>
                              </tr>
                            </thead>
                            <tbody>
                              {results.slice(0, page).map((r) => (
                                <tr
                                  className={
                                    selected === r.recordId ? "selected" : ""
                                  }
                                  key={r.recordId}
                                  onClick={() => setSelected(r.recordId)}
                                >
                                  <td>
                                    <b>{r.payload.name}</b>
                                    <small>
                                      {r.payload.screens.length} 个界面
                                    </small>
                                  </td>
                                  <td>
                                    {r.payload.screens
                                      .flatMap((s) => s.engines)
                                      .join(" · ") || "—"}
                                  </td>
                                  <td>{r.payload.category || "—"}</td>
                                  <td>{r.conflict ? "待合并" : "可用"}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                        {results.length > page && (
                          <button
                            className="load-more"
                            onClick={() => setPage((p) => p + 60)}
                          >
                            继续显示（{page} / {results.length}）
                          </button>
                        )}
                      </div>
                    </div>
                    {selected && record && (
                      <aside className="detail" aria-label="系统详情">
                        {record ? (
                          <>
                            <div className="detail-title">
                              <span>系统详情</span>
                              <div>
                                <button
                                  className="icon"
                                  title="关闭详情"
                                  onClick={() => setSelected("")}
                                >
                                  <X size={18} />
                                </button>
                                <button
                                  title="修改历史"
                                  className="icon"
                                  onClick={openHistory}
                                >
                                  <History size={16} />
                                </button>
                                <button
                                  title="编辑系统"
                                  className="icon"
                                  onClick={() =>
                                    record.conflict
                                      ? openHistory()
                                      : setEditor(record)
                                  }
                                >
                                  <SlidersHorizontal size={16} />
                                </button>
                              </div>
                            </div>
                            <div className="detail-scroll">
                              <div className="detail-heading">
                                <span className="eyebrow">
                                  {record.payload.category || "未分类"}
                                </span>
                                <h2>{record.payload.name}</h2>
                                <p>
                                  {record.payload.description || "暂无系统说明"}
                                </p>
                                <div className="detail-tags">
                                  {record.payload.tags.map((t) => (
                                    <span key={t}>{t}</span>
                                  ))}
                                </div>
                              </div>
                              {record.conflict && (
                                <button
                                  className="conflict-notice"
                                  onClick={async () => {
                                    const h = await api.history({
                                      recordId: record.recordId,
                                    });
                                    setHistory(h);
                                    setDialog("conflict");
                                  }}
                                >
                                  <AlertTriangle size={16} />
                                  检测到并行修改 · 点击合并
                                </button>
                              )}
                              <div className="detail-section">
                                <div className="section-title">
                                  界面预览{" "}
                                  <span>{record.payload.screens.length}</span>
                                </div>
                                {record.payload.screens.length > 0 ? (
                                  <select
                                    aria-label="选择界面"
                                    value={screen?.id || ""}
                                    onChange={(e) =>
                                      setScreenId(e.target.value)
                                    }
                                  >
                                    {record.payload.screens.map((s) => (
                                      <option key={s.id} value={s.id}>
                                        {s.name}
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <p className="muted">尚未添加界面</p>
                                )}
                                <div
                                  className="detail-picture"
                                  onClick={() => cover && setLightbox(cover)}
                                >
                                  <Pic image={cover} lib={lib.manifest.id} />
                                  {cover && <Maximize2 size={16} />}
                                </div>
                                {currentPictures.length > 1 && (
                                  <div className="thumbnails">
                                    {currentPictures.map((im) => (
                                      <button
                                        key={im.id}
                                        title={im.name}
                                        onClick={() => setLightbox(im)}
                                      >
                                        <Pic image={im} lib={lib.manifest.id} />
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                              <div className="detail-section">
                                <div className="section-title">
                                  系统工程名 <span>ENGINE</span>
                                </div>
                                {screen?.engines.length ? (
                                  screen.engines.map((e, i) => (
                                    <button
                                      className="copy-row"
                                      key={i}
                                      title="复制工程名"
                                      onClick={() => copy(e)}
                                    >
                                      <code>{e}</code>
                                      <Copy size={14} />
                                    </button>
                                  ))
                                ) : (
                                  <p className="muted">未填写工程名</p>
                                )}
                              </div>
                              <div className="detail-section">
                                <div className="section-title">
                                  设计工程 <span>FIGMA</span>
                                </div>
                                {[
                                  ["UI 设计稿", screen?.uiFigma],
                                  ["UX", screen?.stitchFigma],
                                  ["拼接工程", screen?.assemblyFigma],
                                ].map(([name, url]) => (
                                  <button
                                    className="figma-link"
                                    disabled={!url}
                                    key={name}
                                    onClick={() =>
                                      act(() => api.openFigma({ url }))
                                    }
                                  >
                                    <div className="figma-mark">F</div>
                                    <span>
                                      {name}
                                      <small>
                                        {url ? "打开 Figma 工程" : "未填写链接"}
                                      </small>
                                    </span>
                                    <ExternalLink size={15} />
                                  </button>
                                ))}
                              </div>
                              <div className="detail-section">
                                <div className="section-title">
                                  GM 指令 <span>QUICK COPY</span>
                                </div>
                                {[...record.payload.gm, ...(screen?.gm || [])]
                                  .length ? (
                                  [
                                    ...record.payload.gm,
                                    ...(screen?.gm || []),
                                  ].map((g) => (
                                    <div className="gm-item" key={g.id}>
                                      <div>
                                        <b>{g.name || "未命名指令"}</b>
                                        <button
                                          title="复制 GM 指令"
                                          className="icon"
                                          onClick={() => copy(g.command)}
                                        >
                                          <Copy size={14} />
                                        </button>
                                      </div>
                                      <p>{g.description}</p>
                                      <code>{g.command}</code>
                                    </div>
                                  ))
                                ) : (
                                  <p className="muted">
                                    暂无 GM 指令，编辑资料时可添加
                                  </p>
                                )}
                              </div>
                              <div className="detail-meta">
                                <Clock3 size={12} />
                                {date(record.updatedAt)} · {record.editor}
                              </div>
                              <button
                                className="edit-detail"
                                onClick={() => setEditor(record)}
                                disabled={record.conflict}
                              >
                                <SlidersHorizontal size={15} />
                                编辑系统资料
                              </button>
                            </div>
                          </>
                        ) : (
                          <div className="empty-detail">
                            <Layers size={32} />
                            <p>选择一个系统查看详情</p>
                          </div>
                        )}
                      </aside>
                    )}
                  </section>
                )}
              </>
            )}
          </main>
        </>
      )}
      {toast && (
        <div role="status" className="toast">
          <CheckCircle2 size={17} />
          {toast}
        </div>
      )}
      {editor !== false && lib && (
        <Editor
          initial={editor}
          libId={lib.manifest.id}
          onClose={() => setEditor(false)}
          onSaved={async () => {
            setEditor(false);
            await refresh();
            tell("已写入本地资料库，图片索引将在后台更新；ArtHub 云端状态以 ArtHub 为准");
          }}
          tell={tell}
        />
      )}
      {cropImage && (
        <CropDialog
          src={cropImage}
          onClose={() => setCropImage("")}
          onUse={(data) => {
            setQueryImage(data);
            setCropImage("");
          }}
        />
      )}
      {lightbox && lib && (
        <div className="lightbox" onClick={() => setLightbox(null)}>
          <button className="icon" title="关闭大图">
            <X />
          </button>
          <img src={imageUrl(lightbox, lib.manifest.id)} />
          <p>{lightbox.name}</p>
        </div>
      )}
      {dialog === "library" && (
        <Modal title={hasConfiguredLibrary ? "资料库" : "选择资料库"} onClose={() => setDialog("")}>
          <div className="modal-body library-picker">
            {lib && hasConfiguredLibrary && (
              <div className="library-picker-current">
                <div>
                  <span>当前资料库</span>
                  <strong>{lib.manifest.name}</strong>
                  <small title={lib.root}>{lib.root}</small>
                </div>
                {!api.hostedBrowser && (
                  <button onClick={() => act(() => api.openDataFolder({ kind: "library" }))}>
                    打开文件夹
                  </button>
                )}
              </div>
            )}
            <button className="library-picker-open" onClick={() => choose("chooseLibrary")}>
              <FolderOpen size={24} aria-hidden="true" />
              <span>
                <strong>{hasConfiguredLibrary ? "切换资料库" : "打开已有资料库"}</strong>
                <small>使用 ArtHub？选择已同步到这台电脑的资料库文件夹。</small>
              </span>
              <ChevronRight size={18} aria-hidden="true" />
            </button>
            <div className="library-picker-create">
              <span>还没有资料库？</span>
              <button onClick={() => choose("createLibrary")}>新建空白资料库</button>
            </div>
          </div>
        </Modal>
      )}
      {dialog === "tasks" && lib && <Modal title="处理任务" onClose={()=>setDialog("")}><TaskCenter project={lib.manifest.id} onModels={()=>setDialog("settings")}/></Modal>}
      {dialog === "mcp" && !settings.hosted && (
        <Modal title="本机 MCP" onClose={() => setDialog("")}><FinderMcpSettings /></Modal>
      )}
      {dialog === "settings" && (
        <Modal title="设置与本地 AI" onClose={() => setDialog("")}>
          <div className="modal-body settings">
            <label className="semantic-setting">
              <input
                type="checkbox"
                checked={semantic}
                onChange={(e) => setSemantic(e.target.checked)}
              />
              启用中文语义搜索
            </label>
            {!settings.hosted && <label>
              呼出快捷键
              <input
                value={settings.shortcut}
                onChange={(e) =>
                  setSettings({ ...settings, shortcut: e.target.value })
                }
              />
            </label>}
            {!settings.hosted && <button
              onClick={() =>
                act(async () => {
                  const updated = await api.updateSettings(settings);
                  setSettings(updated);
                }, "设置已保存")
              }
            >
              <Save size={15} />
              保存设置
            </button>}
            {!settings.hosted && settings.shortcutActive === false && (
              <p className="notice">
                当前快捷键未注册，可能被其他软件占用。请选择其他组合后保存。
              </p>
            )}
            <hr />
            <ModelSettings onChanged={refresh}/>
            {lib && settings.modelPath && !ai.ready && (
              <button onClick={() => act(async () => {
                await api.loadModels();
                await refresh();
              }, "模型已加载")}><Play size={15} />加载模型</button>
            )}
            {ai.ready && <details>
              <summary>索引管理</summary>
              <p role="status">{ai.phase}{ai.total > 0 ? ` · ${ai.done} / ${ai.total}` : ""}</p>
              <div className="button-row">
                <button onClick={() => act(() => api.pauseIndex())}><Pause size={14} />暂停索引</button>
                <button onClick={() => act(() => api.index())}><Play size={14} />继续索引</button>
                <button onClick={() => act(() => api.rebuildIndex())}><RefreshCw size={14} />重建索引</button>
              </div>
            </details>}
            {!settings.hosted && <>
              <details><summary>软件更新</summary><UpdateSettings /></details>
              <button onClick={() => api.quit()}>退出软件</button>
            </>}
          </div>
        </Modal>
      )}
      {dialog === "history" && record && lib && (
        <Modal
          title={"修改历史 · " + record.payload.name}
          wide
          onClose={() => setDialog("")}
        >
          <div className="modal-body">
            <p className="muted">
              恢复会生成新的修订，不覆盖旧版本。图片历史可在下方查看。
            </p>
            {record.conflict && (
              <button className="primary" onClick={() => setDialog("conflict")}>
                合并并行版本
              </button>
            )}
            {history.map((r) => (
              <div className="history-entry" key={r.id}>
                <div>
                  <b>
                    {r.payload.name}
                    {r.payload.deleted ? " · 已删除" : ""}
                  </b>
                  <span>
                    {date(r.createdAt)} · {r.editor}
                  </span>
                  <button
                    disabled={record.conflict}
                    onClick={() =>
                      act(async () => {
                        await api.restore({
                          recordId: record.recordId,
                          revisionId: r.id,
                        });
                        await refresh();
                        setDialog("");
                      }, "已恢复为新版本")
                    }
                  >
                    恢复这个版本
                  </button>
                </div>
                <p>{r.payload.description}</p>
                <div className="history-images">
                  {r.payload.screens
                    .flatMap((s) => s.images)
                    .map((im, i) => (
                      <button key={im.id + i} onClick={() => setLightbox(im)}>
                        <Pic image={im} lib={lib.manifest.id} />
                        <small>{im.current ? "当时有效" : "历史图片"}</small>
                      </button>
                    ))}
                </div>
              </div>
            ))}
          </div>
        </Modal>
      )}
      {dialog === "conflict" && record && (
        <Conflict
          record={record}
          revisions={history}
          onClose={() => setDialog("")}
          onSaved={async () => {
            setDialog("");
            await refresh();
            tell("已写入本地资料库的合并版本；ArtHub 云端状态以 ArtHub 为准");
          }}
          tell={tell}
        />
      )}
      {dialog === "trash" && (
        <Modal title="回收站" onClose={() => setDialog("")}>
          <div className="modal-body">
            {lib?.records
              .filter((r) => r.payload.deleted)
              .map((r) => (
                <div className="trash-row" key={r.recordId}>
                  <b>{r.payload.name}</b>
                  <button
                    onClick={() =>
                      act(async () => {
                        await api.save({
                          payload: { ...r.payload, deleted: false },
                          parents: r.heads,
                        });
                        await refresh();
                      }, "资料已恢复")
                    }
                  >
                    恢复
                  </button>
                </div>
              ))}
            {!lib?.records.some((r) => r.payload.deleted) && (
              <p className="muted">暂无已删除资料。删除操作保留历史与原图。</p>
            )}
          </div>
        </Modal>
      )}
      {dialog === "diagnostics" && lib && (
        <Modal title="资料同步提示" onClose={() => setDialog("")}>
          <div className="modal-body">
            <p>
              {lib.pending} 个修订等待父版本，{lib.missing} 张图片等待同步。
            </p>
            <p className="muted">
              软件只显示已接收的本地资料，无法确认 ArtHub 云端是否同步完成。
            </p>
            {lib.warnings.map((w, i) => (
              <p className="path-text" key={i}>
                {w}
              </p>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
function GMEditor({
  value,
  onChange,
}: {
  value: GM[];
  onChange: (v: GM[]) => void;
}) {
  const set = (i: number, key: keyof GM, v: string) =>
    onChange(value.map((g, j) => (j === i ? { ...g, [key]: v } : g)));
  return (
    <div className="gm-editor">
      {value.map((g, i) => (
        <div key={g.id}>
          <div className="inline-fields">
            <input
              aria-label="GM 名称"
              placeholder="指令名称"
              value={g.name}
              onChange={(e) => set(i, "name", e.target.value)}
            />
            <button
              className="icon danger"
              title="移除指令"
              onClick={() => onChange(value.filter((_, j) => j !== i))}
            >
              <X size={16} />
            </button>
          </div>
          <input
            placeholder="用途说明"
            value={g.description}
            onChange={(e) => set(i, "description", e.target.value)}
          />
          <textarea
            aria-label="GM 指令"
            placeholder="指令原文（仅复制，不执行）"
            value={g.command}
            onChange={(e) => set(i, "command", e.target.value)}
            rows={2}
          />
        </div>
      ))}
      <button
        onClick={() =>
          onChange([
            ...value,
            { id: uuid(), name: "", description: "", command: "" },
          ])
        }
      >
        <Plus size={14} />
        添加 GM 指令
      </button>
    </div>
  );
}
function Editor({
  initial,
  libId,
  onClose,
  onSaved,
  tell,
}: {
  initial: RecordView | null;
  libId: string;
  onClose: () => void;
  onSaved: () => void;
  tell: (s: string) => void;
}) {
  const [value, setValue] = useState<System>(() =>
      clone(initial?.payload || blankSystem()),
    ),
    [tab, setTab] = useState(initial?.payload.screens[0]?.id || ""),
    [saving, setSaving] = useState(false),
    [discard, setDiscard] = useState(false),
    [deleteConfirm, setDeleteConfirm] = useState(false);
  const original = useRef(JSON.stringify(initial?.payload || value));
  const s = value.screens.find((x) => x.id === tab);
  const field = <K extends keyof System>(k: K, v: System[K]) =>
    setValue((x) => ({ ...x, [k]: v }));
  const sf = <K extends keyof Screen>(k: K, v: Screen[K]) =>
    setValue((x) => ({
      ...x,
      screens: x.screens.map((sc) => (sc.id === tab ? { ...sc, [k]: v } : sc)),
    }));
  const append = (images: Picture[]) => {
    if (!s) return;
    sf("images", [...s.images, ...images]);
  };
  const addFiles = async (files: File[]) => {
    if (!s) return tell("请先添加或选择一个界面");
    try {
      const images: Picture[] = [];
      for (const f of files) {
        if (!f.type.startsWith("image/")) continue;
        const data = await toData(f);
        images.push(
          await api.addImage({ base64: data.split(",")[1], name: f.name }),
        );
      }
      append(images);
    } catch (e) {
      tell((e as Error).message);
    }
  };
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files || [])];
      if (files.length) {
        e.preventDefault();
        addFiles(files);
      }
    };
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, [value, tab]);
  const close = () =>
    JSON.stringify(value) !== original.current ? setDiscard(true) : onClose();
  const save = async (deleted = false) => {
    if (!value.name.trim()) return tell("请填写系统名称");
    if (value.screens.some((x) => !x.name.trim()))
      return tell("请填写每个界面的名称");
    setSaving(true);
    try {
      await api.save({
        payload: { ...value, deleted },
        parents: initial?.heads || [],
      });
      onSaved();
    } catch (e) {
      tell((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title={initial ? "编辑系统资料" : "新建系统"} wide onClose={close}>
      <div className="editor-body">
        <div className="system-form">
          <span className="eyebrow">SYSTEM</span>
          <label>
            系统名称 <em>*</em>
            <input
              autoFocus
              aria-label="系统名称"
              placeholder="例如：背包系统"
              value={value.name}
              onChange={(e) => field("name", e.target.value)}
            />
          </label>
          <label>
            别名
            <input
              placeholder="多个别名用逗号分隔"
              defaultValue={value.aliases.join("，")}
              onBlur={(e) => field("aliases", split(e.target.value))}
            />
          </label>
          <label>
            系统分类
            <input
              placeholder="例如：养成"
              value={value.category}
              onChange={(e) => field("category", e.target.value)}
            />
          </label>
          <label>
            标签
            <input
              placeholder="HUD，弹窗，活动"
              defaultValue={value.tags.join("，")}
              onBlur={(e) => field("tags", split(e.target.value))}
            />
          </label>
          <label>
            系统说明
            <textarea
              rows={3}
              value={value.description}
              onChange={(e) => field("description", e.target.value)}
              placeholder="帮助同事理解这个系统…"
            />
          </label>
          <h3>系统级 GM</h3>
          <GMEditor value={value.gm} onChange={(v) => field("gm", v)} />
        </div>
        <div className="screens-form">
          <div className="screen-tabs">
            {value.screens.map((sc) => (
              <button
                className={tab === sc.id ? "active" : ""}
                key={sc.id}
                onClick={() => setTab(sc.id)}
              >
                {sc.name || "未命名界面"}
              </button>
            ))}
            <button
              onClick={() => {
                const sc = blankScreen();
                field("screens", [...value.screens, sc]);
                setTab(sc.id);
              }}
            >
              <Plus size={15} />
              添加界面
            </button>
          </div>
          {s ? (
            <div
              className="screen-fields"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                addFiles([...e.dataTransfer.files]);
              }}
            >
              <div className="inline-fields">
                <label>
                  界面名称 <em>*</em>
                  <input
                    aria-label="界面名称"
                    value={s.name}
                    onChange={(e) => sf("name", e.target.value)}
                    placeholder="例如：装备详情弹窗"
                  />
                </label>
                <button
                  className="danger"
                  onClick={() => {
                    field(
                      "screens",
                      value.screens.filter((x) => x.id !== tab),
                    );
                    setTab(value.screens.find((x) => x.id !== tab)?.id || "");
                  }}
                >
                  <Trash2 size={14} />
                  移除界面
                </button>
              </div>
              <label>
                系统工程名
                <textarea
                  key={s.id + "engine"}
                  aria-label="系统工程名"
                  rows={2}
                  placeholder="每行一个工程名"
                  defaultValue={s.engines.join("\n")}
                  onBlur={(e) =>
                    sf(
                      "engines",
                      e.target.value
                        .split("\n")
                        .map((x) => x.trim())
                        .filter(Boolean),
                    )
                  }
                />
              </label>
              <div className="two-fields">
                <label>
                  UI Figma
                  <input
                    value={s.uiFigma}
                    onChange={(e) => sf("uiFigma", e.target.value)}
                    placeholder="https://www.figma.com/…"
                  />
                </label>
                <label>
                  拼接 Figma
                  <input value={s.assemblyFigma || ""} onChange={(e) => sf("assemblyFigma", e.target.value)} />
                </label>
                <label>
                  UX Figma
                  <input
                    value={s.stitchFigma}
                    onChange={(e) => sf("stitchFigma", e.target.value)}
                    placeholder="https://www.figma.com/…"
                  />
                </label>
              </div>
              <div className="section-title">
                界面效果图{" "}
                <button
                  onClick={async () => {
                    try {
                      append(await api.pickImages());
                    } catch (e) {
                      tell((e as Error).message);
                    }
                  }}
                >
                  <Plus size={14} />
                  选择图片
                </button>
              </div>
              <p className="muted">
                可 Ctrl+V 粘贴或拖入图片。取消“参与搜索”即保留为历史图。
              </p>
              <div className="editor-pictures">
                {s.images.map((im) => (
                  <div key={im.id}>
                    <Pic image={im} lib={libId} />
                    <small title={im.name}>{im.name}</small>
                    <label>
                      <input
                        type="checkbox"
                        checked={im.current}
                        onChange={(e) =>
                          sf(
                            "images",
                            s.images.map((x) =>
                              x.id === im.id
                                ? { ...x, current: e.target.checked }
                                : x,
                            ),
                          )
                        }
                      />
                      参与搜索
                    </label>
                    <button
                      className={s.coverId === im.id ? "chosen" : ""}
                      onClick={() => sf("coverId", im.id)}
                    >
                      {s.coverId === im.id ? "封面" : "设为封面"}
                    </button>
                  </div>
                ))}
                {!s.images.length && (
                  <div className="drop-hint">
                    <Upload size={24} />
                    <span>粘贴或拖入界面效果图</span>
                    <small>PNG / JPEG / WebP · 单张不超过 30 MB</small>
                  </div>
                )}
              </div>
              <h3>界面级 GM</h3>
              <GMEditor value={s.gm} onChange={(v) => sf("gm", v)} />
            </div>
          ) : (
            <div className="empty-results">
              <Layers size={36} />
              <h3>为系统添加第一个界面</h3>
              <p>每个界面可分别维护工程名、图片和设计链接。</p>
            </div>
          )}
        </div>
      </div>
      <footer className="modal-footer">
        {initial && (
          <button className="danger" onClick={() => setDeleteConfirm(true)}>
            <Trash2 size={15} />
            移入回收站
          </button>
        )}
        <span />
        {discard ? (
          <>
            <b>放弃未保存修改？</b>
            <button onClick={() => setDiscard(false)}>继续编辑</button>
            <button className="danger" onClick={onClose}>
              放弃
            </button>
          </>
        ) : deleteConfirm ? (
          <>
            <b>确认移入回收站？历史仍保留。</b>
            <button onClick={() => setDeleteConfirm(false)}>取消</button>
            <button
              className="danger"
              disabled={saving}
              onClick={() => save(true)}
            >
              确认删除
            </button>
          </>
        ) : (
          <>
            <button onClick={close}>取消</button>
            <button
              className="primary"
              disabled={saving || !!initial?.conflict}
              onClick={() => save()}
            >
              <Save size={15} />
              {saving ? "正在保存…" : "保存资料"}
            </button>
          </>
        )}
      </footer>
    </Modal>
  );
}
function CropDialog({
  src,
  onClose,
  onUse,
}: {
  src: string;
  onClose: () => void;
  onUse: (src: string) => void;
}) {
  const img = useRef<HTMLImageElement>(null),
    box = useRef<HTMLDivElement>(null);
  const [rect, setRect] = useState<{
      x: number;
      y: number;
      w: number;
      h: number;
    } | null>(null),
    [start, setStart] = useState<{ x: number; y: number } | null>(null);
  const point = (e: React.PointerEvent) => {
    const r = img.current!.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
      y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
    };
  };
  const crop = () => {
    if (!rect || rect.w < 0.01 || rect.h < 0.01) return onUse(src);
    const im = img.current!;
    const c = document.createElement("canvas");
    c.width = Math.round(im.naturalWidth * rect.w);
    c.height = Math.round(im.naturalHeight * rect.h);
    c.getContext("2d")!.drawImage(
      im,
      im.naturalWidth * rect.x,
      im.naturalHeight * rect.y,
      c.width,
      c.height,
      0,
      0,
      c.width,
      c.height,
    );
    onUse(c.toDataURL("image/png"));
  };
  return (
    <Modal title="截图搜索 · 框选需要查找的区域" wide onClose={onClose}>
      <div className="crop-body">
        <p className="muted">
          拖动框选界面区域，减少游戏场景背景干扰；也可以搜索整张图片。
        </p>
        <div
          className="crop-stage"
          ref={box}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            const p = point(e);
            setStart(p);
            setRect({ x: p.x, y: p.y, w: 0, h: 0 });
          }}
          onPointerMove={(e) => {
            if (start) {
              const p = point(e);
              setRect({
                x: Math.min(start.x, p.x),
                y: Math.min(start.y, p.y),
                w: Math.abs(start.x - p.x),
                h: Math.abs(start.y - p.y),
              });
            }
          }}
          onPointerUp={() => setStart(null)}
        >
          <img ref={img} src={src} draggable={false} />
          {rect && (
            <div
              className="crop-rect"
              style={{
                left: rect.x * 100 + "%",
                top: rect.y * 100 + "%",
                width: rect.w * 100 + "%",
                height: rect.h * 100 + "%",
              }}
            />
          )}
        </div>
      </div>
      <footer className="modal-footer">
        <button onClick={() => setRect(null)}>重置选区</button>
        <span />
        <button onClick={() => onUse(src)}>搜索整张图片</button>
        <button className="primary" onClick={crop}>
          <Search size={15} />
          {rect ? "搜索选中区域" : "开始截图搜索"}
        </button>
      </footer>
    </Modal>
  );
}
function Conflict({
  record,
  revisions,
  onClose,
  onSaved,
  tell,
}: {
  record: RecordView;
  revisions: Revision[];
  onClose: () => void;
  onSaved: () => void;
  tell: (s: string) => void;
}) {
  const heads = revisions.filter((r) => record.heads.includes(r.id));
  const [value, setValue] = useState(clone(record.payload));
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const fields: Array<[keyof System, string]> = [
    ["name", "系统名称"],
    ["aliases", "别名"],
    ["category", "分类"],
    ["tags", "标签"],
    ["description", "说明"],
    ["gm", "系统 GM"],
    ["deleted", "删除状态"],
  ];
  const screenIds = [
    ...new Set(heads.flatMap((h) => h.payload.screens.map((s) => s.id))),
  ];
  const setField = (field: keyof System, index: string) => {
    const h = heads.find((h) => h.id === index);
    if (!h) return;
    setValue((v) => ({ ...v, [field]: clone(h.payload[field]) }));
    setChoices((c) => ({ ...c, [field]: index }));
  };
  const label = (h: Revision) => `${h.editor} · ${date(h.createdAt)}`;
  return (
    <Modal
      title={"合并并行修改 · " + record.payload.name}
      wide
      onClose={onClose}
    >
      <div className="modal-body conflict-body">
        <p className="muted">
          逐项选择要保留的内容。保存会生成同时引用双方的新版本，双方原始修订仍保留。
        </p>
        <div className="button-row">
          {heads.map((h) => (
            <button
              key={h.id}
              onClick={() => {
                setValue(clone(h.payload));
                setChoices(
                  Object.fromEntries([
                    ...fields.map(([f]) => [f, h.id]),
                    ...screenIds.map((id) => ["screen-" + id, h.id]),
                  ]),
                );
              }}
            >
              全部采用 {label(h)}
            </button>
          ))}
        </div>
        {fields.map(([f, title]) => (
          <div className="merge-row" key={f}>
            <b>{title}</b>
            <div className="version-values">
              {heads.map((h) => (
                <div key={h.id}>
                  <small>{label(h)}</small>
                  <p>
                    {typeof h.payload[f] === "object"
                      ? JSON.stringify(h.payload[f])
                      : String(h.payload[f])}
                  </p>
                </div>
              ))}
            </div>
            <select
              aria-label={"合并" + title}
              value={choices[f] || ""}
              onChange={(e) => setField(f, e.target.value)}
            >
              <option value="">保留共同版本内容</option>
              {heads.map((h) => (
                <option key={h.id} value={h.id}>
                  {label(h)}
                </option>
              ))}
            </select>
          </div>
        ))}
        {screenIds.map((id) => (
          <div className="merge-screen" key={id}>
            <h3>
              界面：
              {
                heads.flatMap((h) => h.payload.screens).find((s) => s.id === id)
                  ?.name
              }
            </h3>
            <select
              value={choices["screen-" + id] || ""}
              onChange={(e) => {
                const h = heads.find((h) => h.id === e.target.value);
                if (!h) return;
                const s = h.payload.screens.find((s) => s.id === id);
                setValue((v) => ({
                  ...v,
                  screens: [
                    ...v.screens.filter((s) => s.id !== id),
                    ...(s ? [clone(s)] : []),
                  ],
                }));
                setChoices((c) => ({ ...c, ["screen-" + id]: h.id }));
              }}
            >
              <option value="">保留共同版本界面</option>
              {heads.map((h) => (
                <option key={h.id} value={h.id}>
                  {label(h)}
                  {h.payload.screens.some((s) => s.id === id)
                    ? ""
                    : "（已移除）"}
                </option>
              ))}
            </select>
            {(
              [
                "name",
                "engines",
                "uiFigma",
                "stitchFigma",
                "assemblyFigma",
                "images",
                "coverId",
                "gm",
              ] as const
            ).map((field) => (
              <div className="merge-subfield" key={field}>
                <span>
                  {
                    {
                      name: "界面名",
                      engines: "工程名",
                      uiFigma: "UI Figma",
                      stitchFigma: "UX Figma", assemblyFigma: "拼接 Figma",
                      images: "图片与历史",
                      coverId: "封面",
                      gm: "界面 GM",
                    }[field]
                  }
                </span>
                <select
                  value={choices[id + "-" + field] || ""}
                  onChange={(e) => {
                    const h = heads.find((h) => h.id === e.target.value);
                    const source = h?.payload.screens.find((s) => s.id === id);
                    if (!source) return;
                    setValue((v) => {
                      const current =
                        v.screens.find((s) => s.id === id) || clone(source);
                      return {
                        ...v,
                        screens: [
                          ...v.screens.filter((s) => s.id !== id),
                          { ...current, [field]: clone(source[field]) },
                        ],
                      };
                    });
                    setChoices((c) => ({
                      ...c,
                      [id + "-" + field]: e.target.value,
                    }));
                  }}
                >
                  <option value="">保留已选内容</option>
                  {heads
                    .filter((h) => h.payload.screens.some((s) => s.id === id))
                    .map((h) => (
                      <option key={h.id} value={h.id}>
                        {label(h)} ·{" "}
                        {JSON.stringify(
                          h.payload.screens.find((s) => s.id === id)![field],
                        ).slice(0, 90)}
                      </option>
                    ))}
                </select>
              </div>
            ))}
          </div>
        ))}
      </div>
      <footer className="modal-footer">
        <button onClick={onClose}>稍后处理</button>
        <span />
        <button
          className="primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await api.save({
                payload: value,
                parents: record.heads,
                merge: true,
              });
              onSaved();
            } catch (e) {
              tell((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          保存合并版本
        </button>
      </footer>
    </Modal>
  );
}
if (!api.team)
  createRoot(document.getElementById("root")!).render(
    <>
      <DesktopTitleBar />
      <App />
    </>,
  );
