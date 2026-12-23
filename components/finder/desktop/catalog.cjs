// Catalog state is independent of system revisions.
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { createReadStream } = require("node:fs");
const { seal, hash, atomicWrite, resolveRecords } = require("./library.cjs");
const lockfile = require("proper-lockfile");
const {
  CURRENT_FORMAT, currentCatalogFile, readCurrentCatalog, writeCurrentCatalog,
  currentRecordsDir, currentRecordName,
} = require("./catalog-current.cjs");
const { readRevisions } = require("./revision-cache.cjs");
const ID = /^[a-zA-Z0-9_-]{1,160}$/;
const FILE = /^[a-f0-9]{64}\.[a-z0-9]{1,16}$/;
const BATCH = /^([a-f0-9]{64})\.batch\.json$/;
const MAX_BATCH_REVISIONS = 45;

function mediaFolders(records) {
  const { planTree } = require("./readable-tree.cjs");
  return new Map(planTree([], records.filter(record => record.payload.kind === "folder"))
    .entries.map(entry => [entry.id, entry.rel]));
}

async function hashFile(file) {
  const digest = crypto.createHash("sha256");
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest("hex");
}
class Catalog {
  constructor(root, { perRecord = false, currentWritesOnly = false } = {}) {
    this.root = root;
    this.revisions = new Map();
    this.fileCache = new Map();
    this.currentRecordCache = new Map();
    this.legacy = new Map();
    this.perRecord = perRecord;
    this.currentWritesOnly = currentWritesOnly;
  }
  async scan() {
    await this.beforeScan?.();
    const dir = path.join(this.root, "catalog", "revisions");
    const manifest = JSON.parse(await fs.readFile(path.join(this.root, "library.json"), "utf8").catch(error => {
      if (error.code === "ENOENT") return "{}";
      throw error;
    }));
    this.organizedMedia = manifest.mediaLayout === "system-project";
    if (this.organizedMedia) {
      const base = path.join(this.root, "media");
      const files = await fs.readdir(base, { recursive: true, withFileTypes: true }).catch(error => {
        if (error.code === "ENOENT") return [];
        throw error;
      });
      this.mediaPaths = new Map();
      this.mediaFiles = new Set();
      for (const file of files) {
        if (!file.isFile() || !FILE.test(file.name)) continue;
        const relative = path.relative(base, path.join(file.parentPath, file.name));
        this.mediaFiles.add(relative.toLowerCase());
        if (this.mediaPaths.has(file.name)) continue;
        this.mediaPaths.set(file.name, relative);
      }
    }
    const currentFormat = manifest.format === CURRENT_FORMAT;
    const current = await readRevisions(currentRecordsDir(this.root), this.currentRecordCache,
      (revision, name) => {
        this.validateRevisions([revision]);
        if (revision.parents.length || currentRecordName(revision.recordId) !== name) {
          throw Error("当前目录记录校验失败");
        }
        return revision;
      });
    this.currentOnly = currentFormat || this.perRecord || current.names.length > 0;
    this.separateCurrent = this.perRecord || current.names.length > 0;

    let base;
    if (currentFormat) {
      const revisions = await readCurrentCatalog(this.root);
      this.validateRevisions(revisions);
      base = new Map(revisions.map(revision => [revision.id, revision]));
    } else {
      const incoming = await readRevisions(dir, this.fileCache, null, (raw, name) => this.decodeRevisions(raw, name));
      current.warnings.push(...incoming.warnings);
      for (const revision of incoming.records) {
        const prior = this.legacy.get(revision.id);
        if (prior && prior.checksum !== revision.checksum) {
          current.warnings.push("同一修订编号的内容不一致：" + revision.id);
        } else {
          this.legacy.set(revision.id, revision);
        }
      }
      base = this.legacy;
    }
    const snapshot = resolveRecords([...base.values()]);
    if (this.separateCurrent) {
      const overlay = resolveRecords(current.records).records;
      const replaced = new Set(overlay.map(record => record.recordId));
      snapshot.records = [
        ...snapshot.records.filter(record => !replaced.has(record.recordId)),
        ...overlay,
      ].sort((a, b) => a.recordId.localeCompare(b.recordId));
      const byId = new Map(current.records.map(revision => [revision.id, revision]));
      this.revisions = new Map(snapshot.records.map(record => [
        record.revisionId, byId.get(record.revisionId) ?? base.get(record.revisionId),
      ]));
    } else {
      this.revisions = base;
    }
    this.snapshot = { ...snapshot, warnings: current.warnings };
    if (this.organizedMedia) this.mediaFolders = mediaFolders(this.snapshot.records);
    return this.snapshot;
  }
  decodeRevisions(raw, name) {
    const batch = BATCH.exec(name);
    if (batch && hash(raw) !== batch[1]) throw Error('修订批次校验失败');
    const data = JSON.parse(raw);
    if (batch && (data?.format !== 1 || !Array.isArray(data.revisions) ||
        !data.revisions.length || data.revisions.length > MAX_BATCH_REVISIONS)) {
      throw Error('修订批次格式无效');
    }
    const revisions = batch ? data.revisions : [data];
    this.validateRevisions(revisions, batch ? undefined : name);
    return revisions;
  }
  validateRevisions(revisions, name) {
    const ids = new Set();
    for (const revision of revisions) {
      const {checksum, ...body} = revision;
      if (typeof revision.id !== 'string' || !ID.test(revision.id) ||
          typeof revision.recordId !== 'string' || !ID.test(revision.recordId) ||
          checksum !== hash(JSON.stringify(body)) || revision.payload?.id !== revision.recordId ||
          !Array.isArray(revision.parents) || (name && name !== revision.id+'.json') ||
          ids.has(revision.id)) throw Error('修订校验失败');
      this.validate(revision.payload);
      ids.add(revision.id);
    }
  }
  validate(p) {
    if (p?.kind === 'folder') {
      if (p.maintainer !== undefined && (typeof p.maintainer !== 'string' || p.maintainer.length > 200)) throw Error('维护者名称无效');
      if (p.engines !== undefined && (!Array.isArray(p.engines) || p.engines.length > 100 || p.engines.some(v=>typeof v!=='string'||v.length>1000))) throw Error('工程名列表无效');
      for (const key of ['uiFigma','stitchFigma','assemblyFigma']) if (p[key]) {
        let url;try {url=new URL(p[key]);} catch {throw Error('请输入有效的 Figma 链接');}
        if(typeof p[key]!=='string'||p[key].length>2000||url.protocol!=='https:'||!(url.hostname==='figma.com'||url.hostname.endsWith('.figma.com')))throw Error('请填写 https://www.figma.com/ 开头的 Figma 链接');
      }
      if(p.gm!==undefined&&(!Array.isArray(p.gm)||p.gm.length>100||p.gm.some(g=>!g||['name','description','command'].some(k=>typeof g[k]!=='string'||g[k].length>10000))))throw Error('GM 指令格式无效或内容过长');
    }
    if (
      !p ||
      !ID.test(p.id) ||
      !["folder", "asset", "comment", "collection", "project-settings"].includes(p.kind)
    )
      throw Error("无效的素材记录");
    if (
      typeof p.name !== "string" ||
      p.name.length > 1000 ||
      JSON.stringify(p).length > 200000
    )
      throw Error("记录过大或名称无效");
    if (p.file && !FILE.test(p.file)) throw Error("无效的文件地址");
    if (p.folderId && !ID.test(p.folderId)) throw Error("无效的文件夹");
    if (
      p.kind === "asset" &&
      (!Number.isInteger(p.rating || 0) || p.rating < 0 || p.rating > 5)
    )
      throw Error("评分应为 0–5");
  }
  async save(payload, parents = [], editor = "本机用户") {
    await this.beforeWrite?.();
    this.validate(payload);
    await this.scan();
    if (!this.currentOnly) {
      if (this.currentWritesOnly) throw Error("目录格式已更改，请重新打开资料库");
      const { publishLegacyCatalogRevision } = require("../server/legacy-catalog-writer.cjs");
      return this.saveCurrentPayload(payload, parents, editor, publishLegacyCatalogRevision);
    }

    const currentLock = this.separateCurrent
      ? currentRecordsDir(this.root)
      : currentCatalogFile(this.root);
    await fs.mkdir(path.dirname(currentLock), { recursive: true });
    const release = await lockfile.lock(currentLock, {
      realpath: false,
      retries: { retries: 12, minTimeout: 30, maxTimeout: 250 },
    });
    try {
      await this.scan();
      if (!this.currentOnly || currentLock !== (this.separateCurrent ? currentRecordsDir(this.root) : currentCatalogFile(this.root))) {
        throw Error("目录格式已更改，请重新打开资料库");
      }
      if (this.snapshot.pending || this.snapshot.warnings.length) throw Error("目录尚未同步完整，请同步后重试");
      return await this.saveCurrentPayload(payload, parents, editor);
    } finally {
      await release();
    }
  }
  async saveCurrentPayload(payload, parents, editor, publishLegacy) {
    const current = this.snapshot.records.find(
      (r) => r.recordId === payload.id,
    );
    if (
      JSON.stringify([...(current?.heads || [])].sort()) !==
      JSON.stringify([...parents].sort())
    )
      throw Error(this.currentOnly ? "资料已被修改，请刷新后重试" : "资料已被修改，请刷新后重试；冲突双方均已保留");
    if (this.currentOnly && current?.conflict) throw Error("当前记录有未解决的同步冲突");
    if (payload.kind === "folder") {
      const seen = new Set([payload.id]);
      let cursor = payload.folderId;
      while (cursor) {
        if (seen.has(cursor)) throw Error("文件夹不能移动到自身或子文件夹");
        seen.add(cursor);
        cursor = this.snapshot.records.find((r) => r.recordId === cursor)
          ?.payload.folderId;
      }
    }
    const move = this.organizedMedia && await this.prepareOrganizedOriginals(payload, current?.payload);
    const r = seal({
      format: 1,
      id: crypto.randomUUID(),
      recordId: payload.id,
      parents: this.currentOnly ? [] : parents,
      editor,
      device: "catalog",
      createdAt: new Date().toISOString(),
      payload,
    });
    if (this.separateCurrent) {
      await atomicWrite(path.join(currentRecordsDir(this.root), currentRecordName(payload.id)), JSON.stringify(r));
    } else if (this.currentOnly) {
      const records = [...this.revisions.values()].filter(entry => entry.recordId !== payload.id);
      await writeCurrentCatalog(this.root, [...records, r]);
    } else {
      await publishLegacy(this, r);
      this.legacy.set(r.id, r);
    }
    await this.scan();
    const cleanupPending = move && !await this.retireOrganizedCopies(move);
    await this.afterSave?.();
    return cleanupPending ? { ...r, cleanupPending } : r;
  }
  filePath(file, folderId) {
    if (!FILE.test(file)) throw Error("无效的文件地址");
    const folder = this.mediaFolders?.get(folderId);
    const preferred = folder && path.join(folder, file);
    const relative = preferred && this.mediaFiles?.has(preferred.toLowerCase())
      ? preferred : this.mediaPaths?.get(file) ?? file;
    return path.join(this.assetRoot || this.root, "media", relative);
  }
  async prepareOrganizedOriginals(payload, before) {
    if (payload.deleted) return;
    const folderUpdate = payload.kind === "folder" &&
      (!before || before.folderId !== payload.folderId || before.name !== payload.name || before.deleted);
    const placeAsset = payload.kind === "asset" && payload.file && before &&
      (before.folderId !== payload.folderId || before.file !== payload.file || before.deleted);
    if (!folderUpdate && !placeAsset) return;
    const records = this.snapshot.records.filter(record => record.recordId !== payload.id);
    records.push({ recordId: payload.id, payload });
    const nextFolders = folderUpdate ? mediaFolders(records) : this.mediaFolders;
    const { ReadableTree } = require("./readable-tree.cjs");
    const tree = new ReadableTree(this.root);
    const base = path.join(this.root, "media");
    const copies = new Map();
    const directories = new Set();
    if (folderUpdate) {
      for (const [id, previous] of this.mediaFolders) {
        if (nextFolders.get(id) !== previous) directories.add(previous);
      }
    }
    for (const { payload: item } of records) {
      if (item.kind !== "asset" || item.deleted || !item.file) continue;
      if (placeAsset && item.id !== payload.id) continue;
      const destination = nextFolders.get(item.folderId);
      if (folderUpdate && destination === this.mediaFolders.get(item.folderId)) continue;
      if (!destination || destination.split("/").length < 2)
        throw Error("请将素材放到系统下的工程文件夹");
      const source = this.filePath(item.file, placeAsset ? before.folderId : item.folderId);
      const relativeSource = path.relative(base, source).split(path.sep).join("/");
      await tree.safe(this.root, "media/" + relativeSource);
      const relativeTarget = destination + "/" + item.file;
      const target = await tree.safe(this.root, "media/" + relativeTarget, true);
      if (source.toLowerCase() === target.toLowerCase()) continue;
      const expected = item.file.split(".")[0];
      const previousFolder = this.mediaFolders.get(placeAsset ? before.folderId : item.folderId);
      if (previousFolder && relativeSource === previousFolder + "/" + item.file &&
          (folderUpdate || before.file === item.file)) {
        // A source can still serve another record. Check its ownership after publishing.
        copies.set(relativeSource, { target: relativeTarget, file: item.file });
      }
      try {
        if (await hashFile(target) !== expected) throw Error("新目录已有校验不符的同名原件");
        continue;
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      const temporary = target + "." + crypto.randomUUID() + ".tmp";
      try {
        await fs.copyFile(source, temporary);
        if (await hashFile(temporary) !== expected) throw Error("原件校验失败，请检查资料库文件夹");
        await this.beforeWrite?.();
        await fs.rename(temporary, target);
      } finally {
        await fs.rm(temporary, { force: true });
      }
    }
    if (copies.size || directories.size) return { copies, directories };
  }
  async retireOrganizedCopies({ copies, directories }) {
    const { records, warnings, pending } = this.snapshot;
    if (warnings.length || pending || records.some(record => record.conflict)) return false;

    // Revisions reference the hash, so the validated new path also serves history.
    const activeFiles = new Set(records
      .map(record => record.payload)
      .filter(item => item.kind === "asset" && !item.deleted && item.file)
      .map(item => this.filePath(item.file, item.folderId).toLowerCase()));
    const activeDirectories = new Set([...this.mediaFolders.values()].map(folder => folder.toLowerCase()));
    const { ReadableTree } = require("./readable-tree.cjs");
    const tree = new ReadableTree(this.root);
    const base = path.join(this.root, "media");
    let complete = true;

    for (const [relativeSource, { target: relativeTarget, file }] of copies) {
      try {
        const source = await tree.safe(this.root, "media/" + relativeSource);
        if (activeFiles.has(source.toLowerCase())) continue;
        const target = await tree.safe(this.root, "media/" + relativeTarget);
        const expected = file.split(".")[0];
        if (!activeFiles.has(target.toLowerCase()) || await hashFile(target) !== expected) {
          complete = false;
          continue;
        }
        const sourceHash = await hashFile(source).catch(error => {
          if (error.code === "ENOENT") return null;
          throw error;
        });
        if (sourceHash !== null && sourceHash !== expected) {
          complete = false;
          continue;
        }
        await this.beforeWrite?.();
        await fs.unlink(source).catch(error => {
          if (error.code !== "ENOENT") throw error;
        });
        this.mediaFiles.delete(path.relative(base, source).toLowerCase());
        if (this.mediaPaths.get(file) === path.relative(base, source)) {
          this.mediaPaths.set(file, path.relative(base, target));
        }
      } catch {
        complete = false;
      }
    }

    const deepestFirst = [...directories].sort((a, b) => b.split("/").length - a.split("/").length);
    for (const relative of deepestFirst) {
      if (activeDirectories.has(relative.toLowerCase())) continue;
      try {
        const folder = await tree.safe(this.root, "media/" + relative);
        await this.beforeWrite?.();
        await fs.rmdir(folder);
      } catch (error) {
        if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(error.code)) complete = false;
      }
    }
    return complete;
  }
  async importFile(source, folderId, editor, persist = true) {
    await this.beforeWrite?.();
    const stat = await fs.stat(source);
    if (!stat.isFile()) throw Error("请选择文件");
    const digest = await hashFile(source);
    const ext = path.extname(source).slice(1).toLowerCase();
    const safeExt = /^[a-z0-9]{1,16}$/.test(ext) ? ext : "bin";
    const file = digest + "." + safeExt;
    await this.scan();
    let dest = this.filePath(file);
    if (this.organizedMedia) {
      const folder = this.mediaFolders.get(folderId);
      if (!folder || folder.split("/").length < 2)
        throw Error("请先选择系统下的工程文件夹，再添加素材");
      const media = path.join(this.root, "media");
      dest = await new (require("./readable-tree.cjs").ReadableTree)(this.root).safe(media, folder + "/" + file);
    }
    await fs.mkdir(path.dirname(dest), { recursive: true });
    const temp = dest + "." + crypto.randomUUID() + ".tmp";
    try {
      await fs.access(dest);
    } catch {
      await fs.copyFile(source, temp);
      await this.beforeWrite?.();
      await fs.rename(temp, dest);
    }
    if (this.organizedMedia) this.mediaPaths.set(file, path.relative(path.join(this.root, "media"), dest));
    const type = /^(png|jpg|jpeg|webp|gif|bmp|avif)$/.test(ext)
      ? "image"
      : /^(mp4|webm|mov|mkv|avi)$/.test(ext)
        ? "video"
        : /^(mp3|wav|ogg|flac|m4a|aac)$/.test(ext)
          ? "audio"
          : "attachment";
    const p = {
      id: crypto.randomUUID(),
      kind: "asset",
      name: path.basename(source),
      folderId: folderId || "",
      file,
      type,
      size: stat.size,
      createdAt: new Date().toISOString(),
      tags: [],
      rating: 0,
      status: "未标记",
      description: "",
      deleted: false,
    };
    if (persist) await this.save(p, [], editor);
    return p;
  }
  async imageEntries({ refresh = true } = {}) {
    if (refresh) await this.scan();
    const entries = [];
    const files = this.organizedMedia || this.writeRoot ? null :
      new Set((await fs.readdir(path.join(this.root, 'media'), { withFileTypes: true }).catch(() => []))
        .filter(file => file.isFile()).map(file => file.name));
    for (const r of this.snapshot.records) {
      const p = r.payload;
      if (p.kind !== "asset" || p.deleted || p.type !== "image" || !p.file)
        continue;
      const file = this.filePath(p.file, p.folderId);
      try {
        if(!this.writeRoot && !(this.organizedMedia ? this.mediaPaths.has(p.file) : files.has(p.file)))continue;
        entries.push({
          hash: p.file.split(".")[0],
          path: file,
          recordId: p.id,
          screenId: "",
          imageId: p.id,
        });
      } catch {}
    }
    return entries;
  }
}
module.exports = { Catalog, BATCH, MAX_BATCH_REVISIONS };
