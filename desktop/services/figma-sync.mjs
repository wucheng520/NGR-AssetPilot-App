import path from "node:path";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";

class SyncError extends Error {}

function message(error) {
  if (error instanceof SyncError) return error.message;
  if (error.code?.startsWith("E")) return "无法保存，请检查目录权限、路径长度和剩余空间";
  return "请求失败，请检查网络连接后重试";
}

async function replace(file, data) {
  const temp = file + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temp, data);
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

function label(node) {
  return node.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 40).trim() + "_" + node.id.replace(/\W/g, "-");
}

function collect(document) {
  function frames(parent) {
    return (parent.children || []).flatMap(child => {
      if (child.visible === false) return [];
      if (child.type === "SECTION") return frames(child);
      return child.type === "FRAME" ? [{ id: child.id, name: child.name }] : [];
    });
  }
  return document.children.map(page => ({ id: page.id, name: page.name, frames: frames(page) }));
}

export class FigmaSync {
  jobs = [];
  controller = new AbortController();

  constructor({ root, fetch, safeStorage, choose }) {
    this.file = path.join(root, "figma-sync.json");
    this.fetch = fetch;
    this.storage = safeStorage;
    this.choose = choose;
  }

  async start() {
    try {
      const saved = JSON.parse(await readFile(this.file, "utf8"));
      if (!Array.isArray(saved)) throw new Error();
      this.jobs = saved;
    } catch (error) {
      if (error.code !== "ENOENT") this.problem = "无法读取本机采集配置";
    }
    this.timer = setInterval(() => this.tick(), 15000);
    this.tick();
  }

  tick() {
    if (this.active || this.problem) return;
    const job = this.jobs.find(item => item.enabled && item.next <= Date.now());
    if (job) void this.request({ action: "check", key: job.key }).then(result => {
      if (result.error) {
        job.status = result.error;
        job.next = Date.now() + job.minutes * 60000;
      }
    });
  }

  async dispose() {
    clearInterval(this.timer);
    this.controller.abort();
    await this.active;
  }

  async commit(jobs) {
    await replace(this.file, JSON.stringify(jobs));
    this.jobs = jobs;
  }

  async request(input) {
    if (this.problem) return { error: this.problem };
    if (input.action === "list") {
      return { jobs: this.jobs.map(({ secret, ...job }) => job), progress: this.progress };
    }
    if (this.active) return { error: "正在处理其他采集任务，请稍后重试" };
    try {
      this.active = this.execute(input);
      return await this.active;
    } catch (error) {
      return { error: message(error) };
    } finally {
      this.progress = "";
      this.active = null;
    }
  }

  async execute(input) {
    const { action, key } = input;
    let job = this.jobs.find(item => item.key === key);
    if (action === "choose") {
      this.folder = await this.choose() || this.folder;
      return { folder: this.folder };
    }
    if (action === "preview") {
      const match = /^https:\/\/(?:www\.)?figma\.com\/(?:design|file)\/([a-zA-Z0-9]+)(?:[/?#]|$)/.exec(input.url);
      if (!match) throw new SyncError("请粘贴 Figma 设计文件链接");
      const fileKey = match[1];
      job = this.jobs.find(item => item.key === fileKey);
      if (!this.storage.isEncryptionAvailable()) throw new SyncError("系统加密不可用，请重新登录 Windows");
      const secret = input.token ? this.storage.encryptString(input.token).toString("base64") : job?.secret;
      if (!secret) throw new SyncError("请填写个人访问令牌");
      const token = this.decrypt(secret);
      await this.api("files/" + fileKey + "/meta", token);
      const file = await this.structure(fileKey, token);
      this.preview = { ...file, key: fileKey, secret };
      this.folder = job?.folder;
      return { ...file, key: fileKey, folder: this.folder, selection: job?.selection, minutes: job?.minutes };
    }
    if (action === "save") {
      if (!this.preview || this.preview.key !== key || !this.folder) throw new SyncError("请读取文件并选择保存目录");
      const { pages, name, secret } = this.preview;
      const ids = new Set(input.selection);
      const selection = pages.flatMap(page => ids.has(page.id) ? [page.id] : page.frames.map(frame => frame.id).filter(id => ids.has(id)));
      if (!selection.length || ![15, 30, 60, 360, 1440].includes(input.minutes)) throw new SyncError("请选择页面或画板及采集间隔");
      job = { key, name, secret, selection, minutes: input.minutes, folder: this.folder, enabled: true, next: 0 };
      await this.commit([...this.jobs.filter(item => item.key !== key), job]);
    }
    if (!job) throw new SyncError("找不到订阅文件");
    if (action === "remove") {
      await this.commit(this.jobs.filter(item => item !== job));
      if (this.preview?.key === key) this.preview = null;
      return {};
    }
    if (action === "toggle") {
      await this.commit(this.jobs.map(item => item === job ? { ...job, enabled: !job.enabled } : item));
      return {};
    }
    if (!["save", "check", "export"].includes(action)) throw new SyncError("操作无效");
    this.progress = job.name + " · 检查中";
    const updated = { ...job };
    if (action === "export") delete updated.version;
    try {
      updated.status = await this.sync(updated, action === "save" ? this.preview : null, action === "export");
    } catch (error) {
      updated.status = "采集失败 · " + message(error);
      updated.retry = error.retry || 0;
    }
    updated.checked = Date.now();
    updated.next = Math.max(updated.checked + job.minutes * 60000, updated.retry || 0);
    await this.commit(this.jobs.map(item => item === job ? updated : item));
    return { status: updated.status };
  }

  decrypt(secret) {
    try {
      return this.storage.decryptString(Buffer.from(secret, "base64"));
    } catch {
      throw new SyncError("请重新填写个人访问令牌");
    }
  }

  async get(url, token) {
    const response = await this.fetch(url, {
      headers: token ? { "X-Figma-Token": token } : {},
      credentials: "omit", redirect: token ? "error" : "follow",
      signal: AbortSignal.any([this.controller.signal, AbortSignal.timeout(90000)]),
    });
    if (response.status === 429) {
      const error = new SyncError("已达到 Figma 请求上限，请稍后重试");
      error.retry = Date.now() + Number(response.headers.get("retry-after") || 60) * 1000;
      throw error;
    }
    if (token && [401, 403, 404].includes(response.status)) throw new SyncError("请检查文件链接、访问权限和令牌的读取范围");
    if (!response.ok) throw new SyncError("下载失败（HTTP " + response.status + "）");
    return response;
  }

  async api(route, token) {
    return (await this.get("https://api.figma.com/v1/" + route, token)).json();
  }

  async structure(key, token) {
    const file = await this.api("files/" + key, token);
    return { name: file.name, version: file.version, pages: collect(file.document) };
  }

  async sync(job, preview, force) {
    const token = this.decrypt(job.secret);
    if (!preview && !force) {
      const { file } = await this.api("files/" + job.key + "/meta", token);
      if (job.version && file.version === job.version) return "版本无变化";
    }
    const file = preview || await this.structure(job.key, token);
    const selected = new Set(job.selection);
    const targets = file.pages.flatMap(page => page.frames
      .filter(frame => selected.has(page.id) || selected.has(frame.id))
      .map(frame => ({ page, frame })));
    if (!targets.length) throw new SyncError("没有可导出的画板，请检查选区和可见性");
    let saved = 0;
    const root = path.join(job.folder, "Figma_" + job.key);
    for (let offset = 0; offset < targets.length; offset += 20) {
      const batch = targets.slice(offset, offset + 20);
      const query = new URLSearchParams({ ids: batch.map(item => item.frame.id).join(","), format: "png", version: file.version });
      const { images } = await this.api("images/" + job.key + "?" + query, token);
      for (const { page, frame } of batch) {
        this.progress = file.name + " · 已保存 " + saved + "/" + targets.length;
        if (!images[frame.id]?.startsWith("https://")) continue;
        const response = await this.get(images[frame.id]);
        const png = Buffer.from(await response.arrayBuffer());
        if (!png.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) continue;
        const folder = path.join(root, label(page));
        await mkdir(folder, { recursive: true });
        await replace(path.join(folder, label(frame) + ".png"), png);
        saved++;
      }
    }
    if (saved !== targets.length) throw new SyncError("已保存 " + saved + "/" + targets.length + " 张，请重试");
    job.version = file.version;
    job.name = file.name;
    return "已保存 " + saved + " 张 PNG";
  }
}
