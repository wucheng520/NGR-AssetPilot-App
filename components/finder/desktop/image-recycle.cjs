// Library-local image recycle. Files live under the per-library cache, never
// inside the shared project and never in the OS temporary folder.
const fs = require("node:fs/promises");
const fss = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const FILE = /^[a-f0-9]{64}\.[a-z0-9]{1,16}$/;
const ID = /^[a-zA-Z0-9_-]{1,160}$/;
const RECYCLE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXT = /^[a-z0-9]{1,16}$/;
const STORED = /^[^<>:"/\\|?*\x00-\x1f]{1,220}\.[a-z0-9]{1,16}$/;
const RECYCLE_DIR = "recycle";
const INDEX_FILE = "index.json";
const DELETE_MODE = "image-recycle";
const missing = (error) => {
  if (error.code === "ENOENT") return null;
  throw error;
};

function recycleRoot(cacheRoot) {
  return path.resolve(cacheRoot, RECYCLE_DIR);
}

function indexFile(cacheRoot) {
  return path.join(recycleRoot(cacheRoot), INDEX_FILE);
}

async function readIndex(cacheRoot) {
  const raw = await fs.readFile(indexFile(cacheRoot), "utf8").catch(missing);
  if (raw === null) return { version: 1, entries: {} };
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    throw Error(
      "本机图片回收站索引损坏，未自动清除；请在资源管理器中检查：" +
        indexFile(cacheRoot),
    );
  }
  if (
    value?.version !== 1 ||
    !value.entries ||
    typeof value.entries !== "object" ||
    Array.isArray(value.entries)
  )
    throw Error(
      "本机图片回收站索引格式无效，未自动清除；请在资源管理器中检查：" +
        indexFile(cacheRoot),
    );
  return { version: 1, entries: value.entries };
}

async function writeIndex(cacheRoot, entries) {
  const root = recycleRoot(cacheRoot);
  await fs.mkdir(root, { recursive: true });
  const file = indexFile(cacheRoot);
  const temp = file + "." + crypto.randomUUID() + ".tmp";
  try {
    await fs.writeFile(
      temp,
      JSON.stringify({ version: 1, entries }, null, 2),
      { flag: "wx" },
    );
    await fs.rename(temp, file);
  } finally {
    await fs.unlink(temp).catch(() => {});
  }
}

async function setIndexEntry(cacheRoot, recordId, meta) {
  if (!ID.test(recordId) || !validRecycle(meta)) throw Error("回收站记录无效");
  const index = await readIndex(cacheRoot);
  index.entries[recordId] = meta;
  await writeIndex(cacheRoot, index.entries);
}

async function removeIndexEntry(cacheRoot, recordId) {
  if (!ID.test(recordId)) throw Error("回收站记录编号无效");
  const index = await readIndex(cacheRoot);
  if (!Object.prototype.hasOwnProperty.call(index.entries, recordId)) return;
  delete index.entries[recordId];
  await writeIndex(cacheRoot, index.entries);
}

function entryFor(index, recordId, payload) {
  const stored = Object.prototype.hasOwnProperty.call(
    index.entries || {},
    recordId,
  )
    ? index.entries[recordId]
    : null;
  if (validRecycle(stored)) return stored;
  return validRecycle(payload?.recycle) ? payload.recycle : null;
}

function validRecycle(meta) {
  return !!(
    meta &&
    meta.version === 1 &&
    RECYCLE_ID.test(meta.id || "") &&
    typeof meta.stored === "string" &&
    meta.stored === path.basename(meta.stored) &&
    STORED.test(meta.stored) &&
    FILE.test(meta.originalFile || "") &&
    /^[a-f0-9]{64}$/.test(meta.hash || "") &&
    EXT.test(meta.ext || "") &&
    Number.isSafeInteger(meta.size) &&
    meta.size >= 0 &&
    typeof meta.deletedAt === "string"
  );
}

function recycleFilePath(cacheRoot, recordId, meta) {
  if (!ID.test(recordId) || !validRecycle(meta))
    throw Error("回收站记录无效");
  const dir = path.resolve(recycleRoot(cacheRoot), "files", recordId);
  const file = path.resolve(dir, meta.stored);
  const relative = path.relative(dir, file);
  if (!relative || path.isAbsolute(relative) || relative.split(path.sep)[0] === "..")
    throw Error("回收站路径无效");
  return file;
}

function recycleRecordDirectory(cacheRoot, recordId) {
  if (!ID.test(recordId)) throw Error("回收站记录编号无效");
  return path.resolve(recycleRoot(cacheRoot), "files", recordId);
}

async function fileHash(file) {
  const digest = crypto.createHash("sha256");
  for await (const chunk of fss.createReadStream(file)) digest.update(chunk);
  return digest.digest("hex");
}

async function isFile(file) {
  const stat = await fs.stat(file).catch(missing);
  return !!stat?.isFile();
}

function safeName(name, id, ext) {
  let stem = String(name || "图片").normalize("NFC");
  const existing = path.extname(stem);
  if (existing && existing.slice(1).toLowerCase() === ext)
    stem = stem.slice(0, -existing.length);
  stem = stem
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/[. ]+$/g, "")
    .trim();
  let chars = Array.from(stem).slice(0, 80);
  stem = chars.join("") || "图片";
  if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(stem))
    stem = "_" + stem;
  chars = Array.from(stem);
  let stored = `${stem}~${id.slice(0, 8)}.${ext}`;
  while (Buffer.byteLength(stored) > 230 && chars.length > 1) {
    chars = chars.slice(0, -1);
    stem = chars.join("") || "图片";
    stored = `${stem}~${id.slice(0, 8)}.${ext}`;
  }
  return stored;
}

function systemReferencesFile(library, file) {
  const [hash, ext] = file.split(".");
  for (const revision of library?.revisions || [])
    for (const screen of revision.payload?.screens || [])
      for (const image of screen.images || [])
        if (image.hash === hash && image.ext === ext) return true;
  return false;
}

async function hasOtherReference({ catalog, library, cacheRoot, file, recordId }) {
  if (systemReferencesFile(library, file)) return true;
  const index = await readIndex(cacheRoot);
  const current = new Map(
    catalog.snapshot.records.map((row) => [row.recordId, row.payload]),
  );
  for (const revision of catalog.revisions.values()) {
    if (revision.recordId === recordId || revision.payload?.file !== file)
      continue;
    const payload = current.get(revision.recordId);
    const meta = payload?.deleted
      ? entryFor(index, revision.recordId, payload)
      : null;
    if (meta?.originalFile === file) {
      const copy = recycleFilePath(cacheRoot, revision.recordId, meta);
      if (await isFile(copy)) continue;
    }
    return true;
  }
  return false;
}

function sameHeads(left, right) {
  return (
    JSON.stringify([...(left || [])].sort()) ===
    JSON.stringify([...(right || [])].sort())
  );
}

function staleError() {
  return Error("资料已被修改，请刷新后重试；冲突双方均已保留");
}

async function listTrash({ catalog, cacheRoot }) {
  await catalog.scan();
  const index = await readIndex(cacheRoot);
  const items = [];
  for (const row of catalog.snapshot.records) {
    const payload = row.payload;
    const recycle = entryFor(index, row.recordId, payload);
    if (
      payload.kind !== "asset" ||
      payload.type !== "image" ||
      !payload.deleted ||
      (!payload.file && !recycle)
    )
      continue;
    const item = {
      id: payload.id,
      recordId: row.recordId,
      name: payload.name,
      file: payload.file || "",
      heads: [...row.heads],
      updatedAt: row.updatedAt,
      deletedAt: recycle?.deletedAt || row.updatedAt,
      status: "missing",
      statusText: "",
      thumbnailURL: "",
      recyclePath: "",
      expectedHash: "",
      actualHash: "",
      size: 0,
      storage: "",
    };
    if (recycle) {
      const source = recycleFilePath(cacheRoot, row.recordId, recycle);
      const stat = await fs.stat(source).catch(missing);
      item.recyclePath = source;
      item.expectedHash = recycle.hash;
      if (!stat?.isFile()) {
        item.statusText = "回收站副本已被外部移动或删除，无法恢复";
      } else {
        item.actualHash = await fileHash(source);
        item.size = stat.size;
        item.storage = "recycle";
        item.status = item.actualHash === item.expectedHash ? "ready" : "modified";
        item.statusText =
          item.status === "ready"
            ? "可恢复（本机回收站副本）"
            : "回收站文件已在外部修改，恢复时使用修改后的图片";
        item.mtimeMs = stat.mtimeMs;
        item.stored = recycle.stored;
        item.ext = recycle.ext;
      }
    } else if (
      payload.deleteMode === DELETE_MODE ||
      validRecycle(payload.recycle)
    ) {
      item.statusText =
        "本机回收站索引中没有此图片的副本，可能来自另一台电脑或索引已丢失，无法恢复";
    } else if (FILE.test(payload.file || "")) {
      const source = catalog.filePath(payload.file);
      const stat = await fs.stat(source).catch(missing);
      item.recyclePath = source;
      item.expectedHash = payload.file.split(".")[0];
      if (stat?.isFile()) {
        item.actualHash = await fileHash(source);
        item.size = stat.size;
        item.storage = "workspace";
        item.status = "legacy";
        item.statusText = "旧版软删除：使用工作区原件恢复";
        item.mtimeMs = stat.mtimeMs;
      } else {
        item.statusText = "工作区原件与回收站副本均不存在，无法恢复";
      }
    }
    items.push(item);
  }
  items.sort(
    (a, b) =>
      String(b.deletedAt).localeCompare(String(a.deletedAt)) ||
      String(a.name).localeCompare(String(b.name), "zh-CN"),
  );
  return items;
}

async function trashImage({
  catalog,
  library,
  cacheRoot,
  id,
  parents,
  editor,
}) {
  await catalog.scan();
  const row = catalog.snapshot.records.find((item) => item.recordId === id);
  const payload = row?.payload;
  if (!row || !payload) throw Error("图片已不存在，请刷新资料");
  if (payload.kind !== "asset" || payload.type !== "image" || !FILE.test(payload.file || ""))
    throw Error("此图片不支持移入本机回收站");
  if (!sameHeads(row.heads, parents)) throw staleError();
  if (payload.deleted) {
    const item = (await listTrash({ catalog, cacheRoot })).find(
      (entry) => entry.recordId === id,
    );
    return { alreadyDeleted: true, shared: false, revision: null, item };
  }
  const source = catalog.filePath(payload.file);
  const sourceStat = await fs.stat(source).catch(missing);
  if (!sourceStat?.isFile())
    throw Error("工作区原图已不存在，未执行删除；请先确认文件或从备份找回");
  const expected = payload.file.split(".")[0];
  const sourceHash = await fileHash(source);
  if (sourceHash !== expected)
    throw Error("工作区原图内容与记录哈希不一致，未移动文件；请先检查原图");
  const shared = await hasOtherReference({
    catalog,
    library,
    cacheRoot,
    file: payload.file,
    recordId: id,
  });
  const recycleId = crypto.randomUUID();
  const ext = payload.file.split(".")[1];
  const stored = safeName(payload.name, recycleId, ext);
  const meta = {
    version: 1,
    id: recycleId,
    stored,
    originalFile: payload.file,
    hash: sourceHash,
    ext,
    size: sourceStat.size,
    deletedAt: new Date().toISOString(),
  };
  const directory = recycleRecordDirectory(cacheRoot, id);
  const destination = recycleFilePath(cacheRoot, id, meta);
  const temp = destination + "." + crypto.randomUUID() + ".tmp";
  await fs.mkdir(directory, { recursive: true });
  let committed = false;
  let indexed = false;
  try {
    await fs.copyFile(source, temp, fss.constants.COPYFILE_EXCL);
    if ((await fileHash(temp)) !== sourceHash)
      throw Error("回收站副本校验失败，未删除工作区原图");
    await fs.rename(temp, destination);
    await setIndexEntry(cacheRoot, id, meta);
    indexed = true;
    const { recycle: legacyRecycle, ...payloadWithoutRecycle } = payload;
    const revision = await catalog.save(
      {
        ...payloadWithoutRecycle,
        deleted: true,
        deleteMode: DELETE_MODE,
      },
      parents,
      editor,
    );
    committed = true;
    let warning = "";
    if (!shared) {
      try {
        await fs.unlink(source);
      } catch (error) {
        if (error.code !== "ENOENT")
          warning = "回收站副本已保存，但工作区原件未能移除：" + error.message;
      }
    }
    let item = null;
    try {
      item = (await listTrash({ catalog, cacheRoot })).find(
        (entry) => entry.recordId === id,
      );
    } catch {}
    return {
      alreadyDeleted: false,
      shared,
      revision,
      item,
      recyclePath: destination,
      warning,
    };
  } catch (error) {
    if (!committed) {
      if (indexed) await removeIndexEntry(cacheRoot, id).catch(() => {});
      await fs.unlink(temp).catch(() => {});
      await fs.unlink(destination).catch(() => {});
      await fs.rmdir(directory).catch(() => {});
    }
    throw error;
  }
}

async function materialize(catalog, source, targetFile, expectedHash) {
  const target = catalog.filePath(targetFile);
  await fs.mkdir(path.dirname(target), { recursive: true });
  const existing = await fs.stat(target).catch(missing);
  if (existing) {
    if (!existing.isFile() || (await fileHash(target)) !== expectedHash)
      throw Error("工作区同 hash 文件内容异常，未覆盖；回收站副本仍保留");
    return false;
  }
  const temp = target + "." + crypto.randomUUID() + ".tmp";
  try {
    await fs.copyFile(source, temp, fss.constants.COPYFILE_EXCL);
    if ((await fileHash(temp)) !== expectedHash)
      throw Error("恢复文件校验失败，未写入工作区");
    await fs.rename(temp, target);
    return true;
  } finally {
    await fs.unlink(temp).catch(() => {});
  }
}

async function discardRecycle({ cacheRoot, recordId, meta }) {
  let entry = validRecycle(meta) ? meta : null;
  if (!entry) entry = (await readIndex(cacheRoot)).entries?.[recordId] || null;
  if (validRecycle(entry)) {
    const file = recycleFilePath(cacheRoot, recordId, entry);
    await fs.unlink(file).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
  await removeIndexEntry(cacheRoot, recordId).catch(() => {});
  await fs.rmdir(recycleRecordDirectory(cacheRoot, recordId)).catch(() => {});
}

async function restoreImage({
  catalog,
  library,
  cacheRoot,
  id,
  parents,
  editor,
}) {
  await catalog.scan();
  const row = catalog.snapshot.records.find((item) => item.recordId === id);
  const payload = row?.payload;
  if (!row || !payload) throw Error("图片已不存在，请刷新资料");
  if (!sameHeads(row.heads, parents)) throw staleError();
  if (!payload.deleted) return { alreadyRestored: true, file: payload.file };
  let next;
  let modified = false;
  let legacy = false;
  let sourceRecycle = null;
  const recycle = entryFor(await readIndex(cacheRoot), id, payload);
  if (recycle) {
    const source = recycleFilePath(cacheRoot, id, recycle);
    const stat = await fs.stat(source).catch(missing);
    if (!stat?.isFile())
      throw Error(
        "回收站副本已被外部移动或删除，未恢复。请将文件放回后重试：" +
          source,
      );
    const actual = await fileHash(source);
    const ext = recycle.ext;
    const file = actual + "." + ext;
    await materialize(catalog, source, file, actual);
    modified = actual !== recycle.hash || file !== payload.file;
    sourceRecycle = recycle;
    const { recycle: legacyRecycle, deleteMode, ...rest } = payload;
    next = {
      ...rest,
      deleted: false,
      file,
      size: stat.size,
    };
    if (modified) {
      delete next.previewHash;
      delete next.previewExt;
      delete next.metadata;
      delete next.mediaWarning;
    }
  } else {
    if (payload.deleteMode === DELETE_MODE || validRecycle(payload.recycle))
      throw Error(
        "本机回收站索引中没有此图片的副本，可能来自另一台电脑或索引已丢失，未恢复",
      );
    if (!FILE.test(payload.file || ""))
      throw Error("删除记录缺少原图地址，无法恢复");
    const source = catalog.filePath(payload.file);
    if (!(await isFile(source)))
      throw Error("旧版软删除记录的工作区原件已被移动或删除，无法恢复");
    legacy = true;
    const { recycle, deleteMode, ...rest } = payload;
    next = { ...rest, deleted: false };
  }
  const revision = await catalog.save(next, parents, editor);
  let warning = "";
  if (sourceRecycle) {
    try {
      await discardRecycle({ cacheRoot, recordId: id, meta: sourceRecycle });
    } catch (error) {
      warning = "图片已恢复，但回收站副本未能清理：" + error.message;
    }
  }
  return {
    alreadyRestored: false,
    modified,
    legacy,
    file: next.file,
    revision,
    warning,
  };
}

module.exports = {
  FILE,
  validRecycle,
  recycleRoot,
  recycleFilePath,
  entryFor,
  readIndex,
  listTrash,
  trashImage,
  restoreImage,
  discardRecycle,
  fileHash,
};
