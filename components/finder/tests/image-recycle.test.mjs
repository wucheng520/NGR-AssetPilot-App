import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createLibrary, Library } = require("../desktop/library.cjs");
const { Catalog } = require("../desktop/catalog.cjs");
const {
  buildScopeSnapshots,
  createFolderPackage,
  inspectFolderPackage,
} = require("../desktop/folder-package.cjs");
const { FolderWorkspace } = require("../desktop/folder-workspace.cjs");

const png1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=",
  "base64",
);
const png2 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
const sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

async function setup(t) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "qif-image-recycle-"));
  const root = path.join(temp, "library");
  const cacheRoot = path.join(temp, "cache");
  const manifest = await createLibrary(root, "图片回收站测试");
  const catalog = new Catalog(root);
  await catalog.scan();
  const folderId = "folder-a";
  const folder = await catalog.save({
    id: folderId,
    kind: "folder",
    name: "源文件夹",
    folderId: "",
  });
  const otherId = "folder-b";
  const other = await catalog.save({
    id: otherId,
    kind: "folder",
    name: "其他文件夹",
    folderId: "",
  });
  const library = new Library(root, path.join(cacheRoot, "queries"));
  await library.open();
  t.after(async () => {
    library.close();
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  async function add(folderId, name, bytes) {
    const source = path.join(temp, crypto.randomUUID() + "-" + name);
    await fs.writeFile(source, bytes);
    return catalog.importFile(source, folderId, "测试");
  }
  return { temp, root, cacheRoot, manifest, catalog, library, folderId, otherId, folder, other, add };
}

function service() {
  return require("../desktop/image-recycle.cjs");
}

test("删除后工作区原件移入本机回收站，重启后缩略图与恢复仍可用", async (t) => {
  const f = await setup(t);
  const { listTrash, restoreImage, trashImage } = service();
  const asset = await f.add(f.folderId, "独立图片.png", png1);
  const row = f.catalog.snapshot.records.find((r) => r.recordId === asset.id);
  const result = await trashImage({
    catalog: f.catalog,
    library: f.library,
    cacheRoot: f.cacheRoot,
    id: asset.id,
    parents: row.heads,
    editor: "测试",
  });
  assert.equal(result.shared, false);
  await assert.rejects(fs.stat(f.catalog.filePath(asset.file)), { code: "ENOENT" });
  const items = await listTrash({ catalog: f.catalog, cacheRoot: f.cacheRoot });
  assert.equal(items.length, 1);
  assert.equal(items[0].recordId, asset.id);
  assert.equal(items[0].status, "ready");
  assert.ok(items[0].recyclePath.startsWith(path.join(f.cacheRoot, "recycle")));
  assert.deepEqual(await fs.readFile(items[0].recyclePath), png1);
  const localIndex = JSON.parse(
    await fs.readFile(path.join(f.cacheRoot, "recycle", "index.json"), "utf8"),
  );
  assert.match(
    localIndex.entries[asset.id].stored,
    /独立图片~.*\.png$/,
    JSON.stringify(localIndex),
  );
  const deletedPayload = f.catalog.snapshot.records.find(
    (record) => record.recordId === asset.id,
  ).payload;
  assert.equal(deletedPayload.deleted, true);
  assert.equal("recycle" in deletedPayload, false);

  const reopenedCatalog = new Catalog(f.root);
  await reopenedCatalog.scan();
  const reopenedLibrary = new Library(f.root, path.join(f.cacheRoot, "queries-restart"));
  await reopenedLibrary.open();
  try {
    const reopenedItems = await listTrash({
      catalog: reopenedCatalog,
      cacheRoot: f.cacheRoot,
    });
    assert.equal(reopenedItems[0].status, "ready");
    const restored = await restoreImage({
      catalog: reopenedCatalog,
      library: reopenedLibrary,
      cacheRoot: f.cacheRoot,
      id: asset.id,
      parents: reopenedItems[0].heads,
      editor: "测试",
    });
    assert.equal(restored.modified, false);
    assert.deepEqual(await fs.readFile(reopenedCatalog.filePath(asset.file)), png1);
    const restoredPayload = (await reopenedCatalog.scan()).records.find(
      (r) => r.recordId === asset.id,
    ).payload;
    assert.equal(restoredPayload.deleted, false);
    assert.equal("deleteMode" in restoredPayload, false);
    assert.equal("recycle" in restoredPayload, false);
    await assert.rejects(fs.stat(items[0].recyclePath), { code: "ENOENT" });
  } finally {
    reopenedLibrary.close();
  }
});

test("同 hash 共享原件保留，回收副本独立；手工修改后恢复使用新 hash", async (t) => {
  const f = await setup(t);
  const { listTrash, restoreImage, trashImage } = service();
  const first = await f.add(f.folderId, "共享一.png", png1);
  const second = await f.add(f.otherId, "共享二.png", png1);
  assert.equal(first.file, second.file);
  const media = f.catalog.filePath(first.file);
  const row = f.catalog.snapshot.records.find((r) => r.recordId === first.id);
  const result = await trashImage({
    catalog: f.catalog,
    library: f.library,
    cacheRoot: f.cacheRoot,
    id: first.id,
    parents: row.heads,
    editor: "测试",
  });
  assert.equal(result.shared, true);
  assert.deepEqual(await fs.readFile(media), png1);
  const before = await listTrash({ catalog: f.catalog, cacheRoot: f.cacheRoot });
  assert.equal(before[0].status, "ready");
  await fs.writeFile(before[0].recyclePath, png2);
  const edited = await listTrash({ catalog: f.catalog, cacheRoot: f.cacheRoot });
  assert.equal(edited[0].status, "modified");
  assert.equal(edited[0].actualHash, sha(png2));

  const restored = await restoreImage({
    catalog: f.catalog,
    library: f.library,
    cacheRoot: f.cacheRoot,
    id: first.id,
    parents: edited[0].heads,
    editor: "测试",
  });
  assert.equal(restored.modified, true);
  assert.equal(restored.file, sha(png2) + ".png");
  const rows = (await f.catalog.scan()).records;
  assert.equal(rows.find((r) => r.recordId === first.id).payload.file, restored.file);
  assert.equal(rows.find((r) => r.recordId === second.id).payload.file, first.file);
  assert.deepEqual(await fs.readFile(media), png1);
  assert.deepEqual(await fs.readFile(f.catalog.filePath(restored.file)), png2);
});

test("外部移动回收副本后明确报告缺失且恢复不假成功；旧软删除仍可恢复", async (t) => {
  const f = await setup(t);
  const { listTrash, restoreImage, trashImage } = service();
  const asset = await f.add(f.folderId, "会丢失.png", png2);
  const row = f.catalog.snapshot.records.find((r) => r.recordId === asset.id);
  const result = await trashImage({
    catalog: f.catalog,
    library: f.library,
    cacheRoot: f.cacheRoot,
    id: asset.id,
    parents: row.heads,
    editor: "测试",
  });
  const item = (await listTrash({ catalog: f.catalog, cacheRoot: f.cacheRoot }))[0];
  const moved = path.join(f.temp, "external-moved.png");
  await fs.rename(item.recyclePath, moved);
  const missing = (await listTrash({ catalog: f.catalog, cacheRoot: f.cacheRoot }))[0];
  assert.equal(missing.status, "missing");
  await assert.rejects(
    restoreImage({
      catalog: f.catalog,
      library: f.library,
      cacheRoot: f.cacheRoot,
      id: asset.id,
      parents: [result.revision.id],
      editor: "测试",
    }),
    /外部移动或删除/,
  );
  assert.equal(
    (await f.catalog.scan()).records.find((r) => r.recordId === asset.id).payload.deleted,
    true,
  );
  await fs.rename(moved, item.recyclePath);

  const legacy = await f.add(f.otherId, "旧软删除.png", png1);
  const legacyRow = f.catalog.snapshot.records.find((r) => r.recordId === legacy.id);
  const softDeleted = await f.catalog.save(
    { ...legacyRow.payload, deleted: true },
    legacyRow.heads,
    "旧版",
  );
  const legacyItems = await listTrash({ catalog: f.catalog, cacheRoot: f.cacheRoot });
  const oldItem = legacyItems.find((r) => r.recordId === legacy.id);
  assert.equal(oldItem.status, "legacy");
  const restored = await restoreImage({
    catalog: f.catalog,
    library: f.library,
    cacheRoot: f.cacheRoot,
    id: legacy.id,
    parents: [softDeleted.id],
    editor: "测试",
  });
  assert.equal(restored.legacy, true);
  assert.deepEqual(await fs.readFile(f.catalog.filePath(legacy.file)), png1);
});

test("从回收站恢复原件；文件夹包不包含回收站文件", async (t) => {
  const f = await setup(t);
  const { restoreImage, trashImage } = service();
  const asset = await f.add(f.folderId, "待打包.png", png1);
  const row = f.catalog.snapshot.records.find((r) => r.recordId === asset.id);
  await trashImage({
    catalog: f.catalog,
    library: f.library,
    cacheRoot: f.cacheRoot,
    id: asset.id,
    parents: row.heads,
    editor: "测试",
  });
  const current = (await f.catalog.scan()).records.find((r) => r.recordId === asset.id);
  const snapshots = await buildScopeSnapshots(f.root, f.manifest.id);
  const snapshot = snapshots.get("folder-" + f.folderId);
  assert.ok(snapshot);
  assert.deepEqual(snapshot.files, []);
  const zip = path.join(f.temp, "deleted-package.zip");
  const descriptor = await createFolderPackage(snapshot, f.root, zip);
  const staging = path.join(f.temp, "package-staging");
  const pack = await inspectFolderPackage(zip, descriptor, f.manifest.id, staging);
  assert.deepEqual(pack.metadata.files, []);
  const extracted = [];
  async function walk(dir) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) await walk(path.join(dir, entry.name));
      else extracted.push(entry.name);
    }
  }
  await walk(pack.root);
  assert.equal(extracted.some((name) => /recycle/i.test(name)), false);

  await restoreImage({
    catalog: f.catalog,
    library: f.library,
    cacheRoot: f.cacheRoot,
    id: asset.id,
    parents: current.heads,
    editor: "测试",
  });
  assert.deepEqual(await fs.readFile(f.catalog.filePath(asset.file)), png1);
});

test("文件夹包提交与拉取只同步删除记录，不包含本机回收站文件", async (t) => {
  const { listTrash, trashImage } = service();
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "qif-recycle-package-"));
  const source = path.join(temp, "source");
  const remote = path.join(temp, "remote");
  await createLibrary(source, "回收站打包");
  const sourceCatalog = new Catalog(source);
  await sourceCatalog.scan();
  const folderId = "folder-a";
  await sourceCatalog.save({
    id: folderId,
    kind: "folder",
    name: "回收站包",
    folderId: "",
  });
  const image = path.join(temp, "打包图片.png");
  await fs.writeFile(image, png1);
  const asset = await sourceCatalog.importFile(image, folderId, "测试");
  await FolderWorkspace.migrate(source, remote, path.join(temp, "migration"));
  const a = await FolderWorkspace.open({
    syncRoot: remote,
    dataRoot: path.join(temp, "client-a"),
  });
  const b = await FolderWorkspace.open({
    syncRoot: remote,
    dataRoot: path.join(temp, "client-b"),
  });
  const aLibrary = new Library(a.root, path.join(a.dataRoot, "queries"));
  await aLibrary.open();
  t.after(async () => {
    aLibrary.close();
    await a.close();
    await b.close();
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  const aCatalog = new Catalog(a.root);
  await aCatalog.scan();
  const row = aCatalog.snapshot.records.find((item) => item.recordId === asset.id);
  const result = await a.write(() =>
    trashImage({
      catalog: aCatalog,
      library: aLibrary,
      cacheRoot: path.join(a.dataRoot, "cache"),
      id: asset.id,
      parents: row.heads,
      editor: "测试",
    }),
  );
  assert.equal(result.shared, false);
  const submission = await a.submit({
    scopes: ["folder-" + folderId],
    message: "删除图片",
  });
  assert.equal((await a.status()).pendingScopes.length, 0);
  const commit = JSON.parse(
    await fs.readFile(
      path.join(remote, "commits", submission.commitId + ".json"),
      "utf8",
    ),
  );
  const descriptor = commit.packages.find(
    (item) => item.scopeId === "folder-" + folderId,
  );
  assert.ok(descriptor);
  const pack = await inspectFolderPackage(
    path.join(remote, descriptor.file),
    descriptor,
    a.project.id,
    path.join(temp, "package-inspect"),
  );
  assert.deepEqual(pack.metadata.files, []);
  assert.ok(
    pack.metadata.catalog.some(
      (revision) =>
        revision.payload.deleted &&
        revision.payload.deleteMode === "image-recycle",
    ),
  );
  assert.equal(
    pack.metadata.catalog.some((revision) => "recycle" in revision.payload),
    false,
  );
  await b.sync();
  const bCatalog = new Catalog(b.root);
  await bCatalog.scan();
  assert.equal(
    bCatalog.snapshot.records.find((item) => item.recordId === asset.id).payload
      .deleted,
    true,
  );
  const remoteTrash = await listTrash({
    catalog: bCatalog,
    cacheRoot: path.join(b.dataRoot, "cache"),
  });
  assert.equal(remoteTrash[0].status, "missing");
  assert.equal(
    (await fs.stat(path.join(b.dataRoot, "cache", "recycle")).catch(() => null)),
    null,
  );
});
