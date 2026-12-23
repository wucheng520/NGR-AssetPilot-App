const fs = require("node:fs/promises");
const nativeFs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { pipeline } = require("node:stream/promises");
const {
  Library,
  hash,
  validRevision,
  resolveRecords,
} = require("./library.cjs");
const { Catalog } = require("./catalog.cjs");
const { extract } = require("./updater.cjs");
const { validatePackagePath } = require("./package-protocol.cjs");

async function fileHash(file) {
  const digest = crypto.createHash("sha256");
  for await (const bytes of nativeFs.createReadStream(file))
    digest.update(bytes);
  return digest.digest("hex");
}
async function removeStage(stage, base) {
  const relative = path.relative(path.resolve(base), path.resolve(stage));
  if (
    !relative ||
    path.isAbsolute(relative) ||
    relative.split(path.sep)[0] === ".."
  )
    throw Error("临时目录清理路径越界");
  await fs.rm(stage, {
    recursive: true,
    force: true,
    maxRetries: 3,
    retryDelay: 100,
  });
}
function scopeFor(folderId) {
  return folderId ? "folder-" + folderId : "project";
}
async function buildScopeSnapshots(root, projectId, included) {
  const library = new Library(root, "");
  await library.scan();
  try {
    const catalog = new Catalog(root);
    let snapshot = await catalog.scan();
    if (
      library.snapshot.warnings.length ||
      library.snapshot.pending ||
      snapshot.warnings.length ||
      snapshot.pending
    ) {
      throw Error("存在未完整到达或损坏的修订，请先检查资料");
    }
    if (included) {
      library.revisions = library.revisions.filter((r) =>
        included.has("system:" + r.id),
      );
      library.snapshot = resolveRecords(library.revisions);
      catalog.revisions = new Map(
        [...catalog.revisions].filter(([id]) => included.has("catalog:" + id)),
      );
      snapshot = resolveRecords([...catalog.revisions.values()]);
    }
    const folders = new Map(),
      groups = new Map();
    const ensure = (scopeId, name = scopeId) => {
      if (!groups.has(scopeId))
        groups.set(scopeId, {
          protocol: 1,
          projectId,
          scopeId,
          name,
          systems: [],
          catalog: [],
          files: [],
          childFolderIds: [],
        });
      return groups.get(scopeId);
    };
    ensure("project", "项目公共资料");
    for (const row of library.snapshot.records) {
      const folderId = "system_" + row.recordId;
      folders.set(folderId, {
        id: folderId,
        name: row.payload.name,
        folderId: "",
        deleted: row.payload.deleted,
      });
      ensure(scopeFor(folderId), row.payload.name);
    }
    for (const row of snapshot.records)
      if (row.payload.kind === "folder") {
        if (folders.has(row.recordId))
          throw Error("文件夹 ID 与系统根目录重复");
        folders.set(row.recordId, row.payload);
        ensure(scopeFor(row.recordId), row.payload.name);
      }
    for (const folder of folders.values()) {
      let cursor = folder.id;
      const seen = new Set();
      while (cursor) {
        if (seen.has(cursor)) throw Error("文件夹存在循环：" + folder.name);
        seen.add(cursor);
        const entry = folders.get(cursor);
        if (!entry) throw Error("文件夹的父目录尚未到齐：" + folder.name);
        cursor = entry.folderId || "";
      }
      if (!folder.deleted)
        ensure(scopeFor(folder.folderId)).childFolderIds.push(folder.id);
    }
    const rows = new Map(
      snapshot.records.map((row) => [row.recordId, row.payload]),
    );
    const assetFolder = new Map();
    for (const row of library.snapshot.records)
      for (const screen of row.payload.screens) {
        for (const image of screen.images)
          assetFolder.set(image.id, "system_" + row.recordId);
      }
    const addFile = (scopeId, name) => {
      validatePackagePath(name);
      if (!/^(assets|media)\/[a-f0-9]{64}\.[a-z0-9]{1,16}$/.test(name))
        throw Error("原件路径无效：" + name);
      if (
        scopeId !== "project" &&
        !folders.has(scopeId.slice("folder-".length))
      )
        throw Error("原件的所属文件夹尚未完整");
      const group = ensure(scopeId);
      if (!group.files.some((file) => file.name === name))
        group.files.push({ name, sha256: path.basename(name).split(".")[0] });
    };
    for (const revision of library.revisions) {
      const scopeId = scopeFor("system_" + revision.recordId);
      ensure(scopeId).systems.push(revision);
      for (const screen of revision.payload.screens)
        for (const image of screen.images) {
          const overlay = rows.get("sys_" + image.id);
          const folderId =
            overlay?.folderId ??
            assetFolder.get(image.id) ??
            "system_" + revision.recordId;
          addFile(scopeFor(folderId), "assets/" + image.hash + "." + image.ext);
        }
    }
    for (const revision of catalog.revisions.values()) {
      const current = rows.get(revision.recordId);
      const scopeId =
        current.kind === "folder"
          ? scopeFor(current.id)
          : current.kind === "asset"
            ? scopeFor(current.folderId)
            : "project";
      ensure(scopeId).catalog.push(revision);
      if (revision.payload.file) {
        const name = "media/" + revision.payload.file;
        const present = await fs.stat(path.join(root, name)).then(
          (stat) => stat.isFile(),
          (error) => {
            if (error.code === "ENOENT") return false;
            throw error;
          },
        );
        // New recycle deletions deliberately remove the workspace original.
        // The per-library recycle copy is local-only and must never be packaged.
        // The committed base snapshot is only a comparison reference; a later
        // local recycle deletion may already have removed one of its files.
        if (!present && current?.deleted) continue;
        if (!present && included) continue;
        if (!present) throw Error("原件缺失：" + name);
        addFile(scopeId, name);
      }
    }
    for (const group of groups.values()) {
      const folder = folders.get(group.scopeId.slice("folder-".length));
      group.folderId = folder?.id || "";
      group.parentId = folder?.folderId || "";
      if (folder) {
        const names = [];
        let cursor = folder.id;
        while (cursor) {
          const entry = folders.get(cursor);
          names.unshift(entry.name);
          cursor = entry.folderId || "";
        }
        group.name = names.join(" / ");
      }
      group.systems.sort((a, b) => a.id.localeCompare(b.id));
      group.catalog.sort((a, b) => a.id.localeCompare(b.id));
      group.childFolderIds.sort();
      group.files.sort((a, b) => a.name.localeCompare(b.name));
      for (const file of group.files)
        file.bytes = (await fs.stat(path.join(root, file.name))).size;
      group.fingerprint = hash(
        JSON.stringify({
          scopeId: group.scopeId,
          parentId: group.parentId,
          children: group.childFolderIds,
          systems: group.systems.map((r) => r.checksum),
          catalog: group.catalog.map((r) => r.checksum),
          files: group.files,
        }),
      );
    }
    return groups;
  } finally {
    library.close();
  }
}
async function createFolderPackage(snapshot, root, destination, signal) {
  signal?.throwIfAborted();
  const metadata = JSON.stringify(snapshot);
  const changes = JSON.stringify(
    snapshot.changes || {
      revisionIds: [],
      changedImageHashes: [],
      removedImageHashes: [],
    },
  );
  const total = snapshot.files.reduce(
    (bytes, file) => bytes + file.bytes,
    Buffer.byteLength(metadata) + Buffer.byteLength(changes),
  );
  if (
    Buffer.byteLength(metadata) > 32 * 1024 * 1024 ||
    snapshot.files.length + 2 > 30000 ||
    total > 3e9
  ) {
    throw Error(
      "文件夹包超过初版上限（解压后 3 GB、30000 个文件或 32 MiB 元数据），请拆分文件夹后重新提交",
    );
  }
  const { ZipArchive } = await import("archiver");
  const archive = new ZipArchive({ zlib: { level: 6 } });
  const output = nativeFs.createWriteStream(destination, { flags: "wx" });
  const done = pipeline(archive, output, { signal });
  // Keep a rejection handler installed while file verification is in progress.
  done.catch(() => {});
  try {
    archive.append(metadata, { name: "package-manifest.json" });
    archive.append(changes, { name: "changes.json" });
    for (const file of snapshot.files) {
      signal?.throwIfAborted();
      const source = path.join(root, file.name);
      if ((await fileHash(source)) !== file.sha256)
        throw Error("原件校验失败：" + file.name);
      archive.file(source, { name: file.name, store: true });
    }
    await archive.finalize();
    await done;
    const result = {
      scopeId: snapshot.scopeId,
      name: snapshot.name.slice(0, 3000),
      sha256: await fileHash(destination),
      bytes: (await fs.stat(destination)).size,
      fingerprint: snapshot.fingerprint,
      changeSummary: {
        revisions:
          snapshot.changes?.revisionIds.length ??
          snapshot.systems.length + snapshot.catalog.length,
        addedFiles:
          snapshot.changes?.changedImageHashes.length ?? snapshot.files.length,
        removedFiles: snapshot.changes?.removedImageHashes.length ?? 0,
      },
    };
    const verificationRoot = path.join(path.dirname(destination), "verify");
    const verified = await inspectFolderPackage(
      destination,
      result,
      snapshot.projectId,
      verificationRoot,
    );
    await removeStage(verified.root, verificationRoot);
    return result;
  } catch (error) {
    archive.abort();
    output.destroy(error);
    await done.catch(() => {});
    throw error;
  }
}
async function inspectFolderPackage(file, expected, projectId, cache) {
  if (
    (await fs.stat(file)).size !== expected.bytes ||
    (await fileHash(file)) !== expected.sha256
  ) {
    throw Error("数据包尚未同步完整或校验失败");
  }
  await fs.mkdir(cache, { recursive: true });
  const stage = await fs.mkdtemp(path.join(cache, "unpack-"));
  try {
    await extract(file, stage);
    const metadataPath = path.join(stage, "package-manifest.json");
    if ((await fs.stat(metadataPath)).size > 32 * 1024 * 1024)
      throw Error("数据包元数据过大");
    const value = JSON.parse(await fs.readFile(metadataPath, "utf8"));
    if (
      value.protocol !== 1 ||
      value.projectId !== projectId ||
      value.scopeId !== expected.scopeId ||
      value.fingerprint !== expected.fingerprint ||
      !Array.isArray(value.systems) ||
      !Array.isArray(value.catalog) ||
      !Array.isArray(value.files)
    )
      throw Error("数据包身份或版本无效");
    const catalog = new Catalog(stage),
      revisionIds = new Set();
    for (const revision of value.systems) {
      validRevision(revision);
      if (revisionIds.has(revision.id)) throw Error("包内修订重复");
      revisionIds.add(revision.id);
    }
    for (const revision of value.catalog)
      catalog.decodeRevisions(JSON.stringify(revision), revision.id + ".json");
    const allowed = new Set(["package-manifest.json", "changes.json"]);
    for (const entry of value.files) {
      validatePackagePath(entry.name);
      if (
        !/^(assets|media)\/[a-f0-9]{64}\.[a-z0-9]{1,16}$/.test(entry.name) ||
        entry.sha256 !== path.basename(entry.name).split(".")[0] ||
        allowed.has(entry.name)
      )
        throw Error("数据包原件清单无效");
      allowed.add(entry.name);
      const source = path.join(stage, entry.name);
      if (
        (await fs.stat(source)).size !== entry.bytes ||
        (await fileHash(source)) !== entry.sha256
      )
        throw Error("包内原件校验失败");
    }
    async function checkDirectory(dir) {
      for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
        const absolute = path.join(dir, entry.name);
        if (entry.isDirectory()) await checkDirectory(absolute);
        else if (
          !entry.isFile() ||
          !allowed.has(path.relative(stage, absolute).split(path.sep).join("/"))
        )
          throw Error("包内存在未声明的文件");
      }
    }
    await checkDirectory(stage);
    return { metadata: value, root: stage };
  } catch (error) {
    await removeStage(stage, cache);
    throw error;
  }
}
module.exports = {
  buildScopeSnapshots,
  createFolderPackage,
  inspectFolderPackage,
  fileHash,
  scopeFor,
};
