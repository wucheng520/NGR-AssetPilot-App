import { _electron as electron, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
const root = path.resolve("."),
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "quick-redesign-")),
  lib = path.join(dir, "library");
await fs.cp("demo/library", lib, { recursive: true });
const manifest = JSON.parse(
  await fs.readFile(path.join(lib, "library.json"), "utf8"),
);
manifest.id = crypto.randomUUID();
await fs.writeFile(path.join(lib, "library.json"), JSON.stringify(manifest));
await fs.mkdir("artifacts/0.2.0", { recursive: true });
const env = {
  ...process.env,
  QUICK_UI_USER_DATA: path.join(dir, "app"),
  QUICK_UI_LIBRARY_PATH: lib,
  QUICK_UI_MODEL_PATH: "",
};
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  ...(process.env.QUICK_TEST_EXE
    ? { executablePath: process.env.QUICK_TEST_EXE, args: [] }
    : { args: [root] }),
  env,
  timeout: 120000,
});
const report = { success: false, checks: [], errors: [] };
try {
  const w = await app.firstWindow();
  w.on("pageerror", (e) => report.errors.push(e.message));
  await w.waitForSelector(".paste-zone");
  await expect(w.getByLabel("搜索系统")).toBeFocused();
  await expect(w.locator(".card")).toHaveCount(0);
  await expect(w.locator(".detail")).toHaveCount(0);
  await w.screenshot({ path: "artifacts/0.2.0/home.png" });
  report.checks.push("Search-only startup, focused input, no cards or drawer");
  await w.getByLabel("搜索系统").fill("UI_Inventory_Main");
  await expect(w.locator(".card")).toHaveCount(1);
  await expect(w.locator(".card h3")).toHaveText("背包系统");
  await expect(w.locator(".detail")).toHaveCount(0);
  await w.locator(".card").click();
  await expect(w.locator(".copy-row code")).toHaveText("UI_Inventory_Main");
  await w.getByTitle("关闭详情").click();
  await expect(w.locator(".detail")).toHaveCount(0);
  await w.getByRole("button", { name: "系统资料库", exact: true }).click();
  await expect(w.locator(".card")).toHaveCount(30);
  await expect(w.getByLabel("搜索系统")).toHaveValue("");
  await w.screenshot({ path: "artifacts/0.2.0/library.png" });
  await w.locator(".results-scroll").evaluate((el) => (el.scrollTop = 320));
  await w.getByRole("button", { name: "搜索", exact: true }).click();
  await expect(w.getByLabel("搜索系统")).toHaveValue("UI_Inventory_Main");
  await expect(w.locator(".card")).toHaveCount(1);
  await w.getByRole("button", { name: "系统资料库", exact: true }).click();
  await expect
    .poll(() => w.locator(".results-scroll").evaluate((el) => el.scrollTop))
    .toBeGreaterThan(250);
  await w.getByLabel("筛选分类").selectOption("养成");
  await expect.poll(() => w.locator(".card").count()).toBeLessThan(30);
  await w.getByRole("button", { name: "搜索", exact: true }).click();
  await w.getByTitle("清除文字").click();
  await expect(w.locator(".paste-zone")).toBeVisible();
  await w.getByRole("button", { name: "系统资料库", exact: true }).click();
  await expect(w.getByLabel("筛选分类")).toHaveValue("养成");
  report.checks.push(
    "Independent tab queries, filters, scroll and on-demand drawer",
  );
  await w.getByRole("button", { name: "搜索", exact: true }).click();
  const b64 = (await fs.readFile("demo/queries/00-gameplay.jpg")).toString(
    "base64",
  );
  await w.evaluate((b) => {
    const file = new File(
      [Uint8Array.from(atob(b), (x) => x.charCodeAt(0))],
      "shot.jpg",
      { type: "image/jpeg" },
    );
    const d = new DataTransfer();
    d.items.add(file);
    window.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: d,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, b64);
  await expect(w.locator(".query-preview")).toBeVisible();
  await expect(w.getByRole("dialog")).toHaveCount(0);
  await expect(w.locator(".notice").first()).toContainText("模型");
  await w.getByRole("button", { name: "裁剪", exact: true }).click();
  await expect(w.getByRole("dialog")).toBeVisible();
  const b = await w.locator(".crop-stage img").boundingBox();
  await w.mouse.move(b.x + b.width * 0.15, b.y + b.height * 0.15);
  await w.mouse.down();
  await w.mouse.move(b.x + b.width * 0.8, b.y + b.height * 0.8);
  await w.mouse.up();
  await w.getByRole("button", { name: "搜索选中区域", exact: true }).click();
  await expect(w.getByRole("dialog")).toHaveCount(0);
  await w.getByTitle("取消截图搜索").click();
  await expect(w.locator(".paste-zone")).toBeVisible();
  await w.evaluate((b) => {
    const f = new File(
      [Uint8Array.from(atob(b), (x) => x.charCodeAt(0))],
      "drop.jpg",
      { type: "image/jpeg" },
    );
    const d = new DataTransfer();
    d.items.add(f);
    document
      .querySelector(".paste-zone")
      .dispatchEvent(
        new DragEvent("drop", {
          dataTransfer: d,
          bubbles: true,
          cancelable: true,
        }),
      );
  }, b64);
  await expect(w.locator(".query-preview")).toBeVisible();
  await expect(w.getByRole("dialog")).toHaveCount(0);
  await w
    .locator("input[type=file]")
    .setInputFiles("demo/queries/01-design.jpg");
  await expect(w.getByRole("dialog")).toHaveCount(0);
  await w.getByTitle("取消截图搜索").click();
  report.checks.push(
    "Paste/drop/select immediately search; optional crop and remove return to home",
  );
  for (const factor of [1.25, 1.5]) {
    await app.evaluate(({ BrowserWindow }, f) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setSize(1280, 900);
      win.webContents.setZoomFactor(f);
    }, factor);
    await expect(w.locator(".paste-zone")).toBeInViewport();
    await expect(w.getByLabel("搜索系统")).toBeInViewport();
    await w.screenshot({ path: `artifacts/0.2.0/home-${factor}.png` });
    await w.getByRole("button", { name: "系统资料库", exact: true }).click();
    await w.getByRole("button", { name: "新建系统", exact: true }).click();
    await expect(
      w.getByRole("button", { name: "保存资料", exact: true }),
    ).toBeInViewport();
    await w.getByRole("button", { name: "关闭", exact: true }).click();
    await w.getByRole("button", { name: "搜索", exact: true }).click();
  }
  report.checks.push(
    "1280x900 at Electron zoom 125%/150%: search and editor actions visible (not Windows OS scaling)",
  );
  if (report.errors.length) throw new Error(report.errors.join("\n"));
  report.success = true;
} catch (e) {
  report.error = e.stack;
  await (
    await app.firstWindow()
  )
    .screenshot({ path: "artifacts/0.2.0/failure.png" })
    .catch(() => {});
} finally {
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await app.close().catch(() => {});
  await fs.writeFile(
    "artifacts/0.2.0/redesign-e2e.json",
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
}
if (!report.success) process.exitCode = 1;
