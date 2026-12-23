const yauzl = require("yauzl");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { pipeline } = require("node:stream/promises");
const { createWriteStream } = require("node:fs");
const { classify } = require("./media.cjs");
async function openPack(file) {
  const zip = await new Promise((resolve, reject) =>
    yauzl.open(
      file,
      {
        lazyEntries: true,
        autoClose: false,
        validateEntrySizes: true,
        strictFileNames: true,
      },
      (e, z) => (e ? reject(e) : resolve(z)),
    ),
  );
  const entries = [];
  let total = 0;
  try {
    await new Promise((resolve, reject) => {
      zip.on("error", reject);
      zip.on("end", resolve);
      zip.on("entry", (entry) => {
        try {
          const n = entry.fileName;
          if (
            n.includes("\\") ||
            n.startsWith("/") ||
            n.includes(":") ||
            n.split("/").some((s) => s === ".." || s === ".") ||
            ((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000
          )
            throw Error("压缩包含有不安全路径或链接");
          total += entry.uncompressedSize;
          if (
            entries.length >= 100000 ||
            total > 20 * 1024 ** 3 ||
            entry.uncompressedSize > 5 * 1024 ** 3 ||
            entry.uncompressedSize >
              Math.max(1024 * 1024, entry.compressedSize * 300)
          )
            throw Error("压缩包超过安全解压限额");
          if (entry.generalPurposeBitFlag & 1) throw Error("不支持加密素材包");
          entries.push(entry);
          zip.readEntry();
        } catch (e) {
          reject(e);
        }
      });
      zip.readEntry();
    });
  } catch (e) {
    zip.close();
    throw e;
  }
  const stream = (entry) =>
    new Promise((resolve, reject) =>
      zip.openReadStream(entry, (e, s) => (e ? reject(e) : resolve(s))),
    );
  const read = async (entry) => {
    if (entry.uncompressedSize > 2 * 1024 * 1024)
      throw Error("Eagle 元数据过大");
    const chunks = [];
    for await (const chunk of await stream(entry)) chunks.push(chunk);
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  };
  try {
    const itemMap = new Map(),
      headers = [];
    for (const e of entries.filter((e) =>
      /(^|\/)(metadata|pack)\.json$/i.test(e.fileName),
    )) {
      const value = await read(e);
      if (Array.isArray(value.images))
        for (const i of value.images)
          if (i.id) itemMap.set(String(i.id), { meta: i, dir: null });
      if (Array.isArray(value.folders) && !value.id) headers.push(value);
      if (value.id && (/\.info\//.test(e.fileName) || value.ext))
        itemMap.set(String(value.id), {
          meta: value,
          dir: path.posix.dirname(e.fileName),
        });
    }
    const items = [],
      warnings = [],
      byId = new Map();
    for (const entry of entries) {
      if (
        entry.fileName.endsWith("/") ||
        /(metadata\.json|_thumbnail\.[^/]+)$/i.test(entry.fileName)
      )
        continue;
      for (const segment of entry.fileName.split("/").slice(0, -1)) {
        const key = segment.replace(/\.info$/, ""),
          list = byId.get(key) || [];
        list.push(entry);
        byId.set(key, list);
      }
    }
    for (const { meta, dir } of itemMap.values()) {
      if (meta.isDeleted) continue;
      const candidates = (byId.get(String(meta.id)) || []).filter(
        (e) => dir === null || path.posix.dirname(e.fileName) === dir,
      );
      const exact = String(meta.name || "") + "." + String(meta.ext || "");
      const chosen =
        candidates.find((e) => path.posix.basename(e.fileName) === exact) ||
        candidates.find(
          (e) =>
            meta.ext &&
            e.fileName
              .toLowerCase()
              .endsWith("." + String(meta.ext).toLowerCase()),
        );
      if (!chosen) {
        warnings.push("未找到原文件：" + String(meta.name || meta.id));
        continue;
      }
      items.push({ meta, entry: chosen });
    }
    if (!items.length)
      throw Error(
        "没有识别到 EaglePack 原文件，请使用 Eagle 导出的 .eaglepack 或资料库 ZIP",
      );
    return { zip, entries, items, headers, warnings, stream, total };
  } catch (e) {
    zip.close();
    throw e;
  }
}
async function importPack(file, p, actor) {
  const pack = await openPack(file),
    rootId = crypto.randomUUID(),
    folderMap = new Map(),
    temp = path.join(p.cache, "eagle", crypto.randomUUID());
  await fs.mkdir(temp, { recursive: true });
  let count = 0;
  const ids = [];
  try {
    await p.catalog.save(
      {
        id: rootId,
        kind: "folder",
        name: "Eagle 导入 · " + new Date().toLocaleString("zh-CN"),
        folderId: "",
      },
      [],
      actor,
    );
    async function folders(items, parent, depth = 0) {
      if (depth > 50) throw Error("Eagle 文件夹层级过深");
      for (const f of items || []) {
        if (folderMap.size > 10000) throw Error("文件夹数量过多");
        if (!f.id || folderMap.has(String(f.id))) continue;
        const id = crypto.randomUUID();
        folderMap.set(String(f.id), id);
        await p.catalog.save(
          {
            id,
            kind: "folder",
            name: String(f.name || "未命名").slice(0, 300),
            folderId: parent,
          },
          [],
          actor,
        );
        await folders(f.children, id, depth + 1);
      }
    }
    for (const h of pack.headers) await folders(h.folders, rootId);
    for (const { meta, entry } of pack.items) {
      const ext = path.extname(entry.fileName).slice(0, 20),
        source = path.join(temp, crypto.randomUUID() + ext);
      await pipeline(await pack.stream(entry), createWriteStream(source));
      const destinations =
        Array.isArray(meta.folders) && meta.folders.length
          ? meta.folders.map((f) => folderMap.get(String(f)) || rootId)
          : [rootId];
      for (const folder of new Set(destinations)) {
        const item = await p.catalog.importFile(source, folder, actor, false);
        item.name =
          String(meta.name || path.posix.basename(entry.fileName, ext)) + ext;
        item.type = classify(item.name);
        item.tags = Array.isArray(meta.tags)
          ? meta.tags
              .filter((t) => typeof t === "string")
              .slice(0, 100)
              .map((t) => t.slice(0, 80))
          : [];
        item.description = String(meta.annotation || "").slice(0, 10000);
        item.rating = Math.max(
          0,
          Math.min(5, Math.floor(Number(meta.star) || 0)),
        );
        item.color = Array.isArray(meta.palettes)
          ? meta.palettes
              .slice(0, 10)
              .map((c) => c.color)
              .filter((c) => Array.isArray(c) && c.length === 3)
          : [];
        await p.catalog.save(item, [], actor);
        count++;
        ids.push(item.id);
      }
      await fs.unlink(source);
    }
    return { count, ids, folderId: rootId, warnings: pack.warnings };
  } finally {
    pack.zip.close();
    await require("./paths.cjs").removeInside(p.cache, temp);
  }
}
module.exports = { openPack, importPack };
