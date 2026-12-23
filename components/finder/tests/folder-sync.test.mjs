import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
const require = createRequire(import.meta.url);
const { createLibrary } = require("../desktop/library.cjs");
const { Catalog } = require("../desktop/catalog.cjs");
const { FolderWorkspace } = require("../desktop/folder-workspace.cjs");

async function setup(t) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "qif-folder-sync-"));
  const source = path.join(temp, "source"),
    remote = path.join(temp, "remote");
  await createLibrary(source, "文件夹同步");
  const catalog = new Catalog(source);
  await catalog.save({ id: "a", kind: "folder", name: "父目录", folderId: "" });
  await catalog.save({
    id: "b",
    kind: "folder",
    name: "子目录",
    folderId: "a",
  });
  const asset = path.join(temp, "item.txt");
  await fs.writeFile(asset, "content");
  await catalog.importFile(asset, "b", "测试");
  await FolderWorkspace.migrate(source, remote, path.join(temp, "migration"));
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
  return { temp, source, remote, a, b };
}
async function edit(workspace, id, name) {
  await workspace.write(async (root) => {
    const catalog = new Catalog(root);
    const snapshot = await catalog.scan();
    const row = snapshot.records.find((r) => r.recordId === id);
    await catalog.save({ ...row.payload, name }, row.heads, "测试");
  });
}
async function listing(root) {
  const result = [];
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    if (entry.isDirectory())
      for (const item of await listing(path.join(root, entry.name)))
        result.push(entry.name + "/" + item);
    else
      result.push(
        entry.name +
          ":" +
          (await fs.readFile(path.join(root, entry.name))).toString("base64"),
      );
  }
  return result.sort();
}
test("每个文件夹独立打包，普通保存与重启保留草稿，人工提交后另一端更新", async (t) => {
  const { remote, a, b } = await setup(t);
  const before = await listing(remote);
  const initial = await a.status();
  assert.equal(initial.pendingScopes.length, 0);
  await edit(a, "b", "新的子目录");
  assert.deepEqual(await listing(remote), before);
  assert.ok((await a.status()).pendingScopes.length > 0);
  const commit = await a.submit({
    scopes: ["folder-b"],
    message: "修改子目录",
  });
  assert.ok(commit.commitId);
  await b.sync();
  const snapshot = await new Catalog(b.root).scan();
  assert.equal(
    snapshot.records.find((r) => r.recordId === "b").payload.name,
    "新的子目录",
  );
  assert.equal((await a.status()).pendingScopes.length, 0);
});
test("并发修改保留分叉，未提交草稿与远端基线一起恢复", async (t) => {
  const { remote, a, b, temp } = await setup(t);
  await edit(a, "b", "甲修改");
  await edit(b, "b", "乙修改");
  await a.submit({ scopes: ["folder-b"], message: "甲" });
  await b.sync();
  const rows = (await new Catalog(b.root).scan()).records;
  assert.equal(rows.find((r) => r.recordId === "b").conflict, true);
  await b.close();
  const reopened = await FolderWorkspace.open({
    syncRoot: remote,
    dataRoot: path.join(temp, "client-b"),
  });
  t.after(() => reopened.close());
  assert.equal(
    (await new Catalog(reopened.root).scan()).records.find(
      (r) => r.recordId === "b",
    ).conflict,
    true,
  );
  assert.ok((await reopened.status()).pendingScopes.length > 0);
});
test("日志先到或数据包损坏时保留上次完整版本", async (t) => {
  const { remote, a, b } = await setup(t);
  await edit(a, "b", "远端新版");
  const result = await a.submit({ scopes: ["folder-b"], message: "新版" });
  const log = JSON.parse(
    await fs.readFile(
      path.join(remote, "commits", result.commitId + ".json"),
      "utf8",
    ),
  );
  const entry = log.packages.find((p) => p.scopeId === "folder-b");
  const file = path.join(remote, entry.file),
    bytes = await fs.readFile(file);
  await fs.writeFile(file, "partial");
  const oldRoot = b.root;
  await b.sync();
  assert.equal(b.root, oldRoot);
  assert.ok((await b.status()).waiting.length);
  await fs.writeFile(file, bytes);
  await b.sync();
  assert.equal(
    (await new Catalog(b.root).scan()).records.find((r) => r.recordId === "b")
      .payload.name,
    "远端新版",
  );
});
test("提交固定快照后继续编辑，后续修改保持待提交", async (t) => {
  const { a, b } = await setup(t);
  await edit(a, "b", "本次提交");
  const id = await a.prepareSubmission({
    scopes: ["folder-b"],
    message: "固定快照",
  });
  await edit(a, "b", "下次提交");
  assert.equal((await a.finishSubmission()).commitId, id);
  await b.sync();
  assert.equal(
    (await new Catalog(b.root).scan()).records.find((r) => r.recordId === "b")
      .payload.name,
    "本次提交",
  );
  assert.equal(
    (await new Catalog(a.root).scan()).records.find((r) => r.recordId === "b")
      .payload.name,
    "下次提交",
  );
  assert.ok(
    (await a.status()).pendingScopes.some((scope) => scope.id === "folder-b"),
  );
});
test("两端同时从同一基线发布，日志保留双方分支", async (t) => {
  const { a, b, remote } = await setup(t);
  await edit(a, "b", "同时修改甲");
  await edit(b, "b", "同时修改乙");
  await a.prepareSubmission({ scopes: ["folder-b"], message: "甲" });
  await b.prepareSubmission({ scopes: ["folder-b"], message: "乙" });
  const [first, second] = await Promise.all([
    a.finishSubmission(),
    b.finishSubmission(),
  ]);
  assert.notEqual(first.commitId, second.commitId);
  assert.ok(
    (await fs.readdir(path.join(remote, "commits"))).includes(
      first.commitId + ".json",
    ),
  );
  await Promise.all([a.sync(), b.sync()]);
  for (const client of [a, b]) {
    const row = (await new Catalog(client.root).scan()).records.find(
      (r) => r.recordId === "b",
    );
    assert.equal(row.conflict, true);
    assert.equal(row.heads.length, 2);
  }
});
test("父目录包仅含直接资料，目录移动提交关联父节点", async (t) => {
  const { a, remote, b } = await setup(t);
  const { inspectFolderPackage } = require("../desktop/folder-package.cjs");
  const initial = JSON.parse(
    await fs.readFile(
      path.join(
        remote,
        "commits",
        (await fs.readdir(path.join(remote, "commits")))[0],
      ),
      "utf8",
    ),
  );
  const parent = initial.packages.find((p) => p.scopeId === "folder-a");
  const leaf = initial.packages.find((p) => p.scopeId === "folder-b");
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "qif-package-inspect-"));
  assert.equal(
    (
      await inspectFolderPackage(
        path.join(remote, parent.file),
        parent,
        a.project.id,
        temp,
      )
    ).metadata.files.length,
    0,
  );
  assert.equal(
    (
      await inspectFolderPackage(
        path.join(remote, leaf.file),
        leaf,
        a.project.id,
        temp,
      )
    ).metadata.files.length,
    1,
  );
  await a.write(async (root) => {
    const catalog = new Catalog(root);
    const row = (await catalog.scan()).records.find((r) => r.recordId === "b");
    await catalog.save({ ...row.payload, folderId: "" }, row.heads);
  });
  const log = await a.submit({ scopes: ["folder-b"], message: "移动目录" });
  assert.deepEqual(log.scopes.sort(), ["folder-a", "folder-b", "project"]);
  await b.sync();
  assert.equal(
    (await new Catalog(b.root).scan()).records.find((r) => r.recordId === "b")
      .payload.folderId,
    "",
  );
});
test("整理历史后新机器完整恢复，未提交草稿保持在本机", async (t) => {
  const { a, b, remote, temp } = await setup(t);
  await edit(a, "b", "已提交版本");
  const previous = await a.submit({
    scopes: ["folder-b"],
    message: "可恢复历史",
  });
  await edit(a, "b", "尚未提交的草稿");
  const checkpoint = await a.createCheckpoint();
  assert.ok((await a.previewCleanup(checkpoint.commitId)).length > 0);
  await a.cleanupHistory(checkpoint.commitId);
  assert.equal((await fs.readdir(path.join(remote, "commits"))).length, 0);
  const fresh = await FolderWorkspace.open({
    syncRoot: remote,
    dataRoot: path.join(temp, "fresh-after-checkpoint"),
  });
  t.after(() => fresh.close());
  assert.equal((await fresh.status()).waiting.length, 0);
  assert.equal(
    (await new Catalog(fresh.root).scan()).records.find(
      (r) => r.recordId === "b",
    ).payload.name,
    "已提交版本",
  );
  assert.equal(
    (await new Catalog(a.root).scan()).records.find((r) => r.recordId === "b")
      .payload.name,
    "尚未提交的草稿",
  );
  assert.ok((await a.status()).pendingScopes.length > 0);
  assert.ok(
    (await fresh.history()).some((item) => item.commitId === previous.commitId),
  );
  await b.sync();
  assert.equal((await b.status()).waiting.length, 0);
});
test("远端检查点包损坏时停止历史清理", async (t) => {
  const { a, remote } = await setup(t);
  await edit(a, "b", "待归档版本");
  await a.submit({ scopes: ["folder-b"], message: "可用恢复来源" });
  const checkpoint = await a.createCheckpoint();
  const raw = JSON.parse(
    await fs.readFile(
      path.join(remote, "checkpoints", checkpoint.commitId + ".json"),
      "utf8",
    ),
  );
  const file = path.join(
    remote,
    raw.packages.find((item) => item.scopeId === "folder-b").file,
  );
  await fs.writeFile(file, "partial");
  const before = await listing(remote);
  await assert.rejects(a.cleanupHistory(checkpoint.commitId), /检查点|校验/);
  assert.deepEqual(await listing(remote), before);
});
test("检查点之后收到离线提交，保留双方分支", async (t) => {
  const { a, b, remote } = await setup(t);
  await edit(b, "b", "离线分支");
  await b.prepareSubmission({ scopes: ["folder-b"], message: "离线提交" });
  await edit(a, "b", "在线分支");
  await a.submit({ scopes: ["folder-b"], message: "在线提交" });
  const checkpoint = await a.createCheckpoint();
  await a.cleanupHistory(checkpoint.commitId);
  await b.finishSubmission();
  await Promise.all([a.sync(), b.sync()]);
  for (const client of [a, b])
    assert.equal(
      (await new Catalog(client.root).scan()).records.find(
        (r) => r.recordId === "b",
      ).heads.length,
      2,
    );
  assert.equal((await fs.readdir(path.join(remote, "commits"))).length, 1);
});
test("未知父提交的完整数据包可人工导入为草稿，人工提交后发布", async (t) => {
  const { a, b, remote } = await setup(t);
  await edit(a, "b", "迟到资料");
  const created = await a.submit({ scopes: ["folder-b"], message: "迟到" });
  const priorPath = path.join(remote, "commits", created.commitId + ".json");
  const log = JSON.parse(await fs.readFile(priorPath, "utf8"));
  log.commitId = randomUUID();
  log.parentCommitIds = [randomUUID()];
  await fs.writeFile(
    path.join(remote, "commits", log.commitId + ".json"),
    JSON.stringify(log),
  );
  await fs.unlink(priorPath);
  await b.sync();
  assert.ok(
    (await b.status()).waiting.some((item) => item.name === log.commitId),
  );
  const before = await listing(remote);
  await b.importLateCommitAsDraft(log.commitId);
  assert.deepEqual(await listing(remote), before);
  assert.ok((await b.status()).pendingScopes.length);
  assert.equal(
    (await new Catalog(b.root).scan()).records.find((r) => r.recordId === "b")
      .payload.name,
    "迟到资料",
  );
  const submitted = await b.submit({
    scopes: ["folder-b"],
    message: "合并迟到资料",
  });
  assert.ok(submitted.commitId);
});
test("本机数据迁移保留草稿和已接收历史", async (t) => {
  const { a, remote, temp } = await setup(t);
  await edit(a, "b", "迁移前草稿");
  const target = path.join(temp, "new-data");
  await a.copyDataTo(target);
  await a.close();
  const reopened = await FolderWorkspace.open({
    syncRoot: remote,
    dataRoot: target,
  });
  t.after(() => reopened.close());
  assert.equal(
    (await new Catalog(reopened.root).scan()).records.find(
      (r) => r.recordId === "b",
    ).payload.name,
    "迁移前草稿",
  );
  assert.ok(
    (await reopened.status()).pendingScopes.some(
      (scope) => scope.id === "folder-b",
    ),
  );
  assert.equal((await reopened.history()).length, 1);
});
test("历史恢复形成新的本机草稿，尚未人工提交时同步目录保持原样", async (t) => {
  const { a, remote } = await setup(t);
  const original = (await a.history())[0];
  await edit(a, "b", "已更新的目录");
  await a.submit({ scopes: ["folder-b"], message: "更新" });
  const before = await listing(remote);
  await a.restoreAsDraft(original.commitId);
  assert.deepEqual(await listing(remote), before);
  assert.equal(
    (await new Catalog(a.root).scan()).records.find((r) => r.recordId === "b")
      .payload.name,
    "子目录",
  );
  assert.ok((await a.status()).pendingScopes.length);
});
test("放弃提交快照保留本机修改和同步目录原样", async (t) => {
  const { a, remote } = await setup(t);
  await edit(a, "b", "保留草稿");
  const before = await listing(remote);
  await a.prepareSubmission({ scopes: ["folder-b"], message: "暂不发布" });
  await a.discardSubmission();
  assert.equal((await a.status()).prepared, null);
  assert.ok((await a.status()).pendingScopes.length);
  assert.deepEqual(await listing(remote), before);
});
test("待发布快照重启后可以继续发布", async (t) => {
  const { a, b, remote } = await setup(t);
  await edit(a, "b", "重启后提交");
  const commitId = await a.prepareSubmission({
    scopes: ["folder-b"],
    message: "恢复任务",
  });
  const dataRoot = a.dataRoot;
  await a.close();
  const reopened = await FolderWorkspace.open({ syncRoot: remote, dataRoot });
  t.after(() => reopened.close());
  assert.equal((await reopened.status()).prepared.commitId, commitId);
  assert.equal((await reopened.finishSubmission()).commitId, commitId);
  await b.sync();
  assert.equal(
    (await new Catalog(b.root).scan()).records.find((r) => r.recordId === "b")
      .payload.name,
    "重启后提交",
  );
});
