const fs = require("node:fs/promises");
const path = require("node:path");
const lockfile = require("proper-lockfile");
const { atomicWrite, hash, seal } = require("./library.cjs");

const CURRENT_FORMAT = 4;
const stableRecords = snapshot => [...snapshot.records].sort((a, b) => a.recordId.localeCompare(b.recordId));
const currentCatalogFile = root => path.join(root, "catalog", "current.json");

async function readCurrentCatalog(root) {
  const { format, records, checksum } = JSON.parse(await fs.readFile(currentCatalogFile(root), "utf8"));
  if (format !== 1 || !Array.isArray(records) || checksum !== hash(JSON.stringify(records)) ||
      records.some(record => !record || !Array.isArray(record.parents) || record.parents.length) ||
      new Set(records.map(record => record.recordId)).size !== records.length) {
    throw Error("当前目录文件校验失败");
  }
  return records;
}

async function writeCurrentCatalog(root, records) {
  await atomicWrite(currentCatalogFile(root), JSON.stringify({
    format: 1, records, checksum: hash(JSON.stringify(records)),
  }));
}

async function migrateCurrentCatalog(input) {
  const root = await fs.realpath(input);
  const manifestPath = path.join(root, "library.json");
  const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
  if (manifest.format === CURRENT_FORMAT) {
    const records = await readCurrentCatalog(root);
    return { records: records.length, removed: 0 };
  }
  if (manifest.format !== 1) throw Error("仅支持普通文件夹资料库");

  const release = await lockfile.lock(manifestPath, {
    retries: { retries: 12, minTimeout: 30, maxTimeout: 250 },
  });
  try {
    return await migrateLegacyCatalog(root, manifestPath);
  } finally {
    await release();
  }
}

async function migrateLegacyCatalog(root, manifestPath) {
  const { Catalog } = require("./catalog.cjs");
  const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
  const catalog = new Catalog(root);
  if (manifest.format === CURRENT_FORMAT) {
    return { records: (await catalog.scan()).records.length, removed: 0 };
  }
  if (manifest.format !== 1) throw Error("仅支持普通文件夹资料库");

  const catalogPath = path.join(root, "catalog");
  await fs.mkdir(catalogPath, { recursive: true });
  if (await fs.realpath(catalogPath) !== catalogPath) throw Error("目录包含重定向，无法迁移");
  const revisionsPath = path.join(catalogPath, "revisions");
  await fs.mkdir(revisionsPath, { recursive: true });
  if (await fs.realpath(revisionsPath) !== revisionsPath) throw Error("修订目录包含重定向，无法迁移");
  const entries = await fs.readdir(revisionsPath, { withFileTypes: true });
  if (entries.some(entry => !entry.isFile() || !entry.name.endsWith(".json"))) {
    throw Error("修订目录包含未识别的文件");
  }

  const snapshot = await catalog.scan();
  if (snapshot.pending || snapshot.warnings.length || snapshot.records.some(record => record.heads.length !== 1)) {
    throw Error("请先解决未完成或冲突的目录修订");
  }
  const records = stableRecords(snapshot).map(record => {
    const { checksum, ...entry } = catalog.revisions.get(record.heads[0]);
    return seal({ ...entry, parents: [] });
  });
  const existing = await readCurrentCatalog(root).catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  const encode = values => JSON.stringify([...values].sort((a, b) => a.recordId.localeCompare(b.recordId)));
  if (existing && encode(existing) !== encode(records)) {
    throw Error("当前目录和旧目录不一致，请先等待同步完成或检查资料库");
  }
  if (!existing) await writeCurrentCatalog(root, records);
  if (encode(await readCurrentCatalog(root)) !== encode(records)) throw Error("目录迁移验证失败");

  const fresh = await new Catalog(root).scan();
  if (fresh.pending || fresh.warnings.length ||
      JSON.stringify(stableRecords(fresh)) !== JSON.stringify(stableRecords(snapshot))) {
    throw Error("目录在迁移期间有更新，请重试");
  }
  await atomicWrite(manifestPath, JSON.stringify({ ...manifest, format: CURRENT_FORMAT }, null, 2));

  const verified = await new Catalog(root).scan();
  if (JSON.stringify(stableRecords(verified)) !== JSON.stringify(stableRecords(snapshot))) {
    throw Error("当前目录和旧目录不一致，旧文件已保留");
  }
  for (const entry of entries) await fs.unlink(path.join(revisionsPath, entry.name)).catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
  await fs.rmdir(revisionsPath).catch(error => {
    if (error.code !== "ENOENT" && error.code !== "ENOTEMPTY") throw error;
  });
  return { records: verified.records.length, removed: entries.length };
}

async function prepareDesktopCatalog(root) {
  const indicators = await Promise.all([".arthub", ".git"].map(async name =>
    fs.lstat(path.join(root, name)).then(() => true, error => {
      if (error.code === "ENOENT") return false;
      throw error;
    }),
  ));
  const writable = await fs.access(root, require("node:fs").constants.W_OK).then(
    () => true, error => {
      if (["EACCES", "EPERM", "EROFS"].includes(error.code)) return false;
      throw error;
    },
  );
  // An independent replica may only have part of the old revision graph.
  // Preserve its seed and sync each modified current record separately.
  if (!writable || indicators.some(Boolean)) return { perRecord: true };
  try {
    await migrateCurrentCatalog(root);
    return { perRecord: false };
  } catch (cause) {
    const error = Error("无法打开资料库的当前目录：" + cause.message, { cause });
    error.code = "CATALOG_PREPARATION_FAILED";
    throw error;
  }
}

const currentRecordsDir = root => path.join(root, "catalog", "current-records");
const currentRecordName = id => hash(id) + ".json";

module.exports = {
  CURRENT_FORMAT, currentCatalogFile, readCurrentCatalog, writeCurrentCatalog, migrateCurrentCatalog,
  prepareDesktopCatalog, currentRecordsDir, currentRecordName,
};
