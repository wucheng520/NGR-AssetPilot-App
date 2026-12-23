const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { z } = require("zod");
const ID = /^[a-zA-Z0-9_-]{1,100}$/;
const id = z.string().regex(ID);
const gm = z.object({
  id,
  name: z.string().max(300),
  description: z.string().max(3000),
  command: z.string().max(12000),
});
const asset = z.object({
  id,
  hash: z.string().regex(/^[a-f0-9]{64}$/),
  ext: z.enum(["png", "jpg", "webp"]),
  name: z.string().max(500),
  current: z.boolean(),
  createdAt: z.string(),
});
const screen = z.object({
  id,
  name: z.string().trim().min(1).max(300),
  engines: z.array(z.string().max(500)).max(100),
  uiFigma: z.string().max(2000),
  assemblyFigma: z.string().max(2000).optional(),
  stitchFigma: z.string().max(2000),
  images: z.array(asset).max(1000),
  coverId: z.string(),
  gm: z.array(gm).max(100),
});
const system = z.object({
  id,
  name: z.string().trim().min(1).max(300),
  aliases: z.array(z.string().max(300)).max(100),
  category: z.string().max(100),
  tags: z.array(z.string().max(100)).max(100),
  description: z.string().max(10000),
  gm: z.array(gm).max(100),
  screens: z.array(screen).max(1000),
  engines: z.array(z.string().max(500)).max(100).optional(),
  uiFigma: z.string().max(2000).optional(),
  assemblyFigma: z.string().max(2000).optional(),
  stitchFigma: z.string().max(2000).optional(),
  maintainer: z.string().max(200).optional(),
  folderId: id.optional(),
  deleted: z.boolean().default(false),
});
const revision = z.object({
  format: z.literal(1),
  id,
  recordId: id,
  parents: z.array(id).max(100),
  editor: z.string().max(200),
  device: id,
  createdAt: z.string(),
  payload: system,
  checksum: z.string(),
});
const hash = (b) => crypto.createHash("sha256").update(b).digest("hex");
function seal(value) {
  return { ...value, checksum: hash(JSON.stringify(value)) };
}
function validRevision(value) {
  const r = revision.parse(value);
  const { checksum, ...body } = r;
  if (hash(JSON.stringify(body)) !== checksum || r.recordId !== r.payload.id)
    throw new Error("修订校验失败");
  return r;
}
async function atomicWrite(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = file + "." + crypto.randomUUID() + ".tmp";
  await fs.writeFile(temp, data, { flag: "wx" });
  await fs.rename(temp, file);
}
function resolveRecords(revs) {
  const map = new Map(revs.map((r) => [r.id, r]));
  const ready = new Map();
  const pending = new Set();
  function complete(r, trail = new Set()) {
    if (ready.has(r.id)) return true;
    if (pending.has(r.id) || trail.has(r.id)) {
      pending.add(r.id);
      return false;
    }
    const next = new Set([...trail, r.id]);
    if (
      r.parents.some(
        (p) =>
          !map.has(p) ||
          map.get(p).recordId !== r.recordId ||
          !complete(map.get(p), next),
      )
    ) {
      pending.add(r.id);
      return false;
    }
    ready.set(r.id, r);
    return true;
  }
  for (const r of revs) complete(r);
  const groups = new Map();
  for (const r of ready.values()) {
    const g = groups.get(r.recordId) || [];
    g.push(r);
    groups.set(r.recordId, g);
  }
  const records = [];
  for (const [recordId, list] of groups) {
    const parents = new Set(list.flatMap((r) => r.parents));
    const heads = list
      .filter((r) => !parents.has(r.id))
      .sort((a, b) => a.id.localeCompare(b.id));
    let current = heads[0];
    if (heads.length > 1) {
      const ancestors = (r) => {
        const s = new Set([r.id]);
        for (const p of r.parents)
          for (const a of ancestors(ready.get(p))) s.add(a);
        return s;
      };
      const sets = heads.map(ancestors);
      const common = list.filter((r) => sets.every((s) => s.has(r.id)));
      const depth = (r) =>
        r.parents.length
          ? 1 + Math.max(...r.parents.map((p) => depth(ready.get(p))))
          : 0;
      common.sort((a, b) => depth(b) - depth(a) || a.id.localeCompare(b.id));
      current = common[0] || heads[0];
    }
    records.push({
      recordId,
      payload: current.payload,
      revisionId: current.id,
      heads: heads.map((h) => h.id),
      conflict: heads.length > 1,
      editor: current.editor,
      updatedAt: current.createdAt,
    });
  }
  return { records, pending: pending.size };
}
class Library {
  constructor(root, cacheRoot, options = {}) {
    this.root = path.resolve(root);
    this.cacheRoot = cacheRoot;
    this.revisions = [];
    this.fileCache = new Map();
    this.persisted = new Set();
    this.snapshot = { records: [], pending: 0, warnings: [] };
    this.db = null;
    this.options = options;
  }
  async open() {
    this.manifest = JSON.parse(
      await fs.readFile(path.join(this.root, "library.json"), "utf8"),
    );
    if (!([1, 4].includes(this.manifest.format) || (this.options.shared && this.manifest.format === 2 && this.manifest.storage === 'shared-folder')) || !ID.test(this.manifest.id))
      throw new Error("不支持的资料库格式");
    await fs.mkdir(this.cacheRoot, { recursive: true });
    try {
      const { DatabaseSync } = require("node:sqlite");
      this.db = new DatabaseSync(
        path.join(this.cacheRoot, this.manifest.id + ".sqlite"),
      );
      this.db.exec(
        "PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY, revision TEXT, payload TEXT); CREATE TABLE IF NOT EXISTS revisions(id TEXT PRIMARY KEY, body TEXT)",
      );
      this.revisions = this.db
        .prepare("SELECT body FROM revisions")
        .all()
        .map((row) => validRevision(JSON.parse(row.body)));
    } catch (e) {
      this.cacheError = e.message;
    }
    await this.scan();
    return this;
  }
  close() {
    this.db?.close();
    this.db = null;
  }
  async scan() {
    await this.beforeScan?.();
    const previous = new Map(this.revisions.map((r) => [r.id, r]));
    const {records:all,warnings}=await require('./revision-cache.cjs').readRevisions(path.join(this.root,'revisions'),this.fileCache,(value,file)=>{
      const r=validRevision(value);if(file!==r.id+'.json')throw Error('文件名与修订不一致');return r;
    });
    for(const r of all)previous.delete(r.id);
    if(!previous.size&&all.length===this.revisions.length&&!warnings.length&&all.every(r=>this.revisionsById?.get(r.id)===r))return this.snapshot;
    // Incoming temporary/corrupt revisions must not remove the last good snapshot.
    for (const r of previous.values()) {
      all.push(r);
      warnings.push("等待修订恢复：" + r.id);
    }
    this.revisions = all;
    this.revisionsById=new Map(all.map(r=>[r.id,r]));
    this.snapshot = { ...resolveRecords(all), warnings };
    if (this.db) {
      const put = this.db.prepare(
        "INSERT OR REPLACE INTO records VALUES (?,?,?)",
      );
      const rev = this.db.prepare(
        "INSERT OR REPLACE INTO revisions VALUES (?,?)",
      );
      this.db.exec("BEGIN");
      try {
        for (const r of this.snapshot.records)
          put.run(r.recordId, r.revisionId, JSON.stringify(r.payload));
        for (const r of all) if(!this.persisted.has(r.id)){rev.run(r.id, JSON.stringify(r));}
        this.db.exec("COMMIT");
        for(const r of all)this.persisted.add(r.id);
      } catch (e) {
        this.db.exec("ROLLBACK");
        warnings.push("缓存更新失败：" + e.message);
      }
    }
    return this.snapshot;
  }
  async save(payload, parents, editor, device, { merge = false } = {}) {
    await this.beforeWrite?.();
    payload = system.parse(payload);
    await this.scan();
    const existing = this.snapshot.records.find(
      (r) => r.recordId === payload.id,
    );
    const heads = existing?.heads || [];
    if (
      JSON.stringify([...heads].sort()) !== JSON.stringify([...parents].sort())
    )
      throw new Error("资料已在其他窗口或电脑更新，请重新打开后保存。");
    if (existing?.conflict && !merge)
      throw new Error("这条资料存在冲突，请先合并版本。");
    const r = seal({
      format: 1,
      id: crypto.randomUUID(),
      recordId: payload.id,
      parents,
      editor: editor || "未命名维护者",
      device,
      createdAt: new Date().toISOString(),
      payload,
    });
    await (this.publish || atomicWrite)(
      path.join(this.writeRoot || this.root, "revisions", r.id + ".json"),
      JSON.stringify(r, null, 2),
    );
    await this.scan();
    await this.afterSave?.();
    return r;
  }
  async addImage(bytes, name) {
    await this.beforeWrite?.();
    if (bytes.length > 30 * 1024 * 1024)
      throw new Error("单张图片不能超过 30 MB");
    let ext;
    if (
      bytes
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    )
      ext = "png";
    else if (bytes[0] === 255 && bytes[1] === 216) ext = "jpg";
    else if (
      bytes.toString("ascii", 0, 4) === "RIFF" &&
      bytes.toString("ascii", 8, 12) === "WEBP"
    )
      ext = "webp";
    else throw new Error("请使用 PNG、JPEG 或 WebP 图片");
    const digest = hash(bytes);
    const file = path.join(this.writeRoot || this.root, "assets", digest + "." + ext);
    try {
      await fs.access(file);
    } catch {
      await (this.publish || atomicWrite)(file, bytes);
    }
    return {
      id: crypto.randomUUID(),
      hash: digest,
      ext,
      name: name || "粘贴图片",
      current: true,
      createdAt: new Date().toISOString(),
    };
  }
  assetPath(a) {
    if (
      !/^[a-f0-9]{64}$/.test(a.hash) ||
      !["png", "jpg", "webp"].includes(a.ext)
    )
      throw new Error("无效图片");
    return path.join(this.assetRoot || this.root, "assets", a.hash + "." + a.ext);
  }
  async imageEntries() {
    const candidates = [];
    const paths = new Map();
    for (const r of this.snapshot.records.filter((x) => !x.payload.deleted))
      for (const s of r.payload.screens)
        for (const a of s.images.filter((x) => x.current)) {
          const p = this.assetPath(a);
          paths.set(p, false);
          candidates.push({
            hash: a.hash,
            path: p,
            systemId: r.recordId,
            screenId: s.id,
            imageId: a.id,
          });
        }
    if(this.options.shared)return {entries:candidates,missing:0};
    const files=await fs.readdir(path.join(this.assetRoot || this.root,'assets'),{withFileTypes:true}).catch(()=>[]);
    for(const file of files)if(file.isFile())paths.set(path.join(this.assetRoot || this.root,'assets',file.name),true);
    const entries = this.options.shared ? candidates : candidates.filter((e) => paths.get(e.path));
    return { entries, missing: candidates.length - entries.length };
  }
  history(recordId) {
    return this.revisions
      .filter((r) => r.recordId === recordId)
      .sort(
        (a, b) =>
          b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
      );
  }
}
async function createLibrary(root, name, demo = false, { organizedMedia = false, currentCatalog = false } = {}) {
  await fs.mkdir(root, { recursive: true });
  if ((await fs.readdir(root)).length)
    throw new Error("请选择一个空文件夹，已有文件不会被覆盖");
  const manifest = {
    format: 1,
    id: crypto.randomUUID(),
    name: name || "我的游戏资料库",
    demo,
    ...(organizedMedia ? { mediaLayout: "system-project", readableMedia: "on-demand" } : {}),
    createdAt: new Date().toISOString(),
  };
  await fs.mkdir(path.join(root, "revisions"));
  await fs.mkdir(path.join(root, "assets"));
  await atomicWrite(path.join(root,'.gitignore'),'# 本机查询缓存和未完成文件不参与项目同步\n*.sqlite\n*.sqlite-wal\n*.sqlite-shm\n*.tmp\n*.lock/\n.qif-local/\n');
  if (currentCatalog) {
    const { CURRENT_FORMAT, writeCurrentCatalog } = require("./catalog-current.cjs");
    await writeCurrentCatalog(root, []);
    manifest.format = CURRENT_FORMAT;
  }
  await atomicWrite(
    path.join(root, "library.json"),
    JSON.stringify(manifest, null, 2),
  );
  return manifest;
}
function searchable(p) {
  return [
    p.name,
    ...p.aliases,
    p.category,
    ...p.tags,
    p.description,
    ...p.gm.flatMap((g) => [g.name, g.description, g.command]),
    ...p.screens.flatMap((s) => [
      s.name,
      ...s.engines,
      ...s.gm.flatMap((g) => [g.name, g.description, g.command]),
    ]),
  ]
    .join(" ")
    .toLowerCase();
}
function textRank(p, q) {
  q = q.trim().toLowerCase();
  if (!q) return 1;
  const names = [
    p.name,
    ...p.aliases,
    ...p.screens.flatMap((s) => [s.name, ...s.engines]),
  ].map((s) => s.toLowerCase());
  if (names.includes(q)) return 1000;
  if (names.some((x) => x.includes(q))) return 500;
  const text = searchable(p);
  if (text.includes(q)) return 200;
  const terms = q.split(/\s+/).filter(Boolean);
  return terms.every((t) => text.includes(t)) ? 50 : 0;
}
module.exports = {
  Library,
  createLibrary,
  resolveRecords,
  system,
  validRevision,
  seal,
  atomicWrite,
  textRank,
  hash,
};
