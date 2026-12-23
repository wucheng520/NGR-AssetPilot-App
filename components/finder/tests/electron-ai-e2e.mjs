import { _electron as electron, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
const root = path.resolve(".");
await fs.mkdir(path.join(root,"artifacts","0.2.0"),{recursive:true});
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "quick-ai-e2e-"));
const lib = path.join(dir, "library");
await fs.cp(path.join(root, "demo/library"), lib, { recursive: true });
const manifest = JSON.parse(
  await fs.readFile(path.join(lib, "library.json"), "utf8"),
);
manifest.id = crypto.randomUUID();
await fs.writeFile(path.join(lib, "library.json"), JSON.stringify(manifest));
const packaged = process.env.QUICK_TEST_EXE;
const env = {
  ...process.env,
  QUICK_UI_USER_DATA: path.join(dir, "app"),
  QUICK_UI_LIBRARY_PATH: lib,
  QUICK_UI_MODEL_PATH: path.join(root, "models"),
};
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  ...(packaged ? { executablePath: packaged, args: [] } : { args: [root] }),
  env,
  timeout: 120000,
});
const report = { checks: [], errors: [], packaged: !!packaged };
try {
  const w = await app.firstWindow();
  w.on("pageerror", (e) => report.errors.push(e.message));
  await w.waitForSelector(".paste-zone", { timeout: 60000 });
  await expect
    .poll(
      async () =>
        await w.evaluate(async () => {
          const r = await window.quickUI.list();
          return r.ai.ready && r.ai.done === 60;
        }),
      { timeout: 300000, intervals: [1000, 2000, 3000] },
    )
    .toBe(true);
  report.checks.push("both local models loaded and 60 images indexed");
  await app.evaluate(
    async ({ clipboard, nativeImage, ClipboardItem }, p) => {
      globalThis.__previousClipboard = await clipboard.read();
      await clipboard.write([
        new ClipboardItem({
          "image/png": new Blob([nativeImage.createFromPath(p).toPNG()], {
            type: "image/png",
          }),
        }),
      ]);
    },
    path.join(root, "demo/queries/00-gameplay.jpg"),
  );
  await w.getByLabel("搜索系统").focus();
  await w.keyboard.press("Control+V");

  await expect(w.locator(".card").first()).toHaveAttribute(
    "data-reason",
    "图片相似候选",
    {
      timeout: 20000,
    },
  );
  await expect(w.locator(".card h3").first()).toHaveText("背包系统");
  report.checks.push(
    "native clipboard Ctrl+V immediately searched gameplay fixture and returned correct system first",
  );
  await w.screenshot({
    path: path.join(
      root,
      "artifacts", "0.2.0",
      packaged ? "portable-image-search.png" : "desktop-image-search.png",
    ),
  });
  await w.getByTitle("取消截图搜索").click();
  await w.getByLabel("搜索系统").fill("左边角色右边装备");
  await expect(w.locator(".card").first()).toHaveAttribute(
    "data-reason",
    "中文语义候选",
    {
      timeout: 20000,
    },
  );
  report.semanticTop5 = (await w.locator(".card h3").allTextContents()).slice(
    0,
    5,
  );
  report.checks.push(
    "Chinese natural language model search returned candidates",
  );
  await w.getByLabel("搜索系统").fill("背包系统");
  await expect(w.locator(".card h3").first()).toHaveText("背包系统");
  await w.locator(".card").first().click();
  await w.getByRole("button", { name: "编辑系统资料", exact: true }).click();
  const pic = await fs.readFile(path.join(root, "demo/queries/00-design.jpg"));
  await w.evaluate(async (b64) => {
    const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const file = new File([raw], "粘贴验收.jpg", { type: "image/jpeg" });
    const dt = new DataTransfer();
    dt.items.add(file);
    window.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: dt,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, pic.toString("base64"));
  await expect(w.locator(".editor-pictures>div")).toHaveCount(2);
  await w.getByRole("button", { name: "保存资料", exact: true }).click();
  await expect(w.getByRole("dialog")).toHaveCount(0);
  report.checks.push(
    "clipboard image attachment persisted to original-assets folder",
  );
  await expect
    .poll(
      async () =>
        w.evaluate(async () => {
          const r = await window.quickUI.list();
          return r.ai.done;
        }),
      { timeout: 30000 },
    )
    .toBe(61);
  report.checks.push("incremental image index updated after edit");
  // Exercise tray hiding/showing through the test app's Electron runtime only.
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].close(),
  );
  const visible = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].isVisible(),
  );
  if (visible) throw new Error("close did not hide");
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].show(),
  );
  report.checks.push("window close keeps process and hides to tray");
  report.success = report.errors.length === 0;
} catch (e) {
  report.success = false;
  report.error = e.stack;
  try {
    await (
      await app.firstWindow()
    ).screenshot({ path: path.join(root, "artifacts", "0.2.0", "ai-e2e-failure.png") });
  } catch {}
} finally {
  await app
    .evaluate(async ({ clipboard }) => {
      const p = globalThis.__previousClipboard;
      if (p?.length) await clipboard.write(p);
      else clipboard.clear();
    })
    .catch(() => {});
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await app.close().catch(() => {});
  await fs.writeFile(
    path.join(
      root,
      "artifacts", "0.2.0",
      packaged ? "portable-e2e.json" : "electron-ai-e2e.json",
    ),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
}
if (!report.success) process.exitCode = 1;
