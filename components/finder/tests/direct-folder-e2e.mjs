import { _electron as electron } from "@playwright/test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createLibrary } = require("../desktop/library.cjs");
const { Catalog } = require("../desktop/catalog.cjs");
const { FolderWorkspace } = require("../desktop/folder-workspace.cjs");
const root = path.resolve(".");
const temp = await fs.mkdtemp(path.join(os.tmpdir(), "qif-direct-e2e-"));
const source = path.join(temp, "legacy-source");
const oldRemote = path.join(temp, "legacy-remote");
const target = path.join(temp, "直连迁移结果");
const profileA = path.join(temp, "profile-a");
const profileB = path.join(temp, "profile-b");
const report = { checks: [], errors: [], success: false };
let activeApp;
async function tree(dir) {
  const rows = [];
  async function walk(current) {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      const file = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(file);
      else
        rows.push([
          path.relative(dir, file).split(path.sep).join("/"),
          crypto.createHash("sha256").update(await fs.readFile(file)).digest("hex"),
        ]);
    }
  }
  await walk(dir);
  return rows.sort((a, b) => a[0].localeCompare(b[0]));
}
async function launch(profile, library) {
  const env = {
    ...process.env,
    QUICK_UI_USER_DATA: profile,
    QUICK_UI_LIBRARY_PATH: library,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [root], env, timeout: 120000 });
  const window = await app.firstWindow();
  window.on("pageerror", (error) => report.errors.push(error.message));
  await window.waitForFunction(() => !!window.quickUI, null, { timeout: 60000 });
  return { app, window };
}
async function close(app) {
  await app.evaluate(({ app: electronApp }) => electronApp.exit(0)).catch(() => {});
  await app.close().catch(() => {});
}
try {
  await createLibrary(source, "旧文件夹包 E2E");
  const catalog = new Catalog(source);
  await catalog.save({ id: "folder", kind: "folder", name: "验收文件夹", folderId: "" });
  const file = path.join(temp, "验收附件.txt");
  await fs.writeFile(file, "original bytes");
  await catalog.importFile(file, "folder", "E2E");
  await FolderWorkspace.migrate(source, oldRemote, path.join(temp, "initial-migration"));
  const remoteBefore = await tree(oldRemote);

  let a = await launch(profileA, oldRemote);
  activeApp = a.app;
  let boot = await a.window.evaluate(() => window.quickUI.boot());
  assert.equal(boot.library, null);
  assert.equal(boot.settings.legacyProject.syncRoot, oldRemote);
  assert.equal(
    await a.window.getByRole("button", { name: /提交更新/ }).count(),
    0,
  );
  assert.equal(
    await a.window.getByRole("button", { name: /选择 ArtHub 同步目录/ }).count(),
    0,
  );
  await a.window.getByText(/检测到旧文件夹包/).waitFor();
  report.checks.push("旧包初次打开保持空界面并显示只读迁移入口，没有自动空库或人工提交按钮");

  await fs.mkdir(target);
  await a.app.evaluate(
    ({ dialog }, { sourcePath, targetPath }) => {
      const picks = [sourcePath, targetPath];
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [picks.shift()],
      });
      dialog.showMessageBox = async () => ({
        response: 1,
        checkboxChecked: false,
      });
    },
    { sourcePath: oldRemote, targetPath: target },
  );
  const migrated = await a.window.evaluate(() => window.quickUI.syncMigrate());
  assert.equal(migrated.report.status, "completed");
  assert.equal(migrated.report.preservedPrepared, false);
  await a.window.waitForFunction(
    async () => (await window.quickUI.boot()).library?.root,
    null,
    { timeout: 60000 },
  );
  boot = await a.window.evaluate(() => window.quickUI.boot());
  assert.equal(boot.library.root, target);
  assert.equal(boot.library.records.length, 0);
  const rows = await a.window.evaluate(() => window.quickUI.catalogList());
  const folder = rows.records.find((row) => row.recordId === "folder");
  assert.equal(folder.payload.name, "验收文件夹");
  await a.window.evaluate(
    ({ payload, heads }) =>
      window.quickUI.catalogSave({
        payload: { ...payload, name: "另一实例可见" },
        parents: heads,
      }),
    folder,
  );
  report.checks.push("真实窗口内完成旧包只读迁移，并通过普通保存直接写入目标目录");

  const targetEntries = await fs.readdir(target);
  for (const forbidden of [
    "packages",
    "commits",
    "state.json",
    ".features",
    "query-cache",
    "previews",
  ])
    assert.ok(!targetEntries.includes(forbidden), forbidden);
  assert.equal(
    targetEntries.some((name) => name.endsWith(".sqlite")),
    false,
  );
  assert.ok(await fs.stat(path.join(profileA, "cache")).then(() => true));
  assert.deepEqual(await tree(oldRemote), remoteBefore, "旧文件夹包必须保持不变");
  report.checks.push("共享目标只含普通资料库数据；本机缓存独立，旧包字节不变");
  await close(a.app);
  activeApp = null;

  a = await launch(profileB, target);
  activeApp = a.app;
  await a.window.waitForFunction(
    async () => (await window.quickUI.boot()).library?.root,
    null,
    { timeout: 60000 },
  );
  await a.window.locator("body").waitFor({ state: "visible" });
  const seen = await a.window.evaluate(async () => {
    const rows = await window.quickUI.catalogList();
    return window.quickUI.boot().then((state) => ({
      root: state.library.root,
      name: rows.records.find((row) => row.recordId === "folder").payload.name,
    }));
  });
  assert.equal(seen.root, target);
  assert.equal(seen.name, "另一实例可见");
  assert.equal(
    await a.window.getByRole("button", { name: /提交更新/ }).count(),
    0,
  );
  assert.equal(
    await a.window.getByText(/提交更新/).count(),
    0,
  );
  report.checks.push("第二个隔离实例直接读取另一实例刚保存的普通目录结果，UI 无人工提交入口");
  await close(a.app);
  activeApp = null;
  report.success = report.errors.length === 0;
} catch (error) {
  report.error = error.stack;
  if (activeApp) await close(activeApp);
} finally {
  await fs.mkdir(path.join(root, "artifacts"), { recursive: true });
  await fs.writeFile(
    path.join(root, "artifacts", "direct-folder-e2e.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
}
if (!report.success) process.exitCode = 1;
