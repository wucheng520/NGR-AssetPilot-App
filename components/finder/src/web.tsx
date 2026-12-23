import React, { useState, useEffect } from "react";
import { TaskCenter } from "./TaskCenter";
import { AppLogo } from "./AppLogo";
import StoragePanel from './web/StoragePanel';
import { AppearanceSettings } from "./AppearanceSettings";
import { UpdateSettings } from "./UpdateSettings";
import { createRoot } from "react-dom/client";
import {
  X,
  Users,
  Link2,
  Database,
  Settings,
  LogOut,
  Activity,
  Search,
  FolderPlus,
  ArrowLeft,
  Copy,
  Shield,
  Upload,
  Image,
  Lock,
  ChevronRight,
} from "lucide-react";
import {
  installBridge,
  request,
  setProject,
  projectURL,
  modelURL,
  emit,
  showPanel,
  copy,
  filePicker,
} from "./web/bridge";
import "./style.css";
import "./seek.css";
import "./web/team.css";
installBridge();
const AssetPreview = React.lazy(() =>
  import("./AssetPreview").then((m) => ({ default: m.AssetPreview })),
);
const Review = React.lazy(() =>
  import("./Review").then((m) => ({ default: m.Review })),
);
const App = React.lazy(() =>
  import("./main").then((m) => ({ default: m.App })),
);
const timestamp = (v: string) => new Date(v).toLocaleString("zh-CN");
function Dialog({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="team-overlay">
      <section className="team-dialog" role="dialog" aria-label={title}>
        <header>
          <h2>{title}</h2>
          <button aria-label="关闭" onClick={close}>
            <X size={18} />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}
function ErrorLine({ error }: { error: string }) {
  return error ? (
    <p role="alert" className="team-error">
      {error}
    </p>
  ) : null;
}
function Auth({ session, onLogin }: { session: any; onLogin: () => void }) {
  const [username, setUsername] = useState(""),
    [name, setName] = useState(""),
    [password, setPassword] = useState(""),
    [token, setToken] = useState(""),
    [demo, setDemo] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await request(
        session.setup ? "/api/setup" : "/api/login",
        "POST",
        session.setup
          ? { username, name, password, token, demo }
          : { username, password },
      );
      onLogin();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="team-auth">
      <div className="team-auth-brand">
        <AppLogo size={64} />
        <span>
          快速找界面<small>团队素材库</small>
        </span>
      </div>
      <form onSubmit={submit}>
        <span className="team-eyebrow">
          {session.setup
            ? "WELCOME TO YOUR WORKSPACE"
            : "YOUR CREATIVE WORKSPACE"}
        </span>
        <h1>{session.setup ? "开始建立团队资料库" : "登录工作空间"}</h1>
        <p>
          {session.setup
            ? "账号和素材保存在这台电脑。先创建你自己的管理员账号。"
            : "搜索、整理与审阅，让每份素材都容易找到。"}
        </p>
        {session.setup && (
          <>
            <label>
              首次设置密钥
              <input
                aria-label="首次设置密钥"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                required
                autoComplete="off"
              />
            </label>
            <small>
              在服务器电脑打开 server-data /
              首次设置密钥.txt，复制文件内容。首次设置完成后此文件自动删除。
            </small>
            <label>
              显示名称
              <input
                aria-label="显示名称"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </label>
          </>
        )}
        <label>
          账号
          <input
            autoFocus
            aria-label="账号"
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </label>
        <label>
          密码
          <input
            aria-label="密码"
            type="password"
            autoComplete={session.setup ? "new-password" : "current-password"}
            minLength={session.setup ? 10 : 1}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        {session.setup && (
          <label className="team-check">
            <input
              type="checkbox"
              checked={demo}
              onChange={(e) => setDemo(e.target.checked)}
            />
            建立独立演示项目，包含 30 个虚构游戏系统
          </label>
        )}
        <ErrorLine error={error} />
        <button
          className="primary"
          disabled={busy || (session.setup && !session.local)}
        >
          {busy ? "正在连接…" : session.setup ? "创建管理员并进入" : "登录"}
          <ChevronRight size={16} />
        </button>
        {session.setup && !session.local && (
          <p className="team-error">
            请在服务器电脑通过 http://localhost:5678 完成首次设置。
          </p>
        )}
      </form>
      <footer>素材原件 · 编辑历史 · 本地 AI 搜索</footer>
    </main>
  );
}
function ProjectsView({
  items,
  user,
  onSelect,
  onRefresh,
}: {
  items: any[];
  user: any;
  onSelect: (p: any) => void;
  onRefresh: () => void;
}) {
  const [create, setCreate] = useState(false),
    [name, setName] = useState(""),
    [demo, setDemo] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <main className="team-projects">
      <div className="team-page-heading">
        <div>
          <span className="team-eyebrow">WORKSPACE</span>
          <h1>项目</h1>
          <p>选择一个资料库，开始查找与协作。</p>
        </div>
        {!!user.admin && (
          <button className="primary" onClick={() => setCreate(true)}>
            <FolderPlus size={16} />
            新建项目
          </button>
        )}
      </div>
      <div className="team-project-grid">
        {items.map((p) => (
          <button
            className="team-project-card"
            key={p.id}
            onClick={() => onSelect(p)}
          >
            <div className="team-project-cover">
              {p.settings?.logo ? (
                <img
                  className="team-brand-logo"
                  src={`/api/projects/${p.id}/logo?v=${p.settings.logo}`}
                  alt="项目图标"
                />
              ) : (
                <Database size={40} />
              )}
              <span>{p.settings?.brand || "快速找界面"}</span>
            </div>
            <b>{p.name}</b>
            <small>
              {p.role === "admin"
                ? "项目管理员"
                : p.role === "editor"
                  ? "可编辑"
                  : "只读浏览"}{" "}
              · {p.public ? "团队公开" : "仅项目成员"}
            </small>
          </button>
        ))}
        {!items.length && (
          <div className="team-empty">
            <Database size={36} />
            <h2>还没有可访问的项目</h2>
            <p>
              {user.admin
                ? "创建一个空白项目或使用演示数据。"
                : "请让管理员把你加入项目。"}
            </p>
          </div>
        )}
      </div>
      {create && (
        <Dialog title="新建项目" close={() => setCreate(false)}>
          <form
            className="team-form"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              try {
                const p = await request("/api/projects", "POST", {
                  name,
                  demo,
                });
                setCreate(false);
                onRefresh();
                onSelect(p);
              } catch (e) {
                setError(String(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            <label>
              项目名称
              <input
                autoFocus
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label className="team-check">
              <input
                type="checkbox"
                checked={demo}
                onChange={(e) => setDemo(e.target.checked)}
              />
              加入演示素材（独立新项目）
            </label>
            <ErrorLine error={error} />
            <button className="primary" disabled={busy}>
              创建项目
            </button>
          </form>
        </Dialog>
      )}
    </main>
  );
}
const defaultShare = (ids: string[]) => ({
  name: "素材评审",
  ids,
  password: "",
  expires: null,
  download: false,
  comments: true,
  metadata: false,
  fields: ["name", "tags", "status", "description"],
  editFields: [],
  watermark: "",
  layout: "grid",
  sort: "name",
  brand: "",
});
function EagleImporter({ onError }: { onError: (s: string) => void }) {
  const [preview, setPreview] = useState<any>(null),
    [busy, setBusy] = useState(false),
    [result, setResult] = useState<any>(null);
  async function inspect() {
    setBusy(true);
    try {
      const files = await filePicker(".eaglepack,.zip");
      if (!files[0]) return;
      const form = new FormData();
      form.append("file", files[0]);
      setPreview(await request(projectURL("/eagle/preview"), "POST", form));
      setResult(null);
    } catch (e) {
      onError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function commit(action: string) {
    setBusy(true);
    try {
      const r = await request(projectURL("/eagle/" + preview.token), "POST", {
        action,
      });
      setPreview(null);
      setResult(r);
      emit({ event: "library-changed" });
    } catch (e) {
      onError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="team-pane">
      <h3>导入 EaglePack</h3>
      <p>
        保留文件夹、标签、星级、描述与颜色，跳过已删除素材。原文件进入独立的导入文件夹，不覆盖当前资料。
      </p>
      <button disabled={busy} onClick={inspect}>
        {busy ? "正在处理…" : "选择 .eaglepack / 资料库 ZIP"}
      </button>
      {preview && (
        <>
          <h4>导入预览 · {preview.count} 个素材</h4>
          <p>
            文件夹：{preview.folders.join("、") || "未分类"} · 解压体积{" "}
            {(preview.bytes / 1048576).toFixed(1)} MB
          </p>
          {preview.examples.map((a: any, i: number) => (
            <div className="team-list-row" key={i}>
              <b>{a.name}</b>
              <small>
                {a.tags?.join(" · ")} {"★".repeat(a.rating || 0)}
              </small>
            </div>
          ))}
          {preview.warnings.map((w: string, i: number) => (
            <p className="team-error" key={i}>
              {w}
            </p>
          ))}
          <div className="team-actions">
            <button disabled={busy} onClick={() => commit("cancel")}>
              取消
            </button>
            <button
              className="primary"
              disabled={busy}
              onClick={() => commit("import")}
            >
              导入 {preview.count} 个素材
            </button>
          </div>
        </>
      )}
      {result?.count && <p>已导入 {result.count} 个素材，预览在后台生成。</p>}
    </div>
  );
}
function ShareManager({
  ids = [],
  onError,
}: {
  ids?: string[];
  onError: (s: string) => void;
}) {
  const [shares, setShares] = useState<any[]>([]),
    [draft, setDraft] = useState<any>(ids.length ? defaultShare(ids) : null),
    [editId, setEditId] = useState(""),
    [link, setLink] = useState(""),
    [busy, setBusy] = useState(false);
  const refresh = () =>
    request(projectURL("/shares"))
      .then(setShares)
      .catch((e) => onError(String(e)));
  useEffect(() => {
    refresh();
  }, []);
  async function save() {
    setBusy(true);
    try {
      const body = { ...draft };
      if (editId && body.password === "__unchanged") delete body.password;
      const r = await request(
        projectURL("/shares" + (editId ? "/" + editId : "")),
        editId ? "PATCH" : "POST",
        body,
      );
      setLink(location.origin + (r.url || "/share/" + editId));
      setDraft(null);
      await refresh();
    } catch (e) {
      onError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="team-pane">
      <h3>分享链接</h3>
      <p className="muted">
        选择素材后点击工具栏“分享”。关闭链接会立即阻止后续访问和下载。
      </p>
      {link && (
        <div className="team-copy-link">
          <input readOnly value={link} />
          <button onClick={() => copy(link).catch((e) => onError(String(e)))}>
            <Copy size={16} />
            复制
          </button>
          <a href={link} target="_blank" rel="noreferrer">
            打开
          </a>
        </div>
      )}
      {shares.map((s) => (
        <div className="team-list-row" key={s.id}>
          <div>
            <b>{s.name}</b>
            <small>
              {s.revoked ? "已关闭" : "开放中"} ·{" "}
              {s.password ? "需要密码" : "免密码"} ·{" "}
              {s.options.expires
                ? "到期 " + timestamp(s.options.expires)
                : "长期有效"}
            </small>
          </div>
          <button
            onClick={() => {
              setDraft({
                ...s.options,
                password: s.password ? "__unchanged" : "",
              });
              setEditId(s.id);
            }}
          >
            管理
          </button>
          <button
            onClick={() =>
              copy(location.origin + s.url).catch((e) => onError(String(e)))
            }
          >
            复制链接
          </button>
          <a
            href={projectURL("/shares/" + s.id + "/qr")}
            target="_blank"
            rel="noreferrer"
          >
            二维码
          </a>
          <button
            onClick={async () => {
              try {
                await request(projectURL("/shares/" + s.id), "PATCH", {
                  ...s.options,
                  revoked: !s.revoked,
                });
                await refresh();
              } catch (e) {
                onError(String(e));
              }
            }}
          >
            {s.revoked ? "重新开放" : "关闭链接"}
          </button>
        </div>
      ))}
      {draft && (
        <div className="team-share-editor">
          <h3>
            {editId ? "修改分享设置" : "创建分享"} · {draft.ids.length} 个选择项
          </h3>
          <div className="team-form-grid">
            <label>
              分享名称
              <input
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </label>
            <label>
              访问密码（至少 10 个字符）
              <input
                type="password"
                placeholder={
                  draft.password === "__unchanged" ? "已设置，留空可清除" : ""
                }
                value={draft.password === "__unchanged" ? "" : draft.password}
                onChange={(e) =>
                  setDraft({ ...draft, password: e.target.value })
                }
              />
            </label>
            <label>
              有效期
              <input
                type="datetime-local"
                value={
                  draft.expires
                    ? new Date(
                        new Date(draft.expires).getTime() -
                          new Date().getTimezoneOffset() * 60000,
                      )
                        .toISOString()
                        .slice(0, 16)
                    : ""
                }
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    expires: e.target.value
                      ? new Date(e.target.value).toISOString()
                      : null,
                  })
                }
              />
            </label>
            <label>
              水印文字
              <input
                value={draft.watermark}
                onChange={(e) =>
                  setDraft({ ...draft, watermark: e.target.value })
                }
              />
            </label>
            <label>
              分享品牌名称
              <input
                value={draft.brand}
                onChange={(e) => setDraft({ ...draft, brand: e.target.value })}
              />
            </label>
            <label>
              布局
              <select
                value={draft.layout}
                onChange={(e) => setDraft({ ...draft, layout: e.target.value })}
              >
                <option value="grid">网格</option>
                <option value="list">列表</option>
              </select>
            </label>
          </div>
          <div className="team-checks">
            {[
              ["download", "允许下载"],
              ["comments", "允许评论"],
              ["metadata", "显示文件元数据"],
            ].map(([key, label]) => (
              <label className="team-check" key={key}>
                <input
                  type="checkbox"
                  checked={draft[key]}
                  onChange={(e) =>
                    setDraft({ ...draft, [key]: e.target.checked })
                  }
                />
                {label}
              </label>
            ))}
          </div>
          <h4>访客可查看的字段</h4>
          <div className="team-checks">
            {[
              ["name", "名称"],
              ["tags", "标签"],
              ["rating", "评分"],
              ["status", "状态"],
              ["description", "描述"],
              ["game", "游戏系统 / Figma / GM"],
            ].map(([key, label]) => (
              <label className="team-check" key={key}>
                <input
                  type="checkbox"
                  checked={draft.fields.includes(key)}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      fields: e.target.checked
                        ? [...draft.fields, key]
                        : draft.fields.filter((v: string) => v !== key),
                    })
                  }
                />
                {label}
              </label>
            ))}
          </div>
          <h4>访客可编辑的字段</h4>
          <div className="team-checks">
            {[
              ["tags", "标签"],
              ["rating", "评分"],
              ["status", "状态"],
              ["description", "描述"],
            ].map(([key, label]) => (
              <label className="team-check" key={key}>
                <input
                  type="checkbox"
                  checked={draft.editFields.includes(key)}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      editFields: e.target.checked
                        ? [...draft.editFields, key]
                        : draft.editFields.filter((v: string) => v !== key),
                    })
                  }
                />
                {label}
              </label>
            ))}
          </div>
          {!draft.download && (
            <p className="muted">
              图片、视频及 PDF / Office
              文档可生成带水印预览；音频提供压缩试听。其他工程附件需允许下载。
            </p>
          )}
          <div className="team-actions">
            <button onClick={() => setDraft(null)}>取消</button>
            <button className="primary" disabled={busy} onClick={save}>
              {busy ? "保存中…" : "保存分享"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
function Management({
  initial,
  project,
  user,
  close,
  changed,
  select,
}: {
  initial: any;
  project: any;
  user: any;
  close: () => void;
  changed: () => void;
  select:(p:any)=>void;
}) {
  const [tab, setTab] = useState(
      initial.panel === "设置" ? "外观" : initial.panel,
    ),
    [error, setError] = useState(""),
    [users, setUsers] = useState<any[]>([]),
    [editUser, setEditUser] = useState<any>(null),
    [members, setMembers] = useState<any[]>([]),
    [jobs, setJobs] = useState<any[]>([]),
    [events, setEvents] = useState<any[]>([]),
    [ai, setAI] = useState<any>({}),
    [modelDir, setModelDir] = useState(""),
    [downloadSource, setDownloadSource] = useState('mirror'),
    [form, setForm] = useState({
      username: "",
      name: "",
      password: "",
      admin: false,
    }),
    [busy, setBusy] = useState(false),
    [settingsHeads,setSettingsHeads]=useState<string[]>([]),
    [oldPassword, setOldPassword] = useState(""),
    [newPassword, setNewPassword] = useState(""),
    [config, setConfig] = useState({
      name: project?.name || "",
      public: !!project?.public,
      settings: {
        brand: project?.settings?.brand || "",
        watermark: project?.settings?.watermark || "",
        statuses: project?.settings?.statuses || [
          "未标记",
          "待制作",
          "制作中",
          "待审核",
          "已完成",
        ],
        tags: project?.settings?.tags || [],
      },
    });
  const run = async (fn: () => Promise<any>) => {
    setError("");
    setBusy(true);
    try {
      return await fn();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  const refresh = async () => {
    if (tab === "账号") setUsers(await request("/api/users"));
    if (tab === "成员") setMembers(await request(projectURL("/members")));

    if (tab === "动态") setEvents(await request(projectURL("/events")));
    if (tab === "模型") {
      const state = await request(modelURL());
      setAI(state);
      setModelDir((v) => v || state.path || "");
    }
  };
  useEffect(() => {
    if(project?.storage==='shared-folder')request(projectURL('/storage')).then(s=>setSettingsHeads(s.settingsHeads||[])).catch(e=>setError(String(e)));
  },[project?.id]);
  useEffect(() => {
    run(refresh);
    const timer = setInterval(() => {
      if (["模型", "动态"].includes(tab)) refresh().catch(() => {});
    }, 2500);
    return () => clearInterval(timer);
  }, [tab]);
  const tabs = [
    "外观",
    ...(['localhost','127.0.0.1','[::1]'].includes(location.hostname)&&user.admin?['软件更新']:[]),
    ...(['localhost','127.0.0.1','[::1]'].includes(location.hostname)?['项目与存储']:[]),
    ...(project
      ? ["项目设置", ...(project.storage==='shared-folder'?[]:["成员", "分享"]), "Eagle 导入", "处理任务", "动态", "模型"]
      : []),
    ...(user.admin ? ["账号"] : []),
    "我的账号",
  ];
  useEffect(() => {
    if (ai.download?.status === 'complete' && ai.path) setModelDir(ai.path);
  }, [ai.download?.status, ai.path]);
  return (
    <Dialog title="团队管理" close={close}>
      <div className="team-manager">
        <nav>
          {tabs.map((t) => (
            <button
              key={t}
              className={tab === t ? "active" : ""}
              onClick={() => setTab(t)}
            >
              {t}
            </button>
          ))}
        </nav>
        <div className="team-manager-content">
          <ErrorLine error={error} />
          {tab === "外观" && <AppearanceSettings />}
          {tab === "软件更新" && <UpdateSettings />}
          {tab==='项目与存储'&&<StoragePanel project={project} onSelect={p=>{select(p);close();}}/>}
          {tab === "Eagle 导入" && <EagleImporter onError={setError} />}
          {tab === "分享" && (
            <ShareManager ids={initial.ids} onError={setError} />
          )}
          {tab === "项目设置" && (
            <form
              className="team-form"
              onSubmit={(e) => {
                e.preventDefault();
                run(async () => {
                  await request(projectURL(), "PATCH", config,{'x-project-revision':JSON.stringify(settingsHeads)});
                  if(project.storage==='shared-folder')setSettingsHeads((await request(projectURL('/storage'))).settingsHeads||[]);
                  changed();
                  emit({ event: "library-changed" });
                });
              }}
            >
              <h3>项目设置</h3>
              <label>
                项目名称
                <input
                  value={config.name}
                  onChange={(e) =>
                    setConfig({ ...config, name: e.target.value })
                  }
                />
              </label>
              <label className="team-check" hidden={project?.storage==='shared-folder'}>
                <input
                  type="checkbox"
                  checked={config.public}
                  onChange={(e) =>
                    setConfig({ ...config, public: e.target.checked })
                  }
                />
                所有已登录的团队成员均可浏览
              </label>
              <label>
                品牌名称
                <input
                  value={config.settings.brand}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      settings: { ...config.settings, brand: e.target.value },
                    })
                  }
                />
              </label>
              <div className="team-actions">
                <button
                  type="button"
                  onClick={() =>
                    run(async () => {
                      const [file] = await filePicker("image/*");
                      if (!file) return;
                      const body = new FormData();
                      body.append("file", file);
                      await request(projectURL("/logo"), "POST", body);
                      changed();
                      emit({ event: "library-changed" });
                    })
                  }
                >
                  上传项目图标
                </button>
                <button
                  type="button"
                  onClick={() =>
                    run(async () => {
                      await request(projectURL("/logo"), "DELETE");
                      changed();
                      emit({ event: "library-changed" });
                    })
                  }
                >
                  移除项目图标
                </button>
              </div>
              <label>
                项目预览水印
                <input
                  value={config.settings.watermark}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      settings: {
                        ...config.settings,
                        watermark: e.target.value,
                      },
                    })
                  }
                />
              </label>
              <label>
                素材状态（每行一个）
                <textarea
                  value={config.settings.statuses.join("\n")}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      settings: {
                        ...config.settings,
                        statuses: e.target.value.split("\n"),
                      },
                    })
                  }
                />
              </label>
              <label>
                常用标签（逗号分隔）
                <textarea
                  value={config.settings.tags.join(",")}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      settings: {
                        ...config.settings,
                        tags: e.target.value.split(/[,，]/).filter(Boolean),
                      },
                    })
                  }
                />
              </label>
              <button className="primary" disabled={busy}>
                保存项目设置
              </button>
              <p className="muted">
                {project?.storage==='shared-folder'?'权限由 Windows / NAS 文件系统管理；资料、评论与设置共享，账号和会话留在本机。':'权限由本机团队服务器执行；请勿让多个服务器同时写入同一个 server-data 目录。'}
              </p>
            </form>
          )}
          {tab === "成员" && (
            <div className="team-pane">
              <h3>项目成员</h3>
              <p>移出成员后，其项目接口与文件访问立即失效。</p>
              {members.map((m) => (
                <div className="team-list-row" key={m.id}>
                  <div>
                    <b>{m.name}</b>
                    <small>
                      {m.username}
                      {m.disabled ? " · 已停用" : ""}
                    </small>
                  </div>
                  <select
                    aria-label={m.name + "权限"}
                    value={m.role || ""}
                    onChange={(e) =>
                      run(async () => {
                        await request(projectURL("/members/" + m.id), "PUT", {
                          role: e.target.value || null,
                        });
                        await refresh();
                      })
                    }
                  >
                    <option value="">非项目成员</option>
                    <option value="viewer">浏览者</option>
                    <option value="editor">编辑者</option>
                    <option value="admin">项目管理员</option>
                  </select>
                </div>
              ))}
            </div>
          )}
          {tab === "账号" && (
            <div className="team-pane">
              <h3>团队账号</h3>
              {users.map((u) => (
                <div className="team-list-row" key={u.id}>
                  <div>
                    <b>{u.name}</b>
                    <small>
                      {u.username} · {u.admin ? "管理员" : "普通成员"}
                      {u.disabled ? " · 已停用" : ""}
                    </small>
                  </div>
                  <button onClick={() => setEditUser({ ...u, password: "" })}>
                    编辑账号
                  </button>
                  <button
                    disabled={u.id === user.id}
                    onClick={() =>
                      run(async () => {
                        await request("/api/users/" + u.id, "PATCH", {
                          disabled: !u.disabled,
                        });
                        await refresh();
                      })
                    }
                  >
                    {u.disabled ? "启用" : "停用"}
                  </button>
                </div>
              ))}
              {editUser && (
                <form
                  className="team-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    run(async () => {
                      await request("/api/users/" + editUser.id, "PATCH", {
                        name: editUser.name,
                        admin: !!editUser.admin,
                        ...(editUser.password
                          ? { password: editUser.password }
                          : {}),
                      });
                      setEditUser(null);
                      await refresh();
                    });
                  }}
                >
                  <h4>编辑 {editUser.username}</h4>
                  <label>
                    显示名称
                    <input
                      required
                      value={editUser.name}
                      onChange={(e) =>
                        setEditUser({ ...editUser, name: e.target.value })
                      }
                    />
                  </label>
                  <label>
                    重设密码（留空则不修改）
                    <input
                      type="password"
                      autoComplete="new-password"
                      minLength={10}
                      value={editUser.password}
                      onChange={(e) =>
                        setEditUser({ ...editUser, password: e.target.value })
                      }
                    />
                  </label>
                  <label className="team-check">
                    <input
                      type="checkbox"
                      disabled={editUser.id === user.id}
                      checked={!!editUser.admin}
                      onChange={(e) =>
                        setEditUser({ ...editUser, admin: e.target.checked })
                      }
                    />
                    服务器管理员
                  </label>
                  <div className="team-actions">
                    <button type="button" onClick={() => setEditUser(null)}>
                      取消编辑
                    </button>
                    <button className="primary" disabled={busy}>
                      保存账号
                    </button>
                  </div>
                </form>
              )}
              <form
                className="team-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  run(async () => {
                    await request("/api/users", "POST", form);
                    setForm({
                      username: "",
                      name: "",
                      password: "",
                      admin: false,
                    });
                    await refresh();
                  });
                }}
              >
                <h4>新建账号</h4>
                <label>
                  账号
                  <input
                    value={form.username}
                    required
                    onChange={(e) =>
                      setForm({ ...form, username: e.target.value })
                    }
                  />
                </label>
                <label>
                  显示名称
                  <input
                    value={form.name}
                    required
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                </label>
                <label>
                  初始密码
                  <input
                    type="password"
                    minLength={10}
                    value={form.password}
                    required
                    onChange={(e) =>
                      setForm({ ...form, password: e.target.value })
                    }
                  />
                </label>
                <label className="team-check">
                  <input
                    type="checkbox"
                    checked={form.admin}
                    onChange={(e) =>
                      setForm({ ...form, admin: e.target.checked })
                    }
                  />
                  服务器管理员
                </label>
                <button className="primary" disabled={busy}>
                  创建账号
                </button>
              </form>
            </div>
          )}
          {tab === "模型" && (
            <div className="team-pane">
              <h3>{project?.storage==='shared-folder'?'共享模型与本机 AI':'服务器本地 AI'}</h3>
              <p className="muted">完整软件已内置 Chinese-CLIP 与 DINOv2，启动后自动加载；共享项目会自动复用模型与已有识别结果。下方保留下载修复和自定义目录入口。</p>
              {!!user.admin ? <section className="team-model-download">
                <h4>在线下载模型</h4>
                <p>Chinese-CLIP + DINOv2 · 约 {Math.ceil((ai.download?.total || 841552549) / 1024 / 1024)} MB</p>
                <label>下载来源<select value={downloadSource} disabled={busy || ai.download?.active} onChange={e=>setDownloadSource(e.target.value)}>
                  <option value="mirror">HF-Mirror 镜像（国内网络）</option>
                  <option value="official">Hugging Face 官方源</option>
                </select></label>
                <p className="muted">{project?.storage==='shared-folder'?'模型下载到共享项目，只需下载一次。每台电脑校验并缓存模型，自动同步已有识别结果。':'下载到服务器电脑，校验完成后自动填写模型目录。'}关闭设置后仍会继续；中断后可继续下载。</p>
                <p className="muted">模型来源：<a href="https://huggingface.co/OFA-Sys/chinese-clip-vit-base-patch16" target="_blank" rel="noreferrer">Chinese-CLIP</a> · <a href="https://huggingface.co/facebook/dinov2-small" target="_blank" rel="noreferrer">DINOv2</a></p>
                {ai.download && <div role="status" className="team-download-status">
                  <b>{ai.download.phase}</b>
                  {ai.download.file && <small>{ai.download.file}</small>}
                  <progress aria-label="模型下载进度" max={ai.download.total || 1} value={ai.download.done || 0}/>
                  <small>{((ai.download.done || 0)/1048576).toFixed(1)} / {((ai.download.total || 0)/1048576).toFixed(1)} MB</small>
                  {ai.download.error && <ErrorLine error={ai.download.error}/>}
                </div>}
                <div className="team-actions">
                  <button className="primary" disabled={busy || ai.download?.active} onClick={()=>run(async()=>{
                    const download = await request(modelURL('/download'),'POST',{source:downloadSource});
                    setAI((v:any)=>({...v,download}));
                  })}>{ai.download?.status === 'error' ? '重试下载' : ai.download?.status === 'cancelled' ? '继续下载' : ai.download?.status === 'complete' ? '检查 / 修复模型' : '在线下载模型'}</button>
                  {ai.download?.active && <button disabled={busy} onClick={()=>run(async()=>{
                    await request(modelURL('/cancel-download'),'POST'); await refresh();
                  })}>取消下载</button>}
                </div>
                {ai.download?.status === 'complete' && <p>模型已下载并配置。点击下方“加载模型并建立索引”即可启用。</p>}
              </section> : <p className="muted">请联系服务器管理员下载并配置模型。</p>}
              {!!user.admin && (
                <label>
                  {project?.storage==='shared-folder'?'已有模型包目录（将复制到共享项目）':'模型包目录（服务器电脑）'}
                  <input
                    value={modelDir}
                    onChange={(e) => setModelDir(e.target.value)}
                  />
                  <button
                    disabled={busy || ai.download?.active}
                    onClick={() =>
                      run(() =>
                        request("/api/model-path?project="+project?.id, "POST", { path: modelDir }),
                      )
                    }
                  >
                    保存目录
                  </button>
                </label>
              )}
              <p>
                {ai.phase} · {ai.device || "未加载"} · {ai.done || 0} /{" "}
                {ai.total || 0}
              </p>
              <progress max={ai.total || 1} value={ai.done || 0} />
              <div className="team-actions">
                <button
                  disabled={busy || !user.admin || ai.download?.active}
                  onClick={() =>
                    run(async () => {
                      await request(modelURL('/load'), "POST");
                      await request(modelURL('/index'), "POST");
                      const state = await request(modelURL());
                      setModelDir(state.path || '');
                      await refresh();
                    })
                  }
                >
                  加载模型并建立索引
                </button>
                <button
                  disabled={busy || !user.admin || ai.download?.active}
                  onClick={() =>
                    run(async () => {
                      await request(modelURL('/index'), "POST");
                      await refresh();
                    })
                  }
                >
                  建立 / 继续索引
                </button>
                <button
                  disabled={!user.admin || ai.download?.active}
                  onClick={() =>
                    run(() => request(modelURL('/pause'), "POST"))
                  }
                >
                  暂停
                </button>
              </div>
              <p className="muted">
                沿用 models 文件夹内的 Chinese-CLIP 与
                DINOv2。搜索截图只进入临时目录，搜索结束即删除。服务器会按项目权限限制候选范围。
              </p>
            </div>
          )}
          {tab === "处理任务" && <TaskCenter project={project.id} onModels={()=>setTab("模型")}/>}
          {tab === "动态" && (
            <div className="team-pane">
              <h3>项目动态</h3>
              {events
                .slice()
                .reverse()
                .map((e) => (
                  <div className="team-list-row" key={e.id}>
                    <div>
                      <b>
                        {e.actor || "系统 / 分享访客"} · {e.kind}
                      </b>
                      <small>{timestamp(e.created)}</small>
                    </div>
                  </div>
                ))}
            </div>
          )}
          {tab === "我的账号" && (
            <form
              className="team-form"
              onSubmit={(e) => {
                e.preventDefault();
                run(async () => {
                  await request("/api/password", "POST", {
                    oldPassword,
                    password: newPassword,
                  });
                  setOldPassword("");
                  setNewPassword("");
                  setError("密码已更新，其他已登录设备需要重新登录。");
                });
              }}
            >
              <h3>{user.name}</h3>
              <label>
                当前密码
                <input
                  type="password"
                  value={oldPassword}
                  onChange={(e) => setOldPassword(e.target.value)}
                  required
                />
              </label>
              <label>
                新密码
                <input
                  type="password"
                  minLength={10}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                />
              </label>
              <button className="primary">更新密码</button>
            </form>
          )}
        </div>
      </div>
    </Dialog>
  );
}
function SharePage({ id }: { id: string }) {
  const [info, setInfo] = useState<any>(null),
    [data, setData] = useState<any>(null),
    [password, setPassword] = useState(""),
    [error, setError] = useState(""),
    [selected, setSelected] = useState<any>(null),
    [name, setName] = useState(""),
    [comment, setComment] = useState(""),
    [review, setReview] = useState<any>(null);
  const refresh = async () => {
    const i = await request(`/api/shares/${id}/info`);
    setInfo(i);
    if (!i.locked) setData(await request(`/api/shares/${id}`));
  };
  useEffect(() => {
    refresh().catch((e) => setError(String(e)));
  }, [id]);
  const act = async (fn: () => Promise<any>) => {
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(String(e));
    }
  };
  if (!data)
    return (
      <main className="team-auth">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            act(async () => {
              await request(`/api/shares/${id}/unlock`, "POST", { password });
              await refresh();
            });
          }}
        >
          <Lock size={28} />
          <h1>{info?.name || "素材分享"}</h1>
          <ErrorLine error={error} />
          {info?.locked && (
            <>
              <label>
                分享密码
                <input
                  autoFocus
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </label>
              <button className="primary">查看素材</button>
            </>
          )}
        </form>
      </main>
    );
  const gateway = {
    guest: true,
    catalogImport: async () => {
      const files = await filePicker();
      const result = [];
      for (const file of files) {
        const form = new FormData();
        form.append("file", file);
        result.push(
          await request(`/api/shares/${id}/attachments`, "POST", form),
        );
      }
      return result;
    },
    comments: data.options.comments,
    onEvent: () => () => {},
    catalogList: async () => {
      const d = await request(`/api/shares/${id}`);
      return {
        records: [
          ...d.comments.map((c: any) => ({
            recordId: c.id,
            payload: c,
            heads: [],
            editor: c.editor,
          })),
          ...(d.attachments || []).map((a: any) => ({
            recordId: a.id,
            payload: a,
            heads: [],
          })),
        ],
      };
    },
    assetFile: (aid: string) => `/api/shares/${id}/assets/${aid}/file`,
    catalogSave: async ({ payload }: any) => {
      if (
        payload.canEdit !== undefined ||
        data.comments.some((c: any) => c.id === payload.id)
      )
        return request(`/api/shares/${id}/comments/${payload.id}`, "PATCH", {
          name: payload.name,
          resolved: payload.resolved,
          deleted: payload.deleted,
        });
      const { id: cid, kind, author, ...body } = payload;
      return request(`/api/shares/${id}/comments`, "POST", body);
    },
  };
  return (
    <div className="team-share-page">
      <header>
        <AppLogo size={40} />
        {data.logo && (
          <img className="team-brand-logo" src={data.logo} alt="项目图标" />
        )}
        <h1>{data.options.brand || "快速找界面"}</h1>
        <span>{data.name}</span>
      </header>
      <ErrorLine error={error} />
      <div className={"team-shared-assets " + data.options.layout}>
        {[...data.assets]
          .sort((a: any, b: any) =>
            String(a[data.options.sort] || "").localeCompare(
              String(b[data.options.sort] || ""),
              "zh-CN",
            ),
          )
          .map((a: any) => (
            <button
              key={a.id}
              onClick={() => {
                setSelected(a);
              }}
            >
              {a.type === "image" ? (
                <img src={a.url} loading="lazy" alt={a.name || "素材"} />
              ) : a.type === "video" ? (
                <video preload="metadata" src={a.url} />
              ) : (
                <Database size={42} />
              )}
              <b>{a.name || "素材"}</b>
              <small>
                {a.tags?.join(" · ")} {a.status}
              </small>
            </button>
          ))}
      </div>
      {selected && (
        <Dialog
          title={selected.name || "审阅素材"}
          close={() => setSelected(null)}
        >
          <div className="team-share-review">
            <div className="team-share-media">
              {selected.type === "image" ? (
                <img src={selected.url} alt={selected.name} />
              ) : selected.type === "video" ? (
                <video controls src={selected.url} />
              ) : selected.type === "audio" ? (
                <audio controls src={selected.url} />
              ) : (
                <React.Suspense fallback={<p>读取预览…</p>}>
                  <AssetPreview
                    asset={{ ...selected, url: selected.url }}
                  />
                </React.Suspense>
              )}
              {data.options.watermark && (
                <span className="team-watermark">{data.options.watermark}</span>
              )}
            </div>
            <aside>
              <p>{selected.description}</p>
              <button
                className="primary"
                onClick={() => {
                  setReview(selected);
                  setSelected(null);
                }}
              >
                打开标注审阅
              </button>
              {selected.canDownload && (
                <a
                  className="team-download"
                  href={
                    (selected.url) +
                    ((selected.url).includes("?") ? "&" : "?") +
                    "download=1"
                  }
                >
                  下载文件
                </a>
              )}
              {data.comments
                .filter((c: any) => c.assetId === selected.id)
                .map((c: any) => (
                  <div className="team-comment" key={c.id}>
                    <b>{c.editor}</b>
                    <small>
                      {timestamp(c.updatedAt)}
                      {c.resolved ? " · 已解决" : ""}
                    </small>
                    <p>{c.name}</p>
                  </div>
                ))}
              {data.options.comments && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    act(async () => {
                      await request(`/api/shares/${id}/comments`, "POST", {
                        assetId: selected.id,
                        name: comment,
                        displayName: name,
                      });
                      setComment("");
                      await refresh();
                    });
                  }}
                >
                  <label>
                    你的称呼
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      required
                    />
                  </label>
                  <label>
                    评论
                    <textarea
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      required
                    />
                  </label>
                  <button className="primary">发布评论</button>
                </form>
              )}
              {data.options.editFields.map((field: string) => (
                <label key={field}>
                  {
                    (
                      {
                        rating: "评分",
                        status: "状态",
                        description: "描述",
                        tags: "标签",
                      } as any
                    )[field]
                  }
                  <input
                    defaultValue={
                      field === "tags"
                        ? selected.tags?.join(",")
                        : selected[field] || ""
                    }
                    onBlur={(e) =>
                      act(async () => {
                        const value =
                          field === "rating"
                            ? Number(e.target.value)
                            : field === "tags"
                              ? e.target.value.split(/[,，]/).filter(Boolean)
                              : e.target.value;
                        await request(
                          `/api/shares/${id}/assets/${selected.id}`,
                          "PATCH",
                          { [field]: value },
                        );
                        await refresh();
                      })
                    }
                  />
                </label>
              ))}
            </aside>
          </div>
        </Dialog>
      )}
      {review && (
        <React.Suspense fallback={null}>
          <Review
            asset={review}
            library="share"
            gateway={gateway}
            close={() => {
              setReview(null);
              refresh().catch((e) => setError(String(e)));
            }}
            tell={setError}
          />
        </React.Suspense>
      )}
    </div>
  );
}
function TeamApp() {
  const [accountMode, setAccountMode] = useState(false);
  const [session, setSession] = useState<any>(null),
    [items, setItems] = useState<any[]>([]),
    [project, setCurrent] = useState<any>(null),
    [panel, setPanel] = useState<any>(null),
    [error, setError] = useState(""),
    [uploadState, setUploadState] = useState<any>(null);
  const [storage,setStorage]=useState<any>(null);
  const refresh = async (enterDefault = false) => {
    const s = await request("/api/session");
    setSession(s);
    if(s.localDataPath&&(window as any).quickStorage?.rememberServicePath)void (window as any).quickStorage.rememberServicePath(s.localDataPath).catch(()=>{});
    if (s.user) {
      const rows = await request("/api/projects");
      setItems(rows);
      if (enterDefault && s.quickStart && rows.length) {
        const first=rows.find((p:any)=>p.recent)||rows[0];
        setProject(first.id);
        setCurrent(first);
      }
    }
  };
  useEffect(() => {
    refresh(true).catch((e) => setError(String(e)));
    const onPanel = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (d.panel === "项目") {
        setCurrent(null);
        refresh();
      } else setPanel(d);
    };
    const logout = () => {
      setSession(null);
      setCurrent(null);
      refresh();
    };
    window.addEventListener("team-panel", onPanel);
    window.addEventListener("team-login-required", logout);
    return () => {
      window.removeEventListener("team-panel", onPanel);
      window.removeEventListener("team-login-required", logout);
    };
  }, []);
  useEffect(() => {
    if (!project) return;
    let last = 0,
      stopped = false;
    const poll = async () => {
      try {
        const events = await request(projectURL("/events?after=" + last));
        if (stopped) return;
        if (events.length) {
          last = Math.max(...events.map((e: any) => e.id));
          emit({ event: "library-changed" });
        }
        const ai = await request(modelURL());
        if (!stopped) emit({ event: "progress", ...ai });
        if(project.storage==='shared-folder'){const s=await request(projectURL('/storage'));if(!stopped)setStorage(s);}
      } catch (e) {
        if (!stopped) setError(String(e));
      }
    };
    const timer = setInterval(poll, 4000);
    const off = window.quickUI.onEvent((e: any) => {
      if (e.event === "upload-progress")
        setUploadState(e.state === "running" ? e : null);
    });
    return () => {
      stopped = true;
      clearInterval(timer);
      off();
    };
  }, [project?.id]);
  const choose = (p: any) => {
    setStorage(null);
    setProject(p.id);
    setCurrent(p);
    if(session?.local)request('/api/storage/recent','POST',{id:p.id}).catch(()=>{});
  };
  if (!session)
    return (
      <div className="team-loading">
        <Database size={30} />
        <p>{error || "正在连接团队服务器…"}</p>
      </div>
    );
  if (!session.user)
    return <Auth session={session} onLogin={() => refresh()} />;
  return (
    <div className="team-app">
      {storage?.storage==='shared-folder'&&!storage.writable&&<div className="storage-banner" role="status">{storage.phase}。未保存的编辑内容仍保留。</div>}
      {!project&&session.local&&<button className="storage-open-entry" onClick={()=>setPanel({panel:'项目与存储'})}>打开 / 新建共享文件夹项目</button>}

      {accountMode && (
        <Dialog title="启用账号登录" close={() => setAccountMode(false)}>
          <form
            className="team-form"
            onSubmit={async (e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              try {
                await request("/api/local-account", "POST", {
                  username: data.get("username"),
                  password: data.get("password"),
                });
                setAccountMode(false);
                await refresh();
              } catch (e) {
                setError(String(e));
              }
            }}
          >
            <p>设置账号后，下次打开需要登录。已有资料会保留。</p>
            <label>
              账号
              <input name="username" required autoComplete="username" />
            </label>
            <label>
              密码（至少 10 位）
              <input
                name="password"
                type="password"
                minLength={10}
                maxLength={200}
                required
                autoComplete="new-password"
              />
            </label>
            <button type="button" onClick={() => setAccountMode(false)}>
              取消
            </button>
            <button type="submit">保存并启用</button>
            <ErrorLine error={error} />
          </form>
        </Dialog>
      )}
      {project ? (
        <React.Suspense
          fallback={<div className="team-loading">加载素材库…</div>}
        >
          <App key={project.id} />
        </React.Suspense>
      ) : (
        <ProjectsView
          items={items}
          user={session.user}
          onSelect={choose}
          onRefresh={refresh}
        />
      )}
      <ErrorLine error={error} />
      {uploadState && (
        <div className="team-upload-status">
          <Upload size={16} />
          上传 {uploadState.done + 1}/{uploadState.total} · {uploadState.name}
        </div>
      )}
      {panel && (
        <Management
          key={panel.panel}
          initial={panel}
          project={project}
          user={session.user}
          close={() => setPanel(null)}
          changed={refresh}
          select={choose}
        />
      )}
    </div>
  );
}
const shareId = location.pathname.match(/^\/share\/([\w-]+)$/)?.[1];
createRoot(document.getElementById("root")!).render(
  shareId ? <SharePage id={shareId} /> : <TeamApp />,
);
