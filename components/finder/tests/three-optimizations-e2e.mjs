import { _electron as electron, expect } from "@playwright/test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createLibrary, Library } = require("../desktop/library.cjs");
const root = path.resolve(".");
const out = path.join(root, ".local", "three-optimizations-20261118", "screenshots");
await fs.mkdir(out, { recursive: true });
const temp = await fs.mkdtemp(path.join(os.tmpdir(), "qif-three-opt-e2e-"));
const libraryRoot = path.join(temp, "library");
const profile = path.join(temp, "profile");
const report = { checks: [], errors: [], success: false };
let app;
async function tree(dir) {
  const rows = [];
  async function walk(current) {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      const file = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(file);
      else {
        const relative = path.relative(dir, file).split(path.sep).join("/");
        if (relative === "library.json" || /^(revisions|assets|media|catalog\/revisions)\//.test(relative))
          rows.push([relative, crypto.createHash("sha256").update(await fs.readFile(file)).digest("hex")]);
      }
    }
  }
  await walk(dir);
  return rows.sort((a, b) => a[0].localeCompare(b[0]));
}
const screens = Array.from({ length: 20 }, (_, index) => {
  const number = String(index + 1).padStart(2, "0");
  return {
    id: "screen_" + number,
    name: "界面 " + number,
    engines: ["Engine_" + number, "Engine_" + number + "_CND"],
    uiFigma: "https://www.figma.com/design/ui-" + number,
    stitchFigma: "https://www.figma.com/design/stitch-" + number,
    images: [],
    coverId: "",
    gm: [{ id: "gm_" + number, name: "GM " + number, description: "界面动作说明 " + number, command: "open screen " + number }],
  };
});
try {
  await createLibrary(libraryRoot, "三项优化验收");
  const library = new Library(libraryRoot, path.join(temp, "seed-cache"));
  await library.open();
  await library.save({
    id: "system-ui", name: "二十界面系统", aliases: [], category: "", tags: [], description: "", deleted: false,
    gm: [{ id: "system_gm", name: "系统 GM", description: "系统级指令", command: "open system" }],
    screens,
  }, [], "验收", "e2e-device");
  await library.save({
    id: "system-waiting", name: "等待原图系统", aliases: [], category: "", tags: [], description: "", deleted: false, gm: [],
    screens: [{ id: "waiting_screen", name: "缺件界面", engines: ["WaitingUI"], uiFigma: "", stitchFigma: "", coverId: "missing_image",
      images: [{ id: "missing_image", hash: "f".repeat(64), ext: "png", name: "尚待同步.png", current: true, createdAt: new Date().toISOString() }], gm: [] }],
  }, [], "验收", "e2e-device");
  library.close();

  const beforeTree = await tree(libraryRoot);
  const env = { ...process.env, QUICK_UI_USER_DATA: profile, QUICK_UI_LIBRARY_PATH: libraryRoot };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ args: [root], env, timeout: 120000 });
  const page = await app.firstWindow();
  page.on("pageerror", (error) => report.errors.push(error.message));
  await page.waitForFunction(() => !!window.quickUI, null, { timeout: 60000 });
  await page.locator(".seek-shell").waitFor({ timeout: 60000 });
  const closeOnboarding = async () => {
    const dialog = page.getByRole("dialog");
    if (!(await dialog.count())) return;
    const close = dialog.first().getByTitle("关闭");
    if (await close.count()) await close.click().catch(() => {});
  };
  await closeOnboarding();

  const initialStatus = await page.evaluate(() => window.quickUI.syncStatus());
  assert.equal(initialStatus.connected, true);
  assert.equal(initialStatus.state, "waiting-files");
  assert.match(initialStatus.phase, /等待文件到齐/);
  report.checks.push("缺原件状态显示等待文件到齐");

  const row = page.locator('tr[data-folder-id="system_system-ui"]');
  await row.waitFor({ timeout: 30000 });
  await expect(row.getByRole("button", { name: /展开详情/ })).toBeVisible();
  const compactHeight = (await row.boundingBox()).height;
  const compactGroups = await row.locator(".dossier-group").count();
  assert.ok(compactHeight < 280, `默认行高应明显减小，实际 ${compactHeight}`);
  assert.ok(compactGroups <= 8, `默认每个字段最多两项，实际 ${compactGroups} 组`);
  await page.screenshot({ path: path.join(out, "dossier-compact.png"), animations: "disabled" });

  await row.getByRole("button", { name: /展开详情/ }).click();
  await expect(row.getByRole("button", { name: /收起详情/ })).toBeVisible();
  const expandedHeight = (await row.boundingBox()).height;
  assert.ok(expandedHeight > compactHeight + 120, `展开后应显示更多内容：${compactHeight} -> ${expandedHeight}`);
  assert.ok((await row.locator(".dossier-group").count()) >= 20, "展开后应展示全部界面字段");
  await expect(row.getByText("界面 20", { exact: true }).first()).toBeVisible();
  assert.ok((await row.locator('button[title^="打开 UI Figma"]').count()) >= 20, "展开后 Figma 操作保留");
  assert.ok((await row.getByRole("button", { name: /复制 GM/ }).count()) >= 20, "展开后 GM 操作保留");
  assert.ok((await row.locator(".dossier-cell-value.editable").count()) >= 40, "展开后 DossierCell 编辑入口保留");
  await row.locator('td[data-column="engines"] .dossier-cell-value.editable').first().click();
  await expect(row.locator('td[data-column="engines"] .dossier-editor')).toBeVisible();
  await page.keyboard.press("Escape");
  await page.screenshot({ path: path.join(out, "dossier-expanded.png"), animations: "disabled" });
  report.checks.push("20 组默认摘要、按行展开及编辑/Figma/GM 入口");

  await row.getByRole("button", { name: /收起详情/ }).click();
  await expect(row.getByRole("button", { name: /展开详情/ })).toBeVisible();
  const collapsedHeight = (await row.boundingBox()).height;
  assert.ok(Math.abs(collapsedHeight - compactHeight) < 3, `收起后恢复：${compactHeight}/${collapsedHeight}`);

  await page.getByRole("button", { name: "舒适", exact: true }).click();
  await expect(page.locator(".dossier-view.comfortable")).toBeVisible();
  await page.getByRole("button", { name: "紧凑", exact: true }).click();
  await page.getByRole("button", { name: "按工程名排序", exact: true }).click();
  await expect(page.locator('th[data-column="engines"]')).toHaveAttribute("aria-sort", "ascending");
  await page.getByRole("button", { name: "按工程名排序", exact: true }).click();
  await page.getByRole("button", { name: "按工程名排序", exact: true }).click();
  const engineHeader = page.locator('th[data-column="engines"]');
  const widthBefore = (await engineHeader.boundingBox()).width;
  const separator = page.getByRole("separator", { name: "调整工程名列宽", exact: true });
  await separator.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await engineHeader.boundingBox()).width).toBeGreaterThan(widthBefore + 4);
  await page.getByRole("button", { name: "表格尺寸", exact: true }).click();
  await page.getByLabel("统一行高像素", { exact: true }).fill("220");
  await expect.poll(async () => (await row.boundingBox()).height).toBeGreaterThanOrEqual(210);
  await page.getByRole("button", { name: "自动行高", exact: true }).click();
  await page.getByRole("button", { name: "表格尺寸", exact: true }).click();
  report.checks.push("密度、排序、列宽和用户行高设置仍有效");

  await page.getByTitle("设置", { exact: true }).click();
  const settings = page.getByRole("dialog", { name: /设置与本地 AI/ });
  await expect(settings.getByText(/ArtHub 云端是否同步完成/)).toBeVisible();
  await expect(settings.getByText(/等待文件到齐/).first()).toBeVisible();
  await page.screenshot({ path: path.join(out, "storage-waiting.png"), animations: "disabled" });
  await settings.getByTitle("关闭").click();

  const manifestFile = path.join(libraryRoot, "library.json");
  const offline = manifestFile + ".offline";
  await fs.rename(manifestFile, offline);
  await page.evaluate(() => window.quickUI.syncCheckUpdates());
  const offlineStatus = await page.evaluate(() => window.quickUI.syncStatus());
  assert.equal(offlineStatus.connected, false);
  assert.equal(offlineStatus.state, "folder-missing");
  await page.getByTitle("设置", { exact: true }).click();
  const offlineSettings = page.getByRole("dialog", { name: /设置与本地 AI/ });
  await expect(offlineSettings.getByText(/资料库文件夹暂时不可用/)).toBeVisible();
  await page.screenshot({ path: path.join(out, "storage-offline.png"), animations: "disabled" });
  await offlineSettings.getByTitle("关闭").click();
  await fs.rename(offline, manifestFile);
  await page.evaluate(() => window.quickUI.syncCheckUpdates());
  const recovered = await page.evaluate(() => window.quickUI.syncStatus());
  assert.equal(recovered.connected, true);
  assert.match(recovered.phase, /等待文件到齐/);
  report.checks.push("目录断开、恢复与提示状态一致");

  const afterTree = await tree(libraryRoot);
  assert.deepEqual(afterTree, beforeTree, "只读展开/收起不能修改资料修订或源文件");
  report.checks.push("展开/收起后修订数量和源文件 hash 不变");
  assert.deepEqual(report.errors, []);
  report.success = true;
} catch (error) {
  report.error = error.stack;
} finally {
  if (app) {
    await app.evaluate(({ app: electronApp }) => electronApp.exit(0)).catch(() => {});
    await app.close().catch(() => {});
  }
  await fs.writeFile(path.join(root, ".local", "three-optimizations-20261118", "e2e-result.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  await fs.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
if (!report.success) process.exitCode = 1;
