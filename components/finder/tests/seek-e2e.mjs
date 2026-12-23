import { _electron as electron, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "seek-ui-")),
  lib = path.join(dir, "library");
await fs.cp("demo/library", lib, { recursive: true });
const m = JSON.parse(await fs.readFile(path.join(lib, "library.json"), "utf8"));
m.id = crypto.randomUUID();
await fs.writeFile(path.join(lib, "library.json"), JSON.stringify(m));
await fs.mkdir("artifacts/0.4.0", { recursive: true });
const env = {
  ...process.env,
  QUICK_UI_USER_DATA: path.join(dir, "app"),
  QUICK_UI_LIBRARY_PATH: lib,
  QUICK_UI_MODEL_PATH: "",
};
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  ...(process.env.QUICK_TEST_EXE?{executablePath:process.env.QUICK_TEST_EXE,args:[]}:{args:[path.resolve(".")]}),
  env,
  timeout: 120000,
});
const report = { success: false, checks: [], errors: [] };
try {
  const w = await app.firstWindow();
  w.on("pageerror", (e) => report.errors.push(e.message));
  await w.waitForSelector(".seek-shell");
  await expect(w.locator(".seek-card")).toHaveCount(60);
  await w.screenshot({ path: "artifacts/0.4.0/library.png" });
  report.checks.push(
    "Seek four-pane library with 30 system folders and 60 images",
  );
  await w.locator("#seek-search").fill("UI_Inventory_Main");
  await expect.poll(() => w.locator(".seek-card").count()).toBeLessThan(60);
  await w.locator(".seek-card").first().click();
  await expect(
    w.getByRole("button", { name: "UI_Inventory_Main", exact: true }),
  ).toBeVisible();
  await w.getByRole("button", { name: "评论", exact: true }).click();
  await w
    .getByPlaceholder("添加评论（随 ArtHub 同步）")
    .fill("Seek 同步评论测试");
  await w.getByRole("button", { name: "保存评论", exact: true }).click();
  await expect(w.locator(".seek-comment")).toContainText("Seek 同步评论测试");
  report.checks.push(
    "Engine lookup retains system details and persists comment",
  );
  await w.getByRole("button", { name: "详情", exact: true }).click();
  await w.getByRole("button", { name: "编辑资料", exact: true }).click();
  const dialog = w.getByRole("dialog", { name: "编辑素材" });
  await dialog.getByLabel("名称", { exact: true }).fill("背包主界面-新版.png");
  await dialog.getByLabel("描述", { exact: true }).fill("用于查找的素材描述");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(w.locator(".seek-details h3")).toHaveText("背包主界面-新版.png");
  await w.getByTitle("5 星", { exact: true }).click();
  await w.getByTitle("清空文字").click();
  await w.getByRole("button", { name: "筛选", exact: true }).click();
  await w.getByLabel("最低评分").selectOption("5");
  await expect(w.locator(".seek-card")).toHaveCount(1);
  report.checks.push("Metadata editing and rating filter");
  await w.getByTitle("保存当前筛选为智能文件夹").click();
  await w
    .getByRole("dialog")
    .getByLabel("名称", { exact: true })
    .fill("五星素材");
  await w
    .getByRole("dialog")
    .getByRole("button", { name: "保存", exact: true })
    .click();
  await expect(
    w.getByRole("button", { name: "五星素材", exact: true }),
  ).toBeVisible();
  await w.getByRole("button", { name: "移入回收站", exact: true }).click();
  await expect(w.locator(".seek-card")).toHaveCount(0);
  await w.getByTitle("回收站", { exact: true }).click();
  await expect(w.locator(".seek-card")).toHaveCount(1);
  await w.locator(".seek-card").click();
  await w.getByRole("button", { name: "恢复素材", exact: true }).click();
  await expect(w.locator(".seek-card")).toHaveCount(0);
  report.checks.push("Smart collection, soft delete and restore");
  await w.getByTitle("全部素材", { exact: true }).click();
  await w.getByRole("button", { name: "筛选", exact: true }).click();
  await w.getByRole("button", { name: "重置", exact: true }).click();
  await w.getByTitle("新建文件夹", { exact: true }).click();
  await w
    .getByRole("dialog")
    .getByLabel("名称", { exact: true })
    .fill("测试素材文件夹");
  await w
    .getByRole("dialog")
    .getByRole("button", { name: "保存", exact: true })
    .click();
  await expect(
    w.locator(".seek-tree-row").filter({ hasText: "测试素材文件夹" }),
  ).toBeVisible();
  report.checks.push("Create folder and update tree");

  await w.locator(".seek-section-title").click({ button: "right" });
  await w.getByRole("menuitem", { name: "新建游戏系统", exact: true }).click();
  await w.getByLabel("系统名称", { exact: true }).fill("手工录入系统");
  await w.getByRole("button", { name: "添加界面", exact: true }).click();
  await w.getByLabel("界面名称", { exact: true }).fill("无图界面");
  await w.getByLabel("系统工程名", { exact: true }).fill("UI_NoImage");
  await w.getByRole("button", { name: "保存资料", exact: true }).click();
  await w.locator("#seek-search").fill("UI_NoImage");
  await expect(
    w.locator(".seek-card").filter({ hasText: "未添加图片" }),
  ).toHaveCount(1);
  await w.locator(".seek-card").click();
  await w.getByRole("button", { name: "编辑系统资料", exact: true }).click();
  await w.getByLabel("系统名称", { exact: true }).fill("手工录入系统修改");
  await w.getByRole("button", { name: "保存资料", exact: true }).click();
  await w.getByRole("button", { name: "系统历史 / 冲突", exact: true }).click();
  await expect(w.locator(".history-entry")).toHaveCount(2);
  await w
    .getByRole("button", { name: "恢复这个版本", exact: true })
    .last()
    .click();
  await expect(w.locator(".seek-details")).toContainText("手工录入系统");
  report.checks.push(
    "System editor, no-image search, rename and revision restore",
  );
  await w.screenshot({ path: "artifacts/0.4.0/edited.png" });
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1.5);
  });
  await expect(w.locator(".seek-toolbar")).toBeVisible();
  await w.screenshot({ path: "artifacts/0.4.0/zoom150.png" });

  for(const factor of [1.25,1.5]){
    await app.evaluate(({BrowserWindow},factor)=>{const win=BrowserWindow.getAllWindows()[0];win.setSize(1080,720);win.webContents.setZoomFactor(factor)},factor);
    await expect.poll(()=>w.evaluate(()=>innerWidth<900)).toBe(true);
    await w.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await expect.poll(()=>w.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await w.getByRole('button',{name:'编辑系统资料',exact:true}).click();
    await expect.poll(async()=>{const b=await w.getByRole('button',{name:'保存资料',exact:true}).boundingBox();const v=await w.evaluate(()=>({w:innerWidth,h:innerHeight}));return !!b&&b.x>=0&&b.y>=0&&b.x+b.width<=v.w+1&&b.y+b.height<=v.h+1}).toBe(true);
    const bounds=await w.getByRole('button',{name:'保存资料',exact:true}).boundingBox();
    const height=await w.evaluate(()=>innerHeight);if(!bounds||bounds.y+bounds.height>height+1)throw Error('Editor save action is clipped');
    const shot=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
    await fs.writeFile(`artifacts/0.4.0/editor-${factor}.png`,Buffer.from(shot,'base64'));
    await w.getByRole('button',{name:'取消',exact:true}).click();
  }
  report.checks.push('1080x720 window at 125% and 150% renderer zoom: no horizontal page overflow, editor save visible');
  if (report.errors.length) throw Error(report.errors.join(";"));
  report.success = true;
} catch (e) {
  report.error = String(e);
  try {
    await (
      await app.firstWindow()
    ).screenshot({ path: "artifacts/0.4.0/failure.png" });
  } catch {}
  throw e;
} finally {
  await fs.writeFile(
    "artifacts/0.4.0/seek-e2e.json",
    JSON.stringify(report, null, 2),
  );
  await app.close();
}
