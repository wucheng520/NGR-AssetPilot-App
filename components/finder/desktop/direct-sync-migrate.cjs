// One-way, read-only migration from retired format 3 folder packages to a
// normal format 1 folder that ArtHub can synchronize directly. The source
// package, its state, archives and local recycle are never deleted.
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { Library, Catalog, atomicWrite, hash, validRevision } = (() => {
  const library = require("./library.cjs");
  return {
    Library: library.Library,
    atomicWrite: library.atomicWrite,
    hash: library.hash,
    validRevision: library.validRevision,
    Catalog: require("./catalog.cjs").Catalog,
  };
})();
const { FolderWorkspace } = require("./folder-workspace.cjs");
const { fileHash } = require("./folder-package.cjs");
const { readIndex } = require("./image-recycle.cjs");

const COPY_DIRS = ["revisions", "assets", "media", ["catalog", "revisions"]];
const missing = (error) => (error.code === "ENOENT" ? null : Promise.reject(error));
const digest = (value) => crypto.createHash("sha256").update(value).digest("hex");

function inside(parent, child) {
  const relative = path.relative(parent, child);
  return (
    relative === "" ||
    (!path.isAbsolute(relative) && relative.split(path.sep)[0] !== "..")
  );
}
function assertSeparate(target, roots) {
  for (const root of roots.filter(Boolean)) {
    if (inside(root, target) || inside(target, root))
      throw Error("迁移目标必须与旧同步目录、旧本机工作区和缓存分别存放");
  }
}
async function ensureEmptyTarget(target) {
  if (target === path.parse(target).root) throw Error("不能使用磁盘根目录作为迁移目标");
  const stat = await fs.lstat(target).catch(missing);
  if (!stat) return;
  if (!stat.isDirectory() || stat.isSymbolicLink())
    throw Error("迁移目标必须是普通空文件夹，已有文件不会被覆盖");
  if ((await fs.readdir(target)).length)
    throw Error("迁移目标非空，已有文件不会被覆盖");
}
async function walkFiles(root, relative = "") {
  const result = [];
  const dir = path.join(root, relative);
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const name = relative ? relative + "/" + entry.name : entry.name;
    if (entry.isDirectory()) result.push(...(await walkFiles(root, name)));
    else if (entry.isFile()) result.push(name);
    else throw Error("迁移目录包含链接或特殊文件：" + name);
  }
  return result;
}
async function treeManifest(root) {
  const entries = [];
  for (const name of await walkFiles(root)) {
    const file = path.join(root, ...name.split("/"));
    const stat = await fs.stat(file);
    entries.push({ name, bytes: stat.size, sha256: await fileHash(file) });
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const treeHash = hash(
    JSON.stringify(entries.map((entry) => [entry.name, entry.bytes, entry.sha256])),
  );
  return {
    entries,
    treeHash,
    bytes: entries.reduce((total, entry) => total + entry.bytes, 0),
  };
}
async function localFingerprint(dataRoot) {
  if (!dataRoot) return null;
  const raw = await fs.readFile(path.join(dataRoot, "state.json"), "utf8").catch(missing);
  if (raw === null) return null;
  let state;
  try {
    state = JSON.parse(raw);
  } catch {
    throw Error("旧本机 state.json 损坏，未开始迁移");
  }
  const generation = path.join(dataRoot, "generations", String(state.generation || ""));
  const tree = await treeManifest(generation).catch((error) => {
    if (error.code === "ENOENT")
      throw Error("旧本机最新 generation 不存在，无法安全迁移");
    throw error;
  });
  return {
    state: hash(raw),
    generation: tree.treeHash,
    files: tree.entries.length,
    bytes: tree.bytes,
  };
}
async function remoteFingerprint(syncRoot) {
  const manifest = await fs.readFile(path.join(syncRoot, "library.json"), "utf8").catch(missing);
  const commits = await treeManifest(path.join(syncRoot, "commits")).catch(() => ({
    entries: [],
    treeHash: hash("[]"),
  }));
  const checkpoints = await treeManifest(path.join(syncRoot, "checkpoints")).catch(() => ({
    entries: [],
    treeHash: hash("[]"),
  }));
  const packages = [];
  for (const entry of await fs
    .readdir(path.join(syncRoot, "packages"), { withFileTypes: true })
    .catch(() => [])) {
    if (!entry.isFile()) continue;
    const stat = await fs.stat(path.join(syncRoot, "packages", entry.name));
    packages.push([entry.name, stat.size, Math.trunc(stat.mtimeMs)]);
  }
  packages.sort((a, b) => a[0].localeCompare(b[0]));
  return {
    online: manifest !== null,
    manifest: manifest === null ? "" : hash(manifest),
    commits: commits.treeHash,
    checkpoints: checkpoints.treeHash,
    packages: hash(JSON.stringify(packages)),
  };
}
function sameFingerprint(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}
async function readLegacyManifest(syncRoot, dataRoot) {
  const manifest = await fs
    .readFile(path.join(syncRoot, "library.json"), "utf8")
    .then(JSON.parse)
    .catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
  if (manifest) {
    if (
      manifest.format !== 3 ||
      manifest.storage !== "folder-packages" ||
      typeof manifest.id !== "string"
    )
      throw Error("所选目录不是可迁移的旧文件夹包项目");
    return manifest;
  }
  if (!dataRoot) return null;
  const state = await fs
    .readFile(path.join(dataRoot, "state.json"), "utf8")
    .then(JSON.parse)
    .catch(() => null);
  if (
    state?.project?.format === 3 &&
    state.project.storage === "folder-packages" &&
    typeof state.project.id === "string"
  )
    return state.project;
  return null;
}
async function prepareWorkspace({ syncRoot, dataRoot, projectId }) {
  const workRoot = await fs.mkdtemp(path.join(os.tmpdir(), "qif-direct-migrate-"));
  try {
    if (dataRoot) {
      const rawState = await fs
        .readFile(path.join(dataRoot, "state.json"), "utf8")
        .catch((error) => (error.code === "ENOENT" ? null : Promise.reject(error)));
      if (rawState !== null) {
        let state;
        try {
          state = JSON.parse(rawState);
        } catch {
          throw Error("旧本机 state.json 损坏，未开始迁移");
        }
        if (state.project?.id && state.project.id !== projectId)
          throw Error("旧本机工作区与旧同步项目身份不一致");
        const generation = path.join(
          dataRoot,
          "generations",
          String(state.generation || ""),
        );
        await fs.access(generation).catch(() => {
          throw Error("旧本机最新 generation 不存在，未开始迁移");
        });
        await fs.mkdir(path.join(workRoot, "generations"), { recursive: true });
        await fs.cp(generation, path.join(workRoot, "generations", state.generation), {
          recursive: true,
          force: false,
          errorOnExist: true,
          filter: async (source) => {
            const stat = await fs.lstat(source);
            if (stat.isSymbolicLink())
              throw Error("旧本机工作区包含链接，请先检查");
            return true;
          },
        });
        await atomicWrite(path.join(workRoot, "state.json"), rawState);
      }
    }
    let workspace;
    try {
      workspace = await FolderWorkspace.open({ syncRoot, dataRoot: workRoot });
    } catch (error) {
      throw Error(
        "旧文件夹包无法读取；未生成空资料库。请确认旧项目清单或本机工作区仍完整：" +
          error.message,
      );
    }
    try {
      const state = structuredClone(workspace.state);
      const status = await workspace.status();
      const root = workspace.root;
      const project = {
        id: workspace.project.id,
        name: workspace.project.name,
      };
      return { state, status, root, project, workRoot };
    } finally {
      await workspace.close();
    }
  } catch (error) {
    await fs.rm(workRoot, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}
async function copyAllowed(source, destination) {
  for (const item of COPY_DIRS) {
    const parts = Array.isArray(item) ? item : [item];
    const from = path.join(source, ...parts);
    const to = path.join(destination, ...parts);
    const stat = await fs.lstat(from).catch(missing);
    if (!stat) continue;
    if (!stat.isDirectory() || stat.isSymbolicLink())
      throw Error("旧本机 generation 目录结构无效");
    await fs.cp(from, to, {
      recursive: true,
      force: false,
      errorOnExist: true,
      filter: async (file) => {
        const value = await fs.lstat(file);
        if (value.isSymbolicLink())
          throw Error("旧本机 generation 包含链接，请先检查");
        return true;
      },
    });
  }
}
async function countRevisions(target) {
  const library = new Library(target, "");
  await library.scan();
  try {
    const catalog = new Catalog(target);
    await catalog.scan();
    if (
      library.snapshot.warnings.length ||
      library.snapshot.pending ||
      catalog.snapshot.warnings.length ||
      catalog.snapshot.pending
    )
      throw Error("迁移副本存在未完整到达、损坏或循环引用的修订，未切换");
    return {
      library,
      catalog,
      systemRevisions: library.revisions.length,
      catalogRevisions: catalog.revisions.size,
      conflicts:
        library.snapshot.records.filter((row) => row.conflict).length +
        catalog.snapshot.records.filter((row) => row.conflict).length,
    };
  } catch (error) {
    library.close();
    throw error;
  }
}
async function verifyReferences({ library, catalog, root }) {
  const missingFiles = [];
  for (const revision of library.revisions)
    for (const screen of revision.payload.screens || [])
      for (const image of screen.images || []) {
        const name = "assets/" + image.hash + "." + image.ext;
        const stat = await fs.stat(path.join(root, name)).catch(() => null);
        if (!stat?.isFile()) missingFiles.push(name);
      }
  const current = new Map(
    catalog.snapshot.records.map((row) => [row.recordId, row.payload]),
  );
  for (const revision of catalog.revisions.values()) {
    const file = revision.payload?.file;
    if (!file) continue;
    const stat = await fs.stat(path.join(root, "media", file)).catch(() => null);
    if (stat?.isFile()) continue;
    if (current.get(revision.recordId)?.deleted) continue;
    missingFiles.push("media/" + file);
  }
  if (missingFiles.length)
    throw Error(
      "迁移副本缺少 " +
        missingFiles.length +
        " 个原件，未切换：" +
        [...new Set(missingFiles)].slice(0, 8).join("、"),
    );
}
async function preservePrepared({ state, root }) {
  const prepared = state?.prepared;
  if (!prepared) return { present: false, revisions: 0, files: 0 };
  const snapshots = Array.isArray(prepared.snapshots) ? prepared.snapshots : [];
  if (!snapshots.length && prepared.commitId)
    throw Error("待发布快照缺少修订文件，未切换");
  let revisions = 0;
  for (const snapshot of snapshots) {
    for (const revision of snapshot.systems || []) {
      validRevision(revision);
      const file = path.join(root, "revisions", revision.id + ".json");
      const prior = await fs.readFile(file, "utf8").catch(missing);
      if (prior !== null) {
        if (JSON.parse(prior).checksum !== revision.checksum)
          throw Error("同一系统修订编号出现不同内容，未切换");
      } else await atomicWrite(file, JSON.stringify(revision));
      revisions++;
    }
    for (const revision of snapshot.catalog || []) {
      const { checksum, ...body } = revision;
      if (checksum !== hash(JSON.stringify(body)))
        throw Error("待发布目录修订校验失败");
      const file = path.join(root, "catalog", "revisions", revision.id + ".json");
      const prior = await fs.readFile(file, "utf8").catch(missing);
      if (prior !== null) {
        if (JSON.parse(prior).checksum !== revision.checksum)
          throw Error("同一目录修订编号出现不同内容，未切换");
      } else await atomicWrite(file, JSON.stringify(revision));
      revisions++;
    }
    for (const file of snapshot.files || []) {
      const actual = await fileHash(path.join(root, file.name)).catch(() => null);
      if (actual !== file.sha256)
        throw Error("待发布快照的原件缺失或校验失败：" + file.name);
    }
  }
  return {
    present: true,
    revisions,
    files: snapshots.reduce((total, snapshot) => total + (snapshot.files || []).length, 0),
  };
}
async function copyRecycle({ dataRoot, cacheRoot, projectId, target }) {
  if (!dataRoot) return { copied: false, files: 0 };
  const source = path.join(dataRoot, "cache", "recycle");
  if (!(await fs.stat(source).catch(() => null))) return { copied: false, files: 0 };
  const localRoot = path.join(cacheRoot, projectId);
  const destination = path.join(localRoot, "recycle");
  const sourceIndex = await readIndex(path.join(dataRoot, "cache"));
  const targetIndex = await readIndex(localRoot);
  const merged = { ...targetIndex.entries };
  for (const [recordId, meta] of Object.entries(sourceIndex.entries)) {
    const prior = merged[recordId];
    if (
      prior &&
      JSON.stringify(prior) !== JSON.stringify(meta)
    )
      throw Error(
        "目标本机缓存已有不同的回收站记录（" +
          recordId +
          "），未覆盖；请先核对本机缓存",
      );
    merged[recordId] = meta;
  }
  await fs.mkdir(path.dirname(destination), { recursive: true });
  const stat = await fs.stat(destination).catch(() => null);
  if (!stat) {
    const stage = destination + ".migrate-" + crypto.randomUUID();
    await fs.cp(source, stage, {
      recursive: true,
      force: false,
      errorOnExist: true,
      filter: async (file) => {
        const value = await fs.lstat(file);
        if (value.isSymbolicLink())
          throw Error("本机回收站包含链接，请先检查");
        return true;
      },
    });
    await fs.rename(stage, destination);
  } else {
    if (!stat.isDirectory()) throw Error("目标本机回收站路径不是文件夹");
    for (const name of await walkFiles(source)) {
      const from = path.join(source, ...name.split("/"));
      const to = path.join(destination, ...name.split("/"));
      if (name === "index.json") continue;
      const prior = await fs.stat(to).catch(() => null);
      if (prior) {
        if ((await fileHash(from)) !== (await fileHash(to)))
          throw Error("目标本机回收站已有不同文件，未覆盖：" + name);
        continue;
      }
      await fs.mkdir(path.dirname(to), { recursive: true });
      await fs.copyFile(from, to);
    }
  }
  await atomicWrite(
    path.join(localRoot, "recycle", "index.json"),
    JSON.stringify({ version: 1, entries: merged }, null, 2),
  );
  return {
    copied: true,
    files: (await walkFiles(path.join(localRoot, "recycle")).catch(() => [])).length,
  };
}
async function migrateLegacyProject({
  syncRoot,
  dataRoot,
  target,
  cacheRoot,
  hooks = {},
}) {
  if (!syncRoot || !target || !cacheRoot)
    throw Error("迁移需要旧同步目录、目标目录和本机缓存目录");
  const source = path.resolve(syncRoot);
  const local = dataRoot ? path.resolve(dataRoot) : null;
  const destination = path.resolve(target);
  const cache = path.resolve(cacheRoot);
  assertSeparate(destination, [source, local, cache]);
  const manifest = await readLegacyManifest(source, local);
  if (!manifest) throw Error("找不到旧文件夹包清单，未开始迁移");
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await ensureEmptyTarget(destination);

  const remoteBefore = await remoteFingerprint(source);
  const localBefore = await localFingerprint(local);
  if (!remoteBefore.online && !localBefore)
    throw Error("旧同步目录离线且没有可读取的本机工作区，未生成空资料库");

  const preparedWorkspace = await prepareWorkspace({
    syncRoot: source,
    dataRoot: local,
    projectId: manifest.id,
  });
  const stage = destination + ".qif-migrate-" + crypto.randomUUID();
  try {
    await fs.mkdir(stage, { recursive: true });
    await copyAllowed(preparedWorkspace.root, stage);
    await fs.rm(preparedWorkspace.workRoot, { recursive: true, force: true }).catch(() => {});
    const targetManifest = {
      format: 1,
      id: manifest.id,
      name: manifest.name,
      createdAt: new Date().toISOString(),
      readableMedia: "on-demand",
      migratedFromFolderPackageAt: new Date().toISOString(),
    };
    await atomicWrite(path.join(stage, "library.json"), JSON.stringify(targetManifest, null, 2));
    await atomicWrite(
      path.join(stage, ".gitignore"),
      "# 本机缓存不参与 ArtHub 同步\n*.sqlite\n*.sqlite-wal\n*.sqlite-shm\n*.tmp\n*.lock/\n.qif-local/\n",
    );
    let copied = await treeManifest(stage);
    const allowed = new Set(
      COPY_DIRS.flatMap((item) => {
        const parts = Array.isArray(item) ? item : [item];
        return [parts[0]];
      }),
    );
    for (const entry of copied.entries)
      if (
        entry.name !== "library.json" &&
        entry.name !== ".gitignore" &&
        !allowed.has(entry.name.split("/")[0])
      )
        throw Error("迁移副本出现未预期文件，未切换：" + entry.name);
    if (preparedWorkspace.status.connected && preparedWorkspace.status.waiting.length)
      throw Error(
        "旧同步目录仍有未完整到达的提交（" +
          preparedWorkspace.status.waiting.length +
          "），为避免漏掉远端独有数据，未切换",
      );
    const preserved = await preservePrepared({
      state: preparedWorkspace.state,
      root: stage,
    });
    copied = await treeManifest(stage);
    const verified = await countRevisions(stage);
    try {
      if (verified.systemRevisions + verified.catalogRevisions === 0)
        throw Error(
          "旧项目没有可迁移的修订，未创建空资料库；请检查旧清单、本机 state 和旧提交是否完整",
        );
      await verifyReferences({ ...verified, root: stage });
      const stableRemote = sameFingerprint(remoteBefore, await remoteFingerprint(source));
      const stableLocal = sameFingerprint(localBefore, await localFingerprint(local));
      if (!stableRemote || !stableLocal)
        throw Error("迁移期间旧项目发生并发变化，已停止且未切换，请重试");
      await hooks.afterCopy?.();
      if (
        !sameFingerprint(remoteBefore, await remoteFingerprint(source)) ||
        !sameFingerprint(localBefore, await localFingerprint(local))
      )
        throw Error("迁移期间旧项目发生并发变化，已停止且未切换，请重试");
      await hooks.beforeCommit?.();
      await fs.mkdir(cache, { recursive: true });
      const recycle = await copyRecycle({
        dataRoot: local,
        cacheRoot: cache,
        projectId: manifest.id,
        target: stage,
      });
      const report = {
        status: "verified",
        migratedAt: new Date().toISOString(),
        source: { syncRoot: source, dataRoot: local },
        target: destination,
        projectId: manifest.id,
        name: manifest.name,
        counts: {
          systemRevisions: verified.systemRevisions,
          catalogRevisions: verified.catalogRevisions,
          assets: copied.entries.filter((entry) => entry.name.startsWith("assets/")).length,
          media: copied.entries.filter((entry) => entry.name.startsWith("media/")).length,
          files: copied.entries.length,
          bytes: copied.bytes,
          conflicts: verified.conflicts,
          appliedCommits: preparedWorkspace.state.applied?.length || 0,
          waitingCommits: preparedWorkspace.status.waiting.length,
          preparedRevisions: preserved.revisions,
          preparedFiles: preserved.files,
          recycleFiles: recycle.files,
        },
        preservedPrepared: preserved.present,
        remoteApplied: preparedWorkspace.state.applied?.length || 0,
        warnings: [
          ...(!preparedWorkspace.status.connected
            ? [
                "旧同步目录离线；已保留本机工作区，未应用的远端独有提交仍在旧目录。恢复 ArtHub 连接后应再次核对。",
              ]
            : []),
          ...(preparedWorkspace.status.waiting.length
            ? [
                "旧同步目录存在未完整到达的提交，已保留在本机；远端独有提交未猜测补齐。",
              ]
            : []),
        ],
        treeHash: copied.treeHash,
        recycle: {
          ...recycle,
          target: path.join(cache, manifest.id, "recycle"),
        },
        rollback: {
          sourceRetained: true,
          targetRetained: true,
          note: "旧目录、包、state、outgoing、archives 和回收站均未删除；可重新打开旧目录，或以本日志核验迁移目标。",
        },
        limits: [
          "迁移不删除旧项目；目标切换后由 ArtHub 自行同步普通目录。",
          "旧包中不完整、损坏或缺少原件的提交不会被猜测补齐。",
          "本机模型、向量索引和预览不复制到共享目录。",
        ],
      };
      const logDir = path.join(cache, "migrations");
      const logFile = path.join(
        logDir,
        new Date().toISOString().replace(/[:.]/g, "-") + "-" + manifest.id + ".json",
      );
      await fs.mkdir(logDir, { recursive: true });
      await atomicWrite(logFile, JSON.stringify({ ...report, logFile }, null, 2));
      if ((await fs.readdir(destination).catch(() => null))?.length)
        throw Error("迁移目标在切换前出现了其他文件，已停止");
      const targetStat = await fs.stat(destination).catch(() => null);
      if (targetStat) await fs.rmdir(destination);
      await fs.rename(stage, destination);
      const complete = { ...report, status: "completed", logFile };
      await atomicWrite(logFile, JSON.stringify(complete, null, 2));
      return { target: destination, report: complete, logFile };
    } finally {
      verified.library.close();
    }
  } catch (error) {
    // Keep a stage only for diagnosis; the target and both sources stay intact.
    throw error;
  } finally {
    await fs.rm(preparedWorkspace.workRoot, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = {
  migrateLegacyProject,
  readLegacyManifest,
  _treeManifest: treeManifest,
};
