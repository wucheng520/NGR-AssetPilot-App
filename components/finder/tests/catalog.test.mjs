import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const { Catalog } = createRequire(import.meta.url)("../desktop/catalog.cjs");
test("Catalog immutable revisions, stale writes, folders, comments, restore and imports", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "seek-catalog-")),
    c = new Catalog(root);
  await c.scan();
  const folder = { id: "folder1", kind: "folder", name: "一级", folderId: "" };
  const first = await c.save(folder);
  const second = await c.save({ ...folder, name: "改名" }, [first.id]);
  await assert.rejects(
    c.save({ ...folder, name: "过时修改" }, [first.id]),
    /已被修改/,
  );
  await c.save({
    id: "folder2",
    kind: "folder",
    name: "二级",
    folderId: "folder1",
  });
  await assert.rejects(
    c.save({ ...folder, folderId: "folder2" }, [second.id]),
    /子文件夹/,
  );
  const a = await c.importFile(
    "demo/queries/00-gameplay.jpg",
    "folder1",
    "测试",
  );
  assert.equal(a.type, "image");
  assert.equal((await c.imageEntries()).length, 1);
  const row = c.snapshot.records.find((r) => r.recordId === a.id);
  const deleted = await c.save({ ...a, deleted: true }, row.heads);
  assert.equal((await c.imageEntries()).length, 0);
  await c.save({ ...a, deleted: false }, [deleted.id]);
  assert.equal((await c.imageEntries()).length, 1);
  await c.save({
    id: "comment1",
    kind: "comment",
    name: "评论文字",
    assetId: a.id,
  });
  const reopened = new Catalog(root);
  await reopened.scan();
  assert.equal([...reopened.revisions.values()].filter(record => record.recordId === a.id).length, 3);
  await fs.writeFile(path.join(root, "catalog/revisions/broken.json"), "{");
  await reopened.scan();
  assert.equal(reopened.snapshot.warnings.length, 1);
  assert.throws(() => c.filePath("../evil"), /无效/);
});
