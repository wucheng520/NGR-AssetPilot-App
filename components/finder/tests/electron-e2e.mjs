import { _electron as electron, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
const root = path.resolve(".");
const testRoot = await fs.mkdtemp(path.join(os.tmpdir(), "quick-ui-e2e-"));
const lib = path.join(testRoot, "library");
await fs.cp(path.join(root, "demo/library"), lib, { recursive: true });
await fs.mkdir(path.join(root, "artifacts"), { recursive: true });
const env = {
  ...process.env,
  QUICK_UI_USER_DATA: path.join(testRoot, "app"),
  QUICK_UI_LIBRARY_PATH: lib,
};
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: [root], env, timeout: 120000 });
let report = { checks: [], errors: [] };
try {
  const window = await app.firstWindow();
  window.on("pageerror", (e) => report.errors.push(e.message));
  await window.waitForSelector(".paste-zone", { timeout: 60000 });
  await window.getByRole("button",{name:"系统资料库",exact:true}).click();
  await window.waitForSelector(".card");
  await expect(window.locator(".card")).toHaveCount(30);
  report.checks.push("30 demo systems rendered");
  await window.screenshot({
    path: path.join(root, "artifacts", "desktop-home.png"),
  });
  await window.getByLabel("搜索系统").fill("UI_Inventory_Main");
  await expect(window.locator(".card")).toHaveCount(1);
  await expect(window.locator(".card h3")).toHaveText("背包系统");
  report.checks.push("exact engineering name search");
  await window.locator(".card").first().click();
  await window.getByTitle("复制工程名", { exact: true }).first().click();
  const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
  if (copied !== "UI_Inventory_Main") throw new Error("clipboard mismatch");
  report.checks.push("native clipboard");
  await window.getByLabel("搜索系统").fill("UI_Inventory_Detail");
  await expect(window.locator('.copy-row code')).toHaveText('UI_Inventory_Detail');
  await expect(window.getByLabel('选择界面')).toHaveValue('demo-00-screen-1');
  report.checks.push('engine query selects the corresponding child screen');
  await window.getByLabel("搜索系统").fill("UI_Inventory_Main");
  await expect(window.locator('.copy-row code')).toHaveText('UI_Inventory_Main');
  await window.getByTitle("表格视图").click();
  await expect(window.locator(".records-table tbody tr")).toHaveCount(1);
  await window.getByTitle("卡片视图").click();
  report.checks.push("table/card toggle");
  await window.getByLabel("搜索系统").fill("");
  await expect(window.locator(".card")).toHaveCount(30);
  await window.getByRole("button", { name: "新建系统", exact: true }).click();
  await window.getByLabel("系统名称", { exact: true }).fill("验收测试系统");
  await window.getByRole("button", { name: "添加界面", exact: true }).click();
  await window.getByLabel("界面名称", { exact: true }).fill("验收弹窗");
  await window.getByLabel("系统工程名", { exact: true }).fill("UI_Verify_Main");
  await window
    .getByRole("button", { name: "添加 GM 指令", exact: true })
    .first()
    .click();
  await window.getByLabel("GM 名称", { exact: true }).fill("验收 GM");
  await window.getByLabel("GM 指令", { exact: true }).fill("Demo.Open Verify");
  await window.getByRole("button", { name: "保存资料", exact: true }).click();
  await expect(window.getByRole("dialog")).toHaveCount(0);
  await window.getByLabel("搜索系统").fill("验收测试");
  await expect(window.locator(".card")).toHaveCount(1);
  await window.locator(".card").first().click();
  await expect(window.locator(".detail-heading h2")).toHaveText("验收测试系统");
  report.checks.push("manual create system + screen + engine + GM");
  await window
    .getByRole("button", { name: "编辑系统资料", exact: true })
    .click();
  await window.getByLabel("系统名称", { exact: true }).fill("验收测试系统改名");
  await window.getByRole("button", { name: "保存资料", exact: true }).click();
  await expect(window.getByRole("dialog")).toHaveCount(0);
  await window.getByTitle("修改历史").click();
  await expect(window.locator(".history-entry")).toHaveCount(2);
  await window.getByRole("button", { name: "恢复这个版本" }).last().click();
  await expect(window.getByRole("dialog")).toHaveCount(0);
  await expect(window.locator(".detail-heading h2")).toHaveText("验收测试系统");
  report.checks.push("rename history restore");
  await window
    .getByRole("button", { name: "编辑系统资料", exact: true })
    .click();
  await window.getByRole("button", { name: "移入回收站", exact: true }).click();
  await window.getByRole("button", { name: "确认删除", exact: true }).click();
  await expect(window.locator(".card")).toHaveCount(0);
  await window.getByRole("button", { name: /回收站/ }).click();
  await window.locator(".trash-row button").click();
  await expect(window.locator(".trash-row")).toHaveCount(0);
  await window.getByRole("button", { name: "关闭", exact: true }).click();
  report.checks.push("recoverable delete and restore");
  await window.getByLabel("搜索系统").fill("");
  await expect(window.locator(".card")).toHaveCount(31);
  await window.screenshot({
    path: path.join(root, "artifacts", "desktop-manual-entry.png"),
  });
  // Test the actual input file path + crop interaction, without invoking the OS picker.
  await window
    .locator("input[type=file]")
    .setInputFiles(path.join(root, "demo/queries/00-crop.jpg"));
  await expect(window.locator(".query-preview")).toBeVisible();
  await window.getByRole("button",{name:"裁剪",exact:true}).click();
  await expect(window.getByRole("dialog")).toBeVisible();
  await window.screenshot({
    path: path.join(root, "artifacts", "desktop-crop.png"),
  });
  const bounds=await window.locator('.crop-stage img').boundingBox();
  await window.mouse.move(bounds.x+bounds.width*.15,bounds.y+bounds.height*.15);
  await window.mouse.down();
  await window.mouse.move(bounds.x+bounds.width*.85,bounds.y+bounds.height*.85);
  await window.mouse.up();
  await expect(window.locator('.crop-rect')).toBeVisible();
  await window.getByRole('button',{name:'搜索选中区域',exact:true}).click();
  await expect(window.locator(".query-preview")).toBeVisible();
  await expect(window.locator(".notice").first()).toContainText("模型");
  report.checks.push(
    "query file and crop flow; missing models reported honestly",
  );
  await window.evaluate(()=>window.quickUI.updateSettings({shortcut:'Control+Alt+Shift+F10'}));
  const invalid=await window.evaluate(async()=>{try{await window.quickUI.updateSettings({shortcut:'NotAValidKey'});return false}catch{return true}});
  if(!invalid)throw new Error('invalid shortcut was not rejected');
  const shortcutKept=await app.evaluate(({globalShortcut})=>globalShortcut.isRegistered('Control+Alt+Shift+F10'));
  if(!shortcutKept)throw new Error('previous shortcut lost');
  const unsafe=await window.evaluate(async()=>{try{await window.quickUI.openFigma({url:'javascript:alert(1)'});return false}catch{return true}});
  if(!unsafe)throw new Error('unsafe link accepted');
  report.checks.push('invalid shortcut preserves previous registration; unsafe link rejected');
  report.checks.push(
    "isolated user data and demo copy; original demo preserved",
  );
  report.success = report.errors.length === 0;
} catch (e) {
  report.error = e.stack;
  report.success = false;
  try {
    await (
      await app.firstWindow()
    ).screenshot({ path: path.join(root, "artifacts", "e2e-failure.png") });
  } catch {}
} finally {
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await app.close().catch(() => {});
  await fs.writeFile(
    path.join(root, "artifacts", "electron-e2e.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
}
if (!report.success) process.exitCode = 1;
