import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createLibrary, Library } = require("../desktop/library.cjs");
const { Catalog } = require("../desktop/catalog.cjs");
const { FolderWorkspace } = require("../desktop/folder-workspace.cjs");
const {
  listTrash,
  restoreImage,
} = require("../desktop/image-recycle.cjs");
const { migrateLegacyProject } = require("../desktop/direct-sync-migrate.cjs");

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
async function tree(root) {
  const rows = [];
  async function walk(dir) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile())
        rows.push([
          path.relative(root, file).split(path.sep).join("/"),
          crypto.createHash("sha256").update(await fs.readFile(file)).digest("hex"),
        ]);
      else throw Error("unexpected link: " + file);
    }
  }
  await walk(root);
  return rows.sort((a, b) => a[0].localeCompare(b[0]));
}
async function legacyFixture(t) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "qif-direct-migrate-"));
  t.after(() =>
    fs.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }),
  );
  const source = path.join(temp, "source");
  const remote = path.join(temp, "remote");
  await createLibrary(source, "普通目录迁移");
  const sourceCatalog = new Catalog(source);
  await sourceCatalog.save({ id: "a", kind: "folder", name: "父目录", folderId: "" });
  await sourceCatalog.save({ id: "b", kind: "folder", name: "子目录", folderId: "a" });
  const original = path.join(temp, "原图.png");
  await fs.writeFile(original, png);
  const asset = await sourceCatalog.importFile(original, "b", "测试");
  await FolderWorkspace.migrate(source, remote, path.join(temp, "initial-migration"));
  const a = await FolderWorkspace.open({
    syncRoot: remote,
    dataRoot: path.join(temp, "client-a"),
  });
  const b = await FolderWorkspace.open({
    syncRoot: remote,
    dataRoot: path.join(temp, "client-b"),
  });
  t.after(async () => {
    await a.close();
    await b.close();
  });
  const edit = (workspace, name) =>
    workspace.write(async (root) => {
      const catalog = new Catalog(root);
      const row = (await catalog.scan()).records.find((item) => item.recordId === "b");
      await catalog.save({ ...row.payload, name }, row.heads, "测试");
    });
  return { temp, source, remote, a, b, asset, edit };
}
function prepareSnapshots(state) {
  const revisions = [];
  for (const snapshot of state?.prepared?.snapshots || []) {
    for (const revision of snapshot.systems || [])
      revisions.push(["system", revision.id]);
    for (const revision of snapshot.catalog || [])
      revisions.push(["catalog", revision.id]);
  }
  return revisions;
}
test("普通文件夹保存后由另一个实例直接读取", async (t) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "qif-direct-read-"));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const root = path.join(temp, "library");
  await createLibrary(root, "直连资料库");
  const writer = new Library(root, path.join(temp, "writer-cache"));
  await writer.open();
  const writerCatalog = new Catalog(root);
  await writerCatalog.save({ id: "f", kind: "folder", name: "文件夹", folderId: "" });
  await writer.save(
    {
      id: "s",
      name: "系统",
      aliases: [],
      category: "",
      tags: [],
      description: "",
      gm: [],
      screens: [],
      deleted: false,
    },
    [],
    "写入端",
    "writer",
  );
  writer.close();
  const reader = new Library(root, path.join(temp, "reader-cache"));
  await reader.open();
  const readerCatalog = new Catalog(root);
  await readerCatalog.scan();
  assert.equal(reader.snapshot.records.find((row) => row.recordId === "s").payload.name, "系统");
  assert.equal(
    readerCatalog.snapshot.records.find((row) => row.recordId === "f").payload.name,
    "文件夹",
  );
  assert.equal(await fs.stat(path.join(root, "state.json")).catch(() => null), null);
  reader.close();
});
test("旧 format3 安全迁移保留本机未提交、prepared、冲突、远端提交与回收站", async (t) => {
  const fixture = await legacyFixture(t);
  const { a, b, edit, remote, asset } = fixture;
  await edit(a, "本机未提交");
  await a.prepareSubmission({ scopes: ["folder-b"], message: "待发布的本机快照" });
  await edit(b, "远端独有提交");
  await b.submit({ scopes: ["folder-b"], message: "远端独有提交" });

  const aLibrary = new Library(a.root, path.join(a.dataRoot, "queries"));
  await aLibrary.open();
  const aCatalog = new Catalog(a.root);
  await aCatalog.scan();
  const assetRow = aCatalog.snapshot.records.find((row) => row.recordId === asset.id);
  const recycleCache = path.join(a.dataRoot, "cache");
  const trashed = await a.write(() =>
    require("../desktop/image-recycle.cjs").trashImage({
      catalog: aCatalog,
      library: aLibrary,
      cacheRoot: recycleCache,
      id: asset.id,
      parents: assetRow.heads,
      editor: "测试",
    }),
  );
  assert.equal(trashed.shared, false);
  aLibrary.close();

  const sourceState = JSON.parse(
    await fs.readFile(path.join(a.dataRoot, "state.json"), "utf8"),
  );
  const prepared = prepareSnapshots(sourceState);
  assert.ok(prepared.length > 0);
  const remoteBefore = await tree(remote);
  const localBefore = await tree(a.dataRoot);
  const target = path.join(fixture.temp, "直连迁移结果");
  const cacheRoot = path.join(fixture.temp, "direct-cache");
  const result = await migrateLegacyProject({
    syncRoot: remote,
    dataRoot: a.dataRoot,
    target,
    cacheRoot,
  });
  assert.equal(result.target, target);
  assert.equal(result.report.preservedPrepared, true);
  assert.ok(result.report.counts.catalogRevisions > 0);
  assert.deepEqual(await tree(remote), remoteBefore, "旧同步目录必须保持不变");
  assert.deepEqual(await tree(a.dataRoot), localBefore, "旧本机工作区必须保持不变");

  const manifest = JSON.parse(await fs.readFile(path.join(target, "library.json"), "utf8"));
  assert.equal(manifest.format, 1);
  assert.equal(manifest.id, a.project.id);
  for (const forbidden of ["packages", "commits", "state.json", ".features", "query-cache", "previews"])
    assert.equal(await fs.stat(path.join(target, forbidden)).catch(() => null), null, forbidden);
  for (const [kind, id] of prepared) {
    const [dir, prefix] = kind === "system"
      ? ["revisions", "system:"]
      : [path.join("catalog", "revisions"), "catalog:"];
    assert.ok(await fs.stat(path.join(target, dir, id + ".json")), prefix + id);
  }
  const library = new Library(target, path.join(cacheRoot, manifest.id));
  await library.open();
  const catalog = new Catalog(target);
  await catalog.scan();
  const conflicted = catalog.snapshot.records.find((row) => row.recordId === "b");
  assert.equal(conflicted.conflict, true);
  const names = [...catalog.revisions.values()]
    .filter(revision => revision.recordId === "b")
    .map((revision) => revision.payload.name);
  assert.ok(names.includes("本机未提交"));
  assert.ok(names.includes("远端独有提交"));

  const items = await listTrash({
    catalog,
    cacheRoot: path.join(cacheRoot, manifest.id),
  });
  const item = items.find((entry) => entry.recordId === asset.id);
  assert.ok(item, "迁移后回收站仍可见");
  assert.equal(item.status, "ready");
  await restoreImage({
    catalog,
    library,
    cacheRoot: path.join(cacheRoot, manifest.id),
    id: asset.id,
    parents: item.heads,
    editor: "测试",
  });
  assert.ok(await fs.stat(catalog.filePath(asset.file)));
  library.close();
});
test("旧同步目录离线时保留本机 generation 并明确迁移限制", async (t) => {
  const fixture = await legacyFixture(t);
  const { temp, remote, a, edit } = fixture;
  await edit(a, "离线时保留的草稿");
  const offline = path.join(temp, "remote-offline");
  await fs.rename(remote, offline);
  const target = path.join(temp, "offline-target");
  const result = await migrateLegacyProject({
    syncRoot: remote,
    dataRoot: a.dataRoot,
    target,
    cacheRoot: path.join(temp, "offline-cache"),
  });
  assert.equal(result.report.status, "completed");
  assert.ok(result.report.warnings.some((item) => /离线/.test(item)));
  const catalog = new Catalog(target);
  await catalog.scan();
  assert.equal(
    catalog.snapshot.records.find((row) => row.recordId === "b").payload.name,
    "离线时保留的草稿",
  );
  assert.equal(await fs.stat(remote).catch(() => null), null);
  assert.ok(await fs.stat(path.join(offline, "library.json")));
});
test("没有可迁移修订时拒绝生成空资料库", async (t) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "qif-empty-migrate-"));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const source = path.join(temp, "source");
  const remote = path.join(temp, "remote");
  const target = path.join(temp, "empty-target");
  await createLibrary(source, "空旧包");
  await FolderWorkspace.migrate(source, remote, path.join(temp, "migration"));
  await assert.rejects(
    migrateLegacyProject({
      syncRoot: remote,
      target,
      cacheRoot: path.join(temp, "cache"),
    }),
    /没有可迁移|空资料库/,
  );
  assert.equal(await fs.stat(path.join(target, "library.json")).catch(() => null), null);
});
test("迁移拒绝非空目标、检测并发变化、失败不切换并可重试", async (t) => {
  const fixture = await legacyFixture(t);
  const { temp, remote, a, edit } = fixture;
  await edit(a, "待迁移草稿");
  const sourceBefore = await tree(remote);
  const occupied = path.join(temp, "occupied");
  await fs.mkdir(occupied);
  await fs.writeFile(path.join(occupied, "keep.txt"), "preserve");
  await assert.rejects(
    migrateLegacyProject({
      syncRoot: remote,
      dataRoot: a.dataRoot,
      target: occupied,
      cacheRoot: path.join(temp, "cache-a"),
    }),
    /非空/,
  );
  assert.equal(await fs.readFile(path.join(occupied, "keep.txt"), "utf8"), "preserve");

  const target = path.join(temp, "retry-target");
  await assert.rejects(
    migrateLegacyProject({
      syncRoot: remote,
      dataRoot: a.dataRoot,
      target,
      cacheRoot: path.join(temp, "cache-b"),
      hooks: {
        afterCopy: async () => {
          await fs.writeFile(path.join(remote, "commits", "concurrent.json"), "{}");
        },
      },
    }),
    /并发|变化/,
  );
  assert.equal(await fs.stat(path.join(target, "library.json")).catch(() => null), null);
  await fs.unlink(path.join(remote, "commits", "concurrent.json"));

  await assert.rejects(
    migrateLegacyProject({
      syncRoot: remote,
      dataRoot: a.dataRoot,
      target,
      cacheRoot: path.join(temp, "cache-c"),
      hooks: {
        beforeCommit: () => {
          throw Error("injected migration failure");
        },
      },
    }),
    /injected migration failure/,
  );
  assert.equal(await fs.stat(path.join(target, "library.json")).catch(() => null), null);

  const result = await migrateLegacyProject({
    syncRoot: remote,
    dataRoot: a.dataRoot,
    target,
    cacheRoot: path.join(temp, "cache-d"),
  });
  const catalog = new Catalog(target);
  await catalog.scan();
  assert.equal(
    catalog.snapshot.records.find((row) => row.recordId === "b").payload.name,
    "待迁移草稿",
  );
  assert.ok(result.report.treeHash);
  assert.deepEqual(await tree(remote), sourceBefore, "失败和重试不能改旧包");
});
