import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { _electron as electron } from "playwright";

test("Figma 采集整页与指定画板、跳过未变化版本并补采失败的图片", { timeout: 120000 }, async () => {
  await fs.mkdir(path.resolve(".local/tmp"), { recursive: true });
  const root = await fs.mkdtemp(path.resolve(".local/tmp/figma-sync-"));
  const app = await electron.launch({
    args: [process.cwd()],
    env: { ...process.env, APPDATA: path.join(root, "Roaming"), LOCALAPPDATA: path.join(root, "Local"), NGR_E2E_USER_DATA: path.join(root, "Data") },
  });
  try {
    await app.evaluate(({ net, dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ filePaths: [folder] });
      const state = globalThis.syncTest = { renders: 0, leak: false, fail: false };
      const original = net.fetch.bind(net);
      net.fetch = async (url, options) => {
        const target = new URL(url);
        if (target.host === "images.example.com") {
          if (options.headers["X-Figma-Token"]) state.leak = true;
          return new Response(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aZkAAAAASUVORK5CYII=", "base64"));
        }
        if (target.host !== "api.figma.com") return original(url, options);
        if (options.headers["X-Figma-Token"] !== "test-secret") return new Response(null, { status: 403 });
        if (target.pathname.endsWith("/meta")) return Response.json({ file: { version: "1" } });
        if (target.pathname.includes("/images/")) {
          state.renders++;
          state.ids = target.searchParams.get("ids");
          return Response.json({ images: { "1:2": "https://images.example.com/a", "2:3": state.fail ? null : "https://images.example.com/b" } });
        }
        const frame = id => ({ id, type: "FRAME", name: "界面" });
        return Response.json({ name: "样例工程", version: "1", document: { children: [
          { name: "主页", id: "1:1", children: [{ type: "SECTION", children: [frame("1:2")] }] },
          { name: "活动", id: "2:1", children: [frame("2:3"), frame("2:4")] },
        ] } });
      };
    }, root);
    const page = await app.firstWindow();
    page.setDefaultTimeout(8000);
    await page.click("#moreFeaturesEntry");
    await page.click("#figmaSyncEntry");
    await page.fill("#fsUrl", "https://www.figma.com/design/Abcd123/name?node-id=1-2");
    await page.fill("#fsToken", "test-secret");
    await page.click("#fsRead");
    await page.locator(".fsPage input").first().check();
    await page.locator(".fsFrame input").nth(1).check();
    await page.click("#fsChoose");
    await page.locator("#fsFolder").filter({ hasText: root }).waitFor();
    await page.locator("#figmaSync").screenshot({ path: path.resolve(".local/tmp/figma-sync.png") });
    await page.click("#fsSave");
    const status = text => page.locator("#fsJobs p").filter({ hasText: text }).waitFor();
    await status("已保存 2 张");
    await fs.access(path.join(root, "Figma_Abcd123/主页_1-1/界面_1-2.png"));
    await page.click("#fsJobs button:first-child");
    await status("版本无变化");
    const state = await app.evaluate(() => globalThis.syncTest);
    assert.equal(state.ids, "1:2,2:3");
    assert.equal(state.leak, false);
    assert.equal(state.renders, 1);
    await app.evaluate(() => { globalThis.syncTest.fail = true; });
    await page.click("#fsJobs button:nth-child(2)");
    await status("采集失败");
    await app.evaluate(() => { globalThis.syncTest.fail = false; });
    await page.click("#fsJobs button:first-child");
    await status("已保存 2 张");
    const userData = await app.evaluate(({ app }) => app.getPath("userData"));
    assert.ok(!(await fs.readFile(path.join(userData, "figma-sync.json"), "utf8")).includes("test-secret"));
  } finally {
    await app.close();
  }
});
