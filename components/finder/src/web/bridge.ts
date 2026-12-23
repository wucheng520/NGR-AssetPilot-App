import imageExtensions from "../../desktop/image-extensions.json";
let csrf = "";
let project = "";
const listeners = new Set<(event: any) => void>();
export const emit = (event: any) => listeners.forEach((fn) => fn(event));
export const showPanel = (panel: string, detail: any = {}) =>
  window.dispatchEvent(
    new CustomEvent("team-panel", { detail: { panel, ...detail } }),
  );
export function setProject(id: string) {
  project = id;
  if (window.quickUI) window.quickUI.projectId = id;
  emit({ event: "library-changed" });
}
export const projectURL = (suffix = "") => `/api/projects/${project}${suffix}`;
export const modelURL = (suffix = '') => `/api/models${suffix}?project=${project}`;
export async function request(url: string, method = "GET", body?: any, extra:Record<string,string>={}) {
  const headers: Record<string, string> = { "x-csrf-token": csrf,...extra };
  if (body !== undefined && !(body instanceof FormData))
    headers["Content-Type"] = "application/json";
  const r = await fetch(url, {
    method,
    headers,
    body:
      body instanceof FormData
        ? body
        : body === undefined
          ? undefined
          : JSON.stringify(body),
  });
  const data = await r
    .json()
    .catch(() => ({ error: "服务器返回了无法读取的内容" }));
  if (data.csrf) csrf = data.csrf;
  if (!r.ok) {
    if (r.status === 401 && !location.pathname.startsWith("/share/"))
      window.dispatchEvent(new Event("team-login-required"));
    throw Error(data.error || "请求失败");
  }
  return data;
}
export function filePicker(accept = "", directory = false): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = accept;
    if (directory) input.setAttribute("webkitdirectory", "");
    input.addEventListener("change", () => resolve([...(input.files || [])]), {
      once: true,
    });
    input.addEventListener("cancel", () => resolve([]), { once: true });
    input.click();
  });
}
export async function upload(files: File[], folderId = "", replace = "") {
  const all = [];
  const uploadProject = project;
  let done = 0;
  try {
  for (let i = 0; i < files.length; i++) {
    const f = files[i],
      data = new FormData();
    data.append("file", f);
    const query = new URLSearchParams();
    if (folderId) query.set("folder", folderId);
    if (replace) query.set("replace", replace);
    if (f.webkitRelativePath) query.set("relative", f.webkitRelativePath);
    emit({
      event: "upload-progress", project: uploadProject, state: "running",
      done: i,
      total: files.length,
      name: f.name,
    });
    const r = await request(`/api/projects/${uploadProject}/upload?` + query, "POST", data);
    all.push(...r.assets);
    done++;
  }
  emit({ event: "upload-progress", project: uploadProject, state: "complete", done, total: files.length });
  return all;
  } catch(e) {
    emit({ event: "upload-progress", project: uploadProject, state: "failed", done, total: files.length, error: String(e) });
    throw e;
  } finally {
    // Refresh files already uploaded and dismiss progress even if a later file fails.
    emit({ event: "library-changed" });

  }
}
const rpc = async (method: string, args: any = {}) => {
  const r = await request(projectURL("/rpc/" + method), "POST", args);
  if (!["search", "history"].includes(method))
    emit({ event: "library-changed" });
  return r;
};
const asData = (file: File): Promise<string> =>
  new Promise((res, rej) => {
    const reader = new FileReader();
    reader.onload = () => res(String(reader.result).split(",")[1]);
    reader.onerror = rej;
    reader.readAsDataURL(file);
  });
export async function copy(text: string) {
  if (navigator.clipboard && window.isSecureContext)
    return navigator.clipboard.writeText(text);
  const el = document.createElement("textarea");
  el.value = text;
  el.style.position = "fixed";
  el.style.opacity = "0";
  document.body.append(el);
  el.select();
  const ok = document.execCommand("copy");
  el.remove();
  if (!ok) throw Error("浏览器未允许复制，请选中文字后按 Ctrl+C");
}
export function installBridge() {
  if (!crypto.randomUUID)
    (crypto as any).randomUUID = () => {
      const b = crypto.getRandomValues(new Uint8Array(16));
      b[6] = (b[6] & 15) | 64;
      b[8] = (b[8] & 63) | 128;
      const s = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
      return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
    };
  window.quickUI = {
    team: true,
    onEvent: (fn: any) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    assetURL: (group: string, file: string) =>
      projectURL(`/files/${group}/${file}`),
    assetFile: (id: string, variant = "original") =>
      projectURL(
        `/assets/${id}/file?variant=${variant}`,
      ),
    boot: async () => {
      const b = await request(projectURL("/boot"));
      window.quickUI.statuses = b.project.settings.statuses;
      window.quickUI.role = b.role;
      window.quickUI.brand = b.project.settings.brand;
      window.quickUI.logo = b.project.settings.logo
        ? projectURL("/logo?v=" + b.project.settings.logo)
        : "";
      window.quickUI.watermark = b.project.settings.watermark;
      return b;
    },
    list: async () => (await request(projectURL("/boot"))).library,
    catalogList: () => request(projectURL("/catalog")),
    search: (args: any) => rpc("search", args),
    save: (args: any) => rpc("save", args),
    history: (args: any) => rpc("history", args),
    restore: (args: any) => rpc("restore", args),
    addImage: (args: any) => rpc("addImage", args),
    catalogSave: (args: any) => rpc("catalogSave", args),
    catalogPreview: (args: any) => rpc("catalogPreview", args),
    pickImages: async () => {
      const result = [];
      for (const f of await filePicker("image/*"))
        result.push(
          await rpc("addImage", { base64: await asData(f), name: f.name }),
        );
      return result;
    },
    catalogImport: async (args: any) => {
      const files = await filePicker("", !!args.directory);
      if (!files.length) return [];
      const chosen = args.imagesOnly ? files.filter(f => imageExtensions.includes(f.name.split('.').pop()!.toLowerCase())) : files;
      if (!chosen.length) throw Error("所选文件夹及子文件夹中没有可导入的图片");
      return upload(chosen, args.folderId);
    },
    importDirectory: async (folderId = "") =>
      upload(await filePicker("", true), folderId),
    upload,
    catalogReplace: async ({ id }: any) => {
      const files = await filePicker();
      if (files[0]) await upload([files[0]], "", id);
    },
    catalogReveal: ({ id }: any) =>
      window.open(
        projectURL(`/assets/${id}/file?download=1`),
        "_blank",
        "noopener",
      ),
    catalogExport: async ({ ids }: any) => {
      showPanel("分享", { ids });
      return null;
    },
    offlineExport: ({ ids }: any) =>
      window.open(
        projectURL("/export?ids=" + encodeURIComponent(ids.join(","))),
        "_blank",
        "noopener",
      ),
    commentsExportURL: (id: string, format: string) =>
      projectURL(
        "/comments-export?format=" + format + "&ids=" + encodeURIComponent(id),
      ),
    catalogCommentsExport: async ({ ids }: any) => {
      window.open(
        projectURL(
          "/comments-export?format=xlsx&ids=" +
            encodeURIComponent(ids.join(",")),
        ),
        "_blank",
        "noopener",
      );
      return undefined;
    },
    copy: ({ text }: any) => copy(text),
    openFigma: ({ url }: any) => {
      const u = new URL(url);
      if (
        u.protocol !== "https:" ||
        !["figma.com", "www.figma.com"].includes(u.hostname)
      )
        throw Error("请输入 Figma HTTPS 链接");
      window.open(url, "_blank", "noopener,noreferrer");
    },
    chooseLibrary: () => showPanel("项目"),
    createLibrary: () => showPanel("项目"),
    createDemo: () => showPanel("项目"),
    taskSnapshot: (args: any) => request(`/api/projects/${args.project}/tasks?` + new URLSearchParams({page:String(args.page||1),q:args.q||'',state:args.state||''})),
    taskAction: (args: any) => request(projectURL('/jobs/'+args.id),'POST',{action:args.action}),
    teamTasks: () => showPanel("处理任务"),
    updater: (args:any) => (window as any).quickStorage?.updater ? (window as any).quickStorage.updater(args) : request('/api/updater','POST',args),
    teamSettings: () => showPanel("设置"),
    teamLibrary: () => showPanel("项目"),
    shareList: () => showPanel("分享"),
    eagle: () => showPanel("Eagle 导入"),
    loadModels: () => request(modelURL('/load'), "POST"),
    index: () => request(modelURL('/index'), "POST"),
    pauseIndex: () => request(modelURL('/pause'), "POST"),
    updateSettings: () => {
      showPanel("设置");
      return {};
    },
    chooseModels: () => showPanel("模型"),
    rebuildIndex: () => request(modelURL('/index'), "POST"),
    openDataFolder: (args?: {kind?: string}) => request(projectURL('/storage/reveal'),'POST',{kind:args?.kind==='assets'?'media':'workspace'}),
    ackTray: () => {},
    quit: () => request("/api/logout", "POST").then(() => location.reload()),
  };
}
