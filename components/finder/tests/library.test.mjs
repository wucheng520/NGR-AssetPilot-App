import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const {
  Library,
  createLibrary,
  seal,
  textRank,
} = require("../desktop/library.cjs");
const record = {
  id: "system-1",
  name: "背包",
  aliases: ["Inventory"],
  category: "养成",
  tags: ["网格"],
  description: "",
  gm: [
    { id: "gm1", name: "打开背包", description: "示例", command: "OpenBag" },
  ],
  screens: [
    {
      id: "screen1",
      name: "详情",
      engines: ["UI_Bag_Detail"],
      uiFigma: "",
      stitchFigma: "",
      images: [],
      coverId: "",
      gm: [],
    },
  ],
  deleted: false,
};
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "quick-library-"));
  const data = path.join(root, "中文资料");
  await createLibrary(data, "测试");
  const lib = await new Library(data, path.join(root, "cache")).open();
  t.after(async () => {
    lib.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  return { root, data, lib };
}
test("create preserves nonempty folders and round trip Chinese fields", async (t) => {
  const { data, lib } = await fixture(t);
  await assert.rejects(() => createLibrary(data, "不可覆盖"), /空文件夹/);
  const rev = await lib.save(record, [], "甲", "device-a");
  assert.equal(lib.snapshot.records[0].payload.name, "背包");
  assert.equal(lib.history("system-1")[0].id, rev.id);
  assert.ok(textRank(record, "UI_Bag_Detail") > textRank(record, "OpenBag"));
  assert.ok(textRank(record, "背包") > 0);
});
test("parallel offline edits preserve both heads and merge with multiple parents", async (t) => {
  const { data, lib } = await fixture(t);
  const base = await lib.save(record, [], "甲", "device-a");
  const left = await lib.save(
    { ...record, name: "背包甲" },
    [base.id],
    "甲",
    "device-a",
  );
  const right = seal({
    format: 1,
    id: "remote-branch",
    recordId: record.id,
    parents: [base.id],
    editor: "乙",
    device: "device-b",
    createdAt: new Date().toISOString(),
    payload: { ...record, name: "背包乙" },
  });
  await fs.writeFile(
    path.join(data, "revisions", right.id + ".json"),
    JSON.stringify(right),
  );
  await lib.scan();
  const conflict = lib.snapshot.records[0];
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.payload.name, "背包");
  assert.equal(conflict.heads.length, 2);
  await assert.rejects(
    () => lib.save(record, [left.id], "甲", "device-a"),
    /更新/,
  );
  await lib.save(
    { ...record, name: "背包合并" },
    conflict.heads,
    "甲",
    "device-a",
    { merge: true },
  );
  assert.equal(lib.snapshot.records[0].conflict, false);
  assert.equal(lib.history(record.id).length, 4);
});
test("incomplete parent delivery and corrupt incoming files retain last good state", async (t) => {
  const { data, lib } = await fixture(t);
  const base = await lib.save(record, [], "甲", "device-a");
  const future = seal({
    format: 1,
    id: "future",
    recordId: record.id,
    parents: ["not-arrived"],
    editor: "乙",
    device: "device-b",
    createdAt: new Date().toISOString(),
    payload: { ...record, name: "未到齐" },
  });
  await fs.writeFile(
    path.join(data, "revisions", "future.json"),
    JSON.stringify(future),
  );
  await fs.writeFile(
    path.join(data, "revisions", base.id + ".json"),
    "{incomplete",
  );
  await lib.scan();
  assert.equal(lib.snapshot.records[0].payload.name, "背包");
  assert.equal(lib.snapshot.pending, 1);
  assert.ok(lib.snapshot.warnings.length > 0);
});
test("tombstone and restore preserve history; stale writes rejected", async (t) => {
  const { lib } = await fixture(t);
  const first = await lib.save(record, [], "甲", "device-a");
  const del = await lib.save(
    { ...record, deleted: true },
    [first.id],
    "甲",
    "device-a",
  );
  assert.equal(lib.snapshot.records[0].payload.deleted, true);
  await assert.rejects(
    () => lib.save(record, [first.id], "甲", "device-a"),
    /更新/,
  );
  await lib.save(record, [del.id], "甲", "device-a");
  assert.equal(lib.snapshot.records[0].payload.deleted, false);
  assert.equal(lib.history(record.id).length, 3);
});
test("missing image is reported and path traversal is rejected", async (t) => {
  const { lib } = await fixture(t);
  assert.throws(() => lib.assetPath({ hash: "../escape", ext: "png" }));
  const payload = structuredClone(record);
  payload.screens[0].images = [
    {
      id: "image1",
      hash: "a".repeat(64),
      ext: "png",
      name: "缺失.png",
      current: true,
      createdAt: new Date().toISOString(),
    },
  ];
  await lib.save(payload, [], "甲", "device-a");
  const state = await lib.imageEntries();
  assert.equal(state.missing, 1);
  assert.equal(state.entries.length, 0);
});
test("demo library validates all fixture revisions", async (t) => {
  const cache = await fs.mkdtemp(path.join(os.tmpdir(), "quick-demo-cache-"));
  const lib = await new Library(path.resolve("demo/library"), cache).open();
  t.after(async () => {
    lib.close();
    await fs.rm(cache, { recursive: true, force: true });
  });
  assert.equal(lib.snapshot.records.length, 30);
  assert.equal(lib.snapshot.warnings.length, 0);
  assert.equal((await lib.imageEntries()).entries.length, 60);
});
